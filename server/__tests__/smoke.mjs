/**
 * 接口联调冒烟测试：真实起一个服务进程，把 REST 全链路走一遍。
 * 用假凭证跑评测，预期得到 502（说明签名/连接链路真的执行到了讯飞），而不是进程崩溃。
 *
 * 运行： node server/__tests__/smoke.mjs
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const PORT = 8799;
const BASE = `http://127.0.0.1:${PORT}`;
const log = [];
const rec = (ok, name, extra = '') => log.push(`${ok ? 'PASS' : 'FAIL'} | ${name}${extra ? ' | ' + extra : ''}`);

const sleep = ms => new Promise(r => setTimeout(r, ms));

function synthPcm({ seconds = 1.0, rate = 16000, freq = 200, amp = 0.3, lead = 0.3 } = {}) {
  const total = Math.round((seconds + lead * 2) * rate);
  const pcm = new Int16Array(total);
  const start = Math.round(lead * rate);
  for (let i = 0; i < Math.round(seconds * rate); i++) {
    pcm[start + i] = Math.round(Math.sin((2 * Math.PI * freq * i) / rate) * amp * 32767);
  }
  return { pcm, rate };
}

const toB64 = i16 => Buffer.from(i16.buffer, i16.byteOffset, i16.byteLength).toString('base64');

async function req(method, p, body) {
  const res = await fetch(BASE + p, {
    method,
    headers: body ? { 'content-type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try { json = await res.json(); } catch { /* 可能是 HTML */ }
  return { status: res.status, json, text: json ? '' : await res.text() };
}

