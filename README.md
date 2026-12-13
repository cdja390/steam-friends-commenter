# Steam 好友批量留言助手 (Steam Friends Commenter)

[![CI Tests](https://github.com/cdja390/steam-friends-commenter/actions/workflows/test.yml/badge.svg)](https://github.com/cdja390/steam-friends-commenter/actions/workflows/test.yml)
[![Version](https://img.shields.io/badge/version-3.4.1-66c0f4.svg)](https://github.com/cdja390/steam-friends-commenter/blob/main/CHANGELOG.md#341---2026-12-13)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](https://github.com/cdja390/steam-friends-commenter/blob/main/LICENSE)
[![Greasy Fork](https://img.shields.io/badge/Greasy%20Fork-%23609472-670000.svg)](https://greasyfork.org/zh-CN/scripts/609472-steam-%E5%A5%BD%E5%8F%8B%E6%89%B9%E9%87%8F%E7%95%99%E8%A8%80%E5%8A%A9%E6%89%8B)

面向 Steam 好友列表页的开源批量留言 UserScript（MIT 协议），专为**防重复发送、多账号隔离、跨标签页串行锁**以及**流畅的日常勾选体验**而设计，**仅用于 Steam 好友之间相互留言问候**。

> **⚠️ 使用边界 / Intended Use**: 本脚本**仅限于好友间日常问候与祝福，严禁用于垃圾广告、骚扰刷屏、钓鱼诈骗或任何非法用途**；详见 [免责声明 / DISCLAIMER.md](https://github.com/cdja390/steam-friends-commenter/blob/main/DISCLAIMER.md)。

> **English Summary**: An MIT-licensed Tampermonkey/Violentmonkey userscript for posting profile comments **strictly among Steam friends for friendly greetings** — featuring per-account isolated storage, cross-tab Web Locks / IndexedDB serialization, uncertain-receipt anti-duplicate protection, optional pre-send comment-board anti-duplicate reading (ordinary batch sends only — explicit single/batch retries bypass it), one-click verification of pending receipts, `{name}` public nickname templates, live progress/ETA countdown, and optional rate-limit cooldown. **Spam, abuse, and illegal use are strictly prohibited** (see [DISCLAIMER.md](https://github.com/cdja390/steam-friends-commenter/blob/main/DISCLAIMER.md)).

---

## 核心特性

* **多账号隔离与旧版无缝迁移**
  * 按当前登录 Steam 账号独立保存工作选取、已完成记录、失败/待核实记录、排除名单、已知好友、选取方案与留言草稿（`localStorage` 按账号隔离；发送间隔、界面偏好与文案模板全局共享）。
  * 首次遇到旧版单账号数据时弹出归属确认，不会误将旧名单混入新账号。
* **防重发与跨标签互斥锁**
  * 同一账号在同一浏览器内通过 `navigator.locks`（或 `IndexedDB` 升级连接后备）保证同一时间仅有一个发送/核验/修改批次运行：发送与核验都从开始一直持锁到队列收尾，中途不提前释放；多标签页间通过 `storage` 事件实时同步勾选与状态。
  * 派发前，脚本按账号和好友保存实际正文的校验值与时间（`fp_receipt:<account>:<id>`），并用原有的 `fp_inflight:<account>` 记录在途好友。任何一项写入失败都会暂停发送。校验记录不含正文原文，也不会写入失败 JSON。
  * 页面中断或回执不明确时，该好友会进入「待核实」。普通发送和默认批量重试会跳过这类好友。若手动补发遭到明确拒绝，先前的待核实记录仍保留。
  * 遇到连续两条不明回执或连续两条未识别服务器拒绝时自动暂停队列，并在日志旁提供 **`[打开留言区]` `[确认已送达]` `[单条补发]`** 原位快捷操作。
* **安全默认与防误触边界**
  * 首次安装默认**保持空选取且不强制打开 Steam 管理模式**（避免误操作）；点击面板「全选 / 仅选在线 / 反选」或页面「管理好友」即可开始勾选，如需打开空白页自动全选，可在「方案与维护」抽屉中勾选「打开页面无选取时自动全选」。
  * 自动隐藏高危管理按钮（`block` / `unblock` / `add_broadcast_moderator`），并对原生删除好友操作（`ExecFriendAction('remove')`）强制保留二次确认弹窗及发送期间拦截。
* **界面多语言与 Steam 回执兼容**
  * **双语界面（简体中文 / English）**：支持自动检测 Steam 页面语言（`<html lang>` / `Steam_Language` Cookie，缺省时默认为简体中文），也可通过面板右上角下拉框（`自动 (中/EN)` / `简体中文` / `English`）实时切换，偏好全局保存并在多标签页间同步（切换时自动保留草稿与日志）。
  * **跨语言记录兼容**：内部状态判定（待核实、HTTP 429 限频、不可留言拒绝）同时识别中/英双语记录，切换界面语言不影响已有失败列表或防重复逻辑。
  * **繁体中文（zh-TW）回执兼容**：额外识别 `不允許…新增留言`、`此帳戶的設定不允許`、`該用戶的個人資料`、`過於頻繁`、`無法再次張貼`、`請先登入` / `登入已過期` 等繁体写法，界面语言自动检测仍只输出简体中文或英文。
* **3.4.0 好友资料与个性化话术**
  * 点好友卡右下角的 ✎，填写私密备注、公开称呼、标签或单人专属话术。私密备注只在本地显示和搜索，绝不发送。`{name}` 使用 Steam 公开昵称，`{alias|朋友}` 优先使用你设置的公开称呼，再回退公开昵称或「朋友」。
  * 每位好友依次使用单人专属话术、按优先级命中的有效标签模板、全局草稿。发前预览显示话术来源，并在好友名旁单独显示私密备注摘要。发送中修改草稿会在本批结束后更新预览。可组合状态筛选、标签和关键词来缩小可见列表。
  * 在「方案与维护」抽屉管理标签绑定及优先级，或导出好友资料、规则和模板的 JSON 备份。备份含私密备注。导入合并到当前账号，优先保留导入资料（共最多 2500 条），采用备份中标签的相对优先级，保留已有同名模板。导入文件上限为 5 MB，补充的模板最多保留 5000 字符。
  * **EN**: Edit profiles from the pencil on each card and combine status, tag, and keyword filters. Custom messages take priority over tag templates and the global draft. `{alias}` uses your public salutation or the friend's public nickname. Private notes stay out of outgoing comments and are included in profile backups.
* **3.3.0 读板防重与一键核验**
  * **发前读板防重**可选「同文案跳过」或按 24 小时、7 天、30 天查重，默认关闭。开启后，脚本会读取好友最近 6 条主页留言，读板成功后再次核对名单。此时已取消勾选、已排除或不再符合条件的好友不会收到本次留言。已发出的请求无法撤回。
  * **读板只在普通批量发送时生效**：单条补发（`[单条补发]` / 失败列表单条重试）与「全部重试」等显式重试**绕过**读板直接发送；读板命中的好友仍占用本批次名额（与真实发送一起计入「单次上限」），不会额外补位，剩余人数继续留到下一批。
  * **读板出错时**，明确拒评的 `403` 记为「不可留言」，登录失效会暂停发送。遇到超时、`5xx` 或整页结构无法识别时跳过该好友，连续两次失败会暂停。部分留言可能缺少可识别的作者或时间，发前查重可能漏判。
  * **一键核验待核实**只读取最近 6 条留言。脚本用近 30 天内本机保存的派发记录核对作者、时间和正文。仅当本人留言出现在派发后 5 分钟内，且正文合并空白后的校验值与实际派发内容一致时，才会标记为已完成。修改草稿、切换模板或重新抽取随机分支不会改变比对依据。
  * **人工核对**适用于没有派发记录的旧版或导入数据、时间戳缺失、超出时间范围和读板未命中的情况。打开好友主页查看留言和时间，确认无误后在失败列表点「确认已送达」。设备时钟偏差较大时也可能需要人工核对。
* **3.2.0 交互升级**
  * **可折叠迷你栏**：标题栏右侧「收起 / 展开」按钮把模板、文案、快捷勾选、筛选、预览、日志与抽屉一并折叠，只留标题、状态胶囊、语言选择与进度条；偏好跨标签页同步，点击状态胶囊会自动展开。
  * **单次发送上限**：留言间隔行新增「单次上限」（`不限` / `10` / `20` / `30` / `50` / `100`），超限部分留在选取中等待下一批，间隔提示、发送确认与收尾日志都会注明剩余人数。
  * **卡片状态筛选**：「全部 / 待发 / 已选 / 失败 / 隐藏排除」五个胶囊只影响卡片显示（`.fp-filter-hidden`），不改动选取、排除与发送记录。
  * **随机文案与发前预览**支持 `{A|B|C}`，`{name|朋友}` 按昵称占位符解析。预览最多列出 10 位收件人，空闲时更改选取会同步刷新。预览是随机示例，实际派发时会重新抽取分支。
  * **真暂停 / 继续与桌面通知**：发送中可随时暂停（保留进度与跨标签锁、在途回执后不再派发）再继续；可选桌面通知在收尾时提示成功统计或停止原因。
* **顺手的日常交互体验**
  * **开启新一轮**：一键清空本轮已发送和可重发失败记录，同时**完整保留工作选取、排除名单、「回执待核实」与「不可留言」记录**。
  * **公开昵称与模板**使用好友卡中去掉 Steam 私人备注的公开昵称。旧缓存和失败 JSON 中的姓名只用于本地日志，不会填入 `{name}`、`{alias}` 或再次导出的失败文件。没有可用公开昵称时，建议用 `{name|朋友}` 指定默认称呼。保存或删除模板遇到存储故障时会提示失败。
  * **快捷勾选与纯 CSS 卡片角标**：支持「全选」「反选可见」「仅选在线/游戏中」「加选/减选当前可见」，并在卡片一角以纯 CSS 角标显示 `✓ 已发`、`🚫 排除`、`⚠️ 待核实`、`🔒 拒评`、`❌ 失败`。
  * **防丢草稿与挂机控制**：300ms 去抖自动保存草稿、`1000` 字上限提醒、`Ctrl/Cmd + Enter` 发送、进度条/每秒倒计时/`document.title` 状态同步，以及默认关闭的可选「随机浮动 ±20%」和「限频自动冷却 65 秒续发」。

---

## 安装与迁移说明

### 1. 安装环境
* **浏览器扩展**：[Tampermonkey](https://www.tampermonkey.net/) 或 [Violentmonkey](https://violentmonkey.github.io/)
* **适用页面**：`https://steamcommunity.com/id/<你的ID>/friends/` 或 `https://steamcommunity.com/profiles/<17位SteamID>/friends/`
* **Steam 语言支持**：当前脚本 UI 与回执分类完整支持 **简体中文** 与 **English** Steam 界面；非中/英文 `<html lang>` 默认显示英文 UI，若连续出现两条未识别拒绝，脚本会自动保守暂停。

### 2. 安装入口
* **Greasy Fork 一键安装（推荐）**：前往 [Greasy Fork (#609472)](https://greasyfork.org/zh-CN/scripts/609472-steam-%E5%A5%BD%E5%8F%8B%E6%89%B9%E9%87%8F%E7%95%99%E8%A8%80%E5%8A%A9%E6%89%8B) 点击「安装此脚本」（或直接访问 [安装直链](https://update.greasyfork.org/scripts/609472/Steam%20%E5%A5%BD%E5%8F%8B%E6%89%B9%E9%87%8F%E7%95%99%E8%A8%80%E5%8A%A9%E6%89%8B.user.js)）。
* **GitHub 开源仓库**：[cdja390/steam-friends-commenter](https://github.com/cdja390/steam-friends-commenter)（更新日志见 [CHANGELOG.md](https://github.com/cdja390/steam-friends-commenter/blob/main/CHANGELOG.md)）
* **唯一公开脚本入口**为 [`steam-friends-commenter.user.js`](https://github.com/cdja390/steam-friends-commenter/blob/main/steam-friends-commenter.user.js)（v3.4.1）。
* **GitHub Raw 直装**：直接点击 [Raw 安装链接](https://raw.githubusercontent.com/cdja390/steam-friends-commenter/main/steam-friends-commenter.user.js) 由 Tampermonkey / Violentmonkey 自动识别安装。

### 3. 从旧版（2.8.x / 2.9.0）迁移
* 本脚本刻意保留了 `fp_selected_ids`、`fp_sent_ids`、`fp_failed_ids`、`fp_excluded_ids`、`fp_known_ids`、`fp_schemes`、`fp_delay_sec` 等本地存储键名与导出 JSON 格式，**装入本脚本后会自动继承原有记录**。
* 由于本脚本使用独立 `@name` 与 `@namespace`，**安装前请先在脚本管理器中停用或卸载旧版脚本**，避免两个版本同时注入操作面板。

---

## 线上使用与发前提醒

1. **首次使用 `{name}` 占位符与在线筛选前**：建议先仅勾选 **1 位带私人备注的好友** 试发或查看发送确认框中的「首条渲染预览」，确认实际页面显示的公开昵称不包含私人备注后再批量发送。
2. **失败记录导入导出**沿用 `steam-friends-poster-failed` 格式，17 位 SteamID64 必须用 JSON 字符串表示。脚本会跳过数字形式的 ID，避免精度丢失。导入时，即使错误说明过长或同一好友出现多次，仍保留待核实提示。
3. **看到数据损坏提示时**，先备份提示中对应的原始值，再从可靠备份恢复该账号的已发、失败或排除名单，刷新页面并核对名单。直接清空这些数据可能让已留言或已排除的好友重新进入待发列表。

---

## 界面预览 (Screenshots)

以下为内置无头 Chrome 渲染的模拟好友页效果（仅使用虚拟演示数据，支持自动跟随 Steam 语言与实时切换）：

| 简体中文界面 | English UI |
| :---: | :---: |
| ![简体中文界面](https://raw.githubusercontent.com/cdja390/steam-friends-commenter/main/docs/screenshots/panel-zh.png) | ![English UI](https://raw.githubusercontent.com/cdja390/steam-friends-commenter/main/docs/screenshots/panel-en.png) |

---

## 本地测试

本项目内置离线 `jsdom` 回归测试与隔离无头 Chrome 测试（全程使用模拟请求与回执，不访问实际 Steam 或发送任何真实留言）：

```bash
npm install   # 安装开发依赖 jsdom、jquery、playwright-core（Node.js >= 20）
npm run check # 语法检查
npm test      # 运行离线回归与体感特性测试（jsdom）
npm run test:chrome # 运行无头 Chrome 测试（需本机已安装 Google Chrome / Chromium，或设置 CHROME_PATH）
npm run test:all    # 一次执行语法检查、jsdom 和 Chrome 测试
```

---

## 免责声明与禁止滥用说明 (Disclaimer & Acceptable Use)

> 完整中英文条款请阅读 [DISCLAIMER.md](https://github.com/cdja390/steam-friends-commenter/blob/main/DISCLAIMER.md)。

* **唯一适用范围（仅限好友问候）**：本脚本**仅用于 Steam 好友之间相互留言问候与节日祝福**（**Strictly for friendly greetings among Steam friends only**）。
* **严禁滥用与非法用途**：**严禁**将本脚本用于**垃圾广告、商业/灰产引流、骚扰刷屏、钓鱼诈骗、恶意链接分发**或任何**违反适用法律法规及平台规则**的用途（**Spam, harassment, phishing, commercial ads, and any illegal use are strictly prohibited**）。
* **平台合规与责任自担**：[Steam 订户协议（SSA §4.C）](https://store.steampowered.com/agreement/#4) 对未经授权的脚本/自动化交互有所限制，[Steam 在线行为规范](https://store.steampowered.com/online_conduct) 亦严禁垃圾信息与刷屏。本软件按「现状」提供，默认自带发送间隔（默认 4 秒，可调 `1–120` 秒）、每轮需手动确认且绝不在打开页面时自动发送；因滥用、违约或违法使用导致的评论限制、账号封禁或法律责任均由**使用者本人独立承担**。

---

## 致谢与灵感来源

* 本项目按 **[MIT License](https://github.com/cdja390/steam-friends-commenter/blob/main/LICENSE)** 开源发布（Author: `QALAN`）；发布或再分发时请自行核实所含全部衍生/重构代码均符合开源授权要求。
* 最初功能思路与早期灵感来源于 **Royalgamer06 / Revadike** 在 Greasy Fork 发布的 [Steam Community - Friends Poster (#26001)](https://greasyfork.org/en/scripts/26001-steam-community-friends-poster)（原页面未标注开源协议），特此致谢。
