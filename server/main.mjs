/**
 * HTTP 服务入口：REST + 静态站点。
 *
 * 设计取舍：
 *  - 零依赖（只用 Node 内置模块），因为部署环境只是一台 Windows 机器，不想引入 node_modules。
 *  - 默认绑 0.0.0.0（可被 HOST 覆盖）：方便局域网其他电脑/手机访问页面；
 *    但浏览器只在 HTTPS 或 localhost 下允许录音，纯 http 局域网地址只能浏览词语。
 *  - 密钥不进浏览器：签名、评测、判定全在服务端完成。
 */
import http from 'node:http';
import os from 'node:os';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { config, iseReady, ensureDirs, PUBLIC_DIR, ROOT, DATA_DIR } from './config.mjs';
import { loadWords, categories, countByCat, pickWords } from './words.mjs';
import { prepareAudio, decodePcm, audioIssues, AudioError, toWav } from './audio.mjs';
import { evaluateWord, IseError } from './ise.mjs';
import { parseResult, judge, buildDiag, statusText, exceptText, retakeReason } from './judge.mjs';
import { classifyErrType, marksText } from './errormap.mjs';
import * as store from './store.mjs';

/* ---------------- 小工具 ---------------- */

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

function sendJson(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(data),
  });
  res.end(data);
}

class HttpError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

function readJson(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', c => {
      size += c.length;
      if (size > limit) {
        reject(new HttpError(413, 'BODY_TOO_LARGE', '请求体过大'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new HttpError(400, 'BAD_JSON', '请求体不是合法 JSON'));
      }
    });
    req.on('error', reject);
  });
}

/* ---------------- 限流（按 IP 滑动窗口，仅保护评测接口） ---------------- */
const hits = new Map();
function rateLimit(ip, max) {
  const now = Date.now();
  const row = hits.get(ip) || { count: 0, resetAt: now + 60000 };
  if (now > row.resetAt) {
    row.count = 0;
    row.resetAt = now + 60000;
  }
  row.count++;
  hits.set(ip, row);
  if (row.count > max) {
    const retry = Math.ceil((row.resetAt - now) / 1000);
    throw new HttpError(429, 'RATE_LIMITED', `请求过于频繁，请 ${retry} 秒后重试`);
  }
}

/* ---------------- 静态资源 ---------------- */

async function serveFile(res, absPath) {
  const ext = path.extname(absPath).toLowerCase();
  try {
    const st = await fsp.stat(absPath);
    if (!st.isFile()) throw new Error('not file');
    res.writeHead(200, {
      'content-type': MIME[ext] || 'application/octet-stream',
      'content-length': st.size,
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    });
    fs.createReadStream(absPath).pipe(res);
  } catch {
    sendJson(res, 404, { error: { code: 'NOT_FOUND', message: '文件不存在' } });
  }
}

function resolveStatic(urlPath) {
  const clean = decodeURIComponent(urlPath.split('?')[0]);
  const rel = clean === '/' ? 'index.html' : clean.replace(/^\/+/, '');
  const abs = path.resolve(PUBLIC_DIR, rel);
  // 防目录穿越
  if (!abs.startsWith(PUBLIC_DIR + path.sep) && abs !== path.join(PUBLIC_DIR, 'index.html')) return null;
  return abs;
}

/* ---------------- 业务 ---------------- */

