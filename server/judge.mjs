/**
 * 判定层：解析讯飞返回的 XML，给出「正确 / 读错 / 存疑」三档结论，并做归因。
 *
 * 这里是整个产品的判定唯一来源。前端只负责渲染，不再各写一份规则。
 *
 * 几条来自实测的硬规则（改动前请先看 __tests__/judge.test.mjs）：
 *  1. 零声母音节的 _a 占位音素 perr_msg 恒为 1，含义是“这个字没有声母”，必须排除。
 *  2. 分数是百分制；仅当三个分数都 ≤5 才按 5 分制换算（否则 4.5 分会被放大成 90 分）。
 *  3. 调型错(perr=2/3) 不等于读错声母韵母；三声是引擎弱项，一律降级为存疑。
 *  4. 多音字按另一个合法读音定音时，声韵“报错”不能当硬错，降级为存疑。
 */

/* ---------------- 极小 XML 解析器（无依赖） ---------------- */

function parseXml(src) {
  const root = { name: '#doc', attrs: {}, children: [], text: '' };
  const stack = [root];
  const re =
    /<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\/([\w:.-]+)\s*>|<([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;
  let last = 0;
  let m;
  while ((m = re.exec(src))) {
    const between = src.slice(last, m.index);
    if (between && stack.length > 1) stack[stack.length - 1].text += between;
    last = re.lastIndex;
    if (m[0].startsWith('<?') || m[0].startsWith('<!--')) continue;
    if (m[1] !== undefined) {
      stack[stack.length - 1].text += m[1];
      continue;
    }
    if (m[2]) {
      if (stack.length > 1) stack.pop();
      continue;
    }
    const attrs = {};
    if (m[4]) {
      const ar = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
      let a;
      while ((a = ar.exec(m[4]))) attrs[a[1]] = a[2] !== undefined ? a[2] : a[3];
    }
    const node = { name: m[3], attrs, children: [], text: '' };
    stack[stack.length - 1].children.push(node);
    if (!m[5]) stack.push(node);
  }
  return root;
}

function collect(node, name) {
  const out = [];
  (function walk(n) {
    for (const c of n.children) {
      if (name === '*' || c.name === name) out.push(c);
      walk(c);
    }
  })(node);
  return out;
}

/* ---------------- 返回码语义 ---------------- */

const EXCEPT_TEXT = {
  28673: '无语音或音量太小',
  28676: '检测到乱说内容',
  28680: '信噪比太低',
  28709: '信噪比太低',
  28690: '音频截幅',
};

export function exceptText(code) {
  if (code === 0) return '无';
  return EXCEPT_TEXT[code] || `异常码 ${code}`;
}

/** perr_msg 中文含义（is_yun=0 声母；is_yun=1 韵母，韵母位同时承担调型判定） */
export function perrText(phone) {
  const e = parseInt(phone.perr, 10);
  if (Number.isNaN(e)) return '—';
  if (isZeroInitial(phone)) return '零声母占位，不参与判定';
  if (e === 0) return '正确';
  if (phone.isYun === '1') {
    if (e === 1) return '韵母错';
    if (e === 2) return '调型错';
    if (e === 3) return '韵母+调型错';
  } else if (phone.isYun === '0' && e === 1) {
    return '声母错';
  }
  return `错误码 ${e}`;
}

export function dpText(dp) {
  const v = parseInt(dp, 10);
  if (Number.isNaN(v) || v === 0) return '';
  return { 16: '漏读', 32: '增读', 64: '回读', 128: '读成别的字' }[v] || `dp ${v}`;
}

export function isZeroInitial(p) {
  return Boolean(p) && p.isYun === '0' && /^_/.test(p.content || '');
}

/* ---------------- 解析 ---------------- */

export function parseResult(raw) {
  const empty = {
    total: null, phoneScore: null, toneScore: null, accuracy: null,
    exceptInfo: null, timeLen: null, rejected: false, fiveScale: false,
    phones: [], sylls: [], marks: { missed: [], extra: [], replaced: [] }, syllDetail: [], ok: false,
  };
  let xml = typeof raw === 'string' ? raw : '';
  if (xml && !xml.includes('<')) {
    try {
      const t = Buffer.from(xml, 'base64').toString('utf8');
      if (t.includes('<')) xml = t;
    } catch { /* ignore */ }
  }
  if (!xml || !xml.includes('<')) return empty;

  const doc = parseXml(xml);
  const all = name => collect(doc, name);

  const numOf = name => {
    const el = all(name)[0];
    if (!el) return null;
    const v = parseFloat((el.text || '').trim());
    return Number.isNaN(v) ? null : v;
  };
  const attrOf = name => {
    for (const el of all('*')) {
      const v = el.attrs[name];
      if (v !== undefined && v !== '' && !Number.isNaN(parseFloat(v))) return parseFloat(v);
    }
    return null;
  };
  const pick = name => (numOf(name) !== null ? numOf(name) : attrOf(name));
  const pickStr = name => {
    for (const el of all('*')) {
      const v = el.attrs[name];
      if (v !== undefined && v !== '') return v;
    }
    return null;
  };

  const totalRaw = pick('total_score');
  const phoneRaw = pick('phone_score');
  const toneRaw = pick('tone_score');
  const acc = pick('accuracy_score');
  const accuracyRaw = acc !== null ? acc : pick('accuracy_socre'); // 官方文档此处拼写为 socre

  const exceptRaw = pickStr('except_info');
  const exceptInfo = exceptRaw !== null ? parseInt(exceptRaw, 10) : null;

  const rootEl = all('read_word')[0] || all('read_syllable')[0] || all('read_sentence')[0] || null;
  const timeLen = rootEl ? parseInt(rootEl.attrs.time_len, 10) : null;
  const rejected = Boolean(rootEl && rootEl.attrs.is_rejected === 'true');

  const raws = [totalRaw, phoneRaw, toneRaw].filter(x => x !== null && !Number.isNaN(x));
  const fiveScale = raws.length > 0 && raws.every(x => x <= 5);
  const fix = x => (x === null || Number.isNaN(x) ? null : fiveScale ? x * 20 : x);

  const isPaper = p => {
    const t = p.attrs.rec_node_type;
    const c = p.attrs.content || '';
    return t !== 'sil' && Boolean(c) && !/^(sil|silv|fil)$/i.test(c);
  };

  const phones = all('phone').filter(isPaper).map(p => ({
    content: p.attrs.content || '',
    perr: p.attrs.perr_msg,
    dp: p.attrs.dp_message,
    monoTone: p.attrs.mono_tone || '',
    isYun: p.attrs.is_yun,
    score: p.attrs.total_score !== undefined ? parseFloat(p.attrs.total_score) : null,
  }));

  const sylls = all('syll').filter(isPaper).map(s => {
    const sc = s.attrs.syll_score;
    return {
      symbol: s.attrs.symbol || '',
      content: s.attrs.content || '',
      dp: s.attrs.dp_message,
      score: sc === undefined ? null : fix(parseFloat(sc)),
    };
  });

  /* ---- 明细标记：漏读 / 多读 / 替换 ----
   * dp_message：16=漏读 32=增读 64=回读 128=读成别的字。
   * 音素级和音节级都可能带标记（整字漏读时讯飞常标在 syll 上），两边都收。
   * 回读本质上也是“读多了”，归入 extra。 */
  const DP_MISSED = 16, DP_EXTRA = 32, DP_REPLAY = 64, DP_REPLACED = 128;
  const marks = { missed: [], extra: [], replaced: [] };
  const dpPush = (items, key) => {
    for (const it of items) {
      const d = parseInt(it.dp, 10);
      if (d === DP_MISSED) marks.missed.push(it.content);
      else if (d === DP_EXTRA || d === DP_REPLAY) marks.extra.push(it.content);
      else if (d === DP_REPLACED) marks.replaced.push(it.content);
    }
  };
  dpPush(phones, 'phone');
  dpPush(sylls, 'syll');

  /* ---- 逐音节分项：声母 / 韵母 / 声调 ----
   * 讯飞把一个音节拆成两个 phone（is_yun=0 声母、is_yun=1 韵母，韵母位兼管调型）。
   * 零声母音节没有声母 phone，initial 为 null。 */
  const syllDetail = [];
  let cur = null;
  for (const p of phones) {
    if (p.isYun === '0') {
      cur = { initial: { content: p.content, perr: p.perr, err: parseInt(p.perr, 10) === 1 || parseInt(p.perr, 10) === 3 }, final: null };
      syllDetail.push(cur);
    } else {
      if (!cur) { cur = { initial: null, final: null }; syllDetail.push(cur); }
      cur.final = {
        content: p.content,
        perr: p.perr,
        err: parseInt(p.perr, 10) === 1 || parseInt(p.perr, 10) === 3,
        toneErr: parseInt(p.perr, 10) === 2 || parseInt(p.perr, 10) === 3,
        tone: (p.monoTone || '').replace('TONE', '') || null,
      };
    }
  }

  return {
    total: fix(totalRaw),
    phoneScore: fix(phoneRaw),
    toneScore: fix(toneRaw),
    accuracy: fix(accuracyRaw),
    exceptInfo, timeLen, rejected, fiveScale,
    phones, sylls, marks, syllDetail,
    ok: fix(totalRaw) !== null || phones.length > 0,
  };
}

/* ---------------- 判定 ---------------- */

/**
 * @param {object} r parseResult 的结果
 * @param {object} word { w, p, cat }
 * @param {object} th 阈值 { good, bad, polyGood, segTolerance }
 * @param {object} [audio] prepareAudio 的诊断（voiceSec 等），用于识别“分数不可信”的录音
 * @returns {'correct'|'wrong'|'doubt'}
 *
 * 以下规则来自 26 条真实评测记录的误判复盘（2026-11-22）：
 *  A. 总分 87.5 + 单个声韵错被判“读错”（segTolerance=88 卡线）→ 放宽到 85；
 *     单个声韵错且总分 ≥92 时直接算对（引擎同时给高分又报音素错 = 对齐抖动）。
 *  B. 纯调型错（无声韵错）总分 75 被判“读错”→ 引擎调型判定是弱项，
 *     纯调型错在总分 ≥65 时最多存疑，≥88 时算对，<45 才算读错。
 *  C. 录音里有增读/回读（用户一次录音里读了几遍）会把分数稀释到 0~56 →
 *     只要没有漏读/读成别的字，最多判存疑，并提示重读一次干净的。
 *  D. 有效语音 <0.35 秒的录音分数不可信 → 一律存疑。
 */
export function judge(r, word, th, audio) {
  const T = th || { good: 80, bad: 60, polyGood: 65, segTolerance: 85 };
  if (!r || !r.ok) return 'doubt';
  if (r.rejected) return 'doubt';
  if (r.exceptInfo && r.exceptInfo !== 0) return 'doubt'; // 无语音/噪音/截幅 → 不算读错

  // D：有效语音过短，分数不可信
  if (audio && typeof audio.voiceSec === 'number' && audio.voiceSec > 0 && audio.voiceSec < 0.35) {
    return 'doubt';
  }

  const isPoly = word && word.cat === '多音字';
  const phones = (r.phones || []).filter(p => p.content && !/^(sil|silv|fil)$/i.test(p.content));

  const dpOf = p => parseInt(p.dp, 10);
  const dpMiss = phones.some(p => {           // 漏读 / 读成别的字
    const d = dpOf(p);
    return d === 16 || d === 128;
  });
  const dpRepeat = phones.some(p => {         // 增读 / 回读：录音里读了几遍
    const d = dpOf(p);
    return d === 32 || d === 64;
  });

  let segErr = 0;
  let toneErr = 0;
  let tone3Err = 0;
  for (const p of phones) {
    const e = parseInt(p.perr, 10);
    if (Number.isNaN(e) || e === 0) continue;
    if (isZeroInitial(p)) continue;
    if (e === 1 || e === 3) segErr++;
    if (e === 2 || e === 3) {
      toneErr++;
      if (p.monoTone === 'TONE3') tone3Err++;
    }
  }
  if (isPoly) toneErr = 0; // 多音字：引擎可能按另一合法读音定音，调型不作判错依据

  // 唯一被标记“错”的若是零声母占位音素，它会把 phone_score/total 一起拖低 —— 应算读对
  const zeroOnly =
    segErr === 0 && toneErr === 0 && phones.some(isZeroInitial) && phones.some(p => !isZeroInitial(p));

  const total = r.total;

  if (total === null) {
    if (segErr > 0 || dpMiss) return 'wrong';
    if (toneErr > 0) return 'doubt';
    return phones.length ? 'correct' : 'doubt';
  }

  if (zeroOnly && !dpMiss && total >= T.bad) return 'correct';

  // C：录音里有重复朗读但没读丢字 —— 分数被稀释，最多存疑
  if (dpRepeat && !dpMiss && total < T.bad) return 'doubt';

  if (total < T.bad) {
    if (dpMiss) return 'wrong';
    // B：纯调型错、分数不算太低 —— 引擎调型弱项，不能判读错
    if (segErr === 0 && toneErr > 0 && total >= 45) return 'doubt';
    return 'wrong';
  }

  if (segErr > 0) {
    if (isPoly) return total >= T.polyGood ? 'doubt' : 'wrong';
    if (total >= T.segTolerance) {
      // A：分很高却报音素错，多为对齐抖动；单个错误且分极高 → 算对
      return (segErr === 1 && total >= 92 && !dpMiss) ? 'correct' : 'doubt';
    }
    return 'wrong';
  }
  if (dpMiss) return 'doubt';
  if (dpRepeat) return 'doubt';
  if (toneErr > 0) {
    if (tone3Err > 0) return 'doubt';       // 三声是引擎公认弱项
    if (total >= 88) return 'correct';      // B：总分很高时不采信调型错
    return 'doubt';
  }
  return total >= T.good ? 'correct' : 'doubt';
}

/* ---------------- 归因诊断 ---------------- */

const LAYER_TEXT = {
  env: '环境层',
  asr: '识别层',
  score: '评分层',
  chain: '链路层',
  rule: '判定层',
};

/**
 * 生成一句人话归因，回答“这次判错到底是环境音、识别，还是分数规则”。
 */
export function buildDiag({ audio, parsed, word, verdict, fail, issues, th }) {
  const T = th || { good: 80, bad: 60 };
  let layer = 'rule';
  let cause;
  const extra = [];

  const dpRepeat =
    parsed && (parsed.phones || []).some(p => {
      const d = parseInt(p.dp, 10);
      return d === 32 || d === 64;
    });

  if (fail) {
    layer = 'chain';
    cause = `链路层：没拿到有效评测结果 —— ${fail}`;
  } else if (parsed && parsed.exceptInfo && parsed.exceptInfo !== 0) {
    layer = 'env';
    cause = `环境层：接口报录音异常 —— ${exceptText(parsed.exceptInfo)}`;
  } else if (issues && issues.length) {
    layer = 'env';
    cause = `环境层：${issues[0]}`;
  } else if (parsed && parsed.rejected) {
    layer = 'asr';
    cause = '识别层：引擎判定为乱读，未正常评分';
  } else if (audio && typeof audio.voiceSec === 'number' && audio.voiceSec > 0 && audio.voiceSec < 0.35) {
    layer = 'env';
    cause = `环境层：有效语音只有 ${audio.voiceSec} 秒，分数不可信，请重读`;
  } else if (dpRepeat && !(parsed.phones || []).some(p => {
    const d = parseInt(p.dp, 10);
    return d === 16 || d === 128;
  })) {
    layer = 'rule';
    cause = '录音里有重复朗读（增读/回读），分数被稀释，已放宽为存疑';
    extra.push('录音里读到多遍，建议重读一次干净的');
  } else if (parsed && parsed.total !== null && parsed.total < T.bad) {
    layer = 'score';
    cause = '评分层：分数低于错误线，看音素明细可区分真读错还是对齐抖动';
  } else if (parsed && parsed.total !== null && parsed.total < T.good) {
    layer = 'score';
    cause = '评分层：分数介于两线之间，判为存疑';
  } else {
    layer = 'rule';
    cause = '判定层：引擎在该词上给出了明确结论';
  }

  return {
    layer,
    layerText: LAYER_TEXT[layer],
    cause,
    issues: [...(issues || []), ...extra],
    audio: audio || null,
    api: parsed
      ? {
          total: parsed.total,
          phone: parsed.phoneScore,
          tone: parsed.toneScore,
          accuracy: parsed.accuracy,
          exceptInfo: parsed.exceptInfo,
          exceptText: parsed.exceptInfo === null ? null : exceptText(parsed.exceptInfo),
          rejected: parsed.rejected,
          timeLen: parsed.timeLen,
          fiveScale: parsed.fiveScale,
        }
      : null,
    phones: (parsed ? parsed.phones : []).map(p => ({
      content: p.content,
      type: p.isYun === '0' ? '声母' : p.isYun === '1' ? '韵母' : '—',
      tone: p.monoTone ? p.monoTone.replace('TONE', '') : '',
      perr: p.perr,
      perrText: perrText(p),
      dp: p.dp,
      dpText: dpText(p.dp),
      skipped: isZeroInitial(p),
      score: p.score,
    })),
    verdict,
  };
}

export function statusText(s) {
  return s === 'correct' ? '正确' : s === 'wrong' ? '读错' : s === 'doubt' ? '存疑' : '未读';
}

/**
 * 「请重读」判定：与 verdict 解耦。返回 null 或一句原因。
 *
 * 以下三种情况分数不可信，不能作为读错依据，前端应提示重读且不计入错词：
 *  - 讯飞拒识（is_rejected="true"）
 *  - 接口报录音异常（except_info ≠ 0：无语音/音量太小、信噪比太低、音频截幅等）
 *  - 有效语音过短（<0.35 秒）
 */
export function retakeReason(r, audio) {
  if (!r) return null;
  if (r.rejected) return '引擎未识别出有效朗读（拒识）';
  if (r.exceptInfo && r.exceptInfo !== 0) return `录音异常：${exceptText(r.exceptInfo)}`;
  if (
    audio &&
    typeof audio.voiceSec === 'number' &&
    audio.voiceSec > 0 &&
    audio.voiceSec < 0.35
  ) {
    return `有效语音只有 ${audio.voiceSec} 秒，太短`;
  }
  return null;
}
