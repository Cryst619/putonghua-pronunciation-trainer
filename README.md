# 普通话易错字批量跟读测评

面向普通话水平测试（PSC）备考者的跟读练习工具：一组词依次朗读，系统自动判定读音，只把读错的词汇总成针对性错词清单。浏览器采集音频、服务端调用[讯飞 ISE 语音评测（流式版）](https://www.xfyun.cn/services/ise)并完成判定，密钥只留在服务端。

Node.js ≥ 20 + **零第三方依赖**，前端单文件无需构建，开箱即用。

## 在线体验（已配好讯飞，打开即用）

不想自己搭环境的话，可以直接用已部署好的在线版（服务端已配置讯飞凭证）：

> https://putonghua-pronunciation-trainer.app.workbuddy.host/?sharecode=HKOAKNB4WN

打开后允许麦克风权限，就能按下面的「使用指南」开始练习。自己本地部署时，才需要按「快速开始」配置讯飞密钥。

## 使用指南（怎么练）

1. **打开页面**：用 Chrome / Edge（推荐）打开上面的在线链接，或本地 `http://127.0.0.1:8787`。首次会弹麦克风权限，点「允许」。
2. **选每组词数**：页面上方选 `15 词/组`、`30 词/组` 或 `50 词/组`，点「新的一组」会随机抽词（三类轮转，每次不一样）。
3. **开始朗读**：点「连续朗读」或「自动跳词」进入自动模式——**读完一个词，系统自动判停、自动评测、自动跳到下一个词**，不用手动点任何按钮。想手动也可点词卡朗读，或用「■ 停止录音」「下一个词 ▸」。
4. **读音读完才显示**：没读之前不显示拼音（避免照着念），评测后才显示标准拼音与得分。
5. **看错词清单**：一组读完，右侧「错词清单」只汇总读错的词，每条含标准拼音、错误类型（平翘舌 / 前后鼻音 / n/l / 声调错误 / 轻声 / 儿化 / 其他）、常见误读、纠正提示和得分明细。
6. **导出与纠正**：点「复制清单」或「导出 CSV」保存错词；若某词确实读对却被判错，点「其实读对了」可人工纠正。
7. **历史测评**：下方「历史测评」记录每次结果，点一行可回到那次测评；「显示全部拼音」可展开全部词的标准读音。
8. **辅助功能**：「麦克风自检」检测设备与音量；「本次诊断」显示有效语音时长、峰值、信噪比、削顶比例、except_info 与逐音素归因，用来区分是环境音、识别、评分还是判定规则的问题。

**常见提示**：`请重读` = 音频过短 / 无声 / 被讯飞拒识，不计入错词；`· 存疑` = 边界情况（如纯调型错、增读回读、环境音干扰），不直接判错；`· 读错` = 确认读错并进入错词清单。

## 功能特性

- **86 词内置词库**：来自 PSC《实施纲要》词语表与高频易错词清单，按「声母韵母 / 声调 / 多音字」三类轮转随机抽词，读音对照《现代汉语词典》第 7 版与《普通话异读词审音表》逐条核对。每组可选 15 / 30 / 50 词。
- **全自动朗读流程**：前端 VAD 端点检测，读完自动停止、自动评测、自动跳到下一个词；手机、桌面、跨浏览器均可使用。
- **拼音读完再显示**：未读时隐藏读音，评测后显示标准拼音，避免"照着念"。
- **明细解析与错误类型**：解析总分、声韵分、调型分，逐音节声母/韵母/声调分项，以及漏读 / 多读 / 替换标记；按 `data/error-types.json` 归类为平翘舌、前后鼻音、n/l、声调错误、轻声、儿化、其他（规则可自行修改，重启生效）。
- **错词清单与导出**：每条含标准拼音、错误类型、常见误读、纠正提示、得分明细；支持复制文本与导出 CSV。
- **请重读**：音频过短、无声或被讯飞拒识时提示"请重读"，不计入错词。
- **诊断面板**：显示有效语音时长、峰值、信噪比、削顶比例、except_info 与逐音素归因，帮助区分环境音 / 识别 / 评分 / 链路问题。
- **会话持久化**：评测记录存于本地 `data/sessions/`，支持人工纠正与跨会话统计。

## 快速开始

**Windows 最简单**：装好 Node.js ≥ 20 后，双击 `启动后端.bat`（首次运行会自动生成 `config.local.json` 模板，填好讯飞凭证后再双击一次即可，会自动打开浏览器）。

**命令行**（跨平台，无需 `npm install`，零第三方依赖）：

```bash
# 1. 需要 Node.js >= 20
node server/main.mjs
# 或 npm start
```

浏览器打开 `http://127.0.0.1:8787`。启动时终端会打印局域网访问地址（注意：非 HTTPS 的局域网地址会被浏览器禁止录音，练习请用 `localhost` 或部署到 HTTPS）。

### 配置讯飞凭证（本地部署才需要）

评测需要讯飞 ISE 的 `APPID / APIKey / APISecret`，获取步骤如下：

1. 打开 [讯飞开放平台控制台](https://console.xfyun.cn/)（官网 https://www.xfyun.cn/ 右上角「控制台」），注册并登录。
2. 首次需要**实名认证**（个人认证即可，会赠送免费额度；语音评测有免费调用次数，够练习用）。
3. 进入「**我的应用**」→「**创建新应用**」，随便填个应用名，创建。
4. 在应用里点「**添加服务**」，搜索并添加「**语音评测（流式版）**」（不是「声纹评测」，也不是「语音转写」）。
5. 回到应用详情，复制三项凭证：**`APPID`**、**`APIKey`**、**`APISecret`**。
   - ⚠️ 控制台若显示 `cn-east-1.ws-api.xf-yun.com/v1/private/s8e...`，那是「声纹评测」地址，**不要用**；本项目的评测地址固定为 `wss://ise-api.xfyun.cn/v2/open-ise`，无需修改。
   - ⚠️ 三项凭证等同于账号密码，别截图发人、别提交到公开仓库。

把模板复制一份并填入：

```bash
cp config.local.example.json config.local.json
```

编辑 `config.local.json`：

```json
{
  "host": "127.0.0.1",
  "port": 8787,
  "ise": {
    "appid": "你的APPID",
    "apiKey": "你的APIKey",
    "apiSecret": "你的APISecret",
    "url": "wss://ise-api.xfyun.cn/v2/open-ise"
  },
  "thresholds": { "good": 80, "bad": 60, "polyGood": 65, "segTolerance": 85 },
  "annotatePoly": true,
  "keepAudio": false
}
```

保存后重启服务即可。`config.local.json` 已在 `.gitignore` 中排除，不会进入版本库。

也可用环境变量覆盖：`HOST`、`PORT`、`ISE_APPID`、`ISE_APIKEY`、`ISE_APISECRET`、`ISE_WS_URL`。未配置凭证时服务仍能启动，仅评测接口返回 503 并给出提示。

### 麦克风与浏览器注意事项

- **录音只在安全上下文可用**：请用 `http://127.0.0.1:8787` 或 `localhost` 打开；局域网 IP（如 `http://192.168.x.x:8787`）在非 HTTPS 下浏览器会禁止录音，局域网/手机使用需部署到 HTTPS。
- **推荐 Chrome / Edge**，Safari 需允许麦克风且保持页面前台；用外放时可能因啸叫误判，建议戴耳机。
- **开了系统代理时**：若评测报 `WS_ERROR`，本服务已自动把讯飞域名加入 `NO_PROXY` 直连，一般无需额外设置。

## 目录结构

```
server/
  main.mjs      HTTP 入口：REST 路由、静态托管、限流、评测流程编排
  config.mjs    配置读取（环境变量 > config.local.json > 默认值）、阈值定义
  words.mjs     词库（86 词，三类）与抽词逻辑（三类轮转 + 洗牌）
  audio.mjs     音频规整：base64→PCM、重采样、端点检测、补静音、质量诊断
  ise.mjs       ★ 讯飞 ISE WebSocket 调用：HMAC-SHA256 签名、ssb/auw 协议帧
  judge.mjs     ★ 评测结果解析与判定：XML 解析、三档判定、明细标记、诊断归因
  errormap.mjs  错误类型归类（规则来自 data/error-types.json）
  store.mjs     会话 JSON 文件存储（data/sessions/，运行时生成，不入库）
  __tests__/    单元测试（judge / core / errormap）+ 全链路冒烟测试（smoke）
public/
  index.html    单文件前端：录音（VAD 自动判停）、词卡、错词清单、诊断面板
data/
  error-types.json  错误类型映射规则（可修改，重启生效）
API.md          全部 HTTP 接口与错误码
后端设计.md      架构、设计决策、数据模型、安全隐私
config.local.example.json  凭证配置模板
启动后端.bat      Windows 一键启动（自动打开浏览器）
```

## 技术要点（供二次开发 / AI 修改）

### 讯飞接口调用（`server/ise.mjs`）

- 地址：`wss://ise-api.xfyun.cn/v2/open-ise`（语音评测流式版）。⚠️ 控制台里的 `cn-east-1.ws-api.xf-yun.com/v1/private/s8e...` 是「声纹评测」，不是这个，别换。
- 鉴权：`buildWsUrl()` 用 HMAC-SHA256 对 `host / date / request-line` 签名拼 query。
- 协议：**ssb 参数帧 + auw 音频帧**（旧式 `business.language/domain` + `data.audio` 会被拒，报 10163）：
  - ssb 帧 business：`cmd=sub, ent, category=read_word, tte, ttp_skip, aue=raw, auf, rst, rstcd, ise_unite, plev, extra_ability, group`，text 为 `\ufeff`+词语；data 只放 `status:0`。
  - auw 帧：`cmd=auw, aus=1/2/4`，40ms/帧（640 samples @16k），音频首尾各补 300ms 静音（短词判分更稳）。
- 代理：Node 内置 WebSocket 会走系统代理，代理不支持 wss CONNECT 会报 WS_ERROR；`ise.mjs` 启动时把讯飞域名加进 `NO_PROXY` 强制直连。

### 判定逻辑（`server/judge.mjs`）— 改判定先读这里

返回 XML 用正则解析（`parseResult`）。以下都是踩过的坑，别回退：

1. **零声母占位音素**：零声母音节带 `content="_a"/"_u"` 的音素，`perr_msg=1` 是"没有声母"不是读错，且会拖低分数 → 必须排除（`isZeroInitial` + `zeroOnly` 补偿）。
2. **5 分制误换算**：只有三个分数同时 ≤5 才按 ×20 换算，否则按百分制原值（防止百分制 4.5 分被放大成 90）。
3. **except_info≠0**（28673 无语音 / 28680 信噪比低 / 28690 截幅等）→ 存疑或请重读，不判读错。
4. **三声调型错**（perr=2 且参考调 3）：引擎弱项，降级为存疑。
5. **纯调型错**：total≥88 正确、≥65 存疑、<45 才读错。
6. **增读/回读**（dp_message）：稀释分数，最多存疑并提示重读；与漏读并存才判读错。
7. **有效语音 <0.35s**：一律存疑 / 请重读，不看分数。
8. **单个声韵错且 total≥92** → 正确；`segTolerance`（默认 85）之上视为对齐抖动。

诊断归因 `buildDiag()` 的结论必须与 `judge()` 一致（层：env 环境音 / asr 识别 / score 评分 / chain 链路 / rule 规则）。

错误类型归类见 `server/errormap.mjs` 与 `data/error-types.json`。注意讯飞只返回"哪个音素错了"，不返回实际读成了什么，因此归类依据是报错音素所属的问题类别（如错在 zh/ch/sh → 平翘舌）。

## 测试

```bash
node --test server/__tests__/        # judge + core + errormap 单元测试
node server/__tests__/smoke.mjs      # 冒烟测试：真实起服务，校验接口与密钥不泄露
```

阈值在 `config.mjs` 的 `thresholds`（good / bad / polyGood / segTolerance）。评测失败必须显式 502（带错误码），不要吞成 200 + 存疑。词库读音以《现代汉语词典》第 7 版与《普通话异读词审音表》为准。

## 安全与隐私

- **密钥只在服务端**：浏览器只调 `/api/*`，不持有讯飞凭证；`config.local.json` 含真实密钥，已在 `.gitignore` 排除，绝不能提交到版本库或对外分享。
- **语音数据**：评测时音频会上传到讯飞云平台处理；本地会话记录（含发音）保存在 `data/sessions/`（同样已排除），可按需删除。
- 本工具定位为训练辅助与初筛，不输出普通话等级分。