async function handleEvaluate(sessionId, body, ip) {
  rateLimit(ip, config.limits.evaluatePerMin);

  if (!iseReady()) {
    throw new HttpError(
      503,
      'ISE_NOT_CONFIGURED',
      '服务端还没有配置讯飞凭证。请在 config.local.json 里填 ise.appid / ise.apiKey / ise.apiSecret，或设置同名环境变量后重启。'
    );
  }

  const session = await store.get(sessionId);
  const word = session.words.find(w => w.id === body.wordId) || session.words.find(w => w.w === body.wordId);
  if (!word) throw new HttpError(400, 'WORD_NOT_IN_SESSION', `该词不在本次测评中：${body.wordId}`);

  // 1) 音频规整（重采样 / 去首尾静音 / 补静音 / 质量指标）
  const i16 = decodePcm(body.pcm, config.limits.maxAudioBytes);
  let prepared;
  try {
    prepared = prepareAudio(i16, Number(body.sampleRate) || 16000, {
      minVoiceSec: config.limits.minVoiceSec,
    });
  } catch (e) {
    if (e instanceof AudioError) {
      throw new HttpError(422, e.code, e.message, { diag: { audio: e.diag || null } });
    }
    throw e;
  }
  const issues = audioIssues(prepared.diag);

  // 2) 调评测接口
  const started = Date.now();
  let iseRes;
  try {
    iseRes = await evaluateWord({ word, pcm: prepared.pcm, annotate: config.annotatePoly });
  } catch (e) {
    if (e instanceof IseError) {
      const diag = buildDiag({
        audio: prepared.diag, parsed: null, word, verdict: 'doubt',
        fail: `${e.code}: ${e.message}`, issues, th: config.thresholds,
      });
      await store.record(session.id, word.id, {
        verdict: 'doubt',
        fail: `${e.code}: ${e.message}`,
        diag,
        scores: null,
        ise: { code: e.code, annotated: false },
      });
      throw new HttpError(502, e.code, e.message, { diag });
    }
    throw e;
  }

  // 3) 解析 + 判定 + 归因
  const parsed = parseResult(iseRes.xml);

  // 评测失败必须显式报错：如果混成 200 + 存疑，前端只会说“存疑”，
  // 用户根本看不到“是密钥错了还是网络不通”，排查会陷入死循环。
  if (!iseRes.ok) {
    const failMsg = `${iseRes.code}: ${iseRes.message}`;
    const diag = buildDiag({
      audio: prepared.diag, parsed, word, verdict: 'doubt', fail: failMsg, issues, th: config.thresholds,
    });
    await store.record(session.id, word.id, {
      verdict: 'doubt',
      w: word.w,
      p: word.p,
      cat: word.cat,
      fail: failMsg,
      diag,
      scores: null,
      ise: { code: iseRes.code, annotated: iseRes.annotated, frames: iseRes.frames },
    });
    throw new HttpError(
      502,
      String(iseRes.code || 'ISE_FAILED'),
      `评测接口返回错误：${iseRes.message}（${iseRes.code}）`,
      { diag }
    );
  }

  const verdict = judge(parsed, word, config.thresholds, prepared.diag);
  const fail = null;
  const retake = verdict === 'doubt' ? retakeReason(parsed, prepared.diag) : null;
  // 错误类型只在“判了错/存疑”时才有意义；正确时置 null
  const errType = verdict === 'correct' ? null : classifyErrType(parsed, word);
  const marks = parsed.marks || { missed: [], extra: [], replaced: [] };
  const diag = buildDiag({
    audio: prepared.diag, parsed, word, verdict, fail, issues, th: config.thresholds,
  });

  // 4) 落盘（可选：保留音频，便于离线复现与阈值标定）
  if (config.keepAudio) {
    try {
      const dir = path.join(DATA_DIR, 'audio', session.id);
      await fsp.mkdir(dir, { recursive: true });
      await fsp.writeFile(path.join(dir, `${word.id}.wav`), toWav(prepared.pcm, 16000));
    } catch (e) {
      console.warn('[audio] 保存失败：' + e.message);
    }
  }

  const saved = await store.record(session.id, word.id, {
    verdict,
    w: word.w,
    p: word.p,
    cat: word.cat,
    errType,
    retake,
    scores: {
      total: parsed.total,
      phone: parsed.phoneScore,
      tone: parsed.toneScore,
      accuracy: parsed.accuracy,
    },
    exceptInfo: parsed.exceptInfo,
    exceptText: parsed.exceptInfo ? exceptText(parsed.exceptInfo) : null,
    fail,
    diag,
    ise: {
      code: iseRes.code,
      elapsedMs: Date.now() - started,
      annotated: iseRes.annotated,
      fellBackFrom: iseRes.fellBackFrom || null,
      frames: iseRes.frames,
    },
  });

  return {
    wordId: word.id,
    word: word.w,
    pinyin: word.p,
    cat: word.cat,
    verdict,
    statusText: statusText(verdict),
    retake,
    errType,
    marks,
    marksText: marksText(marks),
    syllables: parsed.syllDetail,
    scores: {
      total: parsed.total,
      phone: parsed.phoneScore,
      tone: parsed.toneScore,
      accuracy: parsed.accuracy,
    },
    diag,
    ise: {
      elapsedMs: Date.now() - started,
      annotated: iseRes.annotated,
      fellBack: iseRes.fellBackFrom || null,
    },
    sessionStats: saved.stats,
  };
}

