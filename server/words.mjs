/**
 * 词库。默认每组 30 词按三类轮转抽词，可用 data/words.json 覆盖。
 *
 * 来源：普通话水平测试《实施纲要》普通话词语表 + 测试平台/语委整理的高频易错词。
 * 入库约束：读音必须对照《现代汉语词典》第 7 版与《普通话异读词审音表》逐条核对，
 * 不接受网上流传清单（常见 OCR 错字与过时读音，例如把“说服”标成 shuì fú——
 * 现汉 7 版已改读 shuō fú，仅“游说”保留 shuì）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './config.mjs';

const BUILT_IN = [
  /* ---------- 声母韵母（平翘舌 / n-l / f-h / 前后鼻音 / 易错声母韵母） ---------- */
  { cat: '声母韵母', w: '氛围', p: 'fēn wéi', wrong: 'fèn wéi', tip: '“氛”读 fēn，一声，不读 fèn' },
  { cat: '声母韵母', w: '逮捕', p: 'dài bǔ', wrong: 'dǎi bǔ', tip: '“逮”此处读 dài，不读 dǎi' },
  { cat: '声母韵母', w: '包庇', p: 'bāo bì', wrong: 'bāo pì', tip: '“庇”读 bì，不读 pì' },
  { cat: '声母韵母', w: '哺育', p: 'bǔ yù', wrong: 'pǔ yù', tip: '“哺”读 bǔ，不读 pǔ' },
  { cat: '声母韵母', w: '畸形', p: 'jī xíng', wrong: 'qí xíng', tip: '“畸”读 jī，不读 qí' },
  { cat: '声母韵母', w: '发酵', p: 'fā jiào', wrong: 'fā xiào', tip: '“酵”读 jiào，不读 xiào' },
  { cat: '声母韵母', w: '干涸', p: 'gān hé', wrong: 'gān gù', tip: '“涸”读 hé，不读 gù' },
  { cat: '声母韵母', w: '桎梏', p: 'zhì gù', wrong: 'zhì kù', tip: '“梏”读 gù，不读 kù' },
  { cat: '声母韵母', w: '秘鲁', p: 'bì lǔ', wrong: 'mì lǔ', tip: '国名“秘鲁”的“秘”读 bì' },
  { cat: '声母韵母', w: '针灸', p: 'zhēn jiǔ', wrong: 'zhēn jiū', tip: '“灸”读 jiǔ，三声' },
  { cat: '声母韵母', w: '粗糙', p: 'cū cāo', wrong: 'cū zāo', tip: '“糙”读 cāo，不读 zào' },
  { cat: '声母韵母', w: '嫉妒', p: 'jí dù', wrong: 'jì dù', tip: '“嫉”统读 jí，二声' },
  { cat: '声母韵母', w: '驰骋', p: 'chí chěng', wrong: 'chí chéng', tip: '“骋”读 chěng，三声' },
  { cat: '声母韵母', w: '惩罚', p: 'chéng fá', wrong: 'chěng fá', tip: '“惩”读 chéng，不读 chěng' },
  { cat: '声母韵母', w: '塑料', p: 'sù liào', wrong: 'shuò liào', tip: '“塑”读 sù，不读 shuò' },
  { cat: '声母韵母', w: '束缚', p: 'shù fù', wrong: 'shù fó', tip: '“缚”读 fù，不读 fó' },
  { cat: '声母韵母', w: '龋齿', p: 'qǔ chǐ', wrong: 'yǔ chǐ', tip: '“龋”读 qǔ，不读 yǔ' },
  { cat: '声母韵母', w: '造诣', p: 'zào yì', wrong: 'zào zhǐ', tip: '“诣”读 yì，不读 zhǐ' },
  { cat: '声母韵母', w: '妊娠', p: 'rèn shēn', wrong: 'rèn chén', tip: '“娠”读 shēn，不读 chén' },
  { cat: '声母韵母', w: '酝酿', p: 'yùn niàng', wrong: 'yùn rǎng', tip: '“酿”读 niàng，不读 rǎng' },
  { cat: '声母韵母', w: '徘徊', p: 'pái huái', wrong: 'pái huí', tip: '“徊”读 huái，不读 huí' },
  { cat: '声母韵母', w: '契约', p: 'qì yuē', wrong: 'qiè yuē', tip: '“契”读 qì，不读 qiè' },
  { cat: '声母韵母', w: '惬意', p: 'qiè yì', wrong: 'xiá yì', tip: '“惬”读 qiè，不读 xiá' },
  { cat: '声母韵母', w: '掠夺', p: 'lüè duó', wrong: 'lè duó', tip: '“掠”读 lüè，声母是 l 加 üe' },
  { cat: '声母韵母', w: '虐待', p: 'nüè dài', wrong: 'yuè dài', tip: '“虐”读 nüè，声母是 n 加 üe' },
  { cat: '声母韵母', w: '傀儡', p: 'kuǐ lěi', wrong: 'kuí lěi', tip: '“傀”读 kuǐ，三声' },
  { cat: '声母韵母', w: '破绽', p: 'pò zhàn', wrong: 'pò dìng', tip: '“绽”读 zhàn，不读 dìng' },
  { cat: '声母韵母', w: '混淆', p: 'hùn xiáo', wrong: 'hùn yáo', tip: '“淆”读 xiáo，不读 yáo' },
  { cat: '声母韵母', w: '骨髓', p: 'gǔ suǐ', wrong: 'gǔ suí', tip: '“髓”读 suǐ，三声' },
  { cat: '声母韵母', w: '沉浸', p: 'chén jìn', wrong: 'chén qīn', tip: '“浸”读 jìn，不读 qīn' },
  { cat: '声母韵母', w: '结束', p: 'jié shù', wrong: 'jié sù', tip: '“束”读 shù，不读 sù' },
  { cat: '声母韵母', w: '呆板', p: 'dāi bǎn', wrong: 'ái bǎn', tip: '“呆”统读 dāi，旧读音 ái 已废止' },

  /* ---------- 声调（声调误读，多为统读字） ---------- */
  { cat: '声调', w: '比较', p: 'bǐ jiào', wrong: 'bǐ jiǎo', tip: '“较”读 jiào，四声' },
  { cat: '声调', w: '尽管', p: 'jǐn guǎn', wrong: 'jìn guǎn', tip: '“尽”此处读 jǐn，三声' },
  { cat: '声调', w: '尽量', p: 'jǐn liàng', wrong: 'jìn liàng', tip: '“尽”此处读 jǐn，三声' },
  { cat: '声调', w: '潜力', p: 'qián lì', wrong: 'qiǎn lì', tip: '“潜”统读 qián，二声' },
  { cat: '声调', w: '档次', p: 'dàng cì', wrong: 'dǎng cì', tip: '“档”读 dàng，四声' },
  { cat: '声调', w: '曲线', p: 'qū xiàn', wrong: 'qǔ xiàn', tip: '“曲”此处读 qū，一声' },
  { cat: '声调', w: '友谊', p: 'yǒu yì', wrong: 'yǒu yí', tip: '“谊”读 yì，四声' },
  { cat: '声调', w: '号召', p: 'hào zhào', wrong: 'hào zhāo', tip: '“召”读 zhào，四声' },
  { cat: '声调', w: '宁愿', p: 'nìng yuàn', wrong: 'níng yuàn', tip: '“宁”此处读 nìng，四声' },
  { cat: '声调', w: '卓越', p: 'zhuó yuè', wrong: 'zhuō yuè', tip: '“卓”读 zhuó，二声' },
  { cat: '声调', w: '脂肪', p: 'zhī fáng', wrong: 'zhǐ fáng', tip: '“脂”统读 zhī，一声' },
  { cat: '声调', w: '憎恨', p: 'zēng hèn', wrong: 'zèng hèn', tip: '“憎”统读 zēng，一声' },
  { cat: '声调', w: '质量', p: 'zhì liàng', wrong: 'zhǐ liàng', tip: '“质”统读 zhì，四声' },
  { cat: '声调', w: '说服', p: 'shuō fú', wrong: 'shuì fú', tip: '现汉 7 版“说服”读 shuō fú' },
  { cat: '声调', w: '确凿', p: 'què záo', wrong: 'què zuò', tip: '“凿”统读 záo，二声' },
  { cat: '声调', w: '气氛', p: 'qì fēn', wrong: 'qì fèn', tip: '“氛”在“气氛”里也读 fēn，一声' },
  { cat: '声调', w: '脊梁', p: 'jǐ liáng', wrong: 'jí liáng', tip: '“脊”读 jǐ，三声' },
  { cat: '声调', w: '当作', p: 'dàng zuò', wrong: 'dāng zuò', tip: '“当作”的“当”读 dàng，四声' },
  { cat: '声调', w: '顷刻', p: 'qǐng kè', wrong: 'qīng kè', tip: '“顷”读 qǐng，三声' },

  /* ---------- 多音字（语境定音） ---------- */
  { cat: '多音字', w: '下载', p: 'xià zài', wrong: 'xià zǎi', tip: '“载”此处读 zài，四声' },
  { cat: '多音字', w: '应届', p: 'yīng jiè', wrong: 'yìng jiè', tip: '“应”此处读 yīng，一声' },
  { cat: '多音字', w: '着急', p: 'zháo jí', wrong: 'zhāo jí', tip: '“着”此处读 zháo，二声' },
  { cat: '多音字', w: '肖像', p: 'xiào xiàng', wrong: 'xiāo xiàng', tip: '“肖”此处读 xiào，四声' },
  { cat: '多音字', w: '角色', p: 'jué sè', wrong: 'jiǎo sè', tip: '“角”此处读 jué，二声' },
  { cat: '多音字', w: '处分', p: 'chǔ fèn', wrong: 'chù fèn', tip: '“处”此处读 chǔ，三声' },
  { cat: '多音字', w: '贫血', p: 'pín xuè', wrong: 'pín xiě', tip: '书面语“血”读 xuè；xiě 只用于口语' },
  { cat: '多音字', w: '湖泊', p: 'hú pō', wrong: 'hú bó', tip: '“泊”此处读 pō，一声' },
  { cat: '多音字', w: '芝麻糊', p: 'zhī ma hù', wrong: 'zhī ma hú', tip: '“糊”此处读 hù，四声' },
  { cat: '多音字', w: '着落', p: 'zhuó luò', wrong: 'zháo luò', tip: '“着”此处读 zhuó，二声' },
  { cat: '多音字', w: '给予', p: 'jǐ yǔ', wrong: 'gěi yǔ', tip: '“给予”的“给”读 jǐ，三声' },
  { cat: '多音字', w: '参与', p: 'cān yù', wrong: 'cān yǔ', tip: '“参与”的“与”读 yù，四声' },
  { cat: '多音字', w: '与会', p: 'yù huì', wrong: 'yǔ huì', tip: '“与会”的“与”读 yù，四声' },
  { cat: '多音字', w: '登载', p: 'dēng zǎi', wrong: 'dēng zài', tip: '“登载”的“载”读 zǎi，三声' },
  { cat: '多音字', w: '翘首', p: 'qiáo shǒu', wrong: 'qiào shǒu', tip: '“翘首”的“翘”读 qiáo，二声' },
  { cat: '多音字', w: '荷枪实弹', p: 'hè qiāng shí dàn', wrong: 'hé qiāng shí dàn', tip: '“荷”此处读 hè，四声（扛的意思）' },
  { cat: '多音字', w: '蛮横', p: 'mán hèng', wrong: 'mán héng', tip: '“蛮横”的“横”读 hèng，四声' },
  { cat: '多音字', w: '呜咽', p: 'wū yè', wrong: 'wū yàn', tip: '“呜咽”的“咽”读 yè，四声' },
  { cat: '多音字', w: '强劲', p: 'qiáng jìng', wrong: 'qiáng jìn', tip: '“强劲”的“劲”读 jìng，四声' },
  { cat: '多音字', w: '强迫', p: 'qiǎng pò', wrong: 'qiáng pò', tip: '“强迫”的“强”读 qiǎng，三声' },
  { cat: '多音字', w: '拘泥', p: 'jū nì', wrong: 'jū ní', tip: '“拘泥”的“泥”读 nì，四声' },
  { cat: '多音字', w: '模样', p: 'mú yàng', wrong: 'mó yàng', tip: '“模样”的“模”读 mú，二声' },
  { cat: '多音字', w: '咀嚼', p: 'jǔ jué', wrong: 'jǔ jiáo', tip: '“咀嚼”的“嚼”读 jué，二声' },
  { cat: '多音字', w: '牲畜', p: 'shēng chù', wrong: 'shēng xù', tip: '“牲畜”的“畜”读 chù，四声' },
  { cat: '多音字', w: '埋怨', p: 'mán yuàn', wrong: 'mái yuàn', tip: '“埋怨”的“埋”读 mán，二声' },
  { cat: '多音字', w: '屏息', p: 'bǐng xī', wrong: 'píng xī', tip: '“屏息”的“屏”读 bǐng，三声' },
  { cat: '多音字', w: '稍息', p: 'shào xī', wrong: 'shāo xī', tip: '口令“稍息”的“稍”读 shào，四声' },
  { cat: '多音字', w: '宿舍', p: 'sù shè', wrong: 'sù shě', tip: '“舍”此处读 shè，四声' },
  { cat: '多音字', w: '参差', p: 'cēn cī', wrong: 'cān chā', tip: '“参差”读 cēn cī，不读 cān chā' },
  { cat: '多音字', w: '挑衅', p: 'tiǎo xìn', wrong: 'tiāo xìn', tip: '“挑衅”的“挑”读 tiǎo，三声' },
  { cat: '多音字', w: '呕吐', p: 'ǒu tù', wrong: 'ǒu tǔ', tip: '“呕吐”的“吐”读 tù，四声' },
  { cat: '多音字', w: '游说', p: 'yóu shuì', wrong: 'yóu shuō', tip: '“游说”的“说”读 shuì，四声' },
  { cat: '多音字', w: '晕车', p: 'yùn chē', wrong: 'yūn chē', tip: '“晕车”的“晕”读 yùn，四声' },
  { cat: '多音字', w: '兴奋', p: 'xīng fèn', wrong: 'xìng fèn', tip: '“兴奋”的“兴”读 xīng，一声' },
  { cat: '多音字', w: '悄然', p: 'qiǎo rán', wrong: 'qiāo rán', tip: '“悄然”的“悄”读 qiǎo，三声' },
];

