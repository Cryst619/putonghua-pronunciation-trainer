/**
 * 讯飞「语音评测（流式版）」客户端。
 *
 * 协议要点（2026-10 实测跑通版本）：
 *  - 鉴权走 URL query：authorization = base64(api_key="..", algorithm="hmac-sha256", headers="host date request-line", signature="..")
 *  - 第一帧 cmd="ssb"：只带 common/business/data.status=0，文本在 business.text
 *  - 后续帧 cmd="auw"：aus 1=首帧 2=中间 4=末帧，音频在 data.data（base64），状态 2 表示结束
 *  - 返回 data.data 可能是 XML 原文，也可能是 base64 的 XML
 */
import crypto from 'node:crypto';
import { config } from './config.mjs';

/*
 * 代理绕行：Node 内置 WebSocket 会读取 HTTPS_PROXY，而多数代理不支持 CONNECT 到
 * wss 长连接，握手会被拦成「非 101」，表面看是「WebSocket 连接失败」，极难归因。
 * 这里把评测域名写进 NO_PROXY，让长连接直连；其余流量仍走用户原本的代理。
 */
const ISE_HOST = new URL(config.ise.url).hostname;
{
  const list = (process.env.NO_PROXY || process.env.no_proxy || '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
  if (!list.includes(ISE_HOST)) {
    list.push(ISE_HOST);
    process.env.NO_PROXY = list.join(',');
    process.env.no_proxy = process.env.NO_PROXY;
  }
}

export class IseError extends Error {
  constructor(code, message, extra = {}) {
    super(message);
    this.code = code;
    this.extra = extra;
    this.status = 502;
  }
}

/** 生成带鉴权参数的 WebSocket URL（纯函数，便于单测） */
export function buildWsUrl({ apiKey, apiSecret, url }, dateStr) {
  const u = new URL(url);
  const host = u.host;
  const path = u.pathname;
  const date = dateStr || new Date().toUTCString();
  const origin = `host: ${host}\ndate: ${date}\nGET ${path} HTTP/1.1`;
  const signature = crypto.createHmac('sha256', apiSecret).update(origin).digest('base64');
  const authOrigin =
    `api_key="${apiKey}", algorithm="hmac-sha256", ` +
    `headers="host date request-line", signature="${signature}"`;
  const auth = Buffer.from(authOrigin, 'utf8').toString('base64');
  return `${u.origin}${path}?authorization=${encodeURIComponent(auth)}&date=${encodeURIComponent(
    date
  )}&host=${encodeURIComponent(host)}`;
}

/** 拼音转带调数字（fēn wéi → fen1|wei2），用于拼音标注试卷 */
const TONE_MAP = {
  ā: 'a1', á: 'a2', ǎ: 'a3', à: 'a4',
  ō: 'o1', ó: 'o2', ǒ: 'o3', ò: 'o4',
  ē: 'e1', é: 'e2', ě: 'e3', è: 'e4',
  ī: 'i1', í: 'i2', ǐ: 'i3', ì: 'i4',
  ū: 'u1', ú: 'u2', ǔ: 'u3', ù: 'u4',
  ǖ: 'v1', ǘ: 'v2', ǚ: 'v3', ǜ: 'v4',
  ń: 'n2', ň: 'n3', ǹ: 'n4', ḿ: 'm2',
};

export function pyToNumber(py) {
  return String(py || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map(syl => {
      let tone = 5;
      let out = '';
      for (const ch of syl) {
        const mapped = TONE_MAP[ch];
        if (mapped) {
          out += mapped.slice(0, -1);
          tone = Number(mapped.slice(-1));
        } else if (ch === 'ü') {
          out += 'v';
        } else if (/[a-zA-Z]/.test(ch)) {
          out += ch;
        }
      }
      return out + tone;
    })
    .join('|');
}

/** 构造评测文本。多音字带拼音标注，避免引擎按常用读音定音 */
export function buildPaperText(word, annotated) {
  if (!annotated) return '\uFEFF' + word.w;
  return '\uFEFF<customizer:interphonic>\n' + word.w + '\n' + pyToNumber(word.p);
}

function decodeChunk(raw) {
  if (typeof raw !== 'string' || !raw) return '';
  if (raw.includes('<')) return raw;
  try {
    const t = Buffer.from(raw, 'base64').toString('utf8');
    if (t.includes('<')) return t;
  } catch { /* ignore */ }
  return '';
}

/**
 * 单次评测。返回结构化结果，不抛网络异常（除了配置缺失）。
 * @param {{word: {w:string,p:string,cat:string}, pcm: Int16Array, annotated?: boolean}} args
 * @returns {Promise<{ok:boolean, code:any, message:string, xml:string, elapsedMs:number, frames:number}>}
 */
export function evaluateOnce({ word, pcm, annotated = false, timeoutMs }) {
  const { appid, apiKey, apiSecret, url } = config.ise;
  if (!appid || !apiKey || !apiSecret) {
    throw new IseError('ISE_NOT_CONFIGURED', '服务端未配置讯飞凭证（ISE_APPID / ISE_API_KEY / ISE_API_SECRET）');
  }
  if (typeof WebSocket === 'undefined') {
    throw new IseError('RUNTIME_NO_WS', '当前 Node 版本不支持内置 WebSocket，请使用 Node 22+');
  }

  const started = Date.now();
  return new Promise(resolve => {
    let ws;
    let settled = false;
    let xml = '';
    let errSeen = null;
    let frames = 0;

    const timer = setTimeout(() => done(false, 'TIMEOUT', '评测超时（未在限定时间内拿到结果）'), timeoutMs || config.ise.timeoutMs);

    function done(ok, code, message) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        if (ws) ws.close();
      } catch { /* ignore */ }
      resolve({ ok, code, message, xml, elapsedMs: Date.now() - started, frames });
    }

    let wsUrl;
    try {
      wsUrl = buildWsUrl({ apiKey, apiSecret, url });
      ws = new WebSocket(wsUrl);
    } catch (e) {
      done(false, 'WS_CREATE_FAILED', `连接创建失败：${e.message}`);
      return;
    }

    ws.onopen = async () => {
      const first = {
        common: { app_id: appid },
        business: {
          cmd: 'ssb',
          sub: 'ise',
          ent: 'cn_vip',
          category: 'read_word',
          text: buildPaperText(word, annotated),
          tte: 'utf-8',
          ttp_skip: true,
          aue: 'raw',
          auf: 'audio/L16;rate=16000',
          rstcd: 'utf8',
          rst: 'entirety',
          ise_unite: '1',
          extra_ability: 'syll_phone_err_msg',
          plev: '0',
          group: 'adult',
        },
        data: { status: 0 },
      };
      ws.send(JSON.stringify(first));
      await new Promise(r => setTimeout(r, 60));

      const frameSize = 640; // 40ms @16k
      const pcmBuf = Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength);
      const total = Math.ceil(pcm.length / frameSize);
      for (let k = 0; k < total; k++) {
        if (settled || ws.readyState !== 1) break;
        const s = k * frameSize;
        const e = Math.min((k + 1) * frameSize, pcm.length);
        const last = k === total - 1;
        ws.send(
          JSON.stringify({
            business: { cmd: 'auw', aus: last ? 4 : k === 0 ? 1 : 2 },
            data: {
              status: last ? 2 : 1,
              data: pcmBuf.subarray(s * 2, e * 2).toString('base64'),
            },
          })
        );
        if (!last) await new Promise(r => setTimeout(r, 20));
      }
    };

    ws.onmessage = ev => {
      frames++;
      let d;
      try {
        d = JSON.parse(typeof ev.data === 'string' ? ev.data : String(ev.data));
      } catch {
        return;
      }
      if (d.code !== undefined && d.code !== 0) {
        errSeen = d;
        return;
      }
      const chunk = decodeChunk(d.data && d.data.data);
      if (chunk) xml = chunk;
      if (d.data && d.data.status === 2) {
        done(Boolean(xml), xml ? 0 : 'EMPTY_RESULT', xml ? 'ok' : '评测结束但没有返回内容');
      }
    };

    ws.onerror = () => {
      if (errSeen) return;
      done(false, 'WS_ERROR', 'WebSocket 连接失败，检查服务器网络或代理设置');
    };

    ws.onclose = () => {
      if (settled) return;
      if (errSeen) {
        done(false, errSeen.code, errSeen.message || errSeen.msg || '接口返回错误');
      } else if (xml) {
        done(true, 0, 'ok');
      } else {
        done(false, 'CLOSED_NO_RESULT', '连接已关闭，未收到评测结果');
      }
    };
  });
}

/**
 * 带多音字回退的评测入口。
 * 拼音标注试卷受“标注字数不超过全文三分之一”限制，短词很可能被拒（48195/10163），
 * 此时自动退回纯文本再评一次，保证流程不中断。
 */
export async function evaluateWord({ word, pcm, annotate }) {
  const wantAnnotated = Boolean(annotate) && word.cat === '多音字';
  let res = await evaluateOnce({ word, pcm, annotated: wantAnnotated });

  if (wantAnnotated && !res.ok && (Number(res.code) === 48195 || Number(res.code) === 10163)) {
    const fallback = await evaluateOnce({ word, pcm, annotated: false });
    return { ...fallback, annotated: false, fellBackFrom: res.code };
  }
  return { ...res, annotated: wantAnnotated };
}
