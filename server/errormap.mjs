/**
 * 错误类型归类：把讯飞音素级报错归到「平翘舌 / 前后鼻音 / n/l / 声调错误 / 轻声 / 儿化 / 其他」。
 *
 * 映射规则在 data/error-types.json，改完重启生效；该文件缺失或字段非法时用下面的内置默认。
 *
 * 一个必须说清楚的边界：讯飞 ISE 只返回「哪个标准音素读错了」（perr_msg），
 * 不返回实际读成了什么。所以这里的归类依据是“报错音素属于哪类问题”
 * （例如错在 zh/ch/sh 声母 → 平翘舌问题），不是断言用户读成了平舌音。
 */
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, ensureDirs } from './config.mjs';

export const ERR_TYPE_DEFAULTS = {
  平翘舌:   { initials: ['zh', 'ch', 'sh'] },
  前后鼻音: { finals: ['an', 'ang', 'en', 'eng', 'in', 'ing', 'uen', 'ueng'] },
  'n/l':    { initials: ['n', 'l'] },
  声调错误: { perr: [2, 3] },
  轻声:    { tones: [5] },
  儿化:    { erHua: true },
};

let cached = null;

/** 读取映射规则（data/error-types.json 覆盖默认；浅合并，缺的类别回退内置） */
export function loadErrorTypes() {
  if (cached) return cached;
  let rules = { ...ERR_TYPE_DEFAULTS };
  try {
    ensureDirs();
    const f = path.join(DATA_DIR, 'error-types.json');
    if (fs.existsSync(f)) {
      const custom = JSON.parse(fs.readFileSync(f, 'utf8'));
      for (const k of Object.keys(custom)) {
        if (custom[k] && typeof custom[k] === 'object') rules[k] = custom[k];
        else rules[k] = custom[k];
      }
    }
  } catch (e) {
    console.error('[errormap] data/error-types.json 解析失败，使用内置默认：', e.message);
  }
  cached = rules;
  return rules;
}

/* 测试与热更新用：清缓存 */
export function resetErrorTypes() {
  cached = null;
}

const isInitial = p => p.isYun === '0';
const isFinal = p => p.isYun === '1';
const perrOf = p => parseInt(p.perr, 10);

/** 收集本次报错且参与判定的音素（排除静音、占位） */
function errorPhones(parsed) {
  return (parsed.phones || []).filter(p => {
    if (!p.content || /^(sil|silv|fil)$/i.test(p.content)) return false;
    if (/^_/.test(p.content) && isInitial(p)) return false; // 零声母占位
    const e = perrOf(p);
    return !Number.isNaN(e) && e !== 0;
  });
}

/** 韵母内容命中前后鼻音表：全等，或以表中韵母结尾（如 ian 命中 an） */
function matchFinal(content, finals) {
  return finals.some(f => content === f || content.endsWith(f));
}

/**
 * 归类一次评测的错误类型。判定顺序：
 *  1. 词级：儿化（词尾“儿”）
 *  2. 音素级（按错误音素逐个尝试，第一个命中即返回）：
 *     - 声母/韵母错(perr 1/3)：平翘舌 → 前后鼻音 → n/l
 *     - 调型错(perr 2/3)：轻声（TONE5）→ 声调错误
 *  3. 兜底：其他
 *
 * @returns {string} 错误类型；没有任何报错音素时返回 null
 */
export function classifyErrType(parsed, word) {
  if (!parsed) return null;
  const rules = loadErrorTypes();

  // 1. 儿化（词级特征，最优先）
  if (word && word.w && /儿\s*$/.test(word.w) && rules['儿化'] && rules['儿化'].erHua) return '儿化';

  const errs = errorPhones(parsed);
  if (!errs.length) return null;

  const pingqiao = (rules['平翘舌'] && rules['平翘舌'].initials) || [];
  const bilabial = (rules['n/l'] && rules['n/l'].initials) || [];
  const nasal = (rules['前后鼻音'] && rules['前后鼻音'].finals) || [];

  for (const p of errs) {
    const e = perrOf(p);
    const c = p.content || '';
    if (e === 1 || e === 3) {
      // 声韵错：按报错音素的类别查表
      if (isInitial(p) && pingqiao.includes(c)) return '平翘舌';
      if (isFinal(p) && matchFinal(c, nasal)) return '前后鼻音';
      if (isInitial(p) && bilabial.includes(c)) return 'n/l';
      if (isFinal(p) && pingqiao.length && matchFinal(c, pingqiao)) return '平翘舌'; // 兼容自定义表把翘舌韵母也放进来
    }
    if (e === 2 || e === 3) {
      // 调型错：轻声更具体，先于“声调错误”
      const tones = (rules['轻声'] && rules['轻声'].tones) || [5];
      const toneNum = (p.monoTone || '').replace('TONE', '');
      if (toneNum && tones.includes(Number(toneNum))) return '轻声';
      if (rules['声调错误'] && (rules['声调错误'].perr || [2, 3]).includes(e)) return '声调错误';
    }
  }
  return '其他';
}

/** 从 parseResult 的 marks 里挑一句人话（错词清单脚注用） */
export function marksText(marks) {
  if (!marks) return '';
  const parts = [];
  if (marks.missed && marks.missed.length) parts.push(`漏读 ${marks.missed.join('、')}`);
  if (marks.extra && marks.extra.length) parts.push(`多读 ${marks.extra.join('、')}`);
  if (marks.replaced && marks.replaced.length) parts.push(`读成别的字 ${marks.replaced.join('、')}`);
  return parts.join('；');
}
