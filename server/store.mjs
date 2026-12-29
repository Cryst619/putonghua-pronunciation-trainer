/**
 * 会话存储：单机文件存储，一次测评一个 JSON。
 * 为什么不用数据库：单用户、数据量小、要能直接打开看；换成 SQLite 只需替换本文件。
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { SESSION_DIR, ensureDirs } from './config.mjs';
import { statusText } from './judge.mjs';

const MAX_SESSIONS_KEPT = 200;

function newId() {
  const d = new Date();
  const pad = n => String(n).padStart(2, '0');
  const stamp =
    d.getFullYear() +
    pad(d.getMonth() + 1) +
    pad(d.getDate()) +
    '-' +
    pad(d.getHours()) +
    pad(d.getMinutes()) +
    pad(d.getSeconds());
  return `s${stamp}-${crypto.randomBytes(3).toString('hex')}`;
}

const fileOf = id => path.join(SESSION_DIR, `${id}.json`);

function assertId(id) {
  if (!/^[A-Za-z0-9_-]{6,40}$/.test(id)) {
    const e = new Error('会话 ID 格式非法');
    e.status = 400;
    throw e;
  }
}

export async function create({ words, thresholds, meta = {} }) {
  ensureDirs();
  const id = newId();
  const session = {
    id,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    thresholds,
    meta,
    words: words.map(w => ({ id: w.id, w: w.w, p: w.p, cat: w.cat, wrong: w.wrong, tip: w.tip })),
    items: {},
    stats: emptyStats(),
  };
  await fsp.writeFile(fileOf(id), JSON.stringify(session, null, 2), 'utf8');
  await prune();
  return session;
}

function emptyStats() {
  return { total: 0, answered: 0, correct: 0, wrong: 0, doubt: 0 };
}

export async function get(id) {
  assertId(id);
  try {
    const raw = await fsp.readFile(fileOf(id), 'utf8');
    return JSON.parse(raw);
  } catch (e) {
    const err = new Error('会话不存在或已删除');
    err.status = 404;
    throw err;
  }
}

export async function save(session) {
  session.updatedAt = new Date().toISOString();
  session.stats = summarize(session);
  await fsp.writeFile(fileOf(session.id), JSON.stringify(session, null, 2), 'utf8');
  return session;
}

export function summarize(session) {
  const items = Object.values(session.items || {});
  const s = emptyStats();
  s.total = session.words.length;
  s.answered = items.length;
  for (const it of items) {
    if (it.verdict === 'correct') s.correct++;
    else if (it.verdict === 'wrong') s.wrong++;
    else s.doubt++;
  }
  s.accuracy = s.answered ? Math.round((s.correct / s.answered) * 100) : null;
  return s;
}

/** 记录一次评测结果（覆盖同一词的旧结果，保留尝试次数） */
export async function record(id, wordId, payload) {
  const session = await get(id);
  const prev = session.items[wordId];
  session.items[wordId] = {
    ...payload,
    attempts: (prev ? prev.attempts : 0) + 1,
    evaluatedAt: new Date().toISOString(),
    overridden: false,
  };
  return save(session);
}

/** 人工纠正：“其实我读对了” */
export async function override(id, wordId, { verdict, note }) {
  const session = await get(id);
  const item = session.items[wordId];
  if (!item) {
    const err = new Error('该词还没有评测记录');
    err.status = 404;
    throw err;
  }
  item.originalVerdict = item.originalVerdict || item.verdict;
  item.verdict = verdict === 'correct' ? 'correct' : verdict;
  item.overridden = true;
  item.note = note ? String(note).slice(0, 200) : '用户确认读对';
  item.overriddenAt = new Date().toISOString();
  return save(session);
}

export async function list(limit = 20) {
  ensureDirs();
  const files = (await fsp.readdir(SESSION_DIR)).filter(f => f.endsWith('.json'));
  const out = [];
  for (const f of files) {
    try {
      const st = await fsp.stat(path.join(SESSION_DIR, f));
      out.push({ file: f, mtime: st.mtimeMs });
    } catch { /* ignore */ }
  }
  out.sort((a, b) => b.mtime - a.mtime);
  const rows = [];
  for (const { file } of out.slice(0, Math.max(1, Math.min(limit, 100)))) {
    try {
      const s = JSON.parse(await fsp.readFile(path.join(SESSION_DIR, file), 'utf8'));
      rows.push({
        id: s.id,
        createdAt: s.createdAt,
        stats: s.stats || summarize(s),
        size: s.words.length,
      });
    } catch { /* ignore */ }
  }
  return rows;
}

export async function remove(id) {
  assertId(id);
  try {
    await fsp.unlink(fileOf(id));
    return true;
  } catch {
    const err = new Error('会话不存在');
    err.status = 404;
    throw err;
  }
}

async function prune() {
  const files = (await fsp.readdir(SESSION_DIR)).filter(f => f.endsWith('.json'));
  if (files.length <= MAX_SESSIONS_KEPT) return;
  const withTime = [];
  for (const f of files) {
    try {
      withTime.push({ f, t: (await fsp.stat(path.join(SESSION_DIR, f))).mtimeMs });
    } catch { /* ignore */ }
  }
  withTime.sort((a, b) => a.t - b.t);
  for (const { f } of withTime.slice(0, withTime.length - MAX_SESSIONS_KEPT)) {
    try {
      fs.unlinkSync(path.join(SESSION_DIR, f));
    } catch { /* ignore */ }
  }
}

/** 全局统计：给“我的薄弱点”用 */
export async function aggregate() {
  const rows = await list(200);
  const catAgg = {};
  const wordAgg = {};
  let answered = 0;
  let correct = 0;
  for (const row of rows) {
    const s = await get(row.id).catch(() => null);
    if (!s) continue;
    for (const w of s.words) {
      const it = s.items[w.id];
      if (!it) continue;
      answered++;
      if (it.verdict === 'correct') correct++;
      const c = (catAgg[w.cat] = catAgg[w.cat] || { answered: 0, wrong: 0, doubt: 0 });
      c.answered++;
      if (it.verdict === 'wrong') c.wrong++;
      if (it.verdict === 'doubt') c.doubt++;
      const wa = (wordAgg[w.w] = wordAgg[w.w] || { w: w.w, p: w.p, cat: w.cat, wrong: 0, doubt: 0, total: 0 });
      wa.total++;
      if (it.verdict === 'wrong') wa.wrong++;
      if (it.verdict === 'doubt') wa.doubt++;
    }
  }
  const weakWords = Object.values(wordAgg)
    .filter(x => x.wrong > 0)
    .sort((a, b) => b.wrong - a.wrong || b.doubt - a.doubt)
    .slice(0, 15);
  return {
    sessions: rows.length,
    answered,
    correct,
    accuracy: answered ? Math.round((correct / answered) * 100) : null,
    byCategory: catAgg,
    weakWords,
    statusText,
  };
}
