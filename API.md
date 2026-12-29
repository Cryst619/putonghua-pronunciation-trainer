# 接口文档

> Base URL：`http://127.0.0.1:8787` ｜ 全部 `Content-Type: application/json; charset=utf-8`
> 静态页面挂在根路径 `/`，接口统一在 `/api/*` 下。

## 目录

| 方法 | 路径 | 用途 |
|---|---|---|
| GET | `/api/health` | 健康检查、词库与凭证状态 |
| GET | `/api/config` | 公开配置（不含密钥） |
| GET | `/api/words` | 词库列表，可按类别筛选 |
| POST | `/api/sessions` | 新建一次测评（抽 30 词） |
| GET | `/api/sessions` | 历史测评列表 |
| GET | `/api/sessions/:id` | 读一次测评的完整状态 |
| DELETE | `/api/sessions/:id` | 删除一次测评 |
| POST | `/api/sessions/:id/evaluate` | **核心**：提交一段录音，返回判定 |
| PATCH | `/api/sessions/:id/items/:wordId` | 人工纠正某个词的结论 |
| GET | `/api/stats` | 跨会话汇总：正确率、薄弱词 |

## 错误格式

所有非 2xx 响应都是同一结构：

```json
{
  "error": { "code": "AUDIO_NO_VOICE", "message": "没有检测到有效语音，请靠近麦克风重读" },
  "diag": { "...": "部分错误会附带诊断，便于定位" }
}
```

常用错误码：

| HTTP | code | 含义 | 处理建议 |
|---|---|---|---|
| 400 | `BAD_JSON` | 请求体不是合法 JSON | 检查前端序列化 |
| 400 | `WORD_NOT_IN_SESSION` | 词不在本次测评里 | 用会话返回的 `wordId` |
| 400 | `EMPTY_POOL` | 筛选条件下没词 | 放宽 `cats` |
| 400 | `BAD_VERDICT` | verdict 取值非法 | 只能是 correct/wrong/doubt |
| 404 | `NOT_FOUND` | 接口或会话不存在 | — |
| 413 | `BODY_TOO_LARGE` | 请求体超 8MB | 降低音频时长 |
| 422 | `AUDIO_NO_VOICE` | 整段静音 | 重读 |
| 422 | `AUDIO_TOO_SHORT` | 有效语音 < 0.1 秒 | 重读，读完再停 |
| 422 | `AUDIO_BAD_RATE` | 采样率不在 8k–96k | 检查采集参数 |
| 429 | `RATE_LIMITED` | 超过 60 次/分钟 | 等 `Retry-After` 秒 |
| 502 | `WS_ERROR` / `TIMEOUT` / `10163` … | 讯飞接口失败 | 错误码原样透传，便于排查 |
| 503 | `ISE_NOT_CONFIGURED` | 服务端没填凭证 | 填 `config.local.json` 后重启 |

---

## GET /api/health

```json
{
  "ok": true,
  "version": "1.0.0",
  "iseConfigured": true,
  "annotation": true,
  "thresholds": { "good": 80, "bad": 60, "polyGood": 65, "segTolerance": 88 },
  "words": {
    "count": 30,
    "source": "built-in",
    "byCat": { "声母韵母": 10, "声调": 10, "多音字": 10 }
  },
  "now": "2026-11-22T06:47:04.000Z"
}
```

`iseConfigured: false` 时页面应提示"服务端未配置凭证"，而不是让用户去读语音然后失败。

---

## GET /api/config

```json
{
  "iseConfigured": true,
  "thresholds": { "good": 80, "bad": 60, "polyGood": 65, "segTolerance": 88 },
  "limits": { "maxAudioBytes": 2097152, "minVoiceSec": 0.1, "evaluatePerMin": 60 },
  "note": "密钥只在服务端，本接口不会返回任何凭证。"
}
```

**这个接口永远不会返回 `apiKey` / `apiSecret`**，冒烟测试里有专门断言。

---

## GET /api/words

查询参数：`cat`，逗号分隔，可选 `声母韵母,声调,多音字`。

```json
{
  "total": 30,
  "categories": ["声母韵母", "声调", "多音字"],
  "byCat": { "声母韵母": 10, "声调": 10, "多音字": 10 },
  "source": "built-in",
  "items": [
    { "id": "w001", "w": "氛围", "p": "fēn wéi", "cat": "声母韵母",
      "wrong": "fèn wéi", "tip": "“氛”读 fēn，一声，不读 fèn" }
  ]
}
```

