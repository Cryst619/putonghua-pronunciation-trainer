/**
 * 判定层回归测试：用讯飞官方返回样例验证，任何规则改动都必须先跑通这里。
 * 运行： node --test server/__tests__/
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseResult, judge, isZeroInitial, perrText, buildDiag, retakeReason } from '../judge.mjs';

const TH = { good: 80, bad: 60, polyGood: 65, segTolerance: 85 };

const wrap = inner =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<xml_result>${inner}</xml_result>`;

/* ---- 官方样例：单字「爱」读对，但 _a 占位音素 perr=1，把 phone_score 拖到 50 ---- */
const CASE_AI = `<?xml version="1.0" encoding="UTF-8"?>
<xml_result><read_syllable lan="cn" type="study" version="7,0,0,1024"><rec_paper>
<read_syllable beg_pos="0" content="爱。" end_pos="50" except_info="0" phone_score="50.000000"
  integrity_score="0.000000" time_len="50" tone_score="100.000000" total_score="75.000000">
<sentence beg_pos="0" content="爱" end_pos="50" time_len="50">
<word beg_pos="0" content="爱" end_pos="50" symbol="ai4" time_len="50">
<syll beg_pos="3" content="爱" dp_message="0" end_pos="35" rec_node_type="paper" symbol="ai4" time_len="32">
<phone beg_pos="3" content="_a" dp_message="0" end_pos="6" is_yun="0" perr_msg="1" rec_node_type="paper" time_len="3"/>
<phone beg_pos="6" content="ai" dp_message="0" end_pos="35" is_yun="1" mono_tone="TONE4" perr_msg="0" rec_node_type="paper" time_len="29"/>
</syll></word></sentence></read_syllable></rec_paper></read_syllable></xml_result>`;

const CASE_OK = wrap(`
<read_word except_info="0" phone_score="97" tone_score="95" total_score="96.000000" time_len="70">
<sentence content="包庇"><word content="包庇" symbol="bao1|bi4">
<syll content="包" symbol="bao1" dp_message="0" rec_node_type="paper"><phone content="b" is_yun="0" perr_msg="0" dp_message="0"/><phone content="ao" is_yun="1" perr_msg="0" dp_message="0" mono_tone="TONE1"/></syll>
<syll content="庇" symbol="bi4" dp_message="0" rec_node_type="paper"><phone content="b" is_yun="0" perr_msg="0" dp_message="0"/><phone content="i" is_yun="1" perr_msg="0" dp_message="0" mono_tone="TONE4"/></syll>
</word></sentence></read_word>`, 'lan="cn"');

const CASE_WRONG = wrap(`
<read_word except_info="0" phone_score="35" tone_score="45" total_score="40.000000" time_len="80">
<sentence content="氛围"><word content="氛围" symbol="fen1|wei2">
<syll content="氛" symbol="fen1" dp_message="0" rec_node_type="paper"><phone content="f" is_yun="0" perr_msg="0" dp_message="0"/><phone content="en" is_yun="1" perr_msg="1" dp_message="0" mono_tone="TONE1"/></syll>
<syll content="围" symbol="wei2" dp_message="0" rec_node_type="paper"><phone content="_a" is_yun="0" perr_msg="1" dp_message="0"/><phone content="ei" is_yun="1" perr_msg="1" dp_message="0" mono_tone="TONE2"/></syll>
</word></sentence></read_word>`);

const CASE_POLY = wrap(`
<read_word except_info="0" phone_score="60" tone_score="75" total_score="70.000000" time_len="70">
<sentence content="角色"><word content="角色" symbol="jue2|se4">
<syll content="角" symbol="jue2" dp_message="0" rec_node_type="paper"><phone content="j" is_yun="0" perr_msg="0" dp_message="0"/><phone content="ve" is_yun="1" perr_msg="1" dp_message="0" mono_tone="TONE2"/></syll>
<syll content="色" symbol="se4" dp_message="0" rec_node_type="paper"><phone content="s" is_yun="0" perr_msg="0" dp_message="0"/><phone content="e" is_yun="1" perr_msg="0" dp_message="0" mono_tone="TONE4"/></syll>
</word></sentence></read_word>`);