/* ---------------- 路由 ---------------- */

async function route(req, res, pathname, query, ip) {
  // --- 健康检查 / 元信息 ---
  if (req.method === 'GET' && pathname === '/api/health') {
    const bank = loadWords();
    return sendJson(res, 200, {
      ok: true,
      version: config.version,
      iseConfigured: iseReady(),
      annotation: config.annotatePoly,
      thresholds: config.thresholds,
      words: { count: bank.items.length, source: bank.source, byCat: countByCat() },
      now: new Date().toISOString(),
    });
  }

  if (req.method === 'GET' && pathname === '/api/config') {
    return sendJson(res, 200, {
      iseConfigured: iseReady(),
      thresholds: config.thresholds,
      limits: {
        maxAudioBytes: config.limits.maxAudioBytes,
        minVoiceSec: config.limits.minVoiceSec,
        evaluatePerMin: config.limits.evaluatePerMin,
      },
      note: '密钥只在服务端，本接口不会返回任何凭证。',
    });
  }

  // --- 词库 ---
  if (req.method === 'GET' && pathname === '/api/words') {
    const bank = loadWords();
    const cats = (query.get('cat') || '').split(',').filter(Boolean);
    const items = cats.length ? bank.items.filter(x => cats.includes(x.cat)) : bank.items;
    return sendJson(res, 200, {
      total: items.length,
      categories: categories(),
      byCat: countByCat(),
      source: bank.source,
      items,
    });
  }

  // --- 统计 ---
  if (req.method === 'GET' && pathname === '/api/stats') {
    return sendJson(res, 200, await store.aggregate());
  }

  // --- 会话 ---
  if (pathname === '/api/sessions' && req.method === 'POST') {
    const body = await readJson(req, config.limits.bodyBytes);
    const size = Math.max(1, Math.min(Number(body.size) || 30, 100));
    const cats = Array.isArray(body.cats) ? body.cats.filter(x => typeof x === 'string') : [];
    const words = pickWords({ size, cats, shuffle: body.shuffle !== false });
    if (!words.length) throw new HttpError(400, 'EMPTY_POOL', '筛选条件下没有可用词语');
    const session = await store.create({
      words,
      thresholds: config.thresholds,
      meta: { cats, requestedSize: size },
    });
    return sendJson(res, 201, {
      session: {
        id: session.id,
        createdAt: session.createdAt,
        thresholds: session.thresholds,
        stats: session.stats,
        words: session.words.map(w => ({ id: w.id, w: w.w, p: w.p, cat: w.cat, wrong: w.wrong, tip: w.tip })),
      },
    });
  }

  if (pathname === '/api/sessions' && req.method === 'GET') {
    return sendJson(res, 200, { items: await store.list(Number(query.get('limit')) || 20) });
  }

  let m = pathname.match(/^\/api\/sessions\/([^/]+)$/);
  if (m) {
    const id = m[1];
    if (req.method === 'GET') {
      const s = await store.get(id);
      return sendJson(res, 200, {
        session: {
          id: s.id,
          createdAt: s.createdAt,
          updatedAt: s.updatedAt,
          thresholds: s.thresholds,
          stats: s.stats,
          words: s.words,
          items: s.items,
        },
      });
    }
    if (req.method === 'DELETE') {
      await store.remove(id);
      return sendJson(res, 200, { ok: true, id });
    }
  }

  m = pathname.match(/^\/api\/sessions\/([^/]+)\/evaluate$/);
  if (m && req.method === 'POST') {
    const body = await readJson(req, config.limits.bodyBytes);
    return sendJson(res, 200, await handleEvaluate(m[1], body, ip));
  }

  m = pathname.match(/^\/api\/sessions\/([^/]+)\/items\/([^/]+)$/);
  if (m && (req.method === 'PATCH' || req.method === 'PUT')) {
    const body = await readJson(req, config.limits.bodyBytes);
    const verdict = body.verdict === 'correct' ? 'correct' : body.verdict;
    if (!['correct', 'wrong', 'doubt'].includes(verdict)) {
      throw new HttpError(400, 'BAD_VERDICT', 'verdict 只能是 correct / wrong / doubt');
    }
    const s = await store.override(m[1], m[2], { verdict, note: body.note });
    return sendJson(res, 200, { ok: true, item: s.items[m[2]], stats: s.stats });
  }

  if (pathname.startsWith('/api/')) {
    throw new HttpError(404, 'NOT_FOUND', `接口不存在：${req.method} ${pathname}`);
  }

  const abs = resolveStatic(pathname);
  if (!abs) return sendJson(res, 403, { error: { code: 'FORBIDDEN', message: '非法路径' } });
  return serveFile(res, abs);
}

