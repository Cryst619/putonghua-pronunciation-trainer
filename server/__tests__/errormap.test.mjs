/**
 * 错误类型映射测试：映射规则改动后必须跑通这里。
 * 运行： node --test server/__tests__/
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyErrType, loadErrorTypes, resetErrorTypes, marksText, ERR_TYPE_DEFAULTS } from '../errormap.mjs';
import { parseResult } from '../judge.mjs';

const wrap = inner => `<?xml version="1.0" encoding="UTF-8"?>\n<xml_result>${inner}</xml_result>`;

const mkParsed = phones =>
  parseResult(wrap(
    `<read_word except_info="0" phone_score="40" tone_score="50" total_score="45" time_len="70">` +
    `<sentence><word>${phones}</word></sentence></read_word>`
  ));

const PH = (content, isYun, perr, tone) =>
  `<phone content="${content}" is_yun="${isYun}" perr_msg="${perr}" dp_message="0"` +
  (tone ? ` mono_tone="TONE${tone}"` : '') + '/>';

/* 每个用例前清缓存，保证读到的是 data/error-types.json 的当前内容 */
function classify(phones, word) {
  resetErrorTypes();
  return classifyErrType(mkParsed(phones), word);
}

test('平翘舌：错在 zh/ch/sh 声母', () => {
  assert.equal(classify(PH('zh', 0, 1) + PH('i', 1, 0, 4)), '平翘舌');
  assert.equal(classify(PH('ch', 0, 1) + PH('ang', 1, 0, 2)), '平翘舌');
  assert.equal(classify(PH('sh', 0, 1) + PH('u', 1, 0, 3)), '平翘舌');
});

test('前后鼻音：错在 an/ang/en/eng/in/ing 类韵母', () => {
  assert.equal(classify(PH('f', 0, 0) + PH('en', 1, 1, 1)), '前后鼻音');
  assert.equal(classify(PH('l', 0, 0) + PH('iang', 1, 1, 2)), '前后鼻音'); // iang 以 ang 结尾也命中
  assert.equal(classify(PH('x', 0, 0) + PH('ing', 1, 3, 1)), '前后鼻音');
});

test('n/l：错在 n 或 l 声母', () => {
  assert.equal(classify(PH('n', 0, 1) + PH('iu', 1, 0, 2)), 'n/l');
  assert.equal(classify(PH('l', 0, 1) + PH('ai', 1, 0, 3)), 'n/l');
});

test('声调错误与轻声（轻声优先于声调错误）', () => {
  assert.equal(classify(PH('b', 0, 0) + PH('i', 1, 2, 4)), '声调错误');
  assert.equal(classify(PH('b', 0, 0) + PH('i', 1, 2, 5)), '轻声');
});

test('儿化：词尾带“儿”优先归类', () => {
  assert.equal(classify(PH('zh', 0, 1) + PH('r', 1, 0, 2), { w: '好玩儿', p: 'hǎo wánr' }), '儿化');
});

test('零声母占位音素不参与归类', () => {
  // _a 占位恒报 perr=1，不能因此归成任何类型
  assert.equal(classify(PH('_a', 0, 1) + PH('ai', 1, 0, 4)), null);
});

test('全对 / 无法解析 → null', () => {
  assert.equal(classify(PH('b', 0, 0) + PH('i', 1, 0, 4)), null);
  assert.equal(classifyErrType(null, { w: 'x' }), null);
});

test('未命中任何规则的报错 → 其他', () => {
  assert.equal(classify(PH('m', 0, 1) + PH('ei', 1, 0, 2)), '其他');
});

test('映射规则可从 data/error-types.json 读取（当前应含全部 6 类）', () => {
  resetErrorTypes();
  const rules = loadErrorTypes();
  for (const k of Object.keys(ERR_TYPE_DEFAULTS)) {
    assert.ok(rules[k], `缺少类别 ${k}`);
  }
  assert.ok(rules['平翘舌'].initials.includes('zh'));
  assert.ok(rules['前后鼻音'].finals.includes('eng'));
  assert.ok(rules['轻声'].tones.includes(5));
  assert.equal(rules['儿化'].erHua, true);
});

test('marksText 生成人话明细', () => {
  assert.equal(marksText({ missed: ['梏'], extra: [], replaced: [] }), '漏读 梏');
  assert.equal(marksText({ missed: [], extra: ['l', 'iang'], replaced: ['b'] }),
    '多读 l、iang；读成别的字 b');
  assert.equal(marksText(null), '');
  assert.equal(marksText({ missed: [], extra: [], replaced: [] }), '');
});
