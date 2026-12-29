/**
 * 音频与词库单元测试。
 * 运行： node --test server/__tests__/
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareAudio, decodePcm, audioIssues, toWav, AudioError } from '../audio.mjs';
import { pickWords, loadWords, categories } from '../words.mjs';
import { buildWsUrl, pyToNumber, buildPaperText } from '../ise.mjs';

/** 生成一段 48k 正弦波 + 前后静音，模拟真实录音 */
function synth({ seconds = 1.0, rate = 48000, freq = 220, amp = 0.3, lead = 0.4, tail = 0.4 } = {}) {
  const total = Math.round((seconds + lead + tail) * rate);
  const pcm = new Int16Array(total);
  const start = Math.round(lead * rate);
  const end = start + Math.round(seconds * rate);
  for (let i = start; i < end; i++) {
    const v = Math.sin((2 * Math.PI * freq * (i - start)) / rate) * amp;
    pcm[i] = Math.round(v * 32767);
  }
  return { pcm, rate, total };
}

test('48k 录音被重采样到 16k，并按 300ms 补静音', () => {
  const { pcm, rate } = synth({ seconds: 1.0, rate: 48000 });
  const out = prepareAudio(pcm, rate);
  assert.equal(out.diag.nativeRate, 48000);
  // 1.0s 语音 + 端点各留 160ms + 前后各补 300ms ≈ 1.92s
  assert.ok(Math.abs(out.diag.sentSec - 1.92) < 0.12, '发送时长应约 1.92 秒，实际 ' + out.diag.sentSec);
  assert.ok(out.diag.voiceSec > 0.85 && out.diag.voiceSec < 1.2, '有效语音约 1 秒，实际 ' + out.diag.voiceSec);
  assert.ok(out.pcm.length > 16000, 'PCM 长度异常');
});

test('16k 输入不做重采样，端点检测能裁掉首尾静音', () => {
  const { pcm } = synth({ seconds: 0.8, rate: 16000, lead: 0.6, tail: 0.6 });
  const out = prepareAudio(pcm, 16000);
  assert.equal(out.diag.nativeRate, 16000);
  assert.ok(out.diag.leadSec > 0.3, '应识别出前导静音，实际 ' + out.diag.leadSec);
  assert.ok(out.diag.silencePct > 40);
});

test('全静音录音应报错而不是送去评测', () => {
  const pcm = new Int16Array(16000);
  assert.throws(
    () => prepareAudio(pcm, 16000),
    e => e instanceof AudioError && e.code === 'AUDIO_NO_VOICE'
  );
});

test('极短语音（0.05 秒）被 minVoiceSec 拦下', () => {
  const rate = 16000;
  const pcm = new Int16Array(Math.round(0.05 * rate) + 3200);
  const start = 1600;
  for (let i = 0; i < 800; i++) pcm[start + i] = Math.round(Math.sin(i / 3) * 12000);
  assert.throws(
    () => prepareAudio(pcm, rate, { minVoiceSec: 0.1 }),
    e => e instanceof AudioError && e.code === 'AUDIO_TOO_SHORT'
  );
});

test('削顶能被检测出来', () => {
  const n = 16000;
  const pcm = new Int16Array(n);
  for (let i = 0; i < n; i++) pcm[i] = i % 2 ? 32767 : -32768;
  const out = prepareAudio(pcm, 16000);
  assert.ok(out.diag.clippedPct > 90, '应报大量削顶，实际 ' + out.diag.clippedPct);
  assert.ok(audioIssues(out.diag).some(x => x.includes('爆音')));
});

test('音量过小会被 audioIssues 点名', () => {
  const { pcm } = synth({ seconds: 1.0, rate: 16000, amp: 0.005 });
  const out = prepareAudio(pcm, 16000);
  assert.ok(audioIssues(out.diag).some(x => x.includes('音量太小')));
});