`wrong` 是常见误读，`tip` 是纠正提示——这两个字段是给错词清单用的，前端不要在朗读前就展示，否则等于给答案。

---

## POST /api/sessions

请求：

```json
{ "size": 30, "cats": ["多音字"], "shuffle": true }
```

| 字段 | 默认 | 说明 |
|---|---|---|
| `size` | 30 | 1–100，超出会被夹紧 |
| `cats` | `[]` | 空数组表示全类别 |
| `shuffle` | true | 是否打乱顺序 |

响应 `201`：

```json
{
  "session": {
    "id": "s20261122-144704-41c337",
    "createdAt": "2026-11-22T06:47:04.000Z",
    "thresholds": { "good": 80, "bad": 60, "polyGood": 65, "segTolerance": 88 },
    "stats": { "total": 30, "answered": 0, "correct": 0, "wrong": 0, "doubt": 0 },
    "words": [
      { "id": "w001", "w": "氛围", "p": "fēn wéi", "cat": "声母韵母",
        "wrong": "fèn wéi", "tip": "“氛”读 fēn，一声，不读 fèn" }
    ]
  }
}
```

会话 ID 格式为 `s{YYYYMMDD-HHmmss}-{6位hex}`，只允许 `[A-Za-z0-9_-]{6,40}`，防路径注入。

---

## POST /api/sessions/:id/evaluate ★

整个系统的核心接口。**一次请求 = 一个词 = 一次讯飞调用**。

请求：

```json
{
  "wordId": "w001",
  "sampleRate": 48000,
  "pcm": "AAAAAGQAZABk..."
}
```

| 字段 | 必填 | 说明 |
|---|---|---|
| `wordId` | 是 | 会话返回的 `id`，传 `w`（词面）也兼容 |
| `pcm` | 是 | **Int16 小端、单声道、base64**。原始 PCM，不是 WAV，不是压缩音频 |
| `sampleRate` | 否 | 实际采集采样率，默认 16000。传真实值，服务端会重采样。**别假装 16k** |

前端取 PCM 的典型写法：

```js
const actx = new AudioContext();            // 不要指定 sampleRate，让它用原生值
// ...采集...
const f32 = new Float32Array(allSamples);   // -1..1
const i16 = new Int16Array(f32.length);
for (let i = 0; i < f32.length; i++) {
  const s = Math.max(-1, Math.min(1, f32[i]));
  i16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
}
const pcm = btoa(String.fromCharCode(...new Uint8Array(i16.buffer)));
// sampleRate 传 actx.sampleRate
```

响应 `200`：

```json
{
  "wordId": "w001",
  "word": "氛围",
  "pinyin": "fēn wéi",
  "cat": "声母韵母",
  "verdict": "wrong",
  "statusText": "读错",
  "scores": { "total": 42.5, "phone": 38, "tone": 51, "accuracy": 45 },
  "diag": {
    "layer": "score",
    "layerText": "评分层",
    "cause": "评分层：分数低于错误线，看音素明细可区分真读错还是对齐抖动",
    "verdict": "wrong",
    "issues": [],
    "audio": { "nativeRate": 48000, "recSec": 1.62, "voiceSec": 0.71, "silencePct": 56,
               "peakDb": -8.2, "snrDb": 41.2, "clippedPct": 0, "sentSec": 1.31 },
    "api": { "total": 42.5, "phone": 38, "tone": 51, "exceptInfo": 0, "rejected": false },
    "phones": [
      { "content": "f", "type": "声母", "tone": "", "perr": 0, "perrText": "正确",
        "dp": 0, "dpText": "", "skipped": false, "score": 92 },
      { "content": "en", "type": "韵母", "tone": "1", "perr": 1, "perrText": "声韵母读错",
        "dp": 0, "dpText": "", "skipped": false, "score": 35 }
    ]
  },
  "ise": { "elapsedMs": 780, "annotated": false, "fellBack": null },
  "sessionStats": { "total": 30, "answered": 1, "correct": 0, "wrong": 1, "doubt": 0, "accuracy": 0 }
}
```

### 怎么读这个响应

**`verdict` 只有三个值，不要当二值用：**

| verdict | 含义 | 前端表现 |
|---|---|---|
| `correct` | 正确 | 绿 ✓，拼音可以放心显示 |
| `wrong` | 读错 | 红 ✗，进错词清单 |
| `doubt` | 存疑 | 黄 ?，**不进错词清单的"确定错误"分组**，单独列或提示重读 |

**`diag.layer` 告诉你该怪谁**：`env` 环境、`asr` 识别、`score` 评分、`chain` 链路、`rule` 判定。只有 `score` 那一层的错误才是真正的发音问题。