const CASE_TONE3 = wrap(`
<read_word except_info="0" phone_score="92" tone_score="70" total_score="85.000000" time_len="70">
<sentence content="尽管"><word content="尽管" symbol="jin3|guan3">
<syll content="尽" symbol="jin3" dp_message="0" rec_node_type="paper"><phone content="j" is_yun="0" perr_msg="0" dp_message="0"/><phone content="in" is_yun="1" perr_msg="2" dp_message="0" mono_tone="TONE3"/></syll>
<syll content="管" symbol="guan3" dp_message="0" rec_node_type="paper"><phone content="g" is_yun="0" perr_msg="0" dp_message="0"/><phone content="uan" is_yun="1" perr_msg="2" dp_message="0" mono_tone="TONE3"/></syll>
</word></sentence></read_word>`);

const CASE_MISS = wrap(`
<read_word except_info="0" phone_score="60" tone_score="70" total_score="65.000000" time_len="50">
<sentence content="桎梏"><word content="桎梏" symbol="zhi4|gu4">
<syll content="桎" symbol="zhi4" dp_message="0" rec_node_type="paper"><phone content="zh" is_yun="0" perr_msg="0" dp_message="0"/><phone content="i" is_yun="1" perr_msg="0" dp_message="0" mono_tone="TONE4"/></syll>
<syll content="梏" symbol="gu4" dp_message="16" rec_node_type="paper"><phone content="g" is_yun="0" perr_msg="0" dp_message="16"/><phone content="u" is_yun="1" perr_msg="0" dp_message="16" mono_tone="TONE4"/></syll>
</word></sentence></read_word>`);

const CASE_FIVE = wrap(`
<read_word except_info="0" phone_score="2.5" tone_score="4.0" total_score="3.8" time_len="70">
<sentence content="针灸"><word content="针灸" symbol="zhen1|jiu3">
<syll content="针" symbol="zhen1" dp_message="0" rec_node_type="paper"><phone content="zh" is_yun="0" perr_msg="0" dp_message="0"/><phone content="en" is_yun="1" perr_msg="0" dp_message="0" mono_tone="TONE1"/></syll>
<syll content="灸" symbol="jiu3" dp_message="0" rec_node_type="paper"><phone content="j" is_yun="0" perr_msg="0" dp_message="0"/><phone content="iu" is_yun="1" perr_msg="0" dp_message="0" mono_tone="TONE3"/></syll>
</word></sentence></read_word>`);

const CASE_NOISE = wrap(`
<read_word except_info="28680" phone_score="20" tone_score="20" total_score="20.000000" time_len="50">
<sentence content="湖泊"><word content="湖泊" symbol="hu2|po1">
<syll content="湖" symbol="hu2" dp_message="0" rec_node_type="paper"><phone content="h" is_yun="0" perr_msg="1" dp_message="0"/><phone content="u" is_yun="1" perr_msg="1" dp_message="0" mono_tone="TONE2"/></syll>
</word></sentence></read_word>`);

/* ---------------- 用例 ---------------- */

test('零声母占位音素被识别，且不参与判定', () => {
  const r = parseResult(CASE_AI);
  const zero = r.phones.filter(isZeroInitial);
  assert.equal(zero.length, 1);
  assert.equal(zero[0].content, '_a');
  assert.equal(perrText(zero[0]), '零声母占位，不参与判定');
});

test('官方样例「爱」：_a 拖低分数，仍应判正确', () => {
  const r = parseResult(CASE_AI);
  assert.equal(r.phoneScore, 50);
  assert.equal(r.total, 75);
  assert.equal(judge(r, { w: '爱', p: 'ài', cat: '声母韵母' }, TH), 'correct');
});

test('真读错（韵母错 + 总分 40）→ 读错', () => {
  const r = parseResult(CASE_WRONG);
  assert.equal(r.total, 40);
  assert.equal(judge(r, { w: '氛围', p: 'fēn wéi', cat: '声母韵母' }, TH), 'wrong');
});