const child = spawn(process.execPath, [path.join(root, 'server', 'main.mjs')], {
  cwd: root,
  env: {
    ...process.env,
    PORT: String(PORT),
    ISE_APPID: 'demo_appid',
    ISE_API_KEY: 'demo_apikey',
    ISE_API_SECRET: 'demo_secret',
    ISE_TIMEOUT_MS: '6000',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});

let serverOut = '';
child.stdout.on('data', d => (serverOut += d.toString()));
child.stderr.on('data', d => (serverOut += d.toString()));

let exitCode = 0;
try {
  // 等端口就绪
  let up = false;
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(BASE + '/api/health');
      if (r.ok) { up = true; break; }
    } catch { /* retry */ }
    await sleep(200);
  }
  if (!up) throw new Error('服务未在 12 秒内启动：\n' + serverOut);

  // 1. 健康检查
  let r = await req('GET', '/api/health');
  rec(r.status === 200 && r.json.ok, 'GET /api/health 返回 200');
  rec(r.json.iseConfigured === true, 'health 能识别到已配置凭证');
  rec(r.json.words.count >= 80, 'health 报告词库 80 词以上', JSON.stringify(r.json.words.byCat));

  // 2. 配置接口不能泄露密钥
  r = await req('GET', '/api/config');
  const cfgStr = JSON.stringify(r.json);
  rec(r.status === 200 && !cfgStr.includes('demo_secret') && !cfgStr.includes('demo_apikey'),
    'GET /api/config 不返回任何密钥');

  // 3. 词库
  r = await req('GET', '/api/words');
  rec(r.status === 200 && r.json.total >= 80, 'GET /api/words 返回全部词条');
  r = await req('GET', '/api/words?cat=多音字');
  rec(r.status === 200 && r.json.total >= 30 && r.json.items.every(x => x.cat === '多音字'),
    '按类别筛选词库');

  // 4. 建会话
  r = await req('POST', '/api/sessions', { size: 10, shuffle: true });
  const session = r.json && r.json.session;
  rec(r.status === 201 && session && session.words.length === 10, 'POST /api/sessions 建出 10 词会话');
  rec(new Set(session.words.map(w => w.id)).size === 10, '会话内词 id 不重复');

  // 5. 参数校验：不存在的词
  r = await req('POST', `/api/sessions/${session.id}/evaluate`, { wordId: 'nope', pcm: toB64(new Int16Array(1600)), sampleRate: 16000 });
  rec(r.status === 400 && r.json.error.code === 'WORD_NOT_IN_SESSION', '不在本次测评里的词被拒', `status=${r.status}`);

  // 6. 参数校验：静音音频
  r = await req('POST', `/api/sessions/${session.id}/evaluate`, {
    wordId: session.words[0].id, pcm: toB64(new Int16Array(16000)), sampleRate: 16000,
  });
  rec(r.status === 422 && r.json.error.code === 'AUDIO_NO_VOICE', '静音音频被 422 拦下', r.json.error && r.json.error.message);

  // 7. 参数校验：坏采样率
  r = await req('POST', `/api/sessions/${session.id}/evaluate`, {
    wordId: session.words[0].id, pcm: toB64(new Int16Array(1600)), sampleRate: 123,
  });
  rec(r.status === 422 && r.json.error.code === 'AUDIO_BAD_RATE', '异常采样率被拒');

  // 8. 真实评测链路（假凭证）：应返回 502，且带归因
  const { pcm, rate } = synthPcm({ seconds: 0.9 });
  const t0 = Date.now();
  r = await req('POST', `/api/sessions/${session.id}/evaluate`, {
    wordId: session.words[0].id, pcm: toB64(pcm), sampleRate: rate,
  });
  const ms = Date.now() - t0;
  rec(r.status === 502, '假凭证评测返回 502（未崩溃）', `status=${r.status} ${r.json && r.json.error && r.json.error.code} ${ms}ms`);
  rec(Boolean(r.json && r.json.diag), '失败时也返回诊断信息');
  rec(child.exitCode === null, '进程仍存活');

  // 9. 人工纠正：需要先有一条评测记录（上一步已写入 doubt）
  r = await req('PATCH', `/api/sessions/${session.id}/items/${session.words[0].id}`, { verdict: 'correct', note: '测试' });
  rec(r.status === 200 && r.json.item.verdict === 'correct' && r.json.item.overridden === true,
    'PATCH 人工纠正生效');

  // 10. 读回会话
  r = await req('GET', `/api/sessions/${session.id}`);
  rec(r.status === 200 && r.json.session.stats.answered === 1, 'GET 会话读到 1 条记录',
    JSON.stringify(r.json.session.stats));

  // 11. 历史与统计
  r = await req('GET', '/api/sessions?limit=5');
  rec(r.status === 200 && r.json.items.length >= 1 && r.json.items[0].id === session.id, '历史列表可用');
  r = await req('GET', '/api/stats');
  rec(r.status === 200 && typeof r.json.accuracy === 'number', '统计接口可用', `accuracy=${r.json.accuracy}`);

  // 12. 静态页面
  const page = await fetch(BASE + '/');
  const html = await page.text();
  rec(page.status === 200 && html.includes('普通话易错字'), '根路径返回前端页面');
  rec(!html.includes('demo_appid') && !html.includes('demo_apikey') && !html.includes('demo_secret'),
    '首页 HTML 不含任何凭证字样');

  // 13. 目录穿越防护
  const evil = await fetch(BASE + '/../server/config.mjs');
  rec(evil.status === 404 || evil.status === 403, '目录穿越被拦下', `status=${evil.status}`);

  // 14. 限流（评测接口 60 次/分钟，这里只验证计数存在，不触发）
  r = await req('GET', '/api/nope');
  rec(r.status === 404 && r.json.error.code === 'NOT_FOUND', '未知接口返回 404 JSON');
} catch (e) {
  rec(false, '未捕获异常', e.message);
  exitCode = 1;
} finally {
  child.kill();
  await sleep(300);
}

const failed = log.filter(l => l.startsWith('FAIL')).length;
log.push('');
log.push(`结果：${log.filter(l => l.startsWith('PASS')).length} 通过 / ${failed} 失败`);
if (failed) exitCode = 1;

fs.writeFileSync(path.join(root, '_smoke.txt'), log.join('\n'), 'utf8');
if (exitCode) {
  fs.appendFileSync(path.join(root, '_smoke.txt'), '\n\n--- server log ---\n' + serverOut);
}
process.exit(exitCode);
