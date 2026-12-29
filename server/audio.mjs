/**
 * 音频处理：把浏览器传来的 Int16 PCM 规整成评测可用的格式，并计算质量指标。
 *
 * 为什么放在服务端：
 *  1. 采样率错配是最致命的隐性 bug（48k 当 16k 用 → 语速慢 3 倍、音高降八度，评测必然全错）。
 *     放在服务端统一校验，前端换设备/浏览器也不会跑偏。
 *  2. 诊断指标要可信、可复现，不能由客户端自报。
 */

const TARGET_RATE = 16000;
const FRAME = 320;          // 20ms @16k
const PAD_SAMPLES = 4800;   // 前后各 300ms 静音（短词必需，否则分数会退化）

const toDb = v => (v > 0 ? 20 * Math.log10(v) : -120);

export class AudioError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
    this.status = 422;
  }
}

/** base64 → Int16Array（小端，单声道） */
export function decodePcm(b64, maxBytes) {
  if (typeof b64 !== 'string' || !b64) throw new AudioError('AUDIO_EMPTY', '缺少音频数据');
  const buf = Buffer.from(b64, 'base64');
  if (!buf.length) throw new AudioError('AUDIO_EMPTY', '音频数据为空');
  if (buf.length > maxBytes) throw new AudioError('AUDIO_TOO_LARGE', `音频过大（${buf.length} 字节）`);
  if (buf.length % 2) throw new AudioError('AUDIO_BAD_FORMAT', '音频字节数应为偶数（16bit 采样）');
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  return new Int16Array(ab);
}

/** Int16 → Float32（-1..1） */
function toFloat(i16) {
  const out = new Float32Array(i16.length);
  for (let i = 0; i < i16.length; i++) out[i] = i16[i] / 32768;
  return out;
}

/** 线性插值重采样；降采样时先做窗口平均，避免混叠 */
function resample(f32, from, to) {
  if (!f32.length || from === to) return f32;
  const ratio = from / to;
  const n = Math.max(1, Math.floor(f32.length / ratio));
  const out = new Float32Array(n);
  if (ratio > 1) {
    const win = Math.floor(ratio);
    for (let i = 0; i < n; i++) {
      let s = 0;
      const base = i * ratio;
      const a = Math.floor(base);
      for (let k = 0; k < win; k++) s += f32[Math.min(a + k, f32.length - 1)] || 0;
      out[i] = s / win;
    }
    return out;
  }
  for (let i = 0; i < n; i++) {
    const pos = i * ratio;
    const i0 = Math.floor(pos);
    const i1 = Math.min(i0 + 1, f32.length - 1);
    out[i] = f32[i0] + (f32[i1] - f32[i0]) * (pos - i0);
  }
  return out;
}

/**
 * 主入口：规整音频 + 产出诊断
 * @returns {{pcm: Int16Array, diag: object, durationSec: number}}
 */