test('多音字声韵报错但分不低 → 存疑而非读错', () => {
  const r = parseResult(CASE_POLY);
  assert.equal(r.total, 70);
  assert.equal(judge(r, { w: '角色', p: 'jué sè', cat: '多音字' }, TH), 'doubt');
});

test('三声调型错 → 一律存疑（引擎弱项）', () => {
  const r = parseResult(CASE_TONE3);
  assert.equal(judge(r, { w: '尽管', p: 'jǐn guǎn', cat: '声调' }, TH), 'doubt');
});

test('全对 → 正确', () => {
  const r = parseResult(CASE_OK);
  assert.equal(r.total, 96);
  assert.equal(judge(r, { w: '包庇', p: 'bāo bì', cat: '声母韵母' }, TH), 'correct');
});

test('漏读（dp_message=16）→ 存疑', () => {
  const r = parseResult(CASE_MISS);
  assert.equal(judge(r, { w: '桎梏', p: 'zhì gù', cat: '声母韵母' }, TH), 'doubt');
});

test('5 分制返回 → 换算成百分制 76', () => {
  const r = parseResult(CASE_FIVE);
  assert.equal(r.fiveScale, true);
  assert.equal(Math.round(r.total), 76);
});

test('百分制下的 4.5 分不能被放大成 90 分', () => {
  const xml = wrap('<read_word except_info="0" phone_score="4.5" tone_score="4.5" total_score="4.5" time_len="60"/>');
  const r = parseResult(xml);
  assert.equal(r.fiveScale, true, '三项都 ≤5 才按 5 分制');
  const xml2 = wrap('<read_word except_info="0" phone_score="4.5" tone_score="90" total_score="4.5" time_len="60"/>');
  const r2 = parseResult(xml2);
  assert.equal(r2.fiveScale, false, '只要有一项 >5 就是百分制');
  assert.equal(r2.total, 4.5);
});

test('接口报录音异常（except_info=28680）→ 存疑，不判读错', () => {
  const r = parseResult(CASE_NOISE);
  assert.equal(r.exceptInfo, 28680);
  assert.equal(judge(r, { w: '湖泊', p: 'hú pō', cat: '多音字' }, TH), 'doubt');
});

test('递归解析真实层级：音素能取到类型、调号、增漏读', () => {
  const r = parseResult(CASE_WRONG);
  const yun = r.phones.find(p => p.isYun === '1' && p.content === 'en');
  assert.ok(yun);
  assert.equal(yun.monoTone, 'TONE1');
  assert.equal(perrText(yun), '韵母错');
  const polys = parseResult(CASE_MISS).phones.filter(p => p.dp === '16');
  assert.ok(polys.length >= 1);
});

test('诊断归因能区分环境层与评分层', () => {
  const r1 = parseResult(CASE_NOISE);
  const d1 = buildDiag({ audio: null, parsed: r1, word: { w: '湖泊' }, verdict: 'doubt', issues: [], th: TH });
  assert.equal(d1.layer, 'env');

  const r2 = parseResult(CASE_WRONG);
  const d2 = buildDiag({ audio: null, parsed: r2, word: { w: '氛围' }, verdict: 'wrong', issues: [], th: TH });
  assert.equal(d2.layer, 'score');

  const d3 = buildDiag({ audio: null, parsed: null, word: { w: 'x' }, verdict: 'doubt', fail: 'TIMEOUT', issues: [], th: TH });
  assert.equal(d3.layer, 'chain');
});

test('无法解析的返回 → 存疑（不误判为读错）', () => {
  for (const bad of ['', 'not-xml', '{"code":0}']) {
    const r = parseResult(bad);
    assert.equal(r.ok, false);
    assert.equal(judge(r, { w: '氛围', cat: '声母韵母' }, TH), 'doubt');
  }
});

/* ---------- 以下用例来自 2026-11-22 真实误判复盘（26 条记录） ---------- */