/* ---------------- 启动 ---------------- */

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const ip = req.socket.remoteAddress || 'local';
  const t0 = Date.now();

  res.on('finish', () => {
    if (url.pathname.startsWith('/api/')) {
      console.log(`${req.method} ${url.pathname} → ${res.statusCode} (${Date.now() - t0}ms)`);
    }
  });

  try {
    await route(req, res, url.pathname, url.searchParams, ip);
  } catch (e) {
    const status = e.status || 500;
    if (status >= 500) console.error(`[error] ${req.method} ${url.pathname}:`, e.message);
    if (res.headersSent) return res.end();
    sendJson(res, status, {
      error: { code: e.code || 'INTERNAL', message: e.message || '服务器内部错误' },
      ...(e.extra || {}),
    });
  }
});

ensureDirs();
loadWords();

server.on('error', e => {
  if (e.code === 'EADDRINUSE') {
    console.error(`\n端口 ${config.port} 已被占用。换一个端口：set PORT=8788 && node server/main.mjs\n`);
    process.exit(1);
  }
  throw e;
});

server.listen(config.port, config.host, () => {
  const bank = loadWords();
  const line = '─'.repeat(58);
  console.log(line);
  console.log('  普通话易错字批量跟读测评 · 后端');
  console.log(line);
  console.log(`  地址      http://${config.host}:${config.port}`);
  console.log(`  词库      ${bank.items.length} 词（${bank.source}）`);
  console.log(`  讯飞凭证  ${iseReady() ? '已配置' : '未配置（评测接口会返回 503）'}`);
  console.log(`  判定阈值  正确 ≥${config.thresholds.good} / 读错 <${config.thresholds.bad} / 介于为存疑`);
  console.log(line);
  // 换电脑用：把局域网地址直接打出来，不用再手动查 IP
  const lan = [];
  const ifs = os.networkInterfaces();
  for (const name of Object.keys(ifs)) {
    for (const it of ifs[name] || []) {
      if (it.family === 'IPv4' && !it.internal) lan.push(`http://${it.address}:${config.port}`);
    }
  }
  if (lan.length && (config.host === '0.0.0.0' || config.host === '::')) {
    console.log('  其他电脑/手机可访问：');
    for (const u of lan) console.log(`    ${u}`);
    console.log('  注意：非 HTTPS 的局域网地址会被浏览器禁止录音（只能看词）；');
    console.log('  真要练习请用线上分享链接（https://…）打开。');
    console.log(line);
  }
  if (!iseReady()) {
    console.log('  填写 config.local.json 的 ise 段后重启即可开始评测。');
    console.log(line);
  }
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    console.log('\n服务已停止');
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 800);
  });
}