export function prepareAudio(input, sampleRate, opts = {}) {
  const rate = Number(sampleRate) || TARGET_RATE;
  if (rate < 8000 || rate > 96000) {
    throw new AudioError('AUDIO_BAD_RATE', `采样率异常：${rate}`);
  }

  const f32 = input instanceof Float32Array ? input : toFloat(input);
  if (!f32.length) throw new AudioError('AUDIO_EMPTY', '音频数据为空');

  const at16k = resample(f32, rate, TARGET_RATE);
  const total = at16k.length;

  let peak = 0;
  let clipped = 0;
  for (let i = 0; i < total; i++) {
    const a = Math.abs(at16k[i]);
    if (a > peak) peak = a;
    if (a >= 0.985) clipped++;
  }

  // 20ms 一帧算 RMS，用最低 10% 分位估噪声底
  const frames = Math.floor(total / FRAME);
  const rms = new Float32Array(Math.max(frames, 1));
  for (let f = 0; f < frames; f++) {
    let s = 0;
    for (let k = 0; k < FRAME; k++) {
      const v = at16k[f * FRAME + k];
      s += v * v;
    }
    rms[f] = Math.sqrt(s / FRAME);
  }
  const sorted = Array.from(rms).sort((a, b) => a - b);
  const nLow = Math.max(1, Math.floor(sorted.length * 0.1));
  const rawNoise = sorted.slice(0, nLow).reduce((a, b) => a + b, 0) / nLow;

  // 录音里若没有真实停顿（整段都在说话），最低 10% 分位依然是语音，
  // 这时不能拿它估噪声底，否则信噪比会假性偏低、阈值会抬到峰值之上。
  const noiseReliable = peak > 0 && rawNoise <= peak * 0.3;
  const noise = noiseReliable ? rawNoise : peak * 0.3;
  const snrDb = () =>
    noiseReliable && noise > 0 ? Math.min(99, +toDb(peak / noise).toFixed(1)) : null;
  const noiseDb = () => (noiseReliable ? +toDb(noise).toFixed(1) : null);

  // 端点检测：阈值取 峰值 12% / 噪声 3.2 倍 / 绝对下限 三者最大，
  // 再夹到峰值的 60% 以内，保证“一直在说话”的录音也能检出有效语音。
  let thr = Math.max(peak * 0.12, noise * 3.2, 0.004);
  // 只有确实存在声音时才夹逼，否则全静音会把阈值夹成 0，反而“处处是语音”。
  if (peak > 0.002) thr = Math.min(thr, peak * 0.6);
  let first = -1;
  let last = -1;
  for (let f = 0; f < frames; f++) {
    if (rms[f] >= thr) {
      if (first < 0) first = f;
      last = f;
    }
  }
  if (first < 0) {
    // 整段都在阈值以下 = 没有有效语音。不能走后面的“兜底取全长”，否则静音会被当成 1 秒语音送评。
    const err = new AudioError('AUDIO_NO_VOICE', '没有检测到有效语音，请靠近麦克风重读');
    err.diag = {
      nativeRate: rate,
      recSec: +(total / TARGET_RATE).toFixed(2),
      voiceSec: 0,
      silencePct: 100,
      peakDb: +toDb(peak).toFixed(1),
      snrDb: snrDb(),
      clippedPct: total ? +((clipped / total) * 100).toFixed(2) : 0,
      samples: total,
    };
    throw err;
  }

  const padFrames = 8; // 各留 160ms 上下文
  const s0 = Math.max(0, first - padFrames);
  const s1 = Math.min(frames, last + 1 + padFrames);
  const startSample = s0 * FRAME;
  const endSample = Math.min(total, s1 * FRAME);

  const keep = Math.max(0, endSample - startSample);
  if (keep < 800) {
    const voiceSec = (Math.max(0, last - first + 1) * FRAME) / TARGET_RATE;
    const err = new AudioError('AUDIO_TOO_SHORT', `有效语音仅 ${(keep / TARGET_RATE).toFixed(2)} 秒，请重读`);
    err.diag = {
      nativeRate: rate,
      recSec: +(total / TARGET_RATE).toFixed(2),
      voiceSec: +voiceSec.toFixed(2),
      silencePct: 100,
      peakDb: +toDb(peak).toFixed(1),
      snrDb: snrDb(),
      clippedPct: total ? +((clipped / total) * 100).toFixed(2) : 0,
      samples: total,
    };
    throw err;
  }

  // 裁掉首尾静音后，前后各补 300ms 静音
  const pcm = new Int16Array(keep + PAD_SAMPLES * 2);
  let off = PAD_SAMPLES;
  for (let i = startSample; i < endSample; i++) {
    const s = Math.max(-1, Math.min(1, at16k[i]));
    pcm[off++] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }

  const voiceSec = (Math.max(0, last - first + 1) * FRAME) / TARGET_RATE;
  const recSec = total / TARGET_RATE;
  const diag = {
    nativeRate: rate,
    recSec: +recSec.toFixed(2),
    voiceSec: +voiceSec.toFixed(2),
    leadSec: +(startSample / TARGET_RATE).toFixed(2),
    tailSec: +((total - endSample) / TARGET_RATE).toFixed(2),
    silencePct: recSec ? Math.max(0, Math.round((1 - voiceSec / recSec) * 100)) : 100,
    peak: +peak.toFixed(4),
    peakDb: +toDb(peak).toFixed(1),
    noiseDb: noiseDb(),
    snrDb: snrDb(),
    clippedPct: total ? +((clipped / total) * 100).toFixed(2) : 0,
    sentSec: +((keep + PAD_SAMPLES * 2) / TARGET_RATE).toFixed(2),
    samples: total,
  };

  if (opts.minVoiceSec && voiceSec < opts.minVoiceSec) {
    const err = new AudioError('AUDIO_TOO_SHORT', `有效语音过短（${diag.voiceSec} 秒）`);
    err.diag = diag;
    throw err;
  }

  return { pcm, diag, durationSec: diag.sentSec };
}

/** 由录音自身指标判断“这段音频能不能用来判分” */
export function audioIssues(d) {
  if (!d) return [];
  const out = [];
  if (d.peakDb < -35) out.push(`音量太小（峰值 ${d.peakDb} dBFS），离麦克风太远`);
  // snrDb 为 null 表示录音里没有停顿、无法估计噪声底，此时不报噪声问题
  if (d.snrDb !== null && d.snrDb !== undefined && d.snrDb < 12) {
    out.push(`环境噪音偏大（估信噪比 ${d.snrDb} dB）`);
  }
  if (d.clippedPct > 0.5) out.push(`有爆音（${d.clippedPct}% 采样点削顶），离麦太近`);
  if (d.voiceSec < 0.3) out.push(`有效语音只有 ${d.voiceSec} 秒，太短`);
  if (d.silencePct > 85) out.push(`录音里 ${d.silencePct}% 是静音`);
  return out;
}

/** Int16 PCM → 最小 WAV（16bit 单声道），仅用于留存排查，不参与评测 */
export function toWav(pcm, sampleRate = TARGET_RATE) {
  const dataBytes = pcm.length * 2;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);          // PCM
  buf.writeUInt16LE(1, 22);          // 单声道
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataBytes, 40);
  Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength).copy(buf, 44);
  return buf;
}

export const AUDIO_TARGET_RATE = TARGET_RATE;