const mk = (total, phoneScore, toneScore, phones) =>
  parseResult(wrap(
    `<read_word except_info="0" phone_score="${phoneScore}" tone_score="${toneScore}" total_score="${total}" time_len="70">` +
    `<sentence><word>${phones}</word></sentence></read_word>`
  ));

const PH = (content, isYun, perr, dp, tone) =>
  `<phone content="${content}" is_yun="${isYun}" perr_msg="${perr}" dp_message="${dp || 0}"` +
  (tone ? ` mono_tone="TONE${tone}"` : '') + '/>';

test('复盘A：总分 87.5 + 单个声韵错 → 存疑（旧规则判读错）', () => {
  // 真实案例：包庇 b/ao/i 全对，l 声母错，total=87.5 → 旧规则 87.5<88 被判读错
  const r = mk(87.5, 80, 95,
    PH('b', 0, 0) + PH('ao', 1, 0, 0, 1) + PH('l', 0, 1) + PH('i', 1, 0, 0, 4));
  assert.equal(judge(r, { w: '包庇', p: 'bāo bì', cat: '声母韵母' }, TH), 'doubt');
});

test('复盘A2：总分 92 + 单个声韵错 → 直接算正确', () => {
  const r = mk(92, 90, 95,
    PH('b', 0, 0) + PH('ao', 1, 0, 0, 1) + PH('l', 0, 1) + PH('i', 1, 0, 0, 4));
  assert.equal(judge(r, { w: '包庇', p: 'bāo bì', cat: '声母韵母' }, TH), 'correct');
});

test('复盘B：总分 75 + 纯调型错（非三声）→ 存疑（旧规则判读错）', () => {
  // 真实案例：宁愿 n ing 调型错 + _v 占位，total=75 → 旧规则 toneErr 且 <80 判读错
  const r = mk(75, 72, 70,
    PH('n', 0, 0) + PH('ing', 1, 2, 0, 4) + PH('_v', 0, 0) + PH('van', 1, 0, 0, 2));
  assert.equal(judge(r, { w: '宁愿', p: 'nìng yuàn', cat: '声调' }, TH), 'doubt');
});

test('复盘B2：总分 90 + 纯调型错 → 正确（不采信引擎调型弱项）', () => {
  const r = mk(90, 88, 85,
    PH('p', 0, 0) + PH('in', 1, 0, 0, 1) + PH('x', 0, 0) + PH('ve', 1, 2, 0, 2));
  assert.equal(judge(r, { w: '_pct', p: 'pīn xué', cat: '声调' }, TH), 'correct');
});

test('复盘B3：总分 40 + 纯调型错 → 读错（分数确实很低）', () => {
  const r = mk(40, 35, 38,
    PH('zh', 0, 0) + PH('ao', 1, 2, 0, 4) + PH('j', 0, 0) + PH('i', 1, 2, 0, 4));
  assert.equal(judge(r, { w: '着调', p: 'zháo diào', cat: '声调' }, TH), 'wrong');
});

test('复盘C：增读/回读稀释分数 → 最多存疑并给提示（旧规则判读错）', () => {
  // 真实案例：一条录音里读了三遍，回读+增读，total=30 → 旧规则判读错
  const r = mk(30, 25, 28,
    PH('l', 0, 64) + PH('iang', 1, 64, 64, 2) + PH('j', 0, 32) + PH('in', 1, 32, 32, 1) +
    PH('j', 0, 1) + PH('in', 1, 3, 0, 1));
  const v = judge(r, { w: '较量', p: 'jiào liàng', cat: '声母韵母' }, TH);
  assert.equal(v, 'doubt');
});

test('复盘C2：增读 + 漏读并存 → 仍判读错（确实读丢了字）', () => {
  const r = mk(30, 25, 28,
    PH('l', 0, 32) + PH('iang', 1, 32, 32, 2) + PH('j', 0, 16) + PH('in', 1, 16, 16, 1));
  assert.equal(judge(r, { w: '较量', p: 'jiào liàng', cat: '声母韵母' }, TH), 'wrong');
});