**`diag.phones[].skipped === true`** 表示这是零声母占位音素（`_a` 等），已被排除。前端要置灰，别标红——否则用户会以为 `爱` 的声母读错了。

**`ise.fellBack !== null`** 表示多音字标注试卷被拒、退回了纯文本重评。这时候多音字的判定可信度会低一些，可以提示用户。

**`scores.total` 是百分制**。`fiveScale` 字段在 `diag.api` 里，极少数情况下引擎返回 5 分制会被换算。

---

## PATCH /api/sessions/:id/items/:wordId

"其实我读对了"——人工纠正。**这条对阈值标定很关键**，你标得越多，越能看出是引擎问题还是阈值问题。

请求：

```json
{ "verdict": "correct", "note": "我确认读的是 jué sè" }
```

响应 `200`：

```json
{
  "ok": true,
  "item": {
    "verdict": "correct",
    "originalVerdict": "wrong",
    "overridden": true,
    "note": "我确认读的是 jué sè",
    "overriddenAt": "2026-11-22T06:50:00.000Z"
  },
  "stats": { "total": 30, "answered": 1, "correct": 1, "wrong": 0, "doubt": 0, "accuracy": 100 }
}
```

`originalVerdict` 保留引擎原始结论，不会被覆盖——这对后面分析"引擎在哪些词上系统性偏严"是唯一线索。

---

## GET /api/sessions/:id

```json
{
  "session": {
    "id": "s20261122-144704-41c337",
    "createdAt": "...", "updatedAt": "...",
    "thresholds": { "good": 80, "bad": 60 },
    "stats": { "total": 30, "answered": 12, "correct": 8, "wrong": 3, "doubt": 1, "accuracy": 67 },
    "words": [ "..." ],
    "items": {
      "w001": { "verdict": "wrong", "scores": {}, "diag": {}, "attempts": 1, "evaluatedAt": "..." }
    }
  }
}
```

刷新页面后用它恢复进度：`items` 里有 key 的词就是读过的。

## GET /api/sessions?limit=8

```json
{
  "items": [
    { "id": "s20261122-144704-41c337",
      "createdAt": "2026-11-22T06:47:04.000Z",
      "stats": { "total": 30, "answered": 12, "correct": 8, "wrong": 3, "doubt": 1, "accuracy": 67 },
      "size": 30 }
  ]
}
```

按修改时间倒序，最多 100 条。

## DELETE /api/sessions/:id

```json
{ "ok": true, "id": "s20261122-144704-41c337" }
```

## GET /api/stats

```json
{
  "sessions": 5,
  "answered": 108,
  "correct": 71,
  "accuracy": 66,
  "byCategory": {
    "多音字": { "answered": 40, "wrong": 12, "doubt": 5 },
    "声调":   { "answered": 35, "wrong": 9,  "doubt": 3 }
  },
  "weakWords": [
    { "w": "尽管", "p": "jǐn guǎn", "cat": "声调", "wrong": 4, "doubt": 1, "total": 4 }
  ]
}
```

`weakWords` 只列 `wrong > 0` 的词，按错误次数降序，最多 15 条。这是做"错题本"和"按弱项组卷"的数据基础。

---

## 完整调用示例

```js
const BASE = 'http://127.0.0.1:8787';

// 1) 建会话
const { session } = await (await fetch(BASE + '/api/sessions', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ size: 30, shuffle: true }),
})).json();

// 2) 读第一个词，采集完得到 i16（Int16Array）与 rate
const wordId = session.words[0].id;
const pcm = btoa(String.fromCharCode(...new Uint8Array(i16.buffer)));

const res = await fetch(`${BASE}/api/sessions/${session.id}/evaluate`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ wordId, pcm, sampleRate: rate }),
});
const data = await res.json();

if (!res.ok) {
  console.error('评测失败', data.error.code, data.error.message);
} else {
  console.log(data.word, data.statusText, data.scores.total, data.diag.cause);
}
```

## 调试建议

- 接口出问题时先看 `error.code`：`ISE_NOT_CONFIGURED` 是配置问题，`WS_ERROR`/`TIMEOUT` 是网络问题，`10163` 是讯飞参数校验问题，都不是你的代码写错了。
- `PATCH` 的人工纠正数据是最有价值的资产。跑够 50 个词后看 `/api/stats` 的 `weakWords`，能直接看出词库里哪些词连引擎都判不准——那批词应该调阈值或干脆移出词库。