test('base64 解码：长度校验与奇数字节拒绝', () => {
  const i16 = new Int16Array([1, -2, 300, -400]);
  const b64 = Buffer.from(i16.buffer).toString('base64');
  const back = decodePcm(b64, 1024);
  assert.deepEqual(Array.from(back), [1, -2, 300, -400]);
  assert.throws(() => decodePcm('', 1024), /缺少音频数据/);
  assert.throws(() => decodePcm(Buffer.from([1, 2, 3]).toString('base64'), 1024), /偶数/);
});

test('WAV 头结构正确，可被播放器识别', () => {
  const wav = toWav(new Int16Array(160), 16000);
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
  assert.equal(wav.toString('ascii', 8, 12), 'WAVE');
  assert.equal(wav.readUInt32LE(24), 16000);
  assert.equal(wav.readUInt16LE(22), 1);
  assert.equal(wav.length, 44 + 320);
});

test('拼音转带调数字：ü→v、轻声→5', () => {
  assert.equal(pyToNumber('fēn wéi'), 'fen1|wei2');
  assert.equal(pyToNumber('zhī ma hù'), 'zhi1|ma5|hu4');
  assert.equal(pyToNumber('nǚ ér'), 'nv3|er2');
  assert.equal(pyToNumber('jué sè'), 'jue2|se4');
});

test('多音字才走拼音标注试卷，普通词保持纯文本', () => {
  assert.equal(buildPaperText({ w: '氛围', p: 'fēn wéi' }, false).replace('\uFEFF', ''), '氛围');
  const paper = buildPaperText({ w: '角色', p: 'jué sè' }, true);
  assert.ok(paper.includes('<customizer:interphonic>'));
  assert.ok(paper.includes('jue2|se4'));
});

test('签名 URL 含三个必需参数，且 signature 随日期变化', () => {
  const url = buildWsUrl(
    { apiKey: 'k', apiSecret: 's', url: 'wss://ise-api.xfyun.cn/v2/open-ise' },
    'Sun, 22 Nov 2026 06:00:00 GMT'
  );
  const u = new URL(url);
  assert.equal(u.protocol, 'wss:');
  assert.equal(u.host, 'ise-api.xfyun.cn');
  assert.equal(u.pathname, '/v2/open-ise');
  for (const k of ['authorization', 'date', 'host']) assert.ok(u.searchParams.get(k), k + ' 缺失');
  const auth = Buffer.from(u.searchParams.get('authorization'), 'base64').toString('utf8');
  assert.ok(auth.includes('api_key="k"'));
  assert.ok(auth.includes('hmac-sha256'));

  const url2 = buildWsUrl(
    { apiKey: 'k', apiSecret: 's', url: 'wss://ise-api.xfyun.cn/v2/open-ise' },
    'Mon, 23 Nov 2026 06:00:00 GMT'
  );
  assert.notEqual(url, url2);
});

test('词库：足够多元、三类齐全、id 唯一', () => {
  const bank = loadWords();
  assert.ok(bank.items.length >= 80, `词库应有 80 词以上，当前 ${bank.items.length}`);
  assert.deepEqual(categories().sort(), ['声母韵母', '多音字', '声调'].sort());
  const ids = new Set(bank.items.map(x => x.id));
  assert.equal(ids.size, bank.items.length);
  // 同类内不允许重复词（抽词随机才有效）
  const seen = new Set();
  for (const w of bank.items) {
    const key = w.cat + '|' + w.w;
    assert.ok(!seen.has(key), '词库有重复词：' + w.w);
    seen.add(key);
    assert.ok(w.w && w.p && w.wrong && w.tip, w.w + ' 字段不全');
  }
});

test('抽词：不重复，且按类别轮转', () => {
  const picked = pickWords({ size: 30 });
  assert.equal(picked.length, 30);
  assert.equal(new Set(picked.map(x => x.id)).size, 30);

  const onlyTone = pickWords({ size: 5, cats: ['声调'] });
  assert.equal(onlyTone.length, 5);
  assert.ok(onlyTone.every(x => x.cat === '声调'));
});