test('复盘D：有效语音只有 0.26 秒 → 一律存疑，不看分数', () => {
  // 真实案例：voiceSec=0.26、95% 静音、total=12.5 → 旧规则判读错
  const r = mk(12.5, 10, 15,
    PH('b', 0, 0) + PH('i', 1, 3, 128, 4) + PH('l', 0, 16) + PH('u', 1, 16, 16, 4));
  assert.equal(
    judge(r, { w: '庇护', p: 'bì hù', cat: '声母韵母' }, TH, { voiceSec: 0.26 }),
    'doubt'
  );
  // 不传 audio 时仍按旧逻辑走（接口层兜底）
  assert.equal(judge(r, { w: '庇护', p: 'bì hù', cat: '声母韵母' }, TH), 'wrong');
});

test('复盘E：诊断归因与判定结论一致（重复朗读）', () => {
  const r = mk(30, 25, 28,
    PH('l', 0, 64) + PH('iang', 1, 64, 64, 2) + PH('j', 0, 32) + PH('in', 1, 32, 32, 1));
  const d = buildDiag({ audio: null, parsed: r, word: { w: '较量' }, verdict: 'doubt', issues: [], th: TH });
  assert.ok(d.cause.includes('重复朗读'), d.cause);
  assert.ok(d.issues.some(x => x.includes('重读一次')));
});

/* ---------- v1.4.0：明细标记（漏读/多读/替换）与「请重读」 ---------- */

test('parseResult 提取漏读标记（音素级 + 音节级）', () => {
  const r = parseResult(CASE_MISS);
  // 梏 的 syll 和它的两个 phone 都标了 dp=16 → 音素 g/u + 音节 梏
  assert.ok(r.marks.missed.includes('梏'), JSON.stringify(r.marks));
  assert.ok(r.marks.missed.includes('g') && r.marks.missed.includes('u'));
  assert.equal(r.marks.extra.length, 0);
  assert.equal(r.marks.replaced.length, 0);
});

test('parseResult 提取替换与增读标记', () => {
  const r = mk(45, 40, 50,
    PH('b', 0, 0, 128) + PH('i', 1, 0, 128, 4) + PH('j', 0, 0, 32) + PH('in', 1, 0, 32, 1));
  assert.deepEqual(r.marks.replaced, ['b', 'i']);
  assert.deepEqual(r.marks.extra, ['j', 'in']);
});

test('逐音节分项：声母/韵母/调型归属正确', () => {
  const r = parseResult(CASE_WRONG); // 氛(en 韵母错) 围(_a 占位错 + ei 韵母错)
  assert.equal(r.syllDetail.length, 2);
  assert.equal(r.syllDetail[0].initial.content, 'f');
  assert.equal(r.syllDetail[0].initial.err, false);
  assert.equal(r.syllDetail[0].final.err, true);
  // 围 的声母是零声母占位 _a
  assert.equal(r.syllDetail[1].initial.content, '_a');
  assert.equal(r.syllDetail[1].final.tone, '2');
});

test('空结果时 marks/syllDetail 有安全默认值', () => {
  const r = parseResult('');
  assert.deepEqual(r.marks, { missed: [], extra: [], replaced: [] });
  assert.deepEqual(r.syllDetail, []);
});

test('请重读：拒识 / except_info / 语音过短 各返回原因，正常录音返回 null', () => {
  const rejectedXml = wrap('<read_word is_rejected="true" except_info="0" total_score="0" time_len="10"/>');
  const rr = parseResult(rejectedXml);
  assert.equal(rr.rejected, true);
  assert.ok(retakeReason(rr, null).includes('拒识'));

  const noise = parseResult(CASE_NOISE); // except_info=28680
  assert.ok(retakeReason(noise, null).includes('录音异常'));

  const ok = parseResult(CASE_OK);
  assert.ok(retakeReason(ok, { voiceSec: 0.2 }).includes('0.2'));
  assert.equal(retakeReason(ok, { voiceSec: 1.2 }), null);
  assert.equal(retakeReason(ok, null), null);
});
