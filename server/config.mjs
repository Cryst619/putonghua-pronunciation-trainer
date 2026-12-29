/**
 * 配置读取：优先环境变量，其次 config.local.json（不进版本库）。
 * 原则：密钥只在服务端存在，任何接口都不返回 apiKey / apiSecret。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

export const ROOT = path.resolve(here, '..');
export const PUBLIC_DIR = path.join(ROOT, 'public');
export const DATA_DIR = path.join(ROOT, 'data');
export const SESSION_DIR = path.join(DATA_DIR, 'sessions');

const CONFIG_FILE = path.join(ROOT, 'config.local.json');

function readLocal() {
  if (!fs.existsSync(CONFIG_FILE)) return {};
  try {
    return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8').replace(/^\uFEFF/, ''));
  } catch (e) {
    console.warn('[config] config.local.json 解析失败，已忽略：' + e.message);
    return {};
  }
}

const local = readLocal();
const ise = local.ise || {};
const th = local.thresholds || {};
const lim = local.limits || {};

export const config = {
  host: process.env.HOST || local.host || '0.0.0.0',
  port: Number(process.env.PORT || local.port || 8787),
  version: '1.4.0',

  ise: {
    appid: process.env.ISE_APPID || ise.appid || '',
    apiKey: process.env.ISE_API_KEY || ise.apiKey || '',
    apiSecret: process.env.ISE_API_SECRET || ise.apiSecret || '',
    // 语音评测（流式版）。控制台里的 cn-east-1.ws-api.xf-yun.com 是「声纹评测」，不是这个。
    url: process.env.ISE_WS_URL || ise.url || 'wss://ise-api.xfyun.cn/v2/open-ise',
    timeoutMs: Number(process.env.ISE_TIMEOUT_MS || ise.timeoutMs || 15000),
  },

  // 判定阈值：good = 判“正确”的分数下限，bad = 判“读错”的分数上限，中间为存疑
  thresholds: {
    good: Number(th.good ?? 80),
    bad: Number(th.bad ?? 60),
    polyGood: Number(th.polyGood ?? 65),   // 多音字：声韵报错时，高于此分判存疑而非读错
    segTolerance: Number(th.segTolerance ?? 85), // 普通词：分数高于此值时音素报错视为对齐抖动
  },

  limits: {
    maxAudioBytes: Number(lim.maxAudioBytes ?? 2 * 1024 * 1024),
    minVoiceSec: Number(lim.minVoiceSec ?? 0.1),
    evaluatePerMin: Number(lim.evaluatePerMin ?? 60),
    bodyBytes: 8 * 1024 * 1024,
  },

  // 多音字是否尝试“拼音标注试卷”。接口拒绝时自动回退纯文本。
  annotatePoly: local.annotatePoly !== false,
  keepAudio: local.keepAudio === true,   // 默认不落盘音频
};

export function iseReady() {
  return Boolean(config.ise.appid && config.ise.apiKey && config.ise.apiSecret);
}

export function ensureDirs() {
  for (const d of [DATA_DIR, SESSION_DIR]) {
    if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
  }
}
