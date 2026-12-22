# Changelog

## [3.5.0] - 2026-12-22

- 增加 [使用导航](https://cdja390.github.io/steam-friends-commenter/)。可一键复制 F12 控制台代码、拖动或复制自带脚本的书签，也可直接安装油猴版或复制安装链接。
- 三个入口共用同一份脚本。手动入口检查 Steam 好友页，同一页面重复启动不会再次注册监听器。
- 增加离线 Chrome 测试，覆盖三种入口、复制内容、错误域名、移动端布局及加载失败重试。

## [3.4.2] - 2026-12-22

- 修复 Steam 好友页因 Prototype.js 覆盖 `Array.prototype.entries` 导致预览渲染和发送确认抛出错误、无法发送的问题。相关循环改为普通索引循环。
- 修复「仅好友可见」主页在发前读板和「一键核验待核实」时被读板接口的私密资料报错误判为私密而跳过的问题。仅在读板返回该报错时，同源请求一次好友主页，并在离线 `<template>` 中解析最近 6 条留言。
- 真正私密或没有留言板的主页改为新的 `unavailable` 状态，安全跳过，不写入已发或失败记录，也不计入连续读板失败暂停。

## [3.4.1] - 2026-12-13

- 旧版导入姓名和历史昵称缓存只用于本地展示。补发、称呼回退和失败导出只读取已分离的公开昵称。
- 读板成功后重新核对收件人，任务结束时同步选取。修复读板拒评写入失败后持续占用账号锁、改选后预览未更新的问题。
- 以实际派发内容的校验值和派发时间核验回执。无有效记录时提供人工确认。单条确认或跳过时先保存已完成状态，长错误说明与重复导入保留待核实提示。
- 已发、失败或排除名单损坏时保留原数据并暂停发送。模板保存和删除写入失败时提示存储错误。

## [3.4.0] - 2026-12-07

- 好友卡片新增资料编辑，可按账号保存私密备注、公开称呼、标签和单人专属话术。私密备注只用于本地显示与筛选，`{name}` 始终使用公开昵称，`{alias}` 优先使用公开称呼。
- 每位收件人的文案按「单人专属 → 有效标签模板 → 全局草稿」解析。可在高级区设置标签模板优先级，发前预览、发送确认、同文案查重和一键核验都使用逐人解析结果。
- 标签、关键词和既有状态筛选可叠加。高级区支持 JSON 备份与导入，导入合并当前账号的好友资料和规则，并仅补充缺少的模板。
- 批量预览单独弱化显示私密备注，发送中的草稿编辑会在本批结束后更新预览。英文发送确认明确提示检查 Steam 私人备注。
- 一键核验对有可用话术的好友要求整句命中。两小时兜底仅用于没有可用话术的好友，Spintax 比对超限时保留待核实。
- 资料导入优先保留备份条目并按实际保留数量计数，恢复备份中的标签相对优先级。导入文件上限为 5 MB，补充的模板最多保留 5000 字符。

## [3.3.0] - 2026-12-07

### Added & Changed
- **同源留言板读取（`parseProfileComments()` / `classifyBoardFetch()` / `fetchProfileComments()`）**：
  - 新增 `GET https://steamcommunity.com/comment/Profile/render/<steamID>/-1/`（`start: 0` / `count: 6`，25s 超时）读取好友最近 6 条主页留言。
  - 解析严格在 `document.createElement('template')` 中离线完成，**绝不挂载到 document**：作者优先按 `.commentthread_author_link[data-miniprofile]` 换算 SteamID64，回退仅解析 `.commentthread_author_link[href]` 的 `/profiles/<17位>/` 链接（绝不从留言正文链接误判作者）；时间戳取 `data-timestamp`；正文克隆后剥离 `script` / `style`、`<br>` 转空格并归一化空白。
  - `classifyBoardFetch()` 复用 `classifyPost()` 的 HTTP 状态、`rawResponse` JSON 解析、`postErrorText`、登录页/登录失效（含 `X-Final-URL`、`Please log in`、`您必須先登入`）与 `isCommentNotAllowedError` 规则，对 `total_count > 0` 但未解析出留言或异常标记的响应保守判为 `error`，输出 `rate` / `auth` / `denied` / `error` 四态。
- **发前读板防重（`#fp_board_check`）**：
  - 留言间隔行新增「发前读板」下拉：`关闭发前读板防重` / `查最新6条：同文案跳过` / `24h内已留跳过` / `7天内已留跳过` / `30天内已留跳过`，默认 `off`（不额外发请求），持久化在 `fp_ui_prefs.boardCheck`，发送期间禁用并跨标签同步。
  - 开启后 `sendNext()` 在写入 `fp_inflight:<account>` 与 `POST /comment/Profile/post/` **之前**先读板：命中同文案或时间窗内已留言则 `SentStore.add` + `FailedStore.remove` + 标记「读板判重跳过」，全程不发 POST、不占用在途记录；未命中才进入原发送流程。
  - 读板失败保守处理：`error` 只计跳过、**不写 `SentStore` / `FailedStore`**，连续两条即暂停（`stopBoardReadFailed`）；`rate` 沿用 65s 自动冷却续发（关闭冷却则首条即暂停）；`auth` 立即暂停；`denied` 记为不可留言。暂停期间读板成功会回退 `job.index`，恢复后重新读板再发，绝不在暂停中派发。
  - 发送确认弹窗新增读板提示行（明确「请求数翻倍」）。
- **一键核验「回执待核实」（`.fp-verify-uncertain`）**：
  - 失败列表的 `.fp-retry-controls` 内新增「🔍 一键核验待核实 N 条」，复用 `_posting` / `_job` / 跨标签锁 / `#fp_pause` / `#fp_abort` / 进度条 / `document.title`（`[🔍核验中 X/Y]`）/ `setPostingUI`（`核验中`）/ 桌面通知。
  - 逐条只读留言板（全程持有跨标签锁至队列收尾）：非空留言命中「本人 + 30 天内草稿精确匹配（含 Spintax 整句分支比对）」或「草稿为空时本人 + 2 小时内留言」即先写 `SentStore.add` 再移除 `FailedStore.remove`（写盘失败时保守保留待核实记录），并标记「已确认送达」；未命中或读板失败**原样保留**待核实记录，连续两条读板失败自动暂停；核验全程不发任何 POST，且拥有专属 `[✅核验完毕]` 标题与桌面通知。

## [3.2.0] - 2026-12-07

### Added & Changed
- **折叠迷你栏（`#fp_toggle_collapse` / `#fp_panel_body`）**：
  - 面板标题栏右侧新增「收起 / 展开」按钮，收起后仅保留标题、状态胶囊、语言选择与进度条，模板、文案、快捷勾选、筛选、预览、日志与抽屉全部隐藏。
  - 偏好写入 `fp_ui_prefs.collapsed` 并跨标签页 `storage` 同步；点击「待处理 / 排除 / 待发」状态胶囊会自动展开面板。
- **单次发送上限（`#fp_batch_limit`）**：
  - 留言间隔行新增「单次上限」下拉（`0 = 不限` / `10` / `20` / `30` / `50` / `100`），持久化在 `fp_ui_prefs.batchLimit`。
  - `computePostingPlan()` 现返回 `totalEligible` 与 `deferredByLimit`：超限时只派发前 N 位，间隔提示、发送确认、收尾日志均明确提示剩余人数留待下一批；上限为 `0` 时全部文案与 3.1.0 逐字节一致。
- **好友卡片状态筛选胶囊（`#fp_filter_bar`）**：
  - 新增「全部 / 待发 / 已选 / 失败 / 隐藏排除」五个筛选按钮（`_activeFilter`），仅通过 `.fp-filter-hidden` 影响卡片显示，不改动选取、排除与发送记录；筛选态在重绘后保留、切换账号时重置。
- **Spintax `{A|B|C}` 与发前预览（`#fp_preview_btn` / `#fp_preview_box`）**：
  - 文案支持 `{A|B|C}` 随机分支，`{name|朋友}` 占位符先解析昵称、再抽取 Spintax 分支（`hasSpintax()` 会先剔除 `{name...}`，不会误判）。
  - 新增「预览效果」按钮：列出最多 10 位待发收件人、公开昵称链接与渲染片段、无公开昵称回退标记、批量上限注记，并可用「🎲 换一批示例」（`#fp_preview_reroll`）重新抽取分支；全程不发请求。
- **真暂停 / 继续（`#fp_pause`）与桌面通知（`#fp_notify`）**：
  - 「暂停」按钮位于发送与中止之间：暂停时清空定时器但保持 `_posting` 与跨标签 Web Lock，在途请求回执后不再派发，进度文本与标题显示 `[⏸️已暂停]`；「继续」按是否有冷却剩余立即续跑或恢复倒计时。
  - 可选桌面通知（`fp_ui_prefs.desktopNotify`），首次开启请求浏览器授权，收尾时按成功/停止发送 `notifyDoneTitle` / `notifyStoppedTitle` 与统计正文，异常静默忽略。
- **繁体中文（zh-TW）Steam 回执兼容**：
  - `mentionsSendingAccount`、`isCommentNotAllowedError`、`isRateLimitedError` 与 `classifyPost` 的登录判定新增 `帳/戶/號`、`不允許…新增留言`、`此帳戶的設定不允許`、`該用戶的個人資料`、`過於頻繁`、`無法再次張貼`、`請先登入`、`登入已過期` 等繁体写法；`detectAutoLang()` 仍只返回 `zh` / `en`。

## [3.1.0] - 2026-12-06

### Added & Changed
- **免责声明与防滥用合规提示**：
  - 新增中英双语 [`DISCLAIMER.md`](./DISCLAIMER.md) 并强化 [`README.md`](./README.md)、脚本头部注释与面板底部 `#fp_disclaimer`（支持中/英实时切换），明确本脚本**仅用于 Steam 好友之间相互留言问候，严禁用于垃圾广告、骚扰刷屏、钓鱼诈骗或任何非法用途**，且因滥用或违约导致的风险与责任由使用者自行承担。
- **界面多语言兼容（简体中文 / English）**：
  - 自动跟随页面 `<html lang="...">` 与 `Steam_Language` Cookie（缺省页面仍保持简体中文），并在面板右上角提供 `#fp_lang_select`（自动 / 简体中文 / English）实时切换按钮。
  - 语言偏好持久化保存在 `fp_ui_prefs.lang`，发送期间禁用切换，跨标签页通过 `storage` 事件实时同步重绘，并在切换语言时无损保留当前输入框草稿与日志内容。
  - 全面双语化面板文案、提示气泡、`{name|朋友}` / `{name|friend}` 占位符、卡片纯 CSS 状态角标、进度条/ETA/`document.title`、确认/提示弹窗、导出/导入与日志。
- **跨语言失败记录与回执兼容**：
  - `isNetworkUncertainError`、`isRateLimitedError` 与 `isCommentNotAllowedError` 同时兼容中文与英文脚本生成的报错/待核实字符串，切换界面语言后已有 `FailedStore` 记录与抗重发判定依然完全一致。

## [3.0.0] - 2026-12-06

独立开源重构发布版（MIT License），采用独立脚本身份（`@name: Steam 好友批量留言助手`、`@author: QALAN`、`@namespace: https://github.com/cdja390/steam-friends-commenter`），将原思路来源 `Royalgamer06 / Revadike`（Greasy Fork #26001）保留为致谢。

### Added & Changed
- **安全默认行为**：首次安装打开好友页默认保持空选取（不再自动全选所有好友），如需自动全选可在高级抽屉勾选「打开页面无选取时自动全选」。
- **开启新一轮防重复加固**：`resetRoundProgress()` 现同时保留「回执待核实（可能已发送）」与「不允许添加留言」记录，仅清空已完成与可重发失败项。
- **跨标签实时同步**：监听 `storage` 事件，在空闲态实时同步同一账号其他标签页修改的选取、已发、失败、排除、方案、延迟、偏好与模板。
- **昵称与发送确认预览**：加固 `.nickname_block` 与在线状态文本剥离；发送确认弹窗展示前 5 位收件人预览，使用 `{name}` 时展示首条渲染预览与备注核对提醒。
- **非中/英文界面保守暂停**：连续收到两条未识别的服务器拒绝时自动暂停队列，防止未知语言报错空转耗尽队列。
- **体感与性能**：留言草稿输入改为 300ms 去抖（并在失焦/切页/提交前立即刷盘）；`updateCounter()` 与卡片角标刷新复用单次存储读取；完善 `@match` 元数据与开源仓库文档（`LICENSE`、`README.md`、`package.json`、`tests/`）。

## [2.9.0] - 2026-12-06 (Internal)
- 新增独立「开启新一轮」、公开昵称提取缓存与待核实原位快捷操作、发送进度条/倒计时/标题同步、草稿自动保存与字数预警、折叠抽屉与状态胶囊、反选/仅选在线/加减可见、纯 CSS 卡片状态角标、可选随机抖动与 429 自动冷却、文案模板与 `{name}` 占位符。

## [2.8.9] - 2026-12-05 (Internal)
- 新增按登录账号隔离存储、跨标签 Web Locks / IndexedDB 互斥锁、发件前在途持久化恢复、HTTP 403/5xx/超时待核实防重复（方案 C）及局部好友列表合并优化。

[![Powered by Alma](https://alma.now/badge.svg)](https://alma.now)