let cache = null;

function withIds(list) {
  return list
    .filter(x => x && x.w && x.p)
    .map((x, i) => ({
      id: `w${String(i + 1).padStart(3, '0')}`,
      w: String(x.w),
      p: String(x.p),
      cat: String(x.cat || '其他'),
      wrong: String(x.wrong || ''),
      tip: String(x.tip || ''),
    }));
}

export function loadWords() {
  if (cache) return cache;
  const file = path.join(DATA_DIR, 'words.json');
  let list = BUILT_IN;
  let source = 'builtin';
  if (fs.existsSync(file)) {
    try {
      const data = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
      if (Array.isArray(data) && data.length >= 10) {
        list = data;
        source = 'data/words.json';
      } else {
        console.warn('[words] data/words.json 至少需要 10 条，已回退内置词库');
      }
    } catch (e) {
      console.warn('[words] data/words.json 解析失败：' + e.message);
    }
  }
  cache = { items: withIds(list), source };
  return cache;
}

export function categories() {
  const set = new Set(loadWords().items.map(x => x.cat));
  return Array.from(set);
}

export function countByCat() {
  const out = {};
  for (const it of loadWords().items) out[it.cat] = (out[it.cat] || 0) + 1;
  return out;
}

/** 按类别抽题；不足时循环补齐，保证每次都是固定词数 */
export function pickWords({ size = 30, cats = [], shuffle = true } = {}) {
  const all = loadWords().items;
  const pool = cats.length ? all.filter(x => cats.includes(x.cat)) : all;
  if (!pool.length) return [];

  const byCat = new Map();
  for (const it of pool) {
    if (!byCat.has(it.cat)) byCat.set(it.cat, []);
    byCat.get(it.cat).push(it);
  }
  for (const arr of byCat.values()) {
    if (shuffle) arr.sort(() => Math.random() - 0.5);
  }

  const catKeys = Array.from(byCat.keys());
  const picked = [];
  let cursor = 0;
  // 轮转取词，避免一整组都是同一类
  while (picked.length < Math.min(size, pool.length)) {
    const arr = byCat.get(catKeys[cursor % catKeys.length]);
    const next = arr.shift();
    if (next) picked.push(next);
    cursor++;
    if (Array.from(byCat.values()).every(a => a.length === 0)) break;
  }
  if (shuffle) picked.sort(() => Math.random() - 0.5);
  return picked;
}
