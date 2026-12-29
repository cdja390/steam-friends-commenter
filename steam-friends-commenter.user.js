// ==UserScript==
// @name         Steam 好友批量留言助手
// @name:en      Steam Friends Commenter
// @icon         https://steamcommunity.com/favicon.ico
// @namespace    https://github.com/cdja390/steam-friends-commenter
// @author       QALAN
// @version      3.5.4
// @license      MIT
// @description  按 Steam 账号管理好友选取、排除、公开昵称缓存与文案模板，支持简体中文 / English 双语界面、跨标签串行发送、发前读板防重、一键核验待核实、进度倒计时及限频冷却续发。
// @description:en  Account-scoped Steam friends batch commenter with ZH/EN bilingual UI, cross-tab serialization, comment-board anti-duplicate reading, one-click verification of pending items, templates, and rate-limit cooldown.
// @homepageURL  https://github.com/cdja390/steam-friends-commenter
// @supportURL   https://github.com/cdja390/steam-friends-commenter/issues
// @match        https://steamcommunity.com/id/*/friends*
// @match        https://steamcommunity.com/profiles/*/friends*
// @include      /^https?:\/\/steamcommunity\.com\/(id\/[^\/]+|profiles\/7656119[0-9]{10})\/friends\/?$/
// @run-at       document-idle
// @grant        none
// ==/UserScript==

// Inspired by "Steam Community - Friends Poster" (Greasy Fork #26001, Royalgamer06 / Revadike).
// Independent MIT-licensed implementation by QALAN.
//
// DISCLAIMER / 免责声明:
// Strictly for friendly greetings among Steam friends only. Spam, harassment,
// phishing, commercial advertising, abuse, and any illegal use are strictly
// prohibited. Provided "AS IS"; all risks and liabilities rest solely with the user.
// 仅用于 Steam 好友之间相互留言问候，严禁用于垃圾广告、骚扰刷屏、钓鱼诈骗或任何非法用途；
// 因不当使用或滥用产生的一切风险与责任均由使用者自行承担。

(function () {
    'use strict';

    const $ = window.$J || window.jQuery;
    if (!$) {
        console.error('[Steam Friends Commenter] jQuery not found; exiting.');
        return;
    }

    // Console, bookmarks and userscript managers can start in different JS worlds.
    // Set a shared marker before delayed initialization registers any listeners.
    const root = document.documentElement;
    if (root.hasAttribute('data-sfc-started') || document.getElementById('fp_poster_gui')) return;
    root.setAttribute('data-sfc-started', '1');

    const DELAY_DEFAULT = 4;
    const DELAY_MIN = 1;
    const DELAY_MAX = 120;
    const COMMENT_MAX_LEN = 1000;
    const RATE_COOLDOWN_SEC = 65;
    const DELAY_KEY = 'fp_delay_sec';
    const STORE_KEY = 'fp_selected_ids';
    const SENT_KEY = 'fp_sent_ids';
    const FAILED_KEY = 'fp_failed_ids';
    const EXCLUDE_KEY = 'fp_excluded_ids';
    const KNOWN_KEY = 'fp_known_ids';
    const NEW_FRIENDS_KEY = 'fp_new_friend_ids';
    const MANUAL_KEY = 'fp_manual_sel';
    const SCHEMES_KEY = 'fp_schemes';
    const SCHEME_CURRENT_KEY = 'fp_scheme_current';
    const legacyOwnerKey = 'fp_legacy_owner';
    const draftKey = 'fp_draft_msg';
    // 老标签页可能仍用旧缓存回填正文。只读旧缓存，卡片公开昵称和导入显示名各自保存。
    const legacyNamesKey = 'fp_name_cache';
    const publicNamesKey = 'fp_public_names_v1';
    const importedNamesKey = 'fp_imported_names_v1';
    const templatesKey = 'fp_msg_templates';
    const profilesKey = 'fp_friend_profiles';
    const tagRulesKey = 'fp_tag_rules';
    const prefsKey = 'fp_ui_prefs';
    const BATCH_LIMIT_VALUES = [0, 1, 10, 20, 30, 50, 100];
    const CARD_FILTERS = ['all', 'pending', 'selected', 'failed', 'hide_excluded'];
    const PREVIEW_LIMIT = 10;
    let _activeFilter = 'all';
    let _activeTagFilter = '';
    let _activeSearchQuery = '';
    let _searchTimer = null;
    let _profileRefreshPending = false;
    let _filteringCards = false;
    let dataAccount = '';
    let accountSuffix = '';
    let bindingAccount = '';
    let accountError = '';
    let _manualSel = false;
    let followAll = false;
    let _posting = false;
    let _postingLockLang = '';
    let _uiLang = '';
    let _lastJobSummary = null;
    let _job = null;
    let _origTitle = document.title || '';
    let _titlePatched = false;

    function scoped(key) {
        return key + accountSuffix;
    }

    function accountMatches() {
        return !!dataAccount && currentAccount() === dataAccount;
    }

    function markManual() {
        _manualSel = true;
        followAll = false;
        try {
            sessionStorage.setItem(scoped(MANUAL_KEY), '1');
            sessionStorage.removeItem(scoped('fp_follow_all'));
            localStorage.setItem(scoped('fp_keep_empty'), '1');
        } catch { /* ignore */ }
    }

    function clearManual() {
        _manualSel = false;
        followAll = true;
        try {
            sessionStorage.removeItem(scoped(MANUAL_KEY));
            sessionStorage.setItem(scoped('fp_follow_all'), '1');
            localStorage.removeItem(scoped('fp_keep_empty'));
        } catch { /* ignore */ }
    }

    function loadPrefs() {
        try {
            const raw = JSON.parse(localStorage.getItem(prefsKey) || '{}');
            if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
            return raw;
        } catch {
            return {};
        }
    }

    function savePrefs(patch) {
        try {
            const next = Object.assign({}, loadPrefs(), patch);
            localStorage.setItem(prefsKey, JSON.stringify(next));
        } catch { /* ignore */ }
    }

    function getLangPref() {
        const lang = loadPrefs().lang;
        return lang === 'zh' || lang === 'en' ? lang : 'auto';
    }

    function detectAutoLang() {
        const htmlLang = (document.documentElement?.lang || '').trim();
        if (htmlLang) return /^zh\b/i.test(htmlLang) ? 'zh' : 'en';
        const cookieMatch = /(?:^|;\s*)Steam_Language=([^;]+)/i.exec(document.cookie || '');
        if (cookieMatch) {
            let steamLang = '';
            try { steamLang = decodeURIComponent(cookieMatch[1] || '').trim(); }
            catch { return 'zh'; }
            if (steamLang) return /chinese|zh/i.test(steamLang) ? 'zh' : 'en';
        }
        return 'zh';
    }

    function resolveLang() {
        const pref = getLangPref();
        return pref === 'auto' ? detectAutoLang() : pref;
    }

    function currentLang() {
        if (_postingLockLang) return _postingLockLang;
        return resolveLang();
    }

    const I18N = {
        zh: {
            headerTitle: 'Steam 好友批量留言助手',
            headerAutoSave: '✓ 勾选实时自动保存',
            langAuto: '自动 (中/EN)',
            langTitle: '切换脚本界面语言（自动跟随 Steam 页面语言）',
            tplDefaultOpt: '— 常用文案模板 —',
            tplNamePlaceholder: '模板名，如：节日祝福',
            tplSaveBtn: '保存模板',
            tplDelBtn: '删模板',
            insertNameBtn: '插入 {name}',
            insertNameTitle: '发送时自动替换为好友公开昵称，未读取到时回退为默认称呼',
            insertAliasBtn: '插入 {alias}',
            insertAliasTitle: '填入为好友设置的公开称呼，留空时使用好友公开昵称',
            aliasSnippet: '{alias|朋友}',
            alertMissingPerFriendTemplate: '有 {n} 位收件人缺少有效话术。请补充全局文案、单人专属话术或标签模板。',
            confirmProfileSources: '话术来源：单人专属 {custom} 人、标签模板 {tag} 人、全局默认 {global} 人',
            confirmMissingRule: '其中 {n} 位好友绑定的模板缺失或为空，已回退到全局文案。',
            sourceCustom: '专属话术',
            sourceTag: '标签：{tag} → {template}',
            sourceGlobal: '全局文案',
            sourceMissing: '缺少文案',
            cardCustom: '✦ 专属',
            cardRule: '🏷️ 模板',
            profileEdit: '编辑好友资料',
            profileNote: '私密备注（仅自己可见，绝不发送）',
            profileAlias: '公开称呼（仅在文案含 {alias} 时发送，留空回退公开昵称）',
            profileTags: '标签（用逗号分隔，最多 8 个）',
            profileCopyTemplate: '复制模板',
            profileCustom: '单人专属话术（留空则按标签绑定或全局文案；支持 {name} / {alias} / {A|B}）',
            profilePreview: '实际发送预览',
            profileSave: '保存',
            profileClear: '清空资料',
            profileCancel: '取消',
            logProfileSaved: '已保存好友资料。',
            logProfileCleared: '已清空好友资料。',
            alertProfileStorage: '无法保存全部设置。请检查浏览器存储空间或权限。',
            alertProfileInvalid: '好友资料、标签或模板无效。',
            tagFilterAll: '全部标签',
            tagFilterProfile: '有备注或专属话术',
            tagFilterCustom: '有单人专属话术',
            tagFilterUntagged: '未打标签',
            searchFriends: '搜索昵称、ID、备注、称呼或标签',
            tagRuleLabel: '标签模板',
            ruleSelectTag: '选择标签',
            ruleBind: '绑定',
            ruleUnbind: '解绑',
            ruleMoveUp: '提高优先级',
            ruleMoveDown: '降低优先级',
            ruleMissing: '模板缺失或为空',
            profileBackup: '好友资料备份',
            profileExport: '导出资料',
            profileImport: '导入资料',
            alertInvalidProfileBackup: '文件不是有效的好友资料备份。',
            alertProfileImportTooLarge: '好友资料备份不能超过 5 MB。',
            confirmProfileAccount: '此备份来自账号 {from}。要导入到当前账号 {to} 吗？',
            confirmProfileImport: '合并 {profiles} 份好友资料和 {rules} 条标签规则，同名资料和规则采用导入内容。\n补充 {templates} 个缺失的模板，保留现有同名模板。继续吗？',
            logProfileImported: '已导入 {profiles} 份资料、{rules} 条规则和 {templates} 个模板，跳过 {skipped} 条无效或超限记录。',
            nameSnippet: '{name|朋友}',
            clearMsgBtn: '清空文案',
            charHint: '字数 {len} / {max}',
            charHintWarn: '字数 {len} / {max}（接近上限）',
            charHintOver: '字数 {len} / {max}（⚠️ 超出上限，可能被拒绝）',
            textareaPlaceholder: '在这里输入留言内容…（自动保存草稿，支持 {name|朋友} 占位符，Ctrl + Enter 发送）',
            delayLabel: '留言间隔',
            delayUnit: '秒',
            delayQuick: '快捷',
            jitterLabel: '随机浮动 ±20%',
            jitterTitle: '开启后每条等待时间在设定秒数的 ±20% 范围内随机浮动（最低 1 秒）',
            autoCooldownLabel: '限频自动冷却续发',
            autoCooldownTitle: '首次遇到 HTTP 429 或频繁提示时自动冷却 {sec} 秒后重试当前好友，连续两次再暂停',
            waitEstimate: ({ count, sec }) => (count > 1 ? `，间隔合计 ${(count - 1) * sec} 秒（另计请求耗时）` : ''),
            durSec: '{s}秒',
            durMin: '{m}分',
            durMinSec: '{m}分{r}秒',
            durHourMin: '{h}小时{m}分',
            delayHint: '每条间隔 {sec} 秒 · 当前待发 {pending} 人{est}{jitter}',
            jitterNote: '（±20% 随机浮动）',
            progressInit: '准备发送…',
            submitSend: '向已选好友发送留言',
            submitSending: '发送中',
            submitRetrying: '重试中',
            abortBtn: '中止',
            resetRoundBtn: '开启新一轮',
            resetRoundTitle: '仅清空本轮已发及可重试失败记录，完整保留当前选取、排除名单与不可留言记录',
            viewFailedBtn: '查看失败/可疑项',
            clearLogBtn: '清空日志',
            quickSelectLabel: '快捷勾选',
            selectAllBtn: '全选',
            invertSelBtn: '反选可见',
            selectOnlineBtn: '仅选在线/游戏中',
            selectVisibleBtn: '加选当前可见',
            unselectVisibleBtn: '减选当前可见',
            clearSelBtn: '清除全部选取',
            clearSelBtnTitle: '仅取消全部勾选，保留已发送、失败与不可留言记录；重置本轮进度请用「开启新一轮」',
            drawerAdvancedSummary: '📂 方案管理 · 排除名单 · 失败导入/导出与维护',
            schemeLabel: '选取方案',
            schemeDefaultOpt: '— 选择方案 —',
            schemeEmptyOpt: '{name}（空）',
            schemeCountOpt: '{name}（{n} 人）',
            schemeNamePlaceholder: '方案名称，如：删除用',
            schemeSaveBtn: '保存为方案',
            schemeLoadBtn: '载入方案',
            schemeExcludeBtn: '载入为排除',
            schemeDelBtn: '删除方案',
            excludeMaintLabel: '排除与维护',
            saveExcludeBtn: '未勾选存为排除',
            clearExcludeBtn: '清空排除',
            saveSelBtn: '保存选取',
            restoreSelLink: '恢复选取',
            exportFailedBtn: '导出失败',
            importFailedBtn: '导入失败',
            purgeNaBtn: '清除不可留言',
            autoSelectOpenLabel: '打开页面无选取时自动全选',
            autoSelectOpenTitle: '默认关闭以防陌生用户误全选；开启后打开空白好友页将自动勾选所有非排除好友',
            drawerHelpSummary: '❓ 规则说明与防误触边界（点击展开）',
            helpItems: ({ delayMin, delayMax }) => [
                '首次安装默认保持空选取与未强制开启管理模式以防误操作；点击面板「全选 / 仅选在线 / 反选」或 Steam「管理好友」即可开始勾选（也可在高级面板开启「打开页面无选取时自动全选」）。',
                '开启新一轮仅清空本轮已完成记录与可重发失败项，完整保留当前工作选取、排除名单、「回执待核实」与「不可留言」记录。',
                '可通过「未勾选存为排除」「载入为排除」「清空排除」维护排除名单；「全选」按排除名单勾上其余好友（含稍后加载的卡片）。',
                '「反选可见 / 加选当前可见 / 减选当前可见」仅作用于当前未被搜索隐藏的卡片并保留未加载好友；「仅选在线/游戏中」会切换为当前可见的在线/游戏中非排除好友。',
                `留言间隔 ${delayMin}–${delayMax} 秒（记住上次设置）；可选「随机浮动 ±20%」与「限频自动冷却续发」。目前回执识别覆盖简体中文 / English Steam 界面，遇连续两条未识别拒绝会自动暂停。`,
                '普通发送和默认「全部重试」跳过「可能已发送」；发送期间每条请求前写入在途保护，连续两条不明回执或不明 HTTP 403 会暂停并待核实。',
                '导出/导入支持脚本 JSON 与旧版数组（17 位数字 ID 请导出为带双引号的字符串），导入会跳过已完成记录。',
                '合规边界：本脚本仅用于好友之间相互留言问候，严禁用于垃圾广告、骚扰刷屏、钓鱼诈骗或任何非法用途；一切使用风险由使用者自行承担。'
            ],
            disclaimerBanner: '⚖️ 免责声明：本脚本仅用于 Steam 好友之间相互留言问候，严禁用于垃圾广告、骚扰刷屏、钓鱼诈骗或任何非法用途；因滥用或违反平台条款产生的一切风险与责任由使用者自行承担。',
            creditBy: '作者 QALAN · GitHub 项目',
            creditSteam: 'Steam 主页（欢迎各位加我的好友~）',
            priorUncertainNote: '（先前请求可能已发送，仍待核实）',
            errWaitIdle: '请在当前任务结束或中止后操作',
            navReasonAccount: '账号变化',
            navReasonJobEnd: '任务结束',
            navReasonStart: '启动',
            navReasonClick: '导航点击',
            navReasonRestore: '页面恢复',
            navReasonContainer: '容器变化',
            navReasonList: '好友列表替换',
            errRemoveWhilePosting: '发送期间不能删除好友，请先中止',
            confirmRemoveFriends: '确定将选中的 {n} 位好友从好友列表中移除？\n\n此操作会解除好友关系，不可撤销。',
            removeBtnTitle: '点击后会弹出二次确认，确认后才会删除',
            logListEmptyKeepSaved: '好友列表仍为空，已保留上次保存的选取',
            logDefaultSelectedAll: '已默认全选 {selectedN} 人',
            logDefaultSelectedExcluded: '（排除 {excludedN} 人）',
            logDefaultSelectedNew: '，其中新勾选 {newlyTicked} 人',
            logNoSavedSelection: '没有已保存的选取记录，请先勾选好友或点击「保存选取」',
            logRestoredSelection: '已恢复选取 {found}/{total} 人',
            logRestoredMissing: '（{missing} 人当前列表中未找到，记录仍保留）',
            logAutoRestoreFailed: '自动恢复选取失败（好友列表可能未完全加载），可点击「恢复选取」手动尝试',
            logListEmptyKeepWork: '好友列表仍为空，已保留工作选取',
            confirmClearOnSave: '当前没有勾选任何好友，保存将清空已保存的选取。确定？',
            logSaveNeedsManage: '已切回管理模式并恢复勾选，请核对后再点一次保存',
            logSavedSelection: '已保存工作选取 {total} 人，其中未加载的 {retained} 人已保留',
            logNoVisibleCards: '当前没有可见的好友卡片，未改动选取',
            logInvertedSel: '🔀 已反选当前可见 {total} 人：新勾选 {ticked} 人，取消 {unticked} 人（共已选 {selected} 人）',
            logOnlineOnly: '🟢 已仅选当前可见的在线/游戏中好友 {count} 人',
            logOnlineOnlyEx: '（跳过排除名单 {ex} 人）',
            logAddedVisible: '➕ 已将当前可见 {vis} 人加入选取（新增 {changed} 人，共 {total} 人）',
            logAddedVisibleEx: '；其中 {ex} 人在排除名单中，发送时会自动跳过',
            logRemovedVisible: '➖ 已从选取中移除当前可见 {vis} 人（移出 {changed} 人，剩余 {total} 人）',
            logResetNothingUncertain: '当前没有可重置的本轮已发或常规失败记录；仍有 {n} 条「待核实（可能已发送）」记录保留，请先核对好友主页',
            logResetNothingNa: '当前没有可重置的本轮已发或常规失败记录（已保留 {n} 条「不允许添加留言」默认跳过记录）',
            logResetNothingEmpty: '当前没有本轮已发记录或待处理失败项，可直接发送',
            confirmResetTitle: '确定重置本轮发送进度，开启新一轮留言？',
            confirmResetDone: '- 清空本轮已完成记录：{n} 人',
            confirmResetClearable: '- 清空可重发失败记录（如限频/普通拒绝）：{n} 条',
            confirmResetKeepSel: '- 完整保留当前工作选取（{sel} 人）与排除名单（{ex} 人）',
            confirmResetKeepUncertain: '- 保留「回执待核实（可能已发送）」防重复记录：{n} 条',
            confirmResetKeepNa: '- 保留「不允许添加留言」默认跳过记录：{n} 条',
            keptUncertainNote: '保留待核实 {n} 条',
            keptNaNote: '保留不可留言 {n} 条',
            logResetDone: '🔄 已重置本轮已发进度（保留工作选取 {sel} 人{notes}），可开始新一轮留言',
            alertSchemeNameRequired: '请输入方案名称，例如：周末批次',
            alertSchemeNameTooLong: '方案名称请控制在 40 个字符以内',
            confirmSaveEmptyScheme: '当前页面勾选为 0 人，将保存为空方案「{name}」。\n之后载入该方案会清空勾选，方便重新勾选要删除的好友。\n现在不会改动工作选取（仍为 {sel} 人）。确定？',
            confirmOverwriteScheme: '方案「{name}」已存在（{oldN} 人），要用当前 {newN} 人覆盖吗？',
            confirmOverwriteSchemeEmpty: '方案「{name}」已有 {oldN} 人。当前页面勾选为 0 人，保存会把它改成空方案。\n现在不会改动工作选取（仍为 {sel} 人）。确定覆盖？',
            logSavedEmptyScheme: '已保存空方案「{name}」（载入后会清空勾选）',
            logSavedScheme: '已保存方案「{name}」，共 {n} 人',
            logSavedSchemeRetained: '（含未加载的 {n} 人）',
            alertSelectSchemeLoad: '请先在下拉框中选择要载入的方案',
            alertSchemeNotFound: '找不到方案「{name}」',
            confirmLoadEmptyScheme: '载入空方案「{name}」将清空当前勾选和工作选取（{sel} 人），方便重新勾选要删除的好友。\n发送记录不会被清除。确定？',
            confirmLoadScheme: '载入「{name}」（{n} 人）会替换当前工作选取（{sel} 人）。\n发送记录不会被清除。确定？',
            logLoadedEmptyScheme: '已载入空方案「{name}」，勾选已清空，可重新勾选要删除的好友',
            logLoadedScheme: '已载入方案「{name}」，共 {n} 人',
            alertSelectSchemeExclude: '请先在下拉框中选择要作为排除名单的方案',
            confirmLoadSchemeExclude: '将方案「{name}」（{n} 人）载入为排除名单。\n之后默认全选时不会勾这些人，其余好友（含新加好友）会自动勾上。\n确定？',
            logLoadedSchemeExclude: '已把方案「{name}」载入为排除名单，共 {n} 人',
            logListEmptyKeepExclude: '好友列表仍为空，已保留排除名单',
            confirmClearExcludeSave: '当前没有未勾选的好友，保存将清空排除名单。确定？',
            logSavedUncheckedExclude: '已保存当前列表中未勾选的 {unchecked} 人为排除，保留未加载的 {retained} 人',
            logExcludeAlreadyEmpty: '排除名单本来就是空的',
            confirmClearExclude: '确定清空排除名单（{n} 人）？\n清空后点「全选」会勾上所有好友。',
            logClearedExclude: '已清空排除名单',
            alertSelectSchemeDel: '请先选择要删除的方案',
            confirmDelScheme: '确定删除方案「{name}」？\n当前工作选取不会被删除。',
            logDeletedScheme: '已删除方案「{name}」',
            alertTplEmpty: '请先在留言框输入要保存的文案内容',
            promptTplName: '请输入模板名称（例如：节日祝福）：',
            alertTplTooLong: '模板名称请控制在 30 个字符以内',
            confirmOverwriteTpl: '模板「{name}」已存在，确定用当前文案覆盖？',
            logSavedTpl: '💾 已保存文案模板「{name}」',
            alertSelectTplDel: '请先在下拉框中选择要删除的模板',
            alertTplNotFound: '找不到模板「{name}」',
            confirmDelTpl: '确定删除文案模板「{name}」？',
            logDeletedTpl: '🗑️ 已删除文案模板「{name}」',
            badgeExcluded: '🚫 排除',
            badgeUncertain: '⚠️ 待核实',
            badgeDenied: '🔒 拒评',
            badgeFailed: '❌ 失败',
            badgeSent: '✓ 已发',
            confirmClearSelWarn: '\nℹ️ 当前有 {n} 条「回执待核实（可能已发送）」记录，清除选取不会删除它们，仍会自动跳过。',
            confirmClearSel: '确定清除当前工作选取？\n（仅取消全部勾选；已发送、失败、待核实与不可留言记录都会保留，已保存的方案不会删除。如需重置本轮进度，请使用「开启新一轮」）{warn}',
            logClearedSel: '已清除当前工作选取（发送、失败与不可留言记录均保留，方案未删除）',
            staleSelBtn: '清理已失效 {n}',
            staleSelTitle: '有 {n} 位已保存的选取不在当前好友列表中（可能已被删除好友或尚未加载），点击仅从选取中移除这些 ID',
            confirmCleanStale: '从当前选取中移除以下 {n} 位不在当前好友列表中的已失效 ID？\n{list}\n（仅移除这些选取，其余选取与发送、失败、不可留言记录都不变；清理后可在日志中撤销）',
            logCleanedStale: '已从选取中移除 {n} 位已失效的 ID（其余选取与发送记录不变）',
            staleSelBtnWaiting: '清理已失效（待列表加载完）',
            staleSelWaitingTitle: '好友列表尚未确认完整加载（仍在加载、只加载了一部分或读不到好友总数），暂不能清理，以免误删有效选取',
            logStaleNotComplete: '好友列表尚未确认完整加载，未清理任何选取；请等列表加载完成后重试',
            undoStaleLink: '[撤销清理]',
            logUndoStale: '已撤销清理，恢复 {n} 位选取',
            selectNewBtn: '勾选新好友 ({n})',
            selectNewTitle: '勾选首次出现的新好友（不含排除名单）；新好友在手动选取模式下不会被自动勾选',
            logSelectedNew: '已勾选 {n} 位新好友（排除名单中的新好友不会勾选）',
            badgeNewFriend: '新',
            confirmResetBoardWindow: '⚠️ 发前读板当前为「{mode}」：开启新一轮后，该时间窗内已留言过的好友在发送前仍会被读板跳过。',
            confirmResetBoardWindowSwitch: '确定 = 开启新一轮，并把发前读板切换为「{same}」；取消 = 保持当前设置，不开启新一轮。',
            logResetBoardSwitched: '已将发前读板切换为「{same}」，连续节日发送不会再因时间窗被整批跳过',
            resetRoundKeepBtn: '开启新一轮，保留原判重设置（{mode}）',
            resetRoundSwitchBtn: '开启新一轮，切换为「{same}」',
            resetRoundCancelBtn: '取消操作',
            confirmBoardCheckOffTip: '提示：发前读板防重当前为关闭；若曾清除记录或更换浏览器，建议开启「同文案跳过」以避免重复留言。',
            resolvedConfirmed: '✓ 已确认送达',
            resolvedSkipped: '⏭️ 已跳过',
            logConfirmedSent: '✓ 已核实 {link} 留言送达，标记为已完成',
            logSkippedOne: '⏭️ 已跳过 {link}，标记为已完成',
            logNoSkipOnlyNa: '⏭️ 「不允许添加留言」{n} 条为默认跳过，未改动记录',
            logNoSkipEmpty: '没有可跳过的失败记录',
            confirmSkipAll: '确定将 {n} 条失败/可疑记录标记为已完成？{naNote}',
            confirmSkipAllNaNote: '\n（不允许添加留言 {n} 条默认跳过，不会改动）',
            logSkippedAll: '⏭️ 已将 {n} 条失败/可疑记录标记为已完成{naNote}',
            logSkippedAllNaNote: '；不允许添加留言 {n} 条未改动',
            toggleExpand: '展开',
            toggleCollapse: '收起',
            pillSelected: '已选 {n}',
            pillSelectedVis: '（可见 {vis}）',
            pillPending: '待发 {n}',
            pillPendingTitle: '点击立即开始发送',
            pillExcluded: '排除 {n}',
            pillExcludedTitle: '点击展开排除设置',
            pillFailed: '⚠️ 待处理 {n}',
            pillFailedTitle: '点击查看失败/可疑列表',
            pillNa: '🚫 不可留言 {n}',
            pillNaTitle: '点击查看不可留言记录',
            counterSaved: '已保存选取 {n} 人',
            counterEmpty: '（未保存任何选取）',
            counterVis: ' | 当前勾选 {n}',
            counterScheme: ' | 方案「{name}」',
            counterAccount: ' | 账号 {acc}',
            counterEx: ' | 排除 {n}',
            counterFail: ' | ⚠️ {n} 条失败/可疑',
            counterNa: ' | 🚫 不可留言 {n}（已隐藏）',
            idLinkTitle: '点击在新标签页中打开 {target} 的个人资料',
            skipLabels: {
                excluded: '排除名单',
                completed: '已完成',
                notAllowed: '不可留言',
                uncertain: '可能已发送，待核实',
                other: '其他失败',
                unavailable: '选取或失败记录已失效'
            },
            skipItem: '{label} {count} 人',
            skipJoiner: '，',
            progressStatus: '进度 {done}/{total} ({pct}%)',
            progressInFlight: ' · 正在请求…',
            progressCooldown: ' · ⏳ 限频冷却中，{sec}s 后重试当前好友',
            progressInterval: ' · 下一条倒计时 {sec}s',
            progressEta: ' · 预计剩余约 {dur}',
            titlePosting: '[{done}/{total}] 好友留言中 - {orig}',
            errLockNoSupport: '浏览器未提供跨标签锁或 IndexedDB',
            errLockCantOpen: '浏览器无法打开跨标签锁',
            errInflightInvalid: '上次派发记录无法识别',
            recoverUncertainReason: '回执待核实（可能已发送）：上次页面未能保存最终回执，请先核对好友主页。',
            alertReconfirmAccount: '请先在当前账号的好友页重新确认操作',
            alertOtherTabBusy: '同一账号的另一标签页正在操作，请等待该批次结束',
            alertLockStorageFailed: '未能锁定或保存此账号的发送进度，请检查浏览器存储后重试',
            invalidProgress: '已暂停发送。{key} 数据损坏，请先备份原值并恢复该记录。',
            noticeWaitingAccount: '批量留言正在等待登录账号信息。若页面已加载完毕，请刷新好友页。',
            noticeStorageBlocked: '浏览器无法打开账号记录。请允许此站点使用本地存储后刷新。',
            noticeOpeningAccount: '正在打开当前账号的留言记录…',
            confirmLegacyClaim: '旧版保存了未区分账号的好友名单或进度。它们属于当前 Steam 账号 {account} 吗？\n\n确定：继续使用旧记录。\n取消：为本账号建立独立名单，旧记录保留给原账号。',
            jobStats: '成功 {success} · 不可留言 {denied} · 被拒绝 {rejected} · 回执待核实 {uncertain} · 资格变化跳过 {skipped}',
            jobDoneSend: '发送完毕',
            jobDoneRetry: '重试完毕',
            logJobSummary: '{label} | {stats} | 未派发 {remain}',
            progressDoneText: '{label} · {stats}',
            titleAborted: '[⚠️已中止] {orig}',
            titlePaused: '[⚠️已暂停] {orig}',
            titleDone: '[✅已完成 {ok}/{total}] {orig}',
            logTotalCompleted: '累计已完成 {count} 人',
            logReadProgressErr: '暂时无法读取本地进度，恢复后请先核对当前好友的回执',
            stopAborted: '已中止',
            logAbortWaiting: '已停止排队，等待当前请求的回执',
            unknownError: '未知错误',
            rate429Reason: '留言过于频繁（HTTP 429） {reason}',
            formatText: '文本',
            replyNoteFormat: '收到 {format} 响应，未识别明确原因',
            replyNoteEmpty: '未读到响应正文',
            uncertain403Reason: '回执待核实（可能已发送，HTTP 403）。{note}',
            uncertain403Stop: '已暂停，请先核对当前好友的主页留言',
            uncertainNetReason: '网络异常（可能已发送，HTTP {status}，{hint}） {reason}',
            uncertainFallbackHint: '回执无法确认',
            uncertainCatchReason: '网络异常（可能已发送，请求未返回回执）',
            resolvedSuccess: '✅ 已成功',
            logPostSuccess: '{prefix} ✅ 已确认成功',
            stopAuth: '已暂停，请核对登录账号与权限',
            logPostAuth: '{prefix} {reason}。已保留本条原进度及剩余名单',
            stopConsecutiveUncertain: '已暂停，连续两条回执待核实，请核对后继续',
            inlineOpenComments: '[打开留言区]',
            inlineConfirmSent: '[确认已送达]',
            inlineRetryOne: '[单条补发]',
            logPostUncertain: '{prefix} ⚠️ {reason}。已保留待核实，普通发送与默认批量重试会跳过 {actions}',
            logPostDenied: '{prefix} ⏭️ 默认跳过（不可留言） {reason}{prior}',
            stopRateRetry: '已暂停，冷却后仍触发限频，请稍后再试',
            stopRateFirst: '已暂停，Steam 提示留言过于频繁',
            stopConsecutiveRejected: '已暂停，连续两条收到未识别的服务器拒绝，请核对 Steam 界面语言或账号状态后继续（也可能是未满 5 美元的受限账号，或暂不支持的 Steam 界面语言）',
            stopQueueStorageRead: '已暂停，无法读取或记录发送进度，请核实本地存储',
            stopAccountChanged: '已暂停，登录账号或会话已变化，请核对后重新确认发送',
            stopInflightWrite: '已暂停，本地存储未能记下这个收件人，本条尚未派发',
            logCooldownWait: '{idx}/{total} | {link} ⏳ 触发限频，自动冷却 {sec} 秒后重试当前好友（可随时点「中止」）',
            stopReceiptSave: '已暂停，回执记录失败，请核实当前好友的留言',
            stopCatchUncertain: '已暂停，请核对当前好友的留言',
            logNoExport: '当前没有失败或可疑记录可导出',
            logExported: '已导出 {count} 条失败记录 → {filename}',
            errInvalidJson: '不是有效的 JSON 文件',
            errUnrecognizedImport: '无法识别的失败记录格式',
            importedReason: '导入记录',
            alertImportNotReady: '请在好友列表页且发送结束后重新导入',
            importNumericNote: '跳过数字型 ID {n} 条。请从原始数据将 17 位 ID 导出为带双引号的字符串',
            importInvalidNote: '跳过无效 {n} 条',
            alertImportNoValidIds: '文件中没有有效的 SteamID（{notes}）',
            alertImportEmpty: '文件中没有失败记录',
            importCompletedNote: '跳过已完成 {n} 条',
            alertImportNoneApplicable: '没有可导入的失败记录{note}。',
            importFileLabel: '\n文件：{filename}',
            importMergeNote: '新增 {added} 条，更新 {updated} 条{skipNote}',
            confirmImport: '导入 {count} 条失败记录。\n{mergeNote}{fileLabel}\n\n确定导入？',
            confirmImportOtherAccount: '这份失败记录来自账号 {from}，当前登录的是 {to}。\n导入后补发，会把留言发给 {from} 的这 {count} 位好友。确定导入？',
            logImported: '已导入失败记录 {count} 条（{mergeNote}）',
            alertAbortBeforeImport: '正在发送/重试，请先点「中止」',
            alertImportContextChanged: '任务或账号已变化，请重新导入',
            alertImportFailed: '导入失败：{msg}',
            alertFileReadFailed: '读取文件失败',
            logNoNaToPurge: '没有「不允许添加留言」记录可移除',
            logNaSkippedUncertain: 'ℹ️ 仅剩 {n} 条「不允许添加留言」且含「可能已发送」警告，已保留待核实，未移除',
            logNaSkippedUncertainNote: '（已保留 {n} 条含「可能已发送」警告的记录未移除）',
            confirmPurgeNa: '将从失败列表移除 {n} 条「不允许添加留言」，并标记为已完成。\n选取、排除名单、其它失败记录不动。\n确定？',
            logPurgedNa: '🗑️ 已从失败列表移除 {n} 条「不允许添加留言」，已标记为已完成',
            logFailedEmpty: '当前没有失败或可疑记录',
            linkImportFailedRecord: '导入失败记录',
            logFailedHeader: '━━━━━━ 失败/可疑列表（共 {n} 人）━━━━━━',
            linkExportFailed: '导出失败',
            linkImportFailed: '导入失败',
            includeUncertainLabel: '包含可能已发送的 {n} 人（可能重复留言）',
            linkRetryAll: '全部重试',
            linkSkipAll: '⏭️ 全部跳过',
            linkRetryOne: '重试',
            linkSkipOne: '⏭️ 跳过',
            linkRemoveOne: '移除',
            naBlockHeader: '🚫 不允许添加留言（默认跳过）{n} 人，已隐藏 ',
            linkPurgeNaAll: '移除这些记录',
            logFailedFooterNote: '全部重试默认只处理限频项。待核实项可在核实后逐条补发，或主动勾选并确认人数后批量补发。不可留言默认跳过',
            alertAlreadyPosting: '已有发送任务，请先中止或等待结束',
            alertNotFriendsPage: '请在好友列表加载完成后操作',
            noEligibleRecipients: '当前没有符合条件的收件人',
            alertNoMessage: '请先填写留言内容',
            alertEmptyRenderedName: '部分好友未读到昵称，替换 {name} 后留言为空，请补充正文或使用 {name|朋友}',
            logSkipEmptyRendered: '渲染后留言为空（Spintax 空白分支或缺失昵称），已跳过',
            alertNoSessionId: '请先核对登录状态并刷新页面',
            actionSend: '发送',
            actionRetry: '重试',
            confirmPlanSummary: '准备{action} {total} 人，当前留言间隔 {sec} 秒{est}{jitter}。',
            confirmSingleTarget: '好友 {target}',
            previewJoiner: '、',
            previewEtc: ' 等共 {total} 人',
            confirmPreviewList: '收件人预览：{list}',
            confirmMsgTooLong: '⚠️ 当前留言共 {len} 字，超过 {max} 字常见上限，可能被服务器拒绝。',
            confirmNamePreview: '首条渲染预览：{sample}',
            confirmNameRemarkWarn: '请确认预览中的昵称不含私人备注后再确定发送。',
            confirmNameMissingCount: '其中 {n} 位好友暂未读取到昵称（将使用默认称呼）。',
            confirmAbsentCount: '其中 {n} 位来自本账号的已保存选取，当前好友列表中尚未显示，请核对后确认。',
            confirmAbsentRetryCount: '其中 {n} 位不在当前好友列表中，可能已删除好友或来自别的账号，请核对后确认。',
            confirmUncertainWarn: '包含可能已发送的 {n} 人。再次发送可能产生重复留言，请先核实。',
            confirmSkippedLine: '本次跳过：{skipped}',
            confirmStartQuestion: '确定开始？',
            alertContextChangedBeforeStart: '登录账号或页面已变化，请重新确认',
            logStartJob: '开始{action} {total} 人',
            logStartJobSkipped: '，已跳过：{skipped}',
            stopPageHide: '页面已离开，未保存回执的好友将在下次打开时列为待核实',
            collapseTitle: '收起或展开面板（标题与进度条保持可见）',
            batchLimitLabel: '单次上限',
            batchLimitTitle: '单次最多发送人数，超出部分留在选取中等待下一批（0 = 不限）',
            batchLimitUnlimited: '不限',
            batchLimitOpt: '{n} 人',
            delayHintCapped: ' · 单次上限 {limit} 人，余 {deferred} 人留待下一批',
            confirmBatchDeferred: '单次上限 {limit} 人：本次只发送前 {limit} 位，剩余 {deferred} 位仍留在选取中，可在本批结束后再次发送。',
            logBatchDeferredNote: '；单次上限 {limit} 人，剩余 {deferred} 人留在选取中待下一批',
            filterLabel: '状态筛选',
            filterAll: '全部',
            filterPending: '待发',
            filterSelected: '已选',
            filterFailed: '失败',
            filterHideExcluded: '隐藏排除',
            filterTitle: '按好友状态筛选卡片显示（不改变选取与发送记录）',
            logFilterChanged: '🔎 已切换卡片筛选：{label}（隐藏 {n} 张卡片）',
            previewBtn: '预览效果',
            previewTitle: '发送前预览实际渲染结果（只读，不会发送）',
            previewReroll: '🎲 换一批示例',
            previewHeader: '共 {n} 位待发',
            previewHeaderCapped: '（单次上限 {limit} 人，余 {deferred} 人下一批）',
            previewMissingNames: '，其中 {n} 位无公开昵称将使用回退称呼',
            previewEmpty: '当前没有待发收件人',
            previewFallbackTag: '[无公开昵称/回退]',
            previewNote: '每次预览都会重新抽取 Spintax 随机分支，与真实发送时抽取的结果可能不同。',
            previewPrivateNote: '私密备注：{note}',
            pauseBtn: '暂停',
            resumeBtn: '继续',
            logPaused: '⏸️ 已暂停发送，进度与跨标签锁保留，点「继续」恢复',
            logPauseWaiting: '⏸️ 已暂停，等待当前请求回执后停止派发',
            logResumed: '▶️ 已继续发送',
            progressPaused: ' · ⏸️ 已暂停',
            titlePausedByUser: '[⏸️已暂停] {orig}',
            notifyLabel: '桌面通知',
            notifyTitle: '发送结束后弹出桌面通知（首次开启需授权浏览器通知）',
            notifyDoneTitle: '好友留言已发送完毕',
            notifyStoppedTitle: '好友留言任务已停止',
            notifyBody: '{label} · {stats}',
            boardCheckLabel: '发前读板',
            boardCheckTitle: '发送前先读取对方最近 6 条留言，命中相同文案或近期已留言则跳过（每位好友请求数翻倍）',
            boardCheckOptOff: '关闭发前读板防重',
            boardCheckOptSame: '查最新6条：同文案跳过',
            boardCheckOpt1d: '查最新6条：24h内已留跳过',
            boardCheckOpt7d: '查最新6条：7天内已留跳过',
            boardCheckOpt30d: '查最新6条：30天内已留跳过',
            confirmBoardCheck: '发前读板防重已开启（{mode}）：每位好友发送前会先读取其最近 6 条留言，请求数翻倍。',
            logBoardDupSkip: '{prefix} ⏭️ 留言板已有相同或近期留言（{mode}），已跳过本条',
            logBoardReadErrSkip: '{prefix} ⚠️ 留言板读取失败，已跳过且未写入任何记录（连续两条会暂停）：{reason}',
            stopBoardReadFailed: '已暂停，连续两条留言板读取失败，请稍后重试',
            resolvedBoardDup: '⏭️ 读板判重跳过',
            logBoardDupKeepUncertain: '{prefix} ⏭️ 留言板有相同或近期留言（{mode}），为避免重复未补发；但未能按派发记录确认本次留言已送达，仍保留「待核实」，请人工核对或使用「一键核验」',
            linkVerifyUncertain: '🔍 一键核验待核实 {n} 条',
            confirmVerifyUncertain: '将核验 {n} 条「回执待核实」记录，逐个读取好友最近 6 条留言，间隔 {sec} 秒{est}。\n仅确认派发后 5 分钟内与实际发送内容一致的本人留言。时间戳缺失或无法匹配时保留待核实。\n\n确定开始？',
            verifyManual: '有 {n} 条记录缺少可用的派发凭据，请打开好友主页核对，确认后再标记已送达。',
            logVerifyNone: '当前没有「回执待核实」记录可核验',
            logStartVerify: '开始核验 {n} 条待核实记录',
            logVerifyConfirmed: '{prefix} ✅ 留言板已确认留言，标记为已完成',
            logVerifyNotFound: '{prefix} ⚠️ 最近 6 条中未找到，保持待核实。请在好友主页核对时间和内容。',
            logVerifyReadErr: '{prefix} ⚠️ 留言板读取失败，保持待核实：{reason}',
            boardReadFailed: '留言板读取失败（HTTP {status}，{hint}） {reason}',
            boardLoginRequired: '留言板返回登录页，请先登录 Steam 后重试',
            boardUnexpectedMarkup: '留言板返回了无法识别的页面内容，已保守跳过本条',
            boardProfilePrivate: '主页为私密，无法读取留言板，已跳过且未写入任何记录',
            boardNoCommentArea: '主页上没有留言板（可能已关闭留言），已跳过且未写入任何记录',
            logBoardUnavailableSkip: '{prefix} ⏭️ {reason}',
            logVerifyUnavailable: '{prefix} ⚠️ 无法读取留言板，保持待核实：{reason}',
            submitVerifying: '核验中',
            titleVerifying: '[🔍核验中 {done}/{total}] {orig}',
            jobDoneVerify: '核验完毕',
            verifyDoneTitle: '✅ 好友留言核验完毕',
            verifyTitleDone: '[✅核验完毕 {ok}/{total}] {orig}'
        },
        en: {
            headerTitle: 'Steam Friends Commenter',
            headerAutoSave: '✓ Auto-saving selections',
            langAuto: 'Auto (ZH/EN)',
            langTitle: 'Switch UI language (Auto follows Steam page language)',
            tplDefaultOpt: '— Saved Templates —',
            tplNamePlaceholder: 'Template name, e.g. Holiday',
            tplSaveBtn: 'Save Tpl',
            tplDelBtn: 'Delete Tpl',
            insertNameBtn: 'Insert {name}',
            insertNameTitle: 'Automatically replaced with each friend\'s public nickname (falls back if unavailable)',
            insertAliasBtn: 'Insert {alias}',
            insertAliasTitle: 'Uses the salutation you set for the friend, or their public nickname if empty',
            aliasSnippet: '{alias|friend}',
            alertMissingPerFriendTemplate: '{n} recipient(s) have no usable message. Add a global draft, a custom message, or a tag template.',
            confirmProfileSources: 'Message sources: {custom} custom, {tag} tag template, {global} global',
            confirmMissingRule: '{n} recipient(s) use the global draft because a bound template is missing or blank.',
            sourceCustom: 'Custom',
            sourceTag: 'Tag: {tag} → {template}',
            sourceGlobal: 'Global',
            sourceMissing: 'No message',
            cardCustom: '✦ Custom',
            cardRule: '🏷️ Rule',
            profileEdit: 'Edit friend profile',
            profileNote: 'Private note (visible only to you, never sent)',
            profileAlias: 'Public salutation (used only with {alias}, defaults to the public nickname)',
            profileTags: 'Tags (comma-separated, up to 8)',
            profileCopyTemplate: 'Copy template',
            profileCustom: 'Custom message (leave blank to use tag rules or the global draft). Supports {name}, {alias}, and {A|B}.',
            profilePreview: 'Outgoing message preview',
            profileSave: 'Save',
            profileClear: 'Clear profile',
            profileCancel: 'Cancel',
            logProfileSaved: 'Friend profile saved.',
            logProfileCleared: 'Friend profile cleared.',
            alertProfileStorage: 'Unable to save all settings. Check browser storage space or permissions.',
            alertProfileInvalid: 'Invalid profile, tag, or template.',
            tagFilterAll: 'All tags',
            tagFilterProfile: 'With remark/custom',
            tagFilterCustom: 'Custom message',
            tagFilterUntagged: 'Untagged',
            searchFriends: 'Search name, ID, note, alias, or tag',
            tagRuleLabel: 'Tag templates',
            ruleSelectTag: 'Select a tag',
            ruleBind: 'Bind',
            ruleUnbind: 'Unbind',
            ruleMoveUp: 'Raise priority',
            ruleMoveDown: 'Lower priority',
            ruleMissing: 'Template missing or blank',
            profileBackup: 'Friend profile backup',
            profileExport: 'Export profiles',
            profileImport: 'Import profiles',
            alertInvalidProfileBackup: 'The file is not a valid friend profile backup.',
            alertProfileImportTooLarge: 'Friend profile backups must be 5 MB or smaller.',
            confirmProfileAccount: 'This backup belongs to account {from}. Import it into the current account {to}?',
            confirmProfileImport: 'Merge {profiles} friend profiles and {rules} tag rules. Imported records replace matching profiles and tag rules.\nRestore {templates} missing templates and keep existing templates with the same names. Continue?',
            logProfileImported: 'Imported {profiles} profiles, {rules} rules, and {templates} templates. Skipped {skipped} invalid or excess records.',
            nameSnippet: '{name|friend}',
            clearMsgBtn: 'Clear Text',
            charHint: '{len} / {max} chars',
            charHintWarn: '{len} / {max} chars (near limit)',
            charHintOver: '{len} / {max} chars (⚠️ over limit, may be rejected)',
            textareaPlaceholder: 'Type your comment here… (auto-saved draft, supports {name|friend}, Ctrl + Enter to send)',
            delayLabel: 'Delay',
            delayUnit: 's',
            delayQuick: 'Presets',
            jitterLabel: 'Jitter ±20%',
            jitterTitle: 'Randomize wait interval within ±20% of the configured delay (minimum 1s)',
            autoCooldownLabel: 'Auto-cooldown on 429',
            autoCooldownTitle: 'On first HTTP 429 / rate limit, cool down {sec}s once and retry the same friend before pausing',
            waitEstimate: ({ count, sec }) => (count > 1 ? `, ${(count - 1) * sec}s total wait (excl. requests)` : ''),
            durSec: '{s}s',
            durMin: '{m}m',
            durMinSec: '{m}m {r}s',
            durHourMin: '{h}h {m}m',
            delayHint: '{sec}s interval · {pending} pending{est}{jitter}',
            jitterNote: ' (±20% jitter)',
            progressInit: 'Preparing…',
            submitSend: 'Send to Selected Friends',
            submitSending: 'Sending',
            submitRetrying: 'Retrying',
            abortBtn: 'Abort',
            resetRoundBtn: 'New Round',
            resetRoundTitle: 'Clear sent and retryable failure records for this round while keeping selection, exclusions, and comment-denied records',
            viewFailedBtn: 'View Failed / Pending',
            clearLogBtn: 'Clear Log',
            quickSelectLabel: 'Quick Select',
            selectAllBtn: 'Select All',
            invertSelBtn: 'Invert Visible',
            selectOnlineBtn: 'Online / In-Game Only',
            selectVisibleBtn: 'Add Visible',
            unselectVisibleBtn: 'Remove Visible',
            clearSelBtn: 'Clear Selection',
            clearSelBtnTitle: 'Only unticks everyone and keeps sent, failed and comment-denied records; use "New Round" to reset round progress',
            drawerAdvancedSummary: '📂 Profiles · Exclusion List · Failed Export / Import & Tools',
            schemeLabel: 'Profiles',
            schemeDefaultOpt: '— Select Profile —',
            schemeEmptyOpt: '{name} (empty)',
            schemeCountOpt: '{name} ({n})',
            schemeNamePlaceholder: 'Profile name, e.g. Cleanup',
            schemeSaveBtn: 'Save Profile',
            schemeLoadBtn: 'Load Profile',
            schemeExcludeBtn: 'Load as Excluded',
            schemeDelBtn: 'Delete Profile',
            excludeMaintLabel: 'Exclusions & Tools',
            saveExcludeBtn: 'Exclude Unchecked',
            clearExcludeBtn: 'Clear Excluded',
            saveSelBtn: 'Save Selection',
            restoreSelLink: 'Restore Selection',
            exportFailedBtn: 'Export Failed',
            importFailedBtn: 'Import Failed',
            purgeNaBtn: 'Purge Denied',
            autoSelectOpenLabel: 'Auto-select all on empty open',
            autoSelectOpenTitle: 'Disabled by default to prevent accidental mass selection; when enabled, opening with an empty selection selects all non-excluded friends',
            drawerHelpSummary: '❓ Rules & Safety Guardrails (click to expand)',
            helpItems: ({ delayMin, delayMax }) => [
                'By default on fresh install, selection stays empty and manage mode is not forced to avoid accidents. Click Select All / Online Only / Invert or Steam Manage Friends to begin (or enable Auto-select all on empty open above).',
                'New Round clears only completed and retryable failures for the current pass while preserving selection, exclusions, pending-verification, and comment-denied records.',
                'Manage exclusions with Exclude Unchecked, Load as Excluded, and Clear Excluded. Select All selects every non-excluded friend, including cards loaded later.',
                'Invert Visible / Add Visible / Remove Visible affect only currently visible cards (not hidden by Steam search filter) and retain unloaded friends. Online / In-Game Only switches to currently visible online/in-game non-excluded friends.',
                `Delay ranges from ${delayMin} to ${delayMax}s (persisted), with optional ±20% jitter and HTTP 429 auto-cooldown. Error detection supports both Simplified Chinese and English Steam UIs; 2 consecutive unrecognized rejections auto-pause.`,
                'Standard sending and default Retry All skip "may already be sent" items. In-flight protection writes each ID before requesting; 2 consecutive unknown receipts or any unknown HTTP 403 auto-pause for manual check.',
                'Export/Import supports script JSON and legacy arrays (quote 17-digit SteamIDs as JSON strings); imports automatically skip already-completed friends.',
                'Acceptable Use: Strictly for friendly greetings among Steam friends only. Spam, harassment, phishing, commercial ads, abuse, and any illegal use are strictly prohibited; all risks rest solely with the user.'
            ],
            disclaimerBanner: '⚖️ Disclaimer: For friendly greetings among Steam friends only. Spam, harassment, phishing, commercial ads, abuse, and any illegal use are strictly prohibited. Provided "AS IS"; all risks and liabilities rest solely with the user.',
            creditBy: 'By QALAN · GitHub project',
            creditSteam: 'Steam profile (feel free to add me!)',
            priorUncertainNote: ' (prior request may already be sent; verification needed)',
            errWaitIdle: 'Please wait until the current task finishes or is aborted',
            navReasonAccount: 'account-changed',
            navReasonJobEnd: 'job-finished',
            navReasonStart: 'startup',
            navReasonClick: 'nav-click',
            navReasonRestore: 'pageshow',
            navReasonContainer: 'container-changed',
            navReasonList: 'list-replaced',
            errRemoveWhilePosting: 'Cannot remove friends while posting; please abort first',
            confirmRemoveFriends: 'Remove the {n} selected friend(s) from your Steam friends list?\n\nThis action cannot be undone.',
            removeBtnTitle: 'Clicking prompts a confirmation dialog before removing friends',
            logListEmptyKeepSaved: 'Friends list is still empty; kept previously saved selection',
            logDefaultSelectedAll: 'Selected all {selectedN} friend(s)',
            logDefaultSelectedExcluded: ' (excluded {excludedN})',
            logDefaultSelectedNew: ', newly ticked {newlyTicked}',
            logNoSavedSelection: 'No saved selection found. Select friends or click "Save Selection" first',
            logRestoredSelection: 'Restored selection {found}/{total}',
            logRestoredMissing: ' ({missing} not found in current list; record retained)',
            logAutoRestoreFailed: 'Auto-restore failed (friends list may still be loading); click "Restore Selection" to retry',
            logListEmptyKeepWork: 'Friends list is still empty; kept working selection',
            confirmClearOnSave: 'No friends are currently checked. Saving will clear the stored selection. Continue?',
            logSaveNeedsManage: 'Switched back to manage mode and restored the checkmarks. Check them, then click Save again.',
            logSavedSelection: 'Saved selection of {total} friend(s) ({retained} unloaded retained)',
            logNoVisibleCards: 'No visible friend cards; selection unchanged',
            logInvertedSel: '🔀 Inverted {total} visible card(s): +{ticked} ticked, -{unticked} unticked ({selected} total selected)',
            logOnlineOnly: '🟢 Selected {count} visible online/in-game friend(s)',
            logOnlineOnlyEx: ' (skipped {ex} excluded)',
            logAddedVisible: '➕ Added {vis} visible card(s) to selection (+{changed} new, {total} total)',
            logAddedVisibleEx: '; {ex} excluded (auto-skipped when sending)',
            logRemovedVisible: '➖ Removed {vis} visible card(s) from selection (-{changed} removed, {total} left)',
            logResetNothingUncertain: 'No sent or retryable failure records to reset; {n} pending-verification record(s) kept — please check those profiles first',
            logResetNothingNa: 'No sent or retryable failure records to reset ({n} comment-denied record(s) kept)',
            logResetNothingEmpty: 'No sent or failed records for this round; ready to send',
            confirmResetTitle: 'Reset this round\'s progress and start a new round?',
            confirmResetDone: '- Clear completed records: {n}',
            confirmResetClearable: '- Clear retryable failures (rate-limit / general): {n}',
            confirmResetKeepSel: '- Keep current selection ({sel}) and exclusion list ({ex})',
            confirmResetKeepUncertain: '- Keep pending-verification anti-duplicate records: {n}',
            confirmResetKeepNa: '- Keep comment-denied auto-skip records: {n}',
            keptUncertainNote: 'kept {n} pending verification',
            keptNaNote: 'kept {n} comment-denied',
            logResetDone: '🔄 Reset round progress (kept {sel} selected{notes}); ready for a new round',
            alertSchemeNameRequired: 'Please enter a profile name, e.g. Weekend',
            alertSchemeNameTooLong: 'Profile name must be 40 characters or fewer',
            confirmSaveEmptyScheme: '0 friends are checked; this will save an empty profile "{name}".\nLoading it later clears checkboxes without altering your current selection ({sel}) now. Continue?',
            confirmOverwriteScheme: 'Profile "{name}" already exists ({oldN}). Overwrite with {newN} friend(s)?',
            confirmOverwriteSchemeEmpty: 'Profile "{name}" has {oldN} friend(s). 0 friends are checked, so saving makes it an empty profile.\nYour current selection ({sel}) stays unchanged. Overwrite?',
            logSavedEmptyScheme: 'Saved empty profile "{name}" (clears checkboxes when loaded)',
            logSavedScheme: 'Saved profile "{name}" with {n} friend(s)',
            logSavedSchemeRetained: ' ({n} unloaded retained)',
            alertSelectSchemeLoad: 'Select a profile to load first',
            alertSchemeNotFound: 'Profile "{name}" not found',
            confirmLoadEmptyScheme: 'Loading empty profile "{name}" will clear all checkboxes and your current selection ({sel}).\nSent history is kept. Continue?',
            confirmLoadScheme: 'Loading "{name}" ({n}) will replace your current selection ({sel}).\nSent history is kept. Continue?',
            logLoadedEmptyScheme: 'Loaded empty profile "{name}"; selection cleared',
            logLoadedScheme: 'Loaded profile "{name}" ({n} friend(s))',
            alertSelectSchemeExclude: 'Select a profile to load as exclusions first',
            confirmLoadSchemeExclude: 'Load profile "{name}" ({n}) as the exclusion list?\nSelect All will skip them and select all other friends. Continue?',
            logLoadedSchemeExclude: 'Loaded profile "{name}" as exclusion list ({n} friend(s))',
            logListEmptyKeepExclude: 'Friends list is still empty; kept exclusion list',
            confirmClearExcludeSave: 'Every friend is checked; saving will clear the exclusion list. Continue?',
            logSavedUncheckedExclude: 'Saved {unchecked} unchecked friend(s) as excluded ({retained} unloaded retained)',
            logExcludeAlreadyEmpty: 'Exclusion list is already empty',
            confirmClearExclude: 'Clear exclusion list ({n} friend(s))?\nSelect All will include everyone afterward.',
            logClearedExclude: 'Cleared exclusion list',
            alertSelectSchemeDel: 'Select a profile to delete first',
            confirmDelScheme: 'Delete profile "{name}"?\nYour active selection will not be deleted.',
            logDeletedScheme: 'Deleted profile "{name}"',
            alertTplEmpty: 'Enter a comment in the text box before saving a template',
            promptTplName: 'Enter template name (e.g. Holiday):',
            alertTplTooLong: 'Template name must be 30 characters or fewer',
            confirmOverwriteTpl: 'Template "{name}" already exists. Overwrite with the current text?',
            logSavedTpl: '💾 Saved template "{name}"',
            alertSelectTplDel: 'Select a template to delete first',
            alertTplNotFound: 'Template "{name}" not found',
            confirmDelTpl: 'Delete template "{name}"?',
            logDeletedTpl: '🗑️ Deleted template "{name}"',
            badgeExcluded: '🚫 Excluded',
            badgeUncertain: '⚠️ Verify',
            badgeDenied: '🔒 Denied',
            badgeFailed: '❌ Failed',
            badgeSent: '✓ Sent',
            confirmClearSelWarn: '\nℹ️ {n} pending-verification ("may already be sent") record(s) exist; clearing the selection keeps them, so they stay auto-skipped.',
            confirmClearSel: 'Clear active selection?\n(Only unticks everyone; sent, failed, pending-verification and comment-denied records are kept, and saved profiles remain. To reset round progress, use "New Round".){warn}',
            logClearedSel: 'Cleared active selection (sent, failed and comment-denied records kept; saved profiles kept)',
            staleSelBtn: 'Clean {n} stale',
            staleSelTitle: '{n} saved selection ID(s) are not in the current friends list (unfriended or not loaded yet); click to remove only those IDs from the selection',
            confirmCleanStale: 'Remove these {n} stale ID(s) that are not in the current friends list from the selection?\n{list}\n(Only those IDs are removed; other selections and sent, failed and comment-denied records stay unchanged. You can undo from the log afterwards.)',
            logCleanedStale: 'Removed {n} stale ID(s) from the selection (other selections and sent records unchanged)',
            staleSelBtnWaiting: 'Clean stale (waiting for list)',
            staleSelWaitingTitle: 'The friends list is not confirmed fully loaded (still loading, partially loaded, or total count unavailable); cleanup is disabled to avoid removing valid selections',
            logStaleNotComplete: 'Friends list is not confirmed fully loaded; no selection was removed. Retry after the list finishes loading',
            undoStaleLink: '[Undo cleanup]',
            logUndoStale: 'Cleanup undone; restored {n} selection(s)',
            selectNewBtn: 'Select {n} new',
            selectNewTitle: 'Select friends seen for the first time (excluding the exclusion list); new friends are not auto-selected in manual selection mode',
            logSelectedNew: 'Selected {n} new friend(s) (new friends on the exclusion list are not selected)',
            badgeNewFriend: 'New',
            confirmResetBoardWindow: '⚠️ Board check is currently "{mode}": after starting a new round, friends commented within that window will still be skipped by the board check.',
            confirmResetBoardWindowSwitch: 'OK = start the new round and switch board check to "{same}"; Cancel = keep current settings and do not start a new round.',
            logResetBoardSwitched: 'Board check switched to "{same}", so back-to-back holiday sends will not be skipped wholesale by the time window',
            resetRoundKeepBtn: 'Start new round, keep current board check ({mode})',
            resetRoundSwitchBtn: 'Start new round, switch to "{same}"',
            resetRoundCancelBtn: 'Cancel',
            confirmBoardCheckOffTip: 'Tip: pre-send board check is OFF; if records were cleared or you switched browsers, enabling "Skip if exact same in last 6" helps avoid duplicate comments.',
            resolvedConfirmed: '✓ Confirmed sent',
            resolvedSkipped: '⏭️ Skipped',
            logConfirmedSent: '✓ Marked {link} as delivered / completed',
            logSkippedOne: '⏭️ Skipped {link}, marked as completed',
            logNoSkipOnlyNa: '⏭️ {n} comment-denied record(s) are auto-skipped; unchanged',
            logNoSkipEmpty: 'No failed records to skip',
            confirmSkipAll: 'Mark {n} failed / pending record(s) as completed?{naNote}',
            confirmSkipAllNaNote: '\n({n} comment-denied record(s) are auto-skipped and unchanged)',
            logSkippedAll: '⏭️ Marked {n} failed / pending record(s) as completed{naNote}',
            logSkippedAllNaNote: '; {n} comment-denied unchanged',
            toggleExpand: 'Expand',
            toggleCollapse: 'Collapse',
            pillSelected: 'Selected {n}',
            pillSelectedVis: ' ({vis} visible)',
            pillPending: 'Pending {n}',
            pillPendingTitle: 'Click to start sending now',
            pillExcluded: 'Excluded {n}',
            pillExcludedTitle: 'Click to expand exclusion settings',
            pillFailed: '⚠️ Actionable {n}',
            pillFailedTitle: 'Click to inspect failed / pending records',
            pillNa: '🚫 Denied {n}',
            pillNaTitle: 'Click to inspect comment-denied records',
            counterSaved: 'Saved selection: {n}',
            counterEmpty: '(No selection saved)',
            counterVis: ' | Checked {n}',
            counterScheme: ' | Profile "{name}"',
            counterAccount: ' | Account {acc}',
            counterEx: ' | Excluded {n}',
            counterFail: ' | ⚠️ {n} failed/pending',
            counterNa: ' | 🚫 {n} denied (hidden)',
            idLinkTitle: 'Open {target}\'s Steam profile in a new tab',
            skipLabels: {
                excluded: 'excluded',
                completed: 'completed',
                notAllowed: 'denied',
                uncertain: 'pending verification',
                other: 'other failed',
                unavailable: 'stale selection/failure'
            },
            skipItem: '{count} {label}',
            skipJoiner: ', ',
            progressStatus: 'Progress {done}/{total} ({pct}%)',
            progressInFlight: ' · Requesting…',
            progressCooldown: ' · ⏳ Rate-limit cooldown: retrying in {sec}s',
            progressInterval: ' · Next in {sec}s',
            progressEta: ' · ETA ~{dur}',
            titlePosting: '[{done}/{total}] Commenting - {orig}',
            errLockNoSupport: 'Browser does not support Web Locks or IndexedDB',
            errLockCantOpen: 'Browser failed to open cross-tab lock',
            errInflightInvalid: 'Unrecognized in-flight SteamID record',
            recoverUncertainReason: 'Pending verification (may already be sent): previous page failed to save a final receipt. Please check this profile first.',
            alertReconfirmAccount: 'Please reconfirm on the current account\'s friends page',
            alertOtherTabBusy: 'Another tab for this account is currently busy; please wait until that batch completes',
            alertLockStorageFailed: 'Could not lock or save progress for this account; check browser storage and retry',
            invalidProgress: 'Sending paused. Data in {key} is damaged. Back up the original value and restore the record.',
            noticeWaitingAccount: 'Waiting for Steam account info. If the page has finished loading, please refresh.',
            noticeStorageBlocked: 'Browser cannot access local storage for account records. Please allow site storage and refresh.',
            noticeOpeningAccount: 'Loading friend records for current account…',
            confirmLegacyClaim: 'Legacy data without an owner account was found. Does it belong to Steam account {account}?\n\nOK: Use legacy records.\nCancel: Start an isolated store for this account.',
            jobStats: 'Success {success} · Denied {denied} · Rejected {rejected} · Verify {uncertain} · Skipped {skipped}',
            jobDoneSend: 'Finished',
            jobDoneRetry: 'Retry finished',
            logJobSummary: '{label} | {stats} | Undispatched {remain}',
            progressDoneText: '{label} · {stats}',
            titleAborted: '[⚠️Aborted] {orig}',
            titlePaused: '[⚠️Paused] {orig}',
            titleDone: '[✅Done {ok}/{total}] {orig}',
            logTotalCompleted: 'Total completed in round: {count}',
            logReadProgressErr: 'Unable to read local progress; verify this friend\'s receipt once storage recovers',
            stopAborted: 'Aborted',
            logAbortWaiting: 'Queue stopped; waiting for the current request to settle',
            unknownError: 'Unknown error',
            rate429Reason: 'Rate limited (HTTP 429) {reason}',
            formatText: 'text',
            replyNoteFormat: 'Received {format} response without a recognized reason',
            replyNoteEmpty: 'Empty response body',
            uncertain403Reason: 'Pending verification (may already be sent, HTTP 403). {note}',
            uncertain403Stop: 'Paused — please check this friend\'s profile comments first',
            uncertainNetReason: 'Network error (may already be sent, HTTP {status}, {hint}) {reason}',
            uncertainFallbackHint: 'unconfirmed receipt',
            uncertainCatchReason: 'Network error (may already be sent; request returned no receipt)',
            resolvedSuccess: '✅ Sent',
            logPostSuccess: '{prefix} ✅ Confirmed sent',
            stopAuth: 'Paused — verify signed-in account and permissions',
            logPostAuth: '{prefix} {reason}. Progress and remaining recipients preserved',
            stopConsecutiveUncertain: 'Paused after 2 consecutive unconfirmed receipts; please verify before continuing',
            inlineOpenComments: '[Open Comments]',
            inlineConfirmSent: '[Confirm Sent]',
            inlineRetryOne: '[Retry This]',
            logPostUncertain: '{prefix} ⚠️ {reason}. Kept for verification; skipped by normal send and default retry {actions}',
            logPostDenied: '{prefix} ⏭️ Auto-skipped (comments denied) {reason}{prior}',
            stopRateRetry: 'Paused — still rate-limited after cooldown; please try again later',
            stopRateFirst: 'Paused — Steam rate-limited comment posting',
            stopConsecutiveRejected: 'Paused after 2 consecutive unrecognized rejections; check Steam language or account state (possibly a limited Steam account under $5, or an unsupported Steam UI language)',
            stopQueueStorageRead: 'Paused — unable to read/write progress in local storage',
            stopAccountChanged: 'Paused — signed-in account or session changed; please verify and retry',
            stopInflightWrite: 'Paused — could not write in-flight guard to local storage; item not dispatched',
            logCooldownWait: '{idx}/{total} | {link} ⏳ Rate limited; cooling down {sec}s before retrying (click Abort anytime)',
            stopReceiptSave: 'Paused — failed to save receipt; please check this friend\'s profile',
            stopCatchUncertain: 'Paused — please check this friend\'s profile comments',
            logNoExport: 'No failed or pending records to export',
            logExported: 'Exported {count} failed record(s) → {filename}',
            errInvalidJson: 'Invalid JSON file',
            errUnrecognizedImport: 'Unrecognized failed-records format',
            importedReason: 'Imported record',
            alertImportNotReady: 'Please import on your friends page after sending finishes',
            importNumericNote: 'skipped {n} numeric ID(s) — export 17-digit IDs as quoted JSON strings',
            importInvalidNote: 'skipped {n} invalid item(s)',
            alertImportNoValidIds: 'No valid SteamIDs found ({notes})',
            alertImportEmpty: 'No failed records found in file',
            importCompletedNote: 'skipped {n} completed',
            alertImportNoneApplicable: 'No applicable failed records to import{note}.',
            importFileLabel: '\nFile: {filename}',
            importMergeNote: 'added {added}, updated {updated}{skipNote}',
            confirmImport: 'Import {count} failed record(s)?\n{mergeNote}{fileLabel}\n\nProceed?',
            confirmImportOtherAccount: 'These failed records came from account {from}, but you are signed in as {to}.\nRetrying them would post to {count} friend(s) of {from}. Import anyway?',
            logImported: 'Imported {count} failed record(s) ({mergeNote})',
            alertAbortBeforeImport: 'Currently posting/retrying; please click Abort first',
            alertImportContextChanged: 'Task or account changed; please import again',
            alertImportFailed: 'Import failed: {msg}',
            alertFileReadFailed: 'Failed to read file',
            logNoNaToPurge: 'No comment-denied records to remove',
            logNaSkippedUncertain: 'ℹ️ Kept {n} comment-denied record(s) with prior "may already be sent" warnings (not purged)',
            logNaSkippedUncertainNote: ' (kept {n} with prior "may already be sent" warning)',
            confirmPurgeNa: 'Remove {n} comment-denied record(s) from the failed list and mark as completed?\nSelection, exclusions, and other failures stay untouched.\nContinue?',
            logPurgedNa: '🗑️ Removed {n} comment-denied record(s) and marked completed',
            logFailedEmpty: 'No failed or pending records',
            linkImportFailedRecord: 'Import Failed Records',
            logFailedHeader: '━━━━━━ Failed / Pending ({n}) ━━━━━━',
            linkExportFailed: 'Export Failed',
            linkImportFailed: 'Import Failed',
            includeUncertainLabel: 'Include {n} possibly-sent (may duplicate)',
            linkRetryAll: 'Retry All',
            linkSkipAll: '⏭️ Skip All',
            linkRetryOne: 'Retry',
            linkSkipOne: '⏭️ Skip',
            linkRemoveOne: 'Remove',
            naBlockHeader: '🚫 Comment-denied (auto-skipped): {n} hidden ',
            linkPurgeNaAll: 'Remove All',
            logFailedFooterNote: 'Retry All handles rate-limited items by default. Check pending-verification items on profiles before single/batch retry. Comment-denied items are auto-skipped.',
            alertAlreadyPosting: 'A posting task is already running; abort or wait for it to finish',
            alertNotFriendsPage: 'Please wait until the friends list finishes loading',
            noEligibleRecipients: 'No eligible recipients',
            alertNoMessage: 'Please enter a comment message first',
            alertEmptyRenderedName: 'Some friends have no readable nickname so {name} renders empty. Add text or use {name|friend}',
            logSkipEmptyRendered: 'Rendered comment is empty (blank Spintax branch or missing nickname), skipped',
            alertNoSessionId: 'Please check your login state and refresh the page',
            actionSend: 'send',
            actionRetry: 'retry',
            confirmPlanSummary: 'Ready to {action} for {total} friend(s), {sec}s interval{est}{jitter}.',
            confirmSingleTarget: 'Friend {target}',
            previewJoiner: ', ',
            previewEtc: ' and {total} total',
            confirmPreviewList: 'Recipients: {list}',
            confirmMsgTooLong: '⚠️ Message is {len} chars (over {max} common limit) and may be rejected.',
            confirmNamePreview: 'First rendered preview: {sample}',
            confirmNameRemarkWarn: 'Verify the rendered nickname contains no private Steam remark before sending.',
            confirmNameMissingCount: '{n} friend(s) lack cached nicknames (fallback will be used).',
            confirmAbsentCount: '{n} saved recipient(s) are not currently shown in the visible friends list.',
            confirmAbsentRetryCount: '{n} recipient(s) are not in your current friends list. They may be removed friends or come from another account.',
            confirmUncertainWarn: 'Includes {n} possibly-sent friend(s). Retrying may post duplicates — check first.',
            confirmSkippedLine: 'Skipped: {skipped}',
            confirmStartQuestion: 'Start now?',
            alertContextChangedBeforeStart: 'Account or page changed; please confirm again',
            logStartJob: 'Starting {action} for {total} friend(s)',
            logStartJobSkipped: '; skipped: {skipped}',
            stopPageHide: 'Page closed — friends without saved receipts will be flagged for verification next time',
            collapseTitle: 'Collapse or expand the panel (title and progress bar stay visible)',
            batchLimitLabel: 'Batch cap',
            batchLimitTitle: 'Maximum recipients per batch; the rest stays selected for the next batch (0 = unlimited)',
            batchLimitUnlimited: 'Unlimited',
            batchLimitOpt: '{n}',
            delayHintCapped: ' · batch cap {limit}, {deferred} left for the next batch',
            confirmBatchDeferred: 'Batch cap {limit}: only the first {limit} recipient(s) are sent now; the remaining {deferred} stay selected for the next batch.',
            logBatchDeferredNote: '; batch cap {limit}, {deferred} left selected for the next batch',
            filterLabel: 'Filter',
            filterAll: 'All',
            filterPending: 'Pending',
            filterSelected: 'Selected',
            filterFailed: 'Failed',
            filterHideExcluded: 'Hide excluded',
            filterTitle: 'Filter visible friend cards by status (does not change selection or sent records)',
            logFilterChanged: '🔎 Card filter: {label} ({n} card(s) hidden)',
            previewBtn: 'Preview',
            previewTitle: 'Preview the rendered comment before sending (read-only, nothing is sent)',
            previewReroll: '🎲 Reroll samples',
            previewHeader: '{n} pending recipient(s)',
            previewHeaderCapped: ' (batch cap {limit}, {deferred} for next batch)',
            previewMissingNames: ', {n} without a public nickname will use the fallback',
            previewEmpty: 'No pending recipients',
            previewFallbackTag: '[no public nickname / fallback]',
            previewNote: 'Every preview re-rolls Spintax branches, so the real send may pick different ones.',
            previewPrivateNote: 'Private note: {note}',
            pauseBtn: 'Pause',
            resumeBtn: 'Resume',
            logPaused: '⏸️ Sending paused; progress and cross-tab lock are kept — click Resume to continue',
            logPauseWaiting: '⏸️ Paused; waiting for the in-flight receipt before stopping dispatch',
            logResumed: '▶️ Sending resumed',
            progressPaused: ' · ⏸️ Paused',
            titlePausedByUser: '[⏸️Paused] {orig}',
            notifyLabel: 'Desktop notify',
            notifyTitle: 'Show a desktop notification when the batch finishes (browser permission required on first use)',
            notifyDoneTitle: 'Friend comments finished',
            notifyStoppedTitle: 'Friend comment task stopped',
            notifyBody: '{label} · {stats}',
            boardCheckLabel: 'Board check',
            boardCheckTitle: 'Read the latest 6 profile comments before each send and skip when the text matches or a comment was posted recently (doubles requests per friend)',
            boardCheckOptOff: 'Board check: Off',
            boardCheckOptSame: 'Skip if exact same in last 6',
            boardCheckOpt1d: 'Skip if commented ≤24h',
            boardCheckOpt7d: 'Skip if commented ≤7d',
            boardCheckOpt30d: 'Skip if commented ≤30d',
            confirmBoardCheck: 'Pre-send board check is ON ({mode}): the latest 6 comments are read before each friend, doubling the request count.',
            logBoardDupSkip: '{prefix} ⏭️ Board already holds the same or a recent comment ({mode}); skipped',
            logBoardReadErrSkip: '{prefix} ⚠️ Board read failed; skipped without writing any record (2 in a row will pause): {reason}',
            stopBoardReadFailed: 'Paused after 2 consecutive board read failures; please retry later',
            resolvedBoardDup: '⏭️ Skipped by board check',
            logBoardDupKeepUncertain: '{prefix} ⏭️ Board already holds the same or a recent comment ({mode}); not resent to avoid duplicates. The pending comment could not be confirmed by its dispatch record, so it stays pending verification — check manually or use Verify Pending',
            linkVerifyUncertain: '🔍 Auto-verify {n} pending',
            confirmVerifyUncertain: 'Verify {n} pending-verification record(s)?\nReads the latest 6 profile comments for each friend, {sec}s interval{est}. Only your exact outgoing message posted within 5 minutes of dispatch qualifies. Missing timestamps or mismatches stay pending.\n\nStart now?',
            verifyManual: 'No usable dispatch details for {n} record(s). Check each profile before confirming delivery.',
            logVerifyNone: 'No pending-verification records to verify',
            logStartVerify: 'Starting verification for {n} pending record(s)',
            logVerifyConfirmed: '{prefix} ✅ Comment found on the board; marked completed',
            logVerifyNotFound: '{prefix} ⚠️ Not found in the latest 6. Kept pending. Check the time and text on the profile.',
            logVerifyReadErr: '{prefix} ⚠️ Board read failed; kept pending: {reason}',
            boardReadFailed: 'Board read failed (HTTP {status}, {hint}) {reason}',
            boardLoginRequired: 'The comment board returned a login page; sign in to Steam and retry',
            boardUnexpectedMarkup: 'The comment board returned unrecognized markup; this item was skipped conservatively',
            boardProfilePrivate: 'The profile is private, so its comment board cannot be read; skipped without writing any record',
            boardNoCommentArea: 'The profile has no comment board (comments may be disabled); skipped without writing any record',
            logBoardUnavailableSkip: '{prefix} ⏭️ {reason}',
            logVerifyUnavailable: '{prefix} ⚠️ Comment board unavailable; kept pending: {reason}',
            submitVerifying: 'Verifying',
            titleVerifying: '[🔍Verifying {done}/{total}] {orig}',
            jobDoneVerify: 'Verification finished',
            verifyDoneTitle: '✅ Friend verification finished',
            verifyTitleDone: '[✅Verified {ok}/{total}] {orig}'
        }
    };

    function t(key, vars = {}) {
        const lang = currentLang();
        const dict = I18N[lang] || I18N.zh;
        let tpl = dict[key];
        if (tpl === undefined) tpl = I18N.zh[key];
        if (typeof tpl === 'function') return tpl(vars);
        return String(tpl ?? key).replace(/\{(\w+)\}/g, (full, k) =>
            Object.prototype.hasOwnProperty.call(vars, k) && vars[k] !== undefined && vars[k] !== null
                ? String(vars[k])
                : full);
    }

    function priorUncertainNote() {
        return t('priorUncertainNote');
    }

    function isJitterEnabled() {
        const $el = $('#fp_jitter');
        if ($el.length) return $el.prop('checked') === true;
        return loadPrefs().jitter === true;
    }

    function isAutoCooldownEnabled() {
        const $el = $('#fp_auto_cooldown');
        if ($el.length) return $el.prop('checked') === true;
        return loadPrefs().autoCooldown === true;
    }

    function isAutoSelectOnOpenEnabled() {
        const $el = $('#fp_auto_select_open');
        if ($el.length) return $el.prop('checked') === true;
        return loadPrefs().autoSelectOnOpen === true;
    }

    const BOARD_CHECK_MODES = ['off', 'same', '1d', '7d', '30d'];
    const BOARD_CHECK_OPTION_KEYS = {
        off: 'boardCheckOptOff',
        same: 'boardCheckOptSame',
        '1d': 'boardCheckOpt1d',
        '7d': 'boardCheckOpt7d',
        '30d': 'boardCheckOpt30d'
    };

    function sanitizeBoardCheck(v) {
        const mode = String(v == null ? '' : v);
        return BOARD_CHECK_MODES.includes(mode) ? mode : 'off';
    }

    function getBoardCheckMode() {
        const $el = $('#fp_board_check');
        if ($el.length) return sanitizeBoardCheck($el.val());
        return sanitizeBoardCheck(loadPrefs().boardCheck);
    }

    function boardCheckModeLabel(mode) {
        return t(BOARD_CHECK_OPTION_KEYS[sanitizeBoardCheck(mode)]);
    }

    function getBatchLimit() {
        const $el = $('#fp_batch_limit');
        if ($el.length) {
            const fromUi = Number($el.val());
            return BATCH_LIMIT_VALUES.includes(fromUi) ? fromUi : 0;
        }
        const stored = Number(loadPrefs().batchLimit);
        return BATCH_LIMIT_VALUES.includes(stored) ? stored : 0;
    }

    function clampDelay(n) {
        if (n == null || n === '') return DELAY_DEFAULT;
        const v = Number(n);
        if (!Number.isFinite(v)) return DELAY_DEFAULT;
        return Math.min(DELAY_MAX, Math.max(DELAY_MIN, Math.round(v)));
    }

    function getDelaySec() {
        const fromUi = parseFloat($('#fp_delay').val());
        if (Number.isFinite(fromUi)) return clampDelay(fromUi);
        try {
            return clampDelay(localStorage.getItem(DELAY_KEY));
        } catch {
            return DELAY_DEFAULT;
        }
    }

    function computeNextDelayMs() {
        const baseMs = getDelaySec() * 1000;
        if (!isJitterEnabled()) return baseMs;
        return Math.max(1000, Math.round(baseMs * (0.8 + Math.random() * 0.4)));
    }

    function setDelaySec(n) {
        const v = clampDelay(n);
        try { localStorage.setItem(DELAY_KEY, String(v)); } catch { /* ignore */ }
        const $el = $('#fp_delay');
        if ($el.length && String($el.val()) !== String(v)) $el.val(v);
        updateDelayHint();
        return v;
    }

    function waitEstimate(count, sec) {
        return t('waitEstimate', { count, sec });
    }

    function formatDuration(sec) {
        const s = Math.max(0, Math.round(sec));
        if (s < 60) return t('durSec', { s });
        const m = Math.floor(s / 60);
        const r = s % 60;
        if (m < 60) {
            return r ? t('durMinSec', { m, r: String(r).padStart(2, '0') }) : t('durMin', { m });
        }
        const h = Math.floor(m / 60);
        const rm = m % 60;
        return t('durHourMin', { h, m: rm });
    }

    function updateDelayHint() {
        const $hint = $('#fp_delay_hint');
        if (!$hint.length) return;
        const sec = getDelaySec();
        const plan = computePostingPlan('send');
        const pending = plan.totalEligible;
        // 等待合计只按本批实际派发人数计算，与 confirmPosts() 的预估保持一致。
        let text = t('delayHint', {
            sec,
            pending,
            est: waitEstimate(plan.ids.length, sec),
            jitter: isJitterEnabled() ? t('jitterNote') : ''
        });
        if (plan.deferredByLimit > 0) {
            text += t('delayHintCapped', { limit: getBatchLimit(), deferred: plan.deferredByLimit });
        }
        $hint.text(text);
    }

    function setDocumentTitle(text) {
        if (!_titlePatched) {
            _origTitle = document.title || '';
            _titlePatched = true;
        }
        document.title = text;
    }

    function restoreDocumentTitle() {
        if (!_titlePatched) return;
        document.title = _origTitle;
        _titlePatched = false;
    }

    /* ══════════════════════════════════════════
       当前账号的本地名单、昵称缓存与草稿模板
    ══════════════════════════════════════════ */
    // UI 可在数据损坏时继续显示。发送、回执和名单写入必须先确认原记录可读。
    const damagedKeys = new Set();
    const protectedKeys = [SENT_KEY, FAILED_KEY, EXCLUDE_KEY];
    class DamagedProgress extends Error {}

    function readList(key, strict = false) {
        const storageKey = scoped(key);
        const raw = localStorage.getItem(storageKey);
        let rows;
        try { rows = raw === null ? [] : JSON.parse(raw); } catch { /* 下方统一处理 */ }
        const valid = Array.isArray(rows) && (key === FAILED_KEY
            ? rows.every(row => Array.isArray(row) && row.length === 2 && isSteamId64(row[0]) && typeof row[1] === 'string')
            : !protectedKeys.includes(key) || rows.every(isSteamId64));
        if (valid) {
            damagedKeys.delete(storageKey);
            return rows;
        }
        if (protectedKeys.includes(key)) {
            damagedKeys.add(storageKey);
            if (strict) throw new DamagedProgress(t('invalidProgress', { key: storageKey }));
        }
        return [];
    }

    function progressWarning() {
        const key = protectedKeys.map(scoped).find(name => damagedKeys.has(name));
        return key ? t('invalidProgress', { key }) : '';
    }

    function checkProgress() {
        for (const key of protectedKeys) readList(key, true);
    }

    function idStore(key) {
        function load(strict = false) {
            return new Set(readList(key, strict));
        }
        function replace(ids) {
            if (protectedKeys.includes(key)) readList(key, true);
            localStorage.setItem(scoped(key), JSON.stringify([...ids]));
        }
        function addMany(ids) {
            const stored = load();
            const previous = stored.size;
            for (const id of ids) stored.add(id);
            if (stored.size !== previous) replace(stored);
        }
        return {
            load, replace, addMany,
            add(id) { addMany([id]); },
            remove(id) { const stored = load(); if (stored.delete(id)) replace(stored); },
            clear() {
                if (protectedKeys.includes(key)) readList(key, true);
                localStorage.removeItem(scoped(key));
            },
            size() { return load().size; }
        };
    }

    const Store = idStore(STORE_KEY);
    const SentStore = idStore(SENT_KEY);
    const ExcludeStore = idStore(EXCLUDE_KEY);
    const KnownStore = idStore(KNOWN_KEY);
    // 首次出现时尚未被见过的好友（用于手动选取模式下提示 / 一键勾选新好友）。
    const NewFriendStore = idStore(NEW_FRIENDS_KEY);
    // 基线已建立、但出现时好友列表尚未加载完整的好友：等列表完整后再判定是否为新好友。
    const KnownPendingStore = idStore('fp_known_pending_ids');

    /* 好友列表完整性：Steam 好友页把好友总数写在页面全局 g_rgCounts.cFriends，
       InitFriends 后也会显示在左侧菜单 #menu_friends_ct。只有页面上的好友卡片数与总数一致时，
       才认为列表已完整加载；总数读不到时视为无法确认。 */
    function expectedFriendCount() {
        try {
            const counts = window.g_rgCounts;
            const raw = counts && typeof counts === 'object' ? counts.cFriends : undefined;
            if (raw !== undefined && raw !== null && raw !== '' && Number.isInteger(Number(raw)) && Number(raw) >= 0) {
                return Number(raw);
            }
        } catch { /* 页面全局不可读时改看菜单计数 */ }
        const menu = document.getElementById('menu_friends_ct');
        const text = String(menu?.textContent || '').replace(/[^\d]/g, '');
        return text ? Number(text) : null;
    }

    function isFriendListComplete() {
        const expected = expectedFriendCount();
        if (expected === null || !dataAccount) return false;
        const loaded = currentFriendIdSet().size;
        // 总数为 0 时页面可能仍在加载，不能据此确认完整。
        return expected > 0 && loaded >= expected;
    }

    /* 已知名单基线：'1' 已建立；'0' 首次使用、等待列表完整后再建立。
       旧版本没有该标记：已有已知名单视为已建立基线，否则按首次使用处理。 */
    function knownBaselineEstablished() {
        if (!dataAccount) return false;
        const raw = localStorage.getItem(scoped('fp_known_baseline'));
        if (raw === '1') return true;
        if (raw === '0') return false;
        return KnownStore.load().size > 0;
    }

    function setKnownBaseline(established) {
        localStorage.setItem(scoped('fp_known_baseline'), established ? '1' : '0');
    }

    // 只有完整名单才能写入基线。刷新时待定 ID 仍是未知好友，补齐后与本批卡片一起结算。
    function syncKnownFriends(ids) {
        const known = KnownStore.load();
        const baseline = knownBaselineEstablished();
        const complete = isFriendListComplete();
        const pending = KnownPendingStore.load();
        const freshNew = new Set();
        if (!complete) {
            if (!baseline) setKnownBaseline(false);
            else {
                const before = pending.size;
                for (const id of ids) if (!known.has(id)) pending.add(id);
                if (pending.size !== before) KnownPendingStore.replace(pending);
            }
            return { freshNew, pending };
        }
        const present = currentFriendIdSet();
        const before = known.size;
        for (const id of present) {
            if (baseline && !known.has(id)) freshNew.add(id);
            known.add(id);
        }
        if (freshNew.size) NewFriendStore.addMany(freshNew);
        if (known.size !== before) KnownStore.replace(known);
        if (!baseline) setKnownBaseline(true);
        if (pending.size) KnownPendingStore.clear();
        return { freshNew, pending: new Set() };
    }

    const FailedStore = {
        load(strict = false) { return new Map(readList(FAILED_KEY, strict)); },
        save(map) {
            readList(FAILED_KEY, true);
            localStorage.setItem(scoped(FAILED_KEY), JSON.stringify([...map]));
        },
        add(id, reason) { const m = this.load(true); m.set(id, reason); this.save(m); },
        remove(id) {
            const m = this.load(true);
            if (m.delete(id)) this.save(m);
            clearReceipt(id);
        },
        merge(entries) {
            const m = this.load();
            for (const [id, reason] of entries) m.set(String(id), String(reason));
            this.save(m);
            return m;
        },
        clear() {
            const ids = this.load(true).keys();
            localStorage.removeItem(scoped(FAILED_KEY));
            for (const id of ids) clearReceipt(id);
        },
        size() { return this.load().size; }
    };

    const FAILED_EXPORT_KIND = 'steam-friends-poster-failed';

    const NAME_CACHE_CAP = 2500;

    function createNameStore(cacheKey) {
        let scope = '';
        let names = new Map();
        function load() {
            const key = scoped(cacheKey);
            if (scope === key) return names;
            scope = key;
            names = new Map();
            try {
                const rows = JSON.parse(localStorage.getItem(key) || '[]');
                if (Array.isArray(rows)) {
                    for (const row of rows) {
                        if (Array.isArray(row) && isSteamId64(row[0]) && typeof row[1] === 'string' && row[1]) {
                            names.set(row[0], row[1].slice(0, 64));
                        }
                    }
                }
            } catch { /* 缓存不可用时使用默认称呼 */ }
            return names;
        }
        return {
            get(id) { return isSteamId64(id) ? load().get(id) || '' : ''; },
            rememberMem(id, name) {
                if (isSteamId64(id) && name) load().set(id, name.slice(0, 64));
            },
            putMany(entries) {
                const map = load();
                let dirty = false;
                for (const [id, value] of entries) {
                    const name = singleLine(value, 64);
                    if (!isSteamId64(id) || !name || map.get(id) === name) continue;
                    map.set(id, name);
                    dirty = true;
                }
                if (!dirty) return;
                while (map.size > NAME_CACHE_CAP) map.delete(map.keys().next().value);
                try { localStorage.setItem(scope, JSON.stringify([...map])); } catch { /* 可选缓存 */ }
            },
            resetMem() { scope = ''; names.clear(); }
        };
    }

    const PublicNames = createNameStore(publicNamesKey);
    const ImportedNames = createNameStore(importedNamesKey);
    const LegacyNames = createNameStore(legacyNamesKey);

    function resetNameCaches() {
        PublicNames.resetMem();
        ImportedNames.resetMem();
        LegacyNames.resetMem();
    }

    function loadDraft() {
        try {
            return localStorage.getItem(scoped(draftKey)) || '';
        } catch {
            return '';
        }
    }

    let _draftTimer = null;
    let _pendingDraft = null;
    let _pendingDraftScope = '';

    function saveDraft(text) {
        clearTimeout(_draftTimer);
        _draftTimer = null;
        _pendingDraft = null;
        _pendingDraftScope = '';
        try {
            const key = scoped(draftKey);
            if (text) localStorage.setItem(key, text);
            else localStorage.removeItem(key);
        } catch { /* ignore */ }
    }

    function scheduleSaveDraft(text) {
        _pendingDraft = String(text || '');
        _pendingDraftScope = accountSuffix;
        clearTimeout(_draftTimer);
        _draftTimer = setTimeout(flushDraft, 300);
    }

    function flushDraft() {
        clearTimeout(_draftTimer);
        _draftTimer = null;
        if (_pendingDraft === null) return;
        const text = _pendingDraft;
        const scopeSuffix = _pendingDraftScope;
        _pendingDraft = null;
        _pendingDraftScope = '';
        try {
            const key = draftKey + scopeSuffix;
            if (text) localStorage.setItem(key, text);
            else localStorage.removeItem(key);
        } catch { /* ignore */ }
    }

    const TemplateStore = {
        _load() {
            try {
                const raw = JSON.parse(localStorage.getItem(templatesKey) || '{}');
                return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
            } catch {
                return {};
            }
        },
        _save(obj) {
            localStorage.setItem(templatesKey, JSON.stringify(obj));
        },
        names() {
            const loc = currentLang() === 'en' ? 'en' : 'zh';
            return Object.keys(this._load()).sort((a, b) => a.localeCompare(b, loc));
        },
        get(name) {
            return this.textFrom(this._load(), name);
        },
        textFrom(all, name) {
            if (!Object.hasOwn(all, name)) return null;
            const rec = all[name];
            if (typeof rec === 'string') return rec;
            return rec && typeof rec.text === 'string' ? rec.text : null;
        },
        has(name) { return this.get(name) !== null; },
        put(name, text) {
            this._save({ ...this._load(), [name]: { text: String(text), updatedAt: Date.now() } });
        },
        remove(name) {
            const all = this._load();
            delete all[name];
            this._save(all);
        }
    };

    const PROFILE_CAP = 2500;
    const PROFILE_BACKUP_KIND = 'steam-friends-commenter-profiles';
    const PROFILE_BACKUP_MAX_BYTES = 5 * 1024 * 1024;
    const IMPORTED_TEMPLATE_MAX_LEN = 5000;
    const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/g;

    function plainObject(value) {
        if (!value || typeof value !== 'object') return false;
        const proto = Object.getPrototypeOf(value);
        return proto === Object.prototype || proto === null;
    }

    function singleLine(value, max) {
        return typeof value === 'string'
            ? value.replace(/\s+/g, ' ').replace(CONTROL_CHARS, '').trim().slice(0, max).trimEnd()
            : '';
    }

    function sanitizeTag(value) {
        if (typeof value !== 'string' || /[,，;；\u0000-\u001f\u007f-\u009f]/.test(value)) return '';
        return singleLine(value, 20);
    }

    function parseProfileTags(text) {
        return String(text || '').split(/[,，;；\n]+/).map(s => s.trim());
    }

    function storedTimestamp(value) {
        return Number.isFinite(value) && value > 0 ? value : 0;
    }

    function sanitizeFriendProfile(data) {
        if (!plainObject(data)) return null;
        const note = singleLine(data.note, 120);
        const alias = singleLine(data.alias, 32);
        const tags = Array.isArray(data.tags) ? [...new Set(data.tags.map(sanitizeTag).filter(Boolean))].slice(0, 8) : [];
        const msg = typeof data.customMsg === 'string' ? data.customMsg.trimEnd().slice(0, COMMENT_MAX_LEN).trimEnd() : '';
        const customMsg = msg.trim() ? msg : '';
        if (!note && !alias && !tags.length && !customMsg) return null;
        return { note, alias, tags, customMsg, updatedAt: storedTimestamp(data.updatedAt) };
    }

    function readConfigObject(raw) {
        try { return JSON.parse(raw || '{}'); } catch { return {}; }
    }

    const FriendProfileStore = {
        _mem: null,
        _normalize(raw) {
            const profiles = Object.create(null);
            if (!plainObject(raw)) return profiles;
            for (const [id, data] of Object.entries(raw)) {
                if (!isSteamId64(id)) continue;
                const profile = sanitizeFriendProfile(data);
                if (profile) profiles[id] = profile;
            }
            return profiles;
        },
        _prune(profiles, preferredIds = new Set()) {
            const ids = Object.keys(profiles);
            if (ids.length > PROFILE_CAP) {
                ids.sort((a, b) => Number(preferredIds.has(a)) - Number(preferredIds.has(b)) ||
                    profiles[a].updatedAt - profiles[b].updatedAt);
                ids.slice(0, ids.length - PROFILE_CAP).forEach(id => delete profiles[id]);
            }
            return profiles;
        },
        load() {
            const key = scoped(profilesKey);
            let raw;
            try { raw = localStorage.getItem(key); } catch { return Object.create(null); }
            if (this._mem?.key !== key || this._mem.raw !== raw) {
                this._mem = { key, raw, profiles: this._prune(this._normalize(readConfigObject(raw))) };
            }
            return this._mem.profiles;
        },
        get(id) { return this.load()[id] || null; },
        _save(profiles) {
            localStorage.setItem(scoped(profilesKey), JSON.stringify(this._prune(profiles)));
            this.resetMem();
        },
        put(id, data) {
            if (!isSteamId64(id)) throw new Error(t('alertProfileInvalid'));
            const profiles = this.exportAll();
            delete profiles[id];
            const profile = sanitizeFriendProfile({ ...data, updatedAt: Date.now() });
            if (profile) profiles[id] = profile;
            this._save(profiles);
        },
        remove(id) {
            if (!isSteamId64(id) || !this.get(id)) return;
            const profiles = this.exportAll();
            delete profiles[id];
            this._save(profiles);
        },
        allTags() {
            const counts = new Map();
            for (const { tags } of Object.values(this.load())) {
                for (const tag of tags) counts.set(tag, (counts.get(tag) || 0) + 1);
            }
            const loc = currentLang() === 'en' ? 'en' : 'zh';
            return [...counts].sort(([a], [b]) => a.localeCompare(b, loc)).map(([tag, count]) => ({ tag, count }));
        },
        idsByTag(tag) {
            return new Set(Object.entries(this.load()).filter(([, profile]) => profile.tags.includes(tag)).map(([id]) => id));
        },
        count() { return Object.keys(this.load()).length; },
        exportAll() { return this._normalize(this.load()); },
        prepareImport(rawProfiles) {
            const incoming = this._normalize(rawProfiles);
            const ids = Object.keys(incoming);
            const updatedAt = Date.now();
            for (const id of ids) incoming[id].updatedAt = updatedAt;
            const profiles = this._prune({ ...this.load(), ...incoming }, new Set(ids));
            const imported = ids.filter(id => Object.hasOwn(profiles, id)).length;
            return { profiles, imported, skipped: Object.keys(rawProfiles).length - imported };
        },
        resetMem() { this._mem = null; }
    };

    function sanitizeRuleTemplate(value) {
        return typeof value === 'string' ? value.replace(CONTROL_CHARS, '').trim().slice(0, 30).trimEnd() : '';
    }

    const TagRuleStore = {
        _mem: null,
        _normalize(raw) {
            const bindings = Object.create(null);
            const order = new Set();
            if (plainObject(raw) && plainObject(raw.bindings)) {
                for (const [key, rec] of Object.entries(raw.bindings)) {
                    const tag = sanitizeTag(key);
                    const template = plainObject(rec) ? sanitizeRuleTemplate(rec.template) : '';
                    if (tag && template) bindings[tag] = { template, updatedAt: storedTimestamp(rec.updatedAt) };
                }
                if (Array.isArray(raw.order)) {
                    for (const key of raw.order) {
                        const tag = sanitizeTag(key);
                        if (bindings[tag]) order.add(tag);
                    }
                }
                Object.keys(bindings).forEach(tag => order.add(tag));
            }
            return { order: [...order], bindings };
        },
        load() {
            const key = scoped(tagRulesKey);
            let raw;
            try { raw = localStorage.getItem(key); } catch { return this._normalize(null); }
            if (this._mem?.key !== key || this._mem.raw !== raw) {
                this._mem = { key, raw, rules: this._normalize(readConfigObject(raw)) };
            }
            return this._mem.rules;
        },
        _save(rules) {
            localStorage.setItem(scoped(tagRulesKey), JSON.stringify(rules));
            this.resetMem();
        },
        get(tag) { return this.load().bindings[sanitizeTag(tag)]?.template || ''; },
        bind(tag, templateName) {
            tag = sanitizeTag(tag);
            const template = sanitizeRuleTemplate(templateName);
            if (!tag || !template) throw new Error(t('alertProfileInvalid'));
            const rules = this.exportAll();
            if (!Object.hasOwn(rules.bindings, tag)) rules.order.push(tag);
            rules.bindings[tag] = { template, updatedAt: Date.now() };
            this._save(rules);
        },
        unbind(tag) {
            tag = sanitizeTag(tag);
            const rules = this.exportAll();
            delete rules.bindings[tag];
            rules.order = rules.order.filter(key => key !== tag);
            this._save(rules);
        },
        move(tag, delta) {
            const rules = this.exportAll();
            const from = rules.order.indexOf(sanitizeTag(tag));
            const to = from + delta;
            if (from < 0 || Math.abs(delta) !== 1 || to < 0 || to >= rules.order.length) return;
            [rules.order[from], rules.order[to]] = [rules.order[to], rules.order[from]];
            this._save(rules);
        },
        list() {
            const { order, bindings } = this.load();
            const templates = TemplateStore._load();
            return order.map(tag => {
                const { template } = bindings[tag];
                return { tag, template, missing: !TemplateStore.textFrom(templates, template)?.trim() };
            });
        },
        exportAll() { return this._normalize(this.load()); },
        importData(rawRules, mode) {
            const incoming = this._normalize(rawRules);
            if (mode === 'replace') {
                this._save(incoming);
            } else {
                const current = this.load();
                // Keep local-only tags in place and fill shared slots in backup order.
                let nextIncoming = 0;
                const order = current.order.map(tag => Object.hasOwn(incoming.bindings, tag)
                    ? incoming.order[nextIncoming++]
                    : tag);
                this._save({
                    order: order.concat(incoming.order.slice(nextIncoming)),
                    bindings: { ...current.bindings, ...incoming.bindings }
                });
            }
            return { imported: incoming.order.length,
                skipped: (plainObject(rawRules?.bindings) ? Object.keys(rawRules.bindings).length : 0) - incoming.order.length };
        },
        resetMem() { this._mem = null; }
    };

    function resolveFriendTemplate(steamID, globalDraft, profile = FriendProfileStore.get(steamID), config = null) {
        const custom = profile?.customMsg.trim();
        if (custom) return { template: custom, source: 'custom' };
        let missingTemplate = '';
        if (profile?.tags.length) {
            const { order, bindings } = config?.rules || TagRuleStore.load();
            const tags = new Set(profile.tags);
            const templates = config?.templates || TemplateStore._load();
            const priority = [...new Set([...order.filter(tag => tags.has(tag)), ...profile.tags])];
            for (const tag of priority) {
                if (!Object.hasOwn(bindings, tag)) continue;
                const templateName = bindings[tag].template;
                const template = TemplateStore.textFrom(templates, templateName)?.trim();
                if (template) return { template, source: 'tag', tag, templateName };
                if (!missingTemplate) missingTemplate = templateName;
            }
        }
        const template = String(globalDraft || '').trim();
        return { template, source: template ? 'global' : 'missing', ...(missingTemplate && { missingTemplate }) };
    }

    const SchemeStore = {
        _load() {
            try {
                const raw = JSON.parse(localStorage.getItem(scoped(SCHEMES_KEY)) || '{}');
                return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
            } catch {
                return {};
            }
        },
        _save(obj) { localStorage.setItem(scoped(SCHEMES_KEY), JSON.stringify(obj)); },
        names() {
            const loc = currentLang() === 'en' ? 'en' : 'zh';
            return Object.keys(this._load()).sort((a, b) => a.localeCompare(b, loc));
        },
        get(name) {
            const rec = this._load()[name];
            if (!rec) return null;
            if (Array.isArray(rec)) return { ids: rec, updatedAt: 0 };
            if (rec && Array.isArray(rec.ids)) return rec;
            return null;
        },
        has(name) { return !!this.get(name); },
        put(name, ids) {
            const all = this._load();
            all[name] = { ids: [...new Set(ids)], updatedAt: Date.now() };
            this._save(all);
            this.setCurrent(name);
        },
        remove(name) {
            const all = this._load();
            delete all[name];
            this._save(all);
            if (this.current() === name) localStorage.removeItem(scoped(SCHEME_CURRENT_KEY));
        },
        current() { return localStorage.getItem(scoped(SCHEME_CURRENT_KEY)) || ''; },
        setCurrent(name) {
            if (name) localStorage.setItem(scoped(SCHEME_CURRENT_KEY), name);
            else localStorage.removeItem(scoped(SCHEME_CURRENT_KEY));
        }
    };

    function escapeHtml(s) {
        return String(s).replace(/[&<>"']/g, (c) => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        }[c]));
    }

    /* ══════════════════════════════════════════
       通用：Steam 好友块 / 昵称提取 / 管理模式
    ══════════════════════════════════════════ */
    function getSteamId(el) {
        if (!el) return '';
        return el.getAttribute('data-steamid')
            || el.getAttribute('data-steamID')
            || '';
    }

    function friendBlocks() {
        return document.querySelectorAll('.friend_block_v2[data-steamid]');
    }

    function extractFirstLineText(rootEl, dropSelector) {
        if (!rootEl) return '';
        const clone = rootEl.cloneNode(true);
        clone.querySelectorAll(dropSelector).forEach(node => node.remove());
        const parts = [];
        let stopped = false;
        function walk(node) {
            if (stopped) return;
            for (const child of node.childNodes) {
                if (stopped) return;
                if (child.nodeType === 3) {
                    parts.push(child.nodeValue || '');
                } else if (child.nodeType === 1) {
                    if (child.tagName === 'BR') {
                        stopped = true;
                        return;
                    }
                    walk(child);
                }
            }
        }
        walk(clone);
        return parts.join('').replace(/\s+/g, ' ').trim().slice(0, 64);
    }

    function extractCardName(el, includeRemark = false) {
        if (!el) return '';
        const baseDrop = '.friend_small_text, .friend_game_link, .friend_status_offline, .friend_status_online, .friend_status_in-game, .fp-card-meta, .fp-card-edit-btn';
        const drop = includeRemark ? baseDrop : baseDrop + ', .nickname_block';
        const nameEl = el.querySelector('.friend_block_name');
        if (nameEl) {
            const text = extractFirstLineText(nameEl, drop);
            if (text) return text;
        }
        const contentEl = el.querySelector('.friend_block_content');
        if (contentEl) {
            const text = extractFirstLineText(contentEl, drop);
            if (text) return text;
        }
        return '';
    }

    function isCardFilterVisible(el) {
        if (!el || !el.isConnected) return false;
        if (el.classList && el.classList.contains('fp-filter-hidden')) return false;
        let cur = el;
        while (cur && cur.nodeType === 1 && cur !== document.body) {
            if (cur.hidden || cur.classList.contains('hidden')) return false;
            if (cur.classList.contains('fp-filter-hidden')) return false;
            if (cur.style && cur.style.display === 'none') return false;
            cur = cur.parentElement;
        }
        if (typeof window.getComputedStyle === 'function') {
            try {
                if (window.getComputedStyle(el).display === 'none') return false;
            } catch { /* ignore */ }
        }
        return true;
    }

    function isCardOnlineOrInGame(el) {
        if (!el) return false;
        return el.classList.contains('in-game')
            || el.classList.contains('online')
            || !!el.closest('#state_in-game, #state_online');
    }

    function isManaging() {
        const $ctn = $('.manage_friend_actions_ctn');
        if ($ctn.length && $ctn.is(':visible')) return true;
        if ($('#manage_friends').hasClass('managing')) return true;
        if ($('.friends_content').hasClass('managing_friends')) return true;
        return false;
    }

    function notifySteamSelectionChanged() {
        ['UpdateManageFriendsState', 'UpdateFriendsSelection', 'OnFriendsSelectionChanged'].forEach((name) => {
            if (typeof window[name] === 'function') {
                try { window[name](); } catch { /* Steam 内部函数，忽略 */ }
            }
        });
    }

    /* ══════════════════════════════════════════
       1. 危险按钮：删除保留并二次确认，其余仍隐藏
    ══════════════════════════════════════════ */
    const HIDE_ACTIONS = ['block', 'unblock', 'add_broadcast_moderator'];

    function wrapExecFriendAction() {
        const fn = window.ExecFriendAction;
        if (typeof fn !== 'function' || fn._fp_wrapped) return;
        const orig = fn;
        const wrapped = function (action) {
            if (action === 'remove') {
                if (_posting) return alert(t('errRemoveWhilePosting'));
                const n = document.querySelectorAll('.friend_block_v2.selected').length;
                const ok = window.confirm(t('confirmRemoveFriends', { n }));
                if (!ok) return;
            }
            return orig.apply(this, arguments);
        };
        wrapped._fp_wrapped = true;
        window.ExecFriendAction = wrapped;
    }

    function decorateRemoveButton() {
        $('.manage_friend_actions_ctn .manage_action').each(function () {
            const onclick = $(this).attr('onclick') || '';
            if (!onclick.includes("ExecFriendAction('remove'") && !onclick.includes('ExecFriendAction("remove"')) {
                return;
            }
            const titleText = t('removeBtnTitle');
            if (this.getAttribute('title') !== titleText) this.setAttribute('title', titleText);
        });
    }

    function removeDangerButtons() {
        wrapExecFriendAction();
        decorateRemoveButton();
        $('.manage_friend_actions_ctn .manage_action').each(function () {
            const onclick = $(this).attr('onclick') || '';
            if (HIDE_ACTIONS.some(a => onclick.includes(`ExecFriendAction('${a}'`) || onclick.includes(`ExecFriendAction("${a}"`))) {
                $(this).remove();
            }
        });
    }

    /* ══════════════════════════════════════════
       2. 开启管理模式
    ══════════════════════════════════════════ */
    function ensureManageMode() {
        wrapExecFriendAction();
        if (typeof window.ToggleManageFriends === 'function' && !isManaging()) {
            window.ToggleManageFriends();
        }
        removeDangerButtons();
    }

    /* ══════════════════════════════════════════
       3. 恢复选取：直接加 selected，禁止用 click（会点进资料或反选）
    ══════════════════════════════════════════ */
    let _restoreToken = 0;
    let _restoreTimer = null;
    let _restoring = false;

    function cancelRestore() {
        ++_restoreToken;
        clearTimeout(_restoreTimer);
        _restoreTimer = null;
        _restoring = false;
    }

    function scheduleRestore(callback, delay) {
        const token = _restoreToken;
        const container = document.getElementById('manage_friends');
        clearTimeout(_restoreTimer);
        _restoreTimer = setTimeout(() => {
            if (token !== _restoreToken) return;
            _restoreTimer = null;
            if (!_posting && accountMatches() && isFriendsPage() && document.getElementById('manage_friends') === container) callback();
        }, delay);
    }

    function applySelectedClass(el) {
        const changed = !el.classList.contains('selected');
        if (changed) el.classList.add('selected');
        const cb = el.querySelector('input[type="checkbox"]');
        if (cb) cb.checked = true;
        el._fp_wasSelected = true;
        return changed;
    }

    function applyUnselectedClass(el) {
        el.classList.remove('selected');
        const cb = el.querySelector('input[type="checkbox"]');
        if (cb) cb.checked = false;
        el._fp_wasSelected = false;
    }

    function friendBlocksOf(id) {
        return [...friendBlocks()].find(el => getSteamId(el) === id) || null;
    }

    function allFriendIds() {
        const ids = [];
        friendBlocks().forEach((el) => {
            const id = getSteamId(el);
            if (id) ids.push(id);
        });
        return ids;
    }

    function applyDefaultAll(manual = false) {
        if (_posting || !accountMatches() || !isFriendsPage()) return;
        cancelRestore();
        clearManual();
        let attempts = 0;
        const maxAttempts = 12;

        const tryApply = () => {
            attempts++;
            const blocks = [...friendBlocks()].filter(el => getSteamId(el));
            if (!blocks.length) {
                if (attempts < maxAttempts) {
                    scheduleRestore(tryApply, Math.min(400 + attempts * 150, 1200));
                } else {
                    appendLog(t('logListEmptyKeepSaved'));
                }
                return;
            }
            let exclude;
            try { exclude = ExcludeStore.load(true); } catch {
                appendLog(escapeHtml(progressWarning()));
                return;
            }
            _restoring = true;
            ensureManageMode();

            const ids = Store.load();
            const pending = manual ? null : KnownPendingStore.load();
            for (const id of exclude) ids.delete(id);
            let selectedN = 0;
            let excludedN = 0;
            let newlyTicked = 0;
            const namePairs = [];
            blocks.forEach((el) => {
                const id = getSteamId(el);
                if (!id) return;
                const name = extractCardName(el, false);
                if (name) namePairs.push([id, name]);
                if (exclude.has(id)) {
                    excludedN++;
                    applyUnselectedClass(el);
                    return;
                }
                if (pending?.has(id) && !ids.has(id)) return;
                ids.add(id);
                if (applySelectedClass(el)) newlyTicked++;
                selectedN++;
            });
            Store.replace(ids);
            PublicNames.putMany(namePairs);
            notifySteamSelectionChanged();

            _restoring = false;
            updateCounter();
            if (manual || newlyTicked > 0 || attempts === 1) {
                let msg = t('logDefaultSelectedAll', { selectedN });
                if (excludedN > 0) msg += t('logDefaultSelectedExcluded', { excludedN });
                if (newlyTicked > 0) msg += t('logDefaultSelectedNew', { newlyTicked });
                appendLog(msg);
            }
        };

        tryApply();
    }

    function needsRestore() {
        const saved = Store.load();
        return saved.size > 0 && [...friendBlocks()].some(el => saved.has(getSteamId(el)) &&
            (!el.classList.contains('selected') || el.querySelector('input[type="checkbox"]')?.checked === false));
    }

    function restoreSelection(manual = false) {
        if (_posting || !accountMatches() || !isFriendsPage()) return;
        cancelRestore();
        if (!Store.size()) {
            if (manual) appendLog(t('logNoSavedSelection'));
            return;
        }

        let attempts = 0;
        const maxAttempts = 12;

        const tryRestore = () => {
            attempts++;
            _restoring = true;
            ensureManageMode();

            const savedSet = Store.load();
            let found = 0;
            let restoredThisRound = 0;
            friendBlocks().forEach((el) => {
                const id = getSteamId(el);
                if (!id) return;
                if (savedSet.has(id)) {
                    found++;
                    if (applySelectedClass(el)) restoredThisRound++;
                } else {
                    applyUnselectedClass(el);
                }
            });
            notifySteamSelectionChanged();

            _restoring = false;
            const missingInDom = savedSet.size - found;
            if (missingInDom > 0 && attempts < maxAttempts) {
                const delay = Math.min(400 + attempts * 150, 1200);
                scheduleRestore(tryRestore, delay);
                return;
            }

            updateCounter();
            if (manual || restoredThisRound > 0) {
                let msg = t('logRestoredSelection', { found, total: savedSet.size });
                if (missingInDom > 0) msg += t('logRestoredMissing', { missing: missingInDom });
                appendLog(msg);
            } else if (!manual && attempts >= maxAttempts && found === 0) {
                appendLog(t('logAutoRestoreFailed'));
            }
        };

        tryRestore();
    }

    function mergeVisibleSelection(checked) {
        const result = Store.load();
        const visible = new Set(allFriendIds());
        for (const id of visible) result.delete(id);
        const retained = result.size;
        for (const id of checked) result.add(id);
        return { ids: [...result], retained, visible: visible.size };
    }

    function saveCurrentSelection() {
        if (!isManaging()) {
            // Steam 退出管理模式时会去掉卡片的 selected，这时保存会把勾过的人当成没勾。
            ensureManageMode();
            syncVisualFromStore();
            return appendLog(t('logSaveNeedsManage'));
        }
        const { ids, retained, visible } = mergeVisibleSelection(collectVisualIds());
        if (!visible) return appendLog(t('logListEmptyKeepWork'));
        if (!ids.length && !confirm(t('confirmClearOnSave'))) return;
        Store.replace(ids);
        updateCounter();
        appendLog(t('logSavedSelection', { total: ids.length, retained }));
    }

    function collectVisualIds() {
        const ids = [];
        friendBlocks().forEach((el) => {
            if (!el.classList.contains('selected')) return;
            const id = getSteamId(el);
            if (id) ids.push(id);
        });
        return ids;
    }

    function clearVisualSelection() {
        friendBlocks().forEach(applyUnselectedClass);
        notifySteamSelectionChanged();
    }

    function invertVisibleSelection() {
        const blocks = [...friendBlocks()].filter(el => getSteamId(el) && isCardFilterVisible(el));
        if (!blocks.length) return appendLog(t('logNoVisibleCards'));
        cancelRestore();
        markManual();
        _restoring = true;
        ensureManageMode();
        const selected = Store.load();
        let ticked = 0;
        let unticked = 0;
        for (const el of blocks) {
            const id = getSteamId(el);
            if (selected.has(id)) {
                selected.delete(id);
                applyUnselectedClass(el);
                unticked++;
            } else {
                selected.add(id);
                applySelectedClass(el);
                ticked++;
            }
        }
        Store.replace(selected);
        notifySteamSelectionChanged();
        _restoring = false;
        updateCounter();
        appendLog(t('logInvertedSel', { total: blocks.length, ticked, unticked, selected: selected.size }));
    }

    function selectOnlineOnly() {
        const allBlocks = [...friendBlocks()].filter(el => getSteamId(el));
        if (!allBlocks.length) return appendLog(t('logListEmptyKeepWork'));
        let exclude;
        try { exclude = ExcludeStore.load(true); } catch {
            return appendLog(escapeHtml(progressWarning()));
        }
        cancelRestore();
        markManual();
        _restoring = true;
        ensureManageMode();
        const onlineIds = [];
        let excludedSkipped = 0;
        for (const el of allBlocks) {
            const id = getSteamId(el);
            if (isCardFilterVisible(el) && isCardOnlineOrInGame(el)) {
                if (exclude.has(id)) {
                    excludedSkipped++;
                    applyUnselectedClass(el);
                } else {
                    onlineIds.push(id);
                    applySelectedClass(el);
                }
            } else {
                applyUnselectedClass(el);
            }
        }
        Store.replace(onlineIds);
        notifySteamSelectionChanged();
        _restoring = false;
        updateCounter();
        appendLog(t('logOnlineOnly', { count: onlineIds.length }) +
            (excludedSkipped > 0 ? t('logOnlineOnlyEx', { ex: excludedSkipped }) : ''));
    }

    function applyVisibleFilterSelection(addMode) {
        const blocks = [...friendBlocks()].filter(el => getSteamId(el) && isCardFilterVisible(el));
        if (!blocks.length) return appendLog(t('logNoVisibleCards'));
        cancelRestore();
        markManual();
        _restoring = true;
        ensureManageMode();
        const selected = Store.load();
        const exclude = ExcludeStore.load();
        let changed = 0;
        let excludedInVisible = 0;
        for (const el of blocks) {
            const id = getSteamId(el);
            if (addMode) {
                if (exclude.has(id)) excludedInVisible++;
                if (!selected.has(id)) changed++;
                selected.add(id);
                applySelectedClass(el);
            } else {
                if (selected.delete(id)) changed++;
                applyUnselectedClass(el);
            }
        }
        Store.replace(selected);
        notifySteamSelectionChanged();
        _restoring = false;
        updateCounter();
        if (addMode) {
            appendLog(t('logAddedVisible', { vis: blocks.length, changed, total: selected.size }) +
                (excludedInVisible > 0 ? t('logAddedVisibleEx', { ex: excludedInVisible }) : ''));
        } else {
            appendLog(t('logRemovedVisible', { vis: blocks.length, changed, total: selected.size }));
        }
    }

    function syncVisualFromStore() {
        if (_posting || !accountMatches() || !isFriendsPage()) return;
        const savedSet = Store.load();
        _restoring = true;
        let visualChange = false;
        friendBlocks().forEach((el) => {
            const id = getSteamId(el);
            if (!id) return;
            const shouldSelect = savedSet.has(id);
            const isSelected = el.classList.contains('selected');
            const cb = el.querySelector('input[type="checkbox"]');
            const cbChecked = cb ? cb.checked : shouldSelect;
            if (shouldSelect) {
                if (applySelectedClass(el) || !cbChecked) visualChange = true;
            } else if (isSelected || cbChecked) {
                applyUnselectedClass(el);
                visualChange = true;
            }
        });
        if (visualChange) notifySteamSelectionChanged();
        _restoring = false;
    }

    /* 开启新一轮 + 时间窗读板：三选一对话框（保留原判重 / 切换为同文案 / 取消）。
       复用资料弹窗的样式与键盘处理：Esc 取消，Tab 在按钮间循环，关闭后焦点回到触发按钮。 */
    let cancelRoundDialog = null;

    function chooseResetRoundBoardOption(lines, trigger) {
        return new Promise(resolve => {
            cancelRoundDialog?.();
            const boardMode = getBoardCheckMode();
            const $modal = $(`
            <div id="fp_reset_modal">
                <section class="fp-profile-dialog" role="dialog" aria-modal="true" aria-labelledby="fp_reset_title" aria-describedby="fp_reset_desc">
                    <h2 id="fp_reset_title">${escapeHtml(t('confirmResetTitle'))}</h2>
                    <div id="fp_reset_desc">${lines.map(line => `<div>${escapeHtml(line)}</div>`).join('')}
                        <div>${escapeHtml(t('confirmResetBoardWindow', { mode: boardCheckModeLabel(boardMode) }))}</div></div>
                    <div class="fp-pm-row fp-reset-options">
                        <button id="fp_reset_keep" type="button">${escapeHtml(t('resetRoundKeepBtn', { mode: boardCheckModeLabel(boardMode) }))}</button>
                        <button id="fp_reset_switch" type="button">${escapeHtml(t('resetRoundSwitchBtn', { same: boardCheckModeLabel('same') }))}</button>
                        <button id="fp_reset_cancel" type="button">${escapeHtml(t('resetRoundCancelBtn'))}</button>
                    </div>
                </section>
            </div>`).appendTo(document.body);
            let done = false;
            const finish = (choice) => {
                if (done) return;
                done = true;
                cancelRoundDialog = null;
                $modal.remove();
                if (trigger?.isConnected) trigger.focus();
                resolve(choice);
            };
            cancelRoundDialog = () => finish('cancel');
            $modal.on('click', function (e) {
                if (e.target === this) finish('cancel');
            }).on('keydown', function (e) {
                if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopImmediatePropagation();
                    finish('cancel');
                    return;
                }
                if (e.key !== 'Tab') return;
                const buttons = [...this.querySelectorAll('button')];
                const first = buttons[0], last = buttons[buttons.length - 1];
                if ((e.shiftKey && e.target === first) || (!e.shiftKey && e.target === last) || !buttons.includes(e.target)) {
                    e.preventDefault();
                    (e.shiftKey ? last : first).focus();
                }
            });
            $('#fp_reset_keep').on('click', () => finish('keep'));
            $('#fp_reset_switch').on('click', () => finish('switch'));
            $('#fp_reset_cancel').on('click', () => finish('cancel'));
            $('#fp_reset_keep')[0].focus();
        });
    }

    async function resetRoundProgress() {
        const owner = dataAccount;
        const host = document.getElementById('manage_friends');
        const sent = SentStore.load(true);
        const failed = FailedStore.load(true);
        const notAllowed = [];
        const uncertain = [];
        const clearableFailed = [];
        for (const [id, reason] of failed) {
            if (isCommentNotAllowedError(reason)) notAllowed.push([id, reason]);
            else if (isNetworkUncertainError(reason)) uncertain.push([id, reason]);
            else clearableFailed.push([id, reason]);
        }
        const completedCount = [...sent].filter(id => !isNetworkUncertainError(failed.get(id))).length;
        if (sent.size === 0 && clearableFailed.length === 0) {
            if (uncertain.length > 0) {
                appendLog(t('logResetNothingUncertain', { n: uncertain.length }));
            } else if (notAllowed.length > 0) {
                appendLog(t('logResetNothingNa', { n: notAllowed.length }));
            } else {
                appendLog(t('logResetNothingEmpty'));
            }
            return;
        }
        const trigger = document.getElementById('fp_reset_round');
        const lines = [
            t('confirmResetTitle'),
            t('confirmResetDone', { n: completedCount }),
            t('confirmResetClearable', { n: clearableFailed.length }),
            t('confirmResetKeepSel', { sel: Store.size(), ex: ExcludeStore.size() })
        ];
        if (uncertain.length > 0) {
            lines.push(t('confirmResetKeepUncertain', { n: uncertain.length }));
        }
        if (notAllowed.length > 0) {
            lines.push(t('confirmResetKeepNa', { n: notAllowed.length }));
        }
        // 时间窗读板不会因为开启新一轮而放行：连续节日（如冬至 → 圣诞）会被整批跳过。
        // 由用户三选一：保留原判重设置、切换为同文案判重，或取消。
        const boardMode = getBoardCheckMode();
        const windowMode = boardMode === '1d' || boardMode === '7d' || boardMode === '30d';
        let switchBoard = false;
        if (windowMode) {
            const choice = await chooseResetRoundBoardOption(lines, trigger);
            if (choice === 'cancel') return;
            switchBoard = choice === 'switch';
        } else if (!confirm(lines.join('\n'))) {
            return;
        }
        // 只允许原页面、原账号确认。重读两份进度，过期的确认不得覆盖期间新增的记录。
        if (owner !== dataAccount || !accountMatches() || !isFriendsPage() || _posting ||
            !trigger?.isConnected || host !== document.getElementById('manage_friends')) return;
        const currentSent = SentStore.load(true);
        const currentFailed = FailedStore.load(true);
        if (currentSent.size !== sent.size || [...sent].some(id => !currentSent.has(id)) ||
            currentFailed.size !== failed.size || [...failed].some(([id, reason]) => currentFailed.get(id) !== reason)) {
            updateCounter();
            alert(t('alertContextChangedBeforeStart'));
            return;
        }
        if (switchBoard) {
            $('#fp_board_check').val('same');
            savePrefs({ boardCheck: 'same' });
            appendLog(t('logResetBoardSwitched', { same: boardCheckModeLabel('same') }));
        }
        SentStore.clear();
        const kept = [...notAllowed, ...uncertain];
        if (kept.length > 0) FailedStore.save(new Map(kept));
        else FailedStore.clear();
        updateCounter();
        const keptNotes = [];
        if (uncertain.length > 0) keptNotes.push(t('keptUncertainNote', { n: uncertain.length }));
        if (notAllowed.length > 0) keptNotes.push(t('keptNaNote', { n: notAllowed.length }));
        const joiner = currentLang() === 'en' ? ', ' : '、';
        const noteLead = currentLang() === 'en' ? '; ' : '，';
        appendLog(t('logResetDone', {
            sel: Store.size(),
            notes: keptNotes.length ? noteLead + keptNotes.join(joiner) : ''
        }));
    }

    function resolveSchemeName() {
        const typed = ($('#fp_scheme_name').val() || '').trim();
        const picked = ($('#fp_scheme_select').val() || '').trim();
        return typed || picked;
    }

    function refreshSchemeSelect(selectName) {
        const $sel = $('#fp_scheme_select');
        if (!$sel.length) return;
        const want = selectName || SchemeStore.current() || $sel.val() || '';
        $sel.empty();
        $sel.append(`<option value="">${escapeHtml(t('schemeDefaultOpt'))}</option>`);
        SchemeStore.names().forEach((name) => {
            const rec = SchemeStore.get(name);
            const n = rec ? rec.ids.length : 0;
            const label = n === 0
                ? t('schemeEmptyOpt', { name: escapeHtml(name) })
                : t('schemeCountOpt', { name: escapeHtml(name), n });
            $sel.append(`<option value="${escapeHtml(name)}">${label}</option>`);
        });
        if (want && SchemeStore.has(want)) $sel.val(want);
    }

    function saveAsScheme() {
        const name = resolveSchemeName();
        if (!name) return alert(t('alertSchemeNameRequired'));
        if (name.length > 40) return alert(t('alertSchemeNameTooLong'));
        const checked = collectVisualIds();
        const { ids, retained } = checked.length ? mergeVisibleSelection(checked) : { ids: [], retained: 0 };
        if (ids.length === 0) {
            const prompt = SchemeStore.has(name)
                ? t('confirmOverwriteSchemeEmpty', { name, oldN: SchemeStore.get(name).ids.length, sel: Store.size() })
                : t('confirmSaveEmptyScheme', { name, sel: Store.size() });
            if (!confirm(prompt)) return;
        } else if (SchemeStore.has(name)) {
            const old = SchemeStore.get(name);
            if (!confirm(t('confirmOverwriteScheme', { name, oldN: old.ids.length, newN: ids.length }))) return;
        }
        SchemeStore.put(name, ids);
        if (ids.length > 0) Store.replace(ids);
        $('#fp_scheme_name').val(name);
        refreshSchemeSelect(name);
        updateCounter();
        appendLog(ids.length === 0
            ? t('logSavedEmptyScheme', { name: escapeHtml(name) })
            : t('logSavedScheme', { name: escapeHtml(name), n: ids.length }) +
              (retained ? t('logSavedSchemeRetained', { n: retained }) : ''));
    }

    function loadScheme() {
        const name = ($('#fp_scheme_select').val() || '').trim() || ($('#fp_scheme_name').val() || '').trim();
        if (!name) return alert(t('alertSelectSchemeLoad'));
        const rec = SchemeStore.get(name);
        if (!rec) return alert(t('alertSchemeNotFound', { name }));
        const empty = rec.ids.length === 0;
        const msg = empty
            ? t('confirmLoadEmptyScheme', { name, sel: Store.size() })
            : t('confirmLoadScheme', { name, n: rec.ids.length, sel: Store.size() });
        if (Store.size() > 0 && !confirm(msg)) return;
        cancelRestore();
        markManual();
        _restoring = true;
        clearVisualSelection();
        Store.replace(rec.ids);
        SchemeStore.setCurrent(name);
        $('#fp_scheme_name').val(name);
        refreshSchemeSelect(name);
        updateCounter();
        if (empty) {
            _restoring = false;
            appendLog(t('logLoadedEmptyScheme', { name: escapeHtml(name) }));
            return;
        }
        appendLog(t('logLoadedScheme', { name: escapeHtml(name), n: rec.ids.length }));
        restoreSelection(true);
    }

    function loadSchemeAsExclude() {
        const name = ($('#fp_scheme_select').val() || '').trim() || ($('#fp_scheme_name').val() || '').trim();
        if (!name) return alert(t('alertSelectSchemeExclude'));
        const rec = SchemeStore.get(name);
        if (!rec) return alert(t('alertSchemeNotFound', { name }));
        const n = rec.ids.length;
        if (!confirm(t('confirmLoadSchemeExclude', { name, n }))) return;
        ExcludeStore.replace(rec.ids);
        SchemeStore.setCurrent(name);
        $('#fp_scheme_name').val(name);
        refreshSchemeSelect(name);
        appendLog(t('logLoadedSchemeExclude', { name: escapeHtml(name), n }));
        applyDefaultAll(true);
    }

    function saveUncheckedAsExclude() {
        const blocks = [...friendBlocks()].filter(el => getSteamId(el));
        if (!blocks.length) return appendLog(t('logListEmptyKeepExclude'));
        const excluded = ExcludeStore.load();
        const visible = new Set(blocks.map(getSteamId));
        const retained = [...excluded].filter(id => !visible.has(id)).length;
        let unchecked = 0;
        for (const el of blocks) {
            const id = getSteamId(el);
            if (el.classList.contains('selected')) excluded.delete(id);
            else { excluded.add(id); unchecked++; }
        }
        if (!excluded.size && !confirm(t('confirmClearExcludeSave'))) return;
        ExcludeStore.replace(excluded);
        appendLog(t('logSavedUncheckedExclude', { unchecked, retained }));
        updateCounter();
    }

    function clearExcludeList() {
        if (ExcludeStore.size() === 0) {
            appendLog(t('logExcludeAlreadyEmpty'));
            return;
        }
        if (!confirm(t('confirmClearExclude', { n: ExcludeStore.size() }))) return;
        ExcludeStore.clear();
        appendLog(t('logClearedExclude'));
        updateCounter();
    }

    function deleteScheme() {
        const name = ($('#fp_scheme_select').val() || '').trim() || ($('#fp_scheme_name').val() || '').trim();
        if (!name) return alert(t('alertSelectSchemeDel'));
        if (!SchemeStore.has(name)) return alert(t('alertSchemeNotFound', { name }));
        if (!confirm(t('confirmDelScheme', { name }))) return;
        SchemeStore.remove(name);
        $('#fp_scheme_name').val('');
        refreshSchemeSelect('');
        appendLog(t('logDeletedScheme', { name: escapeHtml(name) }));
    }

    /* ══════════════════════════════════════════
       3b. 文案模板与 {name} 占位符
    ══════════════════════════════════════════ */
    function refreshTemplateSelect(selectName) {
        const $sel = $('#fp_tpl_select');
        if (!$sel.length) return;
        const want = selectName !== undefined ? selectName : ($sel.val() || '');
        $sel.empty();
        $sel.append(`<option value="">${escapeHtml(t('tplDefaultOpt'))}</option>`);
        TemplateStore.names().forEach((name) => {
            $sel.append(`<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`);
        });
        if (want && TemplateStore.has(want)) $sel.val(want);
    }

    function saveTemplate() {
        const content = $('#fp_textarea').val() || '';
        if (!content.trim()) return alert(t('alertTplEmpty'));
        let name = ($('#fp_tpl_name').val() || '').trim() || ($('#fp_tpl_select').val() || '').trim();
        if (!name) {
            const prompted = window.prompt(t('promptTplName'));
            name = (prompted || '').trim();
        }
        if (!name) return;
        if (name.length > 30) return alert(t('alertTplTooLong'));
        if (TemplateStore.has(name) && !confirm(t('confirmOverwriteTpl', { name }))) return;
        TemplateStore.put(name, content);
        $('#fp_tpl_name').val(name);
        refreshTemplateSelect(name);
        refreshProfileUI();
        appendLog(t('logSavedTpl', { name: escapeHtml(name) }));
    }

    function deleteTemplate() {
        const name = ($('#fp_tpl_select').val() || '').trim() || ($('#fp_tpl_name').val() || '').trim();
        if (!name) return alert(t('alertSelectTplDel'));
        if (!TemplateStore.has(name)) return alert(t('alertTplNotFound', { name }));
        if (!confirm(t('confirmDelTpl', { name }))) return;
        TemplateStore.remove(name);
        $('#fp_tpl_name').val('');
        refreshTemplateSelect('');
        refreshProfileUI();
        appendLog(t('logDeletedTpl', { name: escapeHtml(name) }));
    }

    function insertAtCursor(textarea, snippet) {
        if (!textarea) return;
        const val = textarea.value || '';
        const hasPos = typeof textarea.selectionStart === 'number' && typeof textarea.selectionEnd === 'number';
        const start = hasPos ? textarea.selectionStart : val.length;
        const end = hasPos ? textarea.selectionEnd : val.length;
        textarea.value = val.slice(0, start) + snippet + val.slice(end);
        const nextPos = start + snippet.length;
        try {
            textarea.focus();
            if (typeof textarea.setSelectionRange === 'function') {
                textarea.setSelectionRange(nextPos, nextPos);
            }
        } catch { /* ignore */ }
        saveDraft(textarea.value);
        updateCharCount();
    }

    // 默认称呼不限长度。超过 30 字时旧版会把 {name|…} 当成随机二选一，约一半好友收到字面「name」。
    const DYNAMIC_PLACEHOLDER = /\{(name|alias)(?:\|([^{}|]*))?\}/g;
    const SPINTAX_GROUP = /\{([^{}|]+(?:\|[^{}|]+)+)\}/g;

    function hasNamePlaceholder(text) {
        return /\{name(?:\|[^{}|]*)?\}/.test(text);
    }

    function hasAliasPlaceholder(text) {
        return /\{alias(?:\|[^{}|]*)?\}/.test(text);
    }

    function guardPlaceholders(template) {
        const tokens = [];
        const text = String(template || '').replace(DYNAMIC_PLACEHOLDER, (full, kind, fallback = '') => {
            const sentinel = kind === 'name' ? 'FPN' : 'FPA';
            tokens.push({ kind, fallback });
            return `\u0000${sentinel}${tokens.length - 1}\u0000`;
        });
        return { text, tokens };
    }

    function substitutePlaceholders(text, tokens, steamID, profile) {
        if (!tokens.length) return text;
        let name;
        return text.replace(/\u0000FP[NA](\d+)\u0000/g, (full, index) => {
            const token = tokens[index];
            if (!token) return full;
            if (token.kind === 'alias' && profile?.alias) return profile.alias;
            name ??= friendNameById(steamID, false);
            return name || token.fallback;
        });
    }

    function hasSpintax(text) {
        return /\{[^{}|]+(?:\|[^{}|]+)+\}/.test(guardPlaceholders(text).text);
    }

    // 由内向外反复展开，直到没有括号组。嵌套写法 {A|B {x|y}} 只展开一层时，会把 {A|B x} 原样发出去。
    const SPINTAX_MAX_PASSES = 64;

    function expandSpintax(text, pick) {
        let s = String(text || '');
        for (let pass = 0; pass < SPINTAX_MAX_PASSES; pass++) {
            let changed = false;
            s = s.replace(SPINTAX_GROUP, (full, body) => {
                changed = true;
                return pick(String(body).split('|'));
            });
            if (!changed) break;
        }
        return s;
    }

    function resolveSpintax(text) {
        return expandSpintax(text, parts => parts[Math.floor(Math.random() * parts.length)]);
    }

    function canRenderBlankSpintax(template, steamID, profile) {
        const { text, tokens } = guardPlaceholders(template);
        const render = part => steamID ? substitutePlaceholders(part, tokens, steamID, profile) : part;
        // 每层优先选能渲染为空白的分支，否则保留第一个分支，得到最短的可能结果。
        const shortest = expandSpintax(text, parts => {
            const blank = parts.find(part => !render(part).trim());
            return blank === undefined ? parts[0] : blank;
        });
        return !render(shortest).trim();
    }

    // 按每层最长的分支展开，估算这位好友可能收到的最长留言。
    function longestRenderLength(template, steamID, profile) {
        const { text, tokens } = guardPlaceholders(template);
        const render = part => substitutePlaceholders(part, tokens, steamID, profile);
        const longest = expandSpintax(text, parts =>
            parts.reduce((best, part) => render(part).length > render(best).length ? part : best, parts[0]));
        return render(longest).length;
    }

    // Parse Spintax first, then insert public names and aliases as literal text.
    function renderCommentForFriend(template, steamID, profile = FriendProfileStore.get(steamID)) {
        const { text, tokens } = guardPlaceholders(template);
        return substitutePlaceholders(resolveSpintax(text), tokens, steamID, profile);
    }

    // 仅用于本机比对，按 UTF-16LE 做 FNV-1a 64 位校验，不保存实际发送正文。
    function commentFingerprint(text) {
        const normalized = text.replace(/\s+/g, ' ').trim();
        let hash = 0xcbf29ce484222325n;
        for (let i = 0; i < normalized.length; i++) {
            const unit = normalized.charCodeAt(i);
            hash = BigInt.asUintN(64, (hash ^ BigInt(unit & 255)) * 0x100000001b3n);
            hash = BigInt.asUintN(64, (hash ^ BigInt(unit >>> 8)) * 0x100000001b3n);
        }
        return hash.toString(16).padStart(16, '0');
    }

    function receiptKey(id) {
        return 'fp_receipt:' + dataAccount + ':' + id;
    }

    function clearReceipt(id) {
        localStorage.removeItem(receiptKey(id));
    }

    function loadReceipt(id) {
        const raw = localStorage.getItem(receiptKey(id));
        if (!raw) return null;
        const record = readConfigObject(raw);
        const now = Math.floor(Date.now() / 1000);
        if (!Number.isSafeInteger(record?.at) || record.at > now || now - record.at > 30 * 86400 ||
            typeof record.hash !== 'string' || !/^[0-9a-f]{16}$/.test(record.hash)) return null;
        return record;
    }

    /* 待核实回执核验：本人留言出现在派发后 5 分钟内，且正文校验值与实际派发内容一致。 */
    function receiptConfirmsDelivery(id, comments, account) {
        const receipt = loadReceipt(id);
        return !!receipt && (comments || []).some(c =>
            c.authorSteamId64 === account && c.text && Number.isSafeInteger(c.timestamp) &&
            c.timestamp >= receipt.at && c.timestamp <= receipt.at + 300 &&
            commentFingerprint(c.text) === receipt.hash);
    }

    // 保留原 fp_inflight 的字符串格式。只有在派发凭据和在途标记均落盘后才发出请求。
    function beginAttempt(account, id, text, retryPending) {
        const key = receiptKey(id);
        const pendingKey = 'fp_inflight:' + account;
        const previous = retryPending ? localStorage.getItem(key) : null;
        function restore() {
            if (previous === null) localStorage.removeItem(key);
            else localStorage.setItem(key, previous);
        }
        localStorage.setItem(key, JSON.stringify({
            at: Math.floor(Date.now() / 1000), hash: commentFingerprint(text)
        }));
        try {
            localStorage.setItem(pendingKey, id);
        } catch (err) {
            restore();
            throw err;
        }
        return state => {
            // 成功由 FailedStore.remove 清理，未知回执保留本次，明确拒绝恢复先前未知回执。
            if (state !== 'uncertain' && state !== 'success') restore();
            localStorage.removeItem(pendingKey);
        };
    }

    function updateCharCount() {
        const $hint = $('#fp_char_hint');
        if (!$hint.length) return;
        const len = ($('#fp_textarea').val() || '').length;
        if (len > COMMENT_MAX_LEN) {
            $hint.text(t('charHintOver', { len, max: COMMENT_MAX_LEN })).css('color', '#ff6b6b');
        } else if (len > 850) {
            $hint.text(t('charHintWarn', { len, max: COMMENT_MAX_LEN })).css('color', '#f0ad4e');
        } else {
            $hint.text(t('charHint', { len, max: COMMENT_MAX_LEN })).css('color', '#8f98a0');
        }
    }

    /* ══════════════════════════════════════════
       4. 监听勾选变化与卡片角标同步
       - 只在 selected 真的翻转时同步
       - 在线状态 / 退出管理模式 不会把已保存 ID 删掉
       - 取消选取只在管理模式下的用户点击时写入
    ══════════════════════════════════════════ */
    let _selectionObserver = null;
    let _listObserver = null;
    let _observedList = null;
    let scanSelection = null;
    let _clickDelegateBound = false;

    function disconnectSelectionObservers() {
        if (_selectionObserver) _selectionObserver.disconnect();
        if (_listObserver) _listObserver.disconnect();
        _selectionObserver = null;
        _listObserver = null;
        _observedList = null;
        scanSelection = null;
    }

    function selectionRoot() {
        return document.querySelector('.friends_content') || document.querySelector('#friends_list') ||
            document.getElementById('manage_friends');
    }

    function readProfileConfig() {
        return {
            profiles: FriendProfileStore.load(),
            rules: TagRuleStore.load(),
            templates: TemplateStore._load()
        };
    }

    function refreshCardProfile(el, id, config) {
        if (!isSteamId64(id)) {
            el.querySelectorAll('.fp-card-edit-btn, .fp-card-meta').forEach(node => node.remove());
            return;
        }
        let button = el.querySelector('.fp-card-edit-btn');
        if (!button) {
            button = document.createElement('button');
            button.type = 'button';
            button.className = 'fp-card-edit-btn';
            button.textContent = '✎';
            button.addEventListener('click', event => {
                event.preventDefault();
                event.stopPropagation();
                event.stopImmediatePropagation();
                if (!_posting) openProfileModal(getSteamId(el), button);
            });
            const hosts = [el.querySelector('.friend_block_content'), el.querySelector('.friend_block_name')];
            const host = hosts.find(node => node && !node.closest('a, button')) || el;
            host.appendChild(button);
        }
        button.dataset.fpId = id;
        button.title = t('profileEdit');
        button.setAttribute('aria-label', button.title);
        button.disabled = _posting;
        const profile = config.profiles[id];
        let meta = el.querySelector('.fp-card-meta');
        button.toggleAttribute('data-fp-has-profile', !!profile);
        if (!profile) {
            if (meta) meta.remove();
            return;
        }
        button.dataset.fpHasProfile = '1';
        const parts = [];
        if (profile.note) {
            const note = escapeHtml(profile.note);
            parts.push(`<span class="fp-meta-note" title="${note}">📝 ${note}</span>`);
        }
        for (const tag of profile.tags.slice(0, 2)) {
            parts.push(`<span class="fp-meta-tag">${escapeHtml(tag)}</span>`);
        }
        if (profile.tags.length > 2) parts.push(`<span class="fp-meta-tag">+${profile.tags.length - 2}</span>`);
        const resolved = resolveFriendTemplate(id, '', profile, config);
        if (resolved.source === 'custom') parts.push(`<span class="fp-meta-custom">${escapeHtml(t('cardCustom'))}</span>`);
        else if (resolved.source === 'tag') parts.push(`<span class="fp-meta-tag-rule">${escapeHtml(t('cardRule'))}</span>`);
        if (!meta) {
            meta = document.createElement('div');
            meta.className = 'fp-card-meta';
            meta.addEventListener('click', event => {
                event.preventDefault();
                event.stopPropagation();
                event.stopImmediatePropagation();
            });
            (el.querySelector('.friend_block_content') || el).appendChild(meta);
        }
        const markup = parts.join('');
        if (meta._fpMarkup !== markup) {
            meta.innerHTML = markup;
            meta._fpMarkup = markup;
        }
    }

    function refreshCardBadges(targetCards = null, stores = null) {
        try {
            if (!dataAccount) return;
            const blocks = targetCards ? [...targetCards] : [...friendBlocks()];
            if (!blocks.length) return;
            const sent = stores?.sent || SentStore.load();
            const failed = stores?.failed || FailedStore.load();
            const excluded = stores?.excluded || ExcludeStore.load();
            const selected = stores?.selected || (_activeFilter !== 'all' ? Store.load() : null);
            const config = _posting && _job?.profileConfig ? _job.profileConfig : readProfileConfig();
            for (const el of blocks) {
                if (!el || !el.isConnected) continue;
                const id = getSteamId(el);
                refreshCardProfile(el, id, config);
                let state = '';
                let label = '';
                if (id) {
                    if (excluded.has(id)) {
                        state = 'excluded';
                        label = t('badgeExcluded');
                    } else if (failed.has(id)) {
                        const reason = failed.get(id);
                        if (isNetworkUncertainError(reason)) {
                            state = 'uncertain';
                            label = t('badgeUncertain');
                        } else if (isCommentNotAllowedError(reason)) {
                            state = 'denied';
                            label = t('badgeDenied');
                        } else {
                            state = 'failed';
                            label = t('badgeFailed');
                        }
                    } else if (sent.has(id)) {
                        state = 'sent';
                        label = t('badgeSent');
                    }
                }
                if (state) {
                    if (el.getAttribute('data-fp-state') !== state) el.setAttribute('data-fp-state', state);
                    if (el.getAttribute('data-fp-badge') !== label) el.setAttribute('data-fp-badge', label);
                } else {
                    if (el.hasAttribute('data-fp-state')) el.removeAttribute('data-fp-state');
                    if (el.hasAttribute('data-fp-badge')) el.removeAttribute('data-fp-badge');
                }
            }
            applyCardFilter(blocks, { selected, sent, failed, excluded });
        } catch { /* ignore */ }
    }

    function filterLabelText(name) {
        if (name === 'pending') return t('filterPending');
        if (name === 'selected') return t('filterSelected');
        if (name === 'failed') return t('filterFailed');
        if (name === 'hide_excluded') return t('filterHideExcluded');
        return t('filterAll');
    }

    function isPendingRecipient(id, selected, sent, failed, excluded) {
        if (!id) return false;
        const reason = failed.get(id);
        return selected.has(id)
            && !excluded.has(id)
            && !sent.has(id)
            && !isCommentNotAllowedError(reason)
            && !isNetworkUncertainError(reason)
            && (!failed.has(id) || isRateLimitedError(reason));
    }

    function applyCardFilter(targetCards = null, stores = null) {
        const prevFiltering = _filteringCards;
        _filteringCards = true;
        try {
            if (!dataAccount) return;
            const cards = targetCards ? [...targetCards] : [...friendBlocks()];
            if (!cards.length) return;
            const filter = _activeFilter;
            const needSelected = filter === 'selected' || filter === 'pending';
            const selected = stores?.selected || (needSelected ? Store.load() : null);
            const sent = stores?.sent || SentStore.load();
            const failed = stores?.failed || FailedStore.load();
            const excluded = stores?.excluded || ExcludeStore.load();
            const profiles = _activeTagFilter || _activeSearchQuery
                ? (_posting && _job?.profileConfig ? _job.profileConfig.profiles : FriendProfileStore.load())
                : null;
            for (const el of cards) {
                if (!el || !el.isConnected) continue;
                const id = getSteamId(el);
                let hidden = false;
                if (filter === 'selected') hidden = !selected.has(id);
                else if (filter === 'hide_excluded') hidden = excluded.has(id);
                else if (filter === 'failed') hidden = !failed.has(id);
                else if (filter === 'pending') hidden = !isPendingRecipient(id, selected, sent, failed, excluded);
                const profile = profiles?.[id];
                if (!hidden && _activeTagFilter) {
                    if (_activeTagFilter === '__has_profile__') hidden = !profile;
                    else if (_activeTagFilter === '__custom_msg__') hidden = !profile?.customMsg;
                    else if (_activeTagFilter === '__untagged__') hidden = !!profile?.tags.length;
                    else hidden = !profile?.tags.includes(_activeTagFilter.replace(/^:/, ''));
                }
                if (!hidden && _activeSearchQuery) {
                    const values = [id, extractCardName(el, false) || PublicNames.get(id), profile?.note, profile?.alias, ...(profile?.tags || [])];
                    hidden = !values.some(value => value?.toLocaleLowerCase().includes(_activeSearchQuery));
                }
                el.classList.toggle('fp-filter-hidden', hidden);
            }
        } catch { /* ignore */ } finally {
            _filteringCards = prevFiltering;
        }
    }

    function syncFilterButtons() {
        $('#fp_filter_bar .fp-filter-btn').each(function () {
            $(this).toggleClass('is-active', $(this).attr('data-filter') === _activeFilter);
        });
    }

    function setActiveFilter(name) {
        _activeFilter = CARD_FILTERS.includes(name) ? name : 'all';
        syncFilterButtons();
        const cards = [...friendBlocks()];
        applyCardFilter(cards);
        const hidden = cards.filter(el => el.classList.contains('fp-filter-hidden')).length;
        appendLog(t('logFilterChanged', { label: escapeHtml(filterLabelText(_activeFilter)), n: hidden }));
    }

    function clearCardBadges() {
        friendBlocks().forEach((el) => {
            el.removeAttribute('data-fp-state');
            el.removeAttribute('data-fp-badge');
            el.classList.remove('fp-filter-hidden');
            el.querySelectorAll('.fp-card-edit-btn, .fp-card-meta').forEach(node => node.remove());
        });
        closeProfileModal();
        clearTimeout(_searchTimer);
        _searchTimer = null;
        _activeFilter = 'all';
        _activeTagFilter = '';
        _activeSearchQuery = '';
    }

    function watchSelection() {
        disconnectSelectionObservers();

        const observed = new WeakMap();
        const reapplyFilter = (mutations) => {
            if (_filteringCards || (_activeFilter === 'all' && !_activeTagFilter && !_activeSearchQuery)) return;
            const lost = new Set();
            for (const record of mutations) {
                if (record.type !== 'attributes') continue;
                const el = record.target;
                if (!el || el.nodeType !== 1 || !el.matches?.('.friend_block_v2')) continue;
                if (!el.isConnected || el.classList.contains('fp-filter-hidden')) continue;
                lost.add(el);
            }
            if (lost.size) applyCardFilter(lost);
        };

        _selectionObserver = new MutationObserver(mutations => {
            if (_filteringCards) return;
            if (_restoring || !accountMatches() || !isFriendsPage()) return;
            if (_posting) {
                // 发送中 Steam 重绘 class 会抹掉筛选标记：只恢复显示，不碰选取记录。
                reapplyFilter(mutations);
                return;
            }
            const additions = new Set();
            for (const { target } of mutations) {
                const selected = target.classList.contains('selected');
                if (selected === target._fp_wasSelected) continue;
                target._fp_wasSelected = selected;
                const id = getSteamId(target);
                if (selected && id) additions.add(id);
                // 取消仅由管理模式中的点击写入；Steam 退出管理或重绘时也会剥离 selected。
            }
            if (additions.size) { Store.addMany(additions); updateCounter(); }
            reapplyFilter(mutations);
        });

        function attachCards(cards) {
            if (_posting || _restoring || !accountMatches() || !isFriendsPage()) return;
            const fresh = new Set([...cards].filter(el => el.isConnected && getSteamId(el) && observed.get(el) !== getSteamId(el)));
            const { freshNew, pending } = syncKnownFriends([...fresh].map(getSteamId));
            // 最后一批加载完成时，前面已经观察过的待定卡片也要更新复选框。
            if (freshNew.size) {
                friendBlocks().forEach(el => { if (freshNew.has(getSteamId(el))) fresh.add(el); });
            }
            if (!fresh.size) {
                refreshCardBadges(cards);
                refreshEdgeButtons();
                return;
            }
            const selected = Store.load();
            let excluded;
            // 排除名单读不出来时，新卡片只同步显示，不自动加入选取。
            try { excluded = ExcludeStore.load(true); } catch { excluded = null; }
            const selectedBefore = selected.size;
            const selectNew = selectedBefore > 0 || isAutoSelectOnOpenEnabled();
            let visualChange = false;
            const namePairs = [];
            for (const el of fresh) {
                const id = getSteamId(el);
                observed.set(el, id);
                const name = extractCardName(el, false);
                if (name) namePairs.push([id, name]);
                _selectionObserver.observe(el, { attributes: true, attributeFilter: ['class'] });
                el._fp_wasSelected = el.classList.contains('selected');
                if (excluded && !_manualSel && !pending.has(id) && !excluded.has(id) && (followAll || (freshNew.has(id) && selectNew))) {
                    selected.add(id);
                }
                if (selected.has(id)) {
                    if (applySelectedClass(el)) visualChange = true;
                } else if (el._fp_wasSelected || el.querySelector('input[type="checkbox"]')?.checked) {
                    applyUnselectedClass(el);
                    visualChange = true;
                }
            }
            if (selected.size !== selectedBefore) Store.replace(selected);
            PublicNames.putMany(namePairs);
            refreshCardBadges(cards);
            if (visualChange) notifySteamSelectionChanged();
            if (visualChange || selected.size !== selectedBefore) updateCounter();
            else if (freshNew.size) refreshEdgeButtons();
        }
        scanSelection = () => attachCards(friendBlocks());
        _observedList = selectionRoot();
        if (_observedList) {
            _listObserver = new MutationObserver(mutations => {
                const cards = new Set();
                for (const record of mutations) {
                    if (record.type === 'attributes' && record.target.matches('.friend_block_v2')) cards.add(record.target);
                    if ([...record.removedNodes].some(node => node.matches?.('.fp-card-edit-btn, .fp-card-meta'))) {
                        const card = record.target.closest('.friend_block_v2');
                        if (card) cards.add(card);
                    }
                    for (const node of record.addedNodes) {
                        if (node.nodeType !== 1) continue;
                        if (node.matches('.friend_block_v2')) cards.add(node);
                        if (node.matches('.friend_block_content, .friend_block_name')) {
                            const card = node.closest('.friend_block_v2');
                            if (card) cards.add(card);
                        }
                        node.querySelectorAll('.friend_block_v2').forEach(el => cards.add(el));
                    }
                }
                if (!cards.size) return;
                if (_posting || _restoring) {
                    // Refresh decoration without writing selection or known-friend state.
                    refreshCardBadges(cards);
                    return;
                }
                attachCards(cards);
                refreshEdgeButtons();
            });
            _listObserver.observe(_observedList, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-steamid'] });
        }
        scanSelection();

        if (!_clickDelegateBound) {
            _clickDelegateBound = true;
            document.addEventListener('click', (event) => {
                if (!_posting || !isFriendsPage() || !event.target.closest?.('.friend_block_v2[data-steamid]')) return;
                if (isManaging()) {
                    event.preventDefault();
                    event.stopImmediatePropagation();
                }
            }, true);
            $(document).on('click.fpSel', '.friend_block_v2', function () {
                if (_posting || _restoring || !accountMatches() || !isFriendsPage() || !isManaging()) return;
                if (_restoreTimer !== null) cancelRestore();
                const token = _restoreToken;
                const el = this;
                const id = getSteamId(el);
                if (!id) return;
                setTimeout(() => {
                    if (token !== _restoreToken || _posting || !el.isConnected || !accountMatches() || !isFriendsPage() || !isManaging()) return;
                    const selected = el.classList.contains('selected');
                    el._fp_wasSelected = selected;
                    markManual();
                    if (selected) Store.add(id);
                    else Store.remove(id);
                    updateCounter();
                }, 0);
            });
        }
    }

    /* ══════════════════════════════════════════
       5. 注入 UI 与样式
    ══════════════════════════════════════════ */
    function ensureStyles() {
        if (document.getElementById('fp_poster_style')) return;
        const style = document.createElement('style');
        style.id = 'fp_poster_style';
        style.textContent = `
#fp_poster_gui {
    background: #1b2838;
    padding: 14px 15px;
    margin: 10px 0;
    border: 1px solid #417a9b;
    border-radius: 4px;
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.25);
}
#fp_poster_gui .fp-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px;
    margin-bottom: 8px;
}
#fp_poster_gui .fp-row {
    margin-top: 8px;
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
}
#fp_poster_gui .fp-badges {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
}
#fp_poster_gui .fp-badge {
    display: inline-flex;
    align-items: center;
    padding: 2px 8px;
    border-radius: 10px;
    font-size: 11px;
    line-height: 1.4;
    background: #16202d;
    border: 1px solid #2a475e;
    color: #c6d4df;
    cursor: default;
}
#fp_poster_gui .fp-badge.is-clickable {
    cursor: pointer;
}
#fp_poster_gui .fp-badge.is-clickable:hover {
    border-color: #66c0f4;
    color: #ffffff;
}
#fp_poster_gui .fp-badge.is-warn {
    border-color: #8a6d3b;
    color: #ffd166;
}
#fp_poster_gui .fp-badge.is-good {
    border-color: #4c6b22;
    color: #a4d007;
}
#fp_poster_gui .fp-input,
#fp_poster_gui .fp-select {
    background: #16202d;
    color: #c6d4df;
    border: 1px solid #417a9b;
    border-radius: 3px;
    padding: 4px 8px;
    font-size: 12px;
}
#fp_poster_gui .fp-progress-wrap {
    margin-top: 8px;
    padding: 6px 8px;
    background: #101924;
    border: 1px solid #2a475e;
    border-radius: 3px;
}
#fp_poster_gui .fp-progress-track {
    width: 100%;
    height: 6px;
    background: #1b2838;
    border-radius: 3px;
    overflow: hidden;
    margin-bottom: 4px;
}
#fp_poster_gui .fp-progress-fill {
    height: 100%;
    width: 0%;
    background: linear-gradient(90deg, #5c7e10, #8ed621);
    transition: width 0.25s ease;
}
#fp_poster_gui .fp-drawer {
    margin-top: 8px;
    background: #141f2c;
    border: 1px solid #2a475e;
    border-radius: 3px;
    padding: 6px 10px;
}
#fp_poster_gui .fp-drawer > summary {
    cursor: pointer;
    color: #8bb9e0;
    font-size: 12px;
    user-select: none;
}
#fp_poster_gui .fp-edge-btn {
    border-color: #f0ad4e;
}
.friend_block_v2 > .fp-new-badge {
    position: absolute;
    left: 4px;
    top: 4px;
    z-index: 3;
    font-size: 10px;
    line-height: 1.25;
    padding: 0 5px;
    border-radius: 8px;
    pointer-events: none;
    font-weight: 600;
    background: #4c6b22;
    color: #d2efa9;
}
@media (max-width: 640px) {
    #fp_poster_gui {
        padding: 10px 8px;
        max-width: 100%;
        box-sizing: border-box;
        overflow-x: hidden;
    }
    #fp_poster_gui .fp-row {
        gap: 6px;
    }
    #fp_poster_gui .fp-row > * {
        max-width: 100%;
        box-sizing: border-box;
    }
    #fp_poster_gui .fp-select,
    #fp_poster_gui .fp-input,
    #fp_poster_gui textarea {
        max-width: 100%;
        box-sizing: border-box;
    }
    #fp_poster_gui #fp_counter {
        flex-basis: 100%;
        word-break: break-all;
    }
    #fp_poster_gui .fp-drawer {
        padding: 6px 6px;
    }
    #fp_poster_gui #fp_status {
        word-break: break-word;
        overflow-wrap: anywhere;
    }
}
#fp_poster_gui .fp-drawer > summary:focus-visible {
    outline: 2px solid #66c0f4;
    outline-offset: 2px;
}
#fp_poster_gui .fp-drawer-body {
    margin-top: 8px;
}
#fp_poster_gui .fp-help-list {
    margin: 4px 0 0 16px;
    padding: 0;
    color: #8f98a0;
    font-size: 11px;
    line-height: 1.6;
}
#fp_poster_gui .fp-disclaimer {
    margin-top: 8px;
    padding-top: 6px;
    border-top: 1px solid #22364a;
    color: #7f8c99;
    font-size: 11px;
    line-height: 1.5;
}
#fp_poster_gui #fp_credit a {
    color: #66c0f4;
    text-decoration: none;
}
#fp_poster_gui #fp_credit a:hover {
    color: #a4d7f5;
    text-decoration: underline;
}
#fp_poster_gui .fp-inline-group {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    white-space: nowrap;
}
#fp_poster_gui .fp-check-label {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    color: #c6d4df;
    font-size: 12px;
    cursor: pointer;
    user-select: none;
}
.friend_block_v2[data-fp-badge] {
    position: relative;
}
.friend_block_v2[data-fp-badge]::after {
    content: attr(data-fp-badge);
    position: absolute;
    right: 6px;
    bottom: 4px;
    font-size: 10px;
    line-height: 1.25;
    padding: 1px 6px;
    border-radius: 9px;
    pointer-events: none;
    z-index: 2;
    font-weight: 600;
    background: rgba(16, 25, 36, 0.9);
    border: 1px solid #2a475e;
    color: #c6d4df;
}
.friend_block_v2[data-fp-state="sent"]::after {
    border-color: #4c6b22;
    color: #a4d007;
}
.friend_block_v2[data-fp-state="excluded"]::after {
    border-color: #556677;
    color: #9ba8b4;
}
.friend_block_v2[data-fp-state="uncertain"]::after {
    border-color: #a37b2a;
    color: #ffd166;
}
.friend_block_v2[data-fp-state="denied"]::after {
    border-color: #5b4d70;
    color: #c5b4e3;
}
.friend_block_v2[data-fp-state="failed"]::after {
    border-color: #a34545;
    color: #ff8e8e;
}
#fp_poster_gui.fp-collapsed #fp_panel_body {
    display: none;
}
#fp_poster_gui.fp-collapsed .fp-header {
    margin-bottom: 0;
}
#fp_poster_gui .fp-filter-btn {
    font-size: 11px;
    padding: 3px 10px;
    background: #16202d;
    border: 1px solid #2a475e;
    border-radius: 10px;
    color: #c6d4df;
    cursor: pointer;
}
#fp_poster_gui .fp-filter-btn.is-active {
    border-color: #66c0f4;
    color: #ffffff;
    background: #2a475e;
}
#fp_poster_gui .fp-preview-box {
    margin-top: 8px;
    background: #101924;
    border: 1px solid #2a475e;
    border-radius: 3px;
    padding: 8px 10px;
    color: #c6d4df;
    font-size: 12px;
    line-height: 1.7;
}
.friend_block_v2.fp-filter-hidden {
    display: none !important;
}
.friend_block_v2:has(.fp-card-edit-btn) {
    position: relative;
}
.friend_block_v2:has(.fp-card-edit-btn)[data-fp-badge]::after {
    right: 34px;
}
.friend_block_v2:has(.fp-card-meta:not(:empty))[data-fp-badge]::after {
    top: 4px;
    right: 6px;
    bottom: auto;
}
.friend_block_v2:has(.fp-card-meta:not(:empty)) {
    padding-bottom: 20px;
}
.fp-card-edit-btn {
    position: absolute;
    bottom: 4px;
    right: 6px;
    z-index: 4;
    width: 22px;
    height: 20px;
    padding: 0;
}
.fp-card-edit-btn,
.fp-rule-pill button,
#fp_profile_modal button {
    background: #23394c;
    color: #c6d4df;
    border: 1px solid #45647c;
    border-radius: 3px;
    cursor: pointer;
}
.fp-card-edit-btn[data-fp-has-profile] {
    color: #9fd8ff;
    border-color: #66c0f4;
}
.fp-card-edit-btn:disabled,
.fp-rule-pill button:disabled {
    opacity: .45;
    cursor: default;
}
.fp-card-meta {
    position: absolute;
    bottom: 5px;
    left: 55px;
    right: 34px;
    z-index: 4;
    display: flex;
    align-items: center;
    gap: 3px;
    line-height: 16px;
    font-size: 10px;
}
.fp-card-meta:empty {
    display: none;
}
.fp-card-meta span,
.fp-source-pill {
    border-radius: 4px;
    background: #344451;
    color: #d1dbe2;
    padding: 0 4px;
}
.fp-card-meta span {
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
}
.fp-card-meta :is(.fp-meta-tag, .fp-meta-tag-rule),
.fp-source-tag {
    background: #254564;
    color: #bae2ff;
}
.fp-card-meta .fp-meta-custom,
.fp-source-custom {
    background: #1e4941;
    color: #a5f0d3;
}
.fp-source-missing,
.fp-rule-warning {
    background: #582d32;
    color: #ffd1d1;
}
.fp-source-pill {
    display: inline-block;
    overflow-wrap: anywhere;
}
#fp_tag_filter,
#fp_rule_tag,
#fp_rule_tpl {
    max-width: min(200px, 100%);
}
#fp_search_input {
    width: min(225px, 100%);
}
#fp_rule_list {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
    font-size: 11px;
}
.fp-rule-pill {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 4px;
    padding: 3px 5px;
    background: #192a39;
    border-radius: 4px;
    overflow-wrap: anywhere;
}
#fp_profile_modal {
    position: fixed;
    inset: 0;
    z-index: 10001;
    display: grid;
    place-items: center;
    padding: 14px;
    background: rgba(3, 10, 17, .78);
    color: #c6d4df;
    font: 13px/1.45 Arial, sans-serif;
}
#fp_profile_modal .fp-profile-dialog {
    width: min(520px, 100%);
    max-height: calc(100vh - 28px);
    overflow: auto;
    box-sizing: border-box;
    display: grid;
    gap: 8px;
    padding: 16px;
    background: #172534;
    border: 1px solid #486880;
    border-radius: 6px;
    box-shadow: 0 14px 55px #000a;
}
#fp_pm_title {
    margin: 0 0 4px;
    font-size: 16px;
    color: #b9e4ff;
    overflow-wrap: anywhere;
}
#fp_profile_modal :is(input, textarea, select) {
    padding: 5px 7px;
    min-width: 0;
    background: #0f1a25;
    color: #e0ebf3;
    border: 1px solid #45647c;
    border-radius: 3px;
}
#fp_profile_modal textarea {
    resize: vertical;
}
#fp_profile_modal #fp_pm_tags {
    resize: none;
}
#fp_profile_modal button {
    padding: 4px 9px;
}
#fp_profile_modal button[aria-pressed="true"],
#fp_profile_modal #fp_pm_save {
    background: #275b74;
    color: white;
}
#fp_profile_modal .fp-pm-row {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
}
#fp_reset_modal {
    position: fixed;
    inset: 0;
    z-index: 10001;
    display: grid;
    place-items: center;
    padding: 14px;
    background: rgba(3, 10, 17, .78);
    color: #c6d4df;
    font: 13px/1.45 Arial, sans-serif;
}
#fp_reset_modal .fp-profile-dialog {
    width: min(520px, 100%);
    max-height: calc(100vh - 28px);
    overflow: auto;
    box-sizing: border-box;
    display: grid;
    gap: 8px;
    padding: 16px;
    background: #172534;
    border: 1px solid #486880;
    border-radius: 6px;
    box-shadow: 0 14px 55px #000a;
}
#fp_reset_modal h2 {
    margin: 0 0 4px;
    font-size: 16px;
    color: #b9e4ff;
}
#fp_reset_modal .fp-reset-options {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
}
#fp_reset_modal button {
    padding: 5px 10px;
    border: 1px solid #3d5a73;
    border-radius: 3px;
    background: #2a475e;
    color: #fff;
    cursor: pointer;
}
#fp_reset_modal button:focus-visible {
    outline: 2px solid #66c0f4;
    outline-offset: 2px;
}
#fp_poster_gui button:disabled {
    opacity: .55;
    cursor: not-allowed;
}
#fp_pm_preview {
    padding: 7px;
    background: #0f1a25;
    border-radius: 3px;
    overflow-wrap: anywhere;
}
.fp-outgoing-preview {
    color: #9cda51;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
}
        `;
        (document.head || document.documentElement).appendChild(style);
    }

    function whenIdle(handler, writesProgress = false) {
        return function (event) {
            if (_posting || !accountMatches() || !isFriendsPage()) {
                event.preventDefault();
                if (_posting) appendLog(t('errWaitIdle'));
                else if (isFriendsPage()) onNavigate(t('navReasonAccount'));
                return;
            }
            if (writesProgress) {
                event.preventDefault();
                return withProgressLock(() => handler.call(this, event));
            }
            try {
                return handler.apply(this, arguments);
            } catch (err) {
                if (!(err instanceof DamagedProgress)) throw err;
                alert(err.message);
            }
        };
    }

    function writeProfileSettings(action) {
        const account = dataAccount;
        if (_posting || !accountMatches() || !isFriendsPage()) return;
        // The template library is shared across accounts, so use one lock for config writes.
        return browserLock('fp:profile-config', held => {
            if (_posting || account !== dataAccount || !accountMatches() || !isFriendsPage()) {
                return alert(t('alertImportContextChanged'));
            }
            if (!held) return alert(t('alertOtherTabBusy'));
            return action();
        }).catch(() => alert(t('alertProfileStorage')));
    }

    const TAG_FILTER_OPTIONS = [
        ['', 'tagFilterAll'],
        ['__has_profile__', 'tagFilterProfile'],
        ['__custom_msg__', 'tagFilterCustom'],
        ['__untagged__', 'tagFilterUntagged']
    ];

    function optionHtml(value, label) {
        return `<option value="${escapeHtml(value)}">${escapeHtml(label)}</option>`;
    }

    function setOptions($select, options, value = $select.val()) {
        $select.html(options.map(([key, label]) => optionHtml(key, label)).join(''));
        $select.val(options.some(([key]) => key === value) ? value : '');
    }

    function refreshTagFilter(tags) {
        const tagOptions = tags.map(({ tag, count }) => {
            const escapeValue = tag.startsWith(':') || TAG_FILTER_OPTIONS.some(([key]) => key === tag);
            return [escapeValue ? ':' + tag : tag, `${tag} (${count})`];
        });
        setOptions($('#fp_tag_filter'), [
            ...TAG_FILTER_OPTIONS.map(([key, label]) => [key, t(label)]), ...tagOptions
        ], _activeTagFilter);
        _activeTagFilter = $('#fp_tag_filter').val() || '';
    }

    function templateOptions() {
        return [['', t('tplDefaultOpt')], ...TemplateStore.names().map(name => [name, name])];
    }

    function refreshTagRules(tags) {
        const rules = TagRuleStore.list();
        const ruleTags = [...new Set([...tags.map(({ tag }) => tag), ...rules.map(({ tag }) => tag)])];
        setOptions($('#fp_rule_tag'), [['', t('ruleSelectTag')], ...ruleTags.map(tag => [tag, tag])]);
        setOptions($('#fp_rule_tpl'), templateOptions());
        $('#fp_rule_list').html(rules.map(({ tag, template, missing }, index) => {
            const button = (className, label, icon, more = '') =>
                `<button type="button" class="${className}" title="${escapeHtml(t(label))}" aria-label="${escapeHtml(t(label))}"${more}>${icon}</button>`;
            return `<div class="fp-rule-pill" data-fp-tag="${escapeHtml(tag)}">
                <span>${index + 1}. ${escapeHtml(tag)} → ${escapeHtml(template)}</span>
                ${missing ? `<span class="fp-rule-warning">${escapeHtml(t('ruleMissing'))}</span>` : ''}
                ${button('fp-rule-move', 'ruleMoveUp', '↑', ' data-delta="-1"' + (index === 0 ? ' data-boundary disabled' : ''))}
                ${button('fp-rule-move', 'ruleMoveDown', '↓', ' data-delta="1"' + (index === rules.length - 1 ? ' data-boundary disabled' : ''))}
                ${button('fp-rule-del', 'ruleUnbind', '×')}
            </div>`;
        }).join(''));
    }

    function sourcePill(resolved) {
        const labels = { custom: 'sourceCustom', tag: 'sourceTag', global: 'sourceGlobal', missing: 'sourceMissing' };
        const label = t(labels[resolved.source], { tag: resolved.tag, template: resolved.templateName });
        return `<span class="fp-source-pill fp-source-${resolved.source}">${escapeHtml(label)}</span>`;
    }

    function readProfileModal() {
        return {
            note: $('#fp_pm_note').val(),
            alias: $('#fp_pm_alias').val(),
            tags: parseProfileTags($('#fp_pm_tags').val()),
            customMsg: $('#fp_pm_custom_msg').val()
        };
    }

    function refreshProfileModalPreview() {
        const $modal = $('#fp_profile_modal');
        if (!$modal.length) return;
        const id = $modal.attr('data-fp-id');
        const profile = sanitizeFriendProfile(readProfileModal());
        $modal.find('.fp-pm-tag-chip').each(function () {
            this.setAttribute('aria-pressed', String(!!profile?.tags.includes(this.dataset.tag)));
        });
        const resolved = resolveFriendTemplate(id, $('#fp_textarea').val(), profile);
        $('#fp_pm_preview').html(sourcePill(resolved) + '<div class="fp-outgoing-preview"></div>')
            .find('.fp-outgoing-preview').text(renderCommentForFriend(resolved.template, id, profile));
    }

    function refreshProfileModalOptions(tags) {
        if (!$('#fp_profile_modal').length) return;
        setOptions($('#fp_pm_copy_tpl'), templateOptions());
        $('#fp_pm_tag_chips').html(tags.map(({ tag }) =>
            `<button type="button" class="fp-pm-tag-chip" data-tag="${escapeHtml(tag)}">${escapeHtml(tag)}</button>`).join(''));
        refreshProfileModalPreview();
    }

    function refreshProfileUI() {
        const tags = FriendProfileStore.allTags();
        refreshTagFilter(tags);
        refreshTagRules(tags);
        refreshCardBadges();
        refreshProfileModalOptions(tags);
        refreshPreviewIfOpen();
    }

    function closeProfileModal() {
        const modal = document.getElementById('fp_profile_modal');
        if (!modal) return;
        modal.remove();
        if (modal._fpTrigger?.isConnected) modal._fpTrigger.focus();
    }

    function openProfileModal(id, trigger) {
        if (_posting || !accountMatches() || !isFriendsPage() || !isSteamId64(id)) return;
        closeProfileModal();
        const $modal = $(`
            <div id="fp_profile_modal" data-fp-id="${escapeHtml(id)}">
                <section class="fp-profile-dialog" role="dialog" aria-modal="true" aria-labelledby="fp_pm_title">
                    <h2 id="fp_pm_title">${escapeHtml(friendDisplayText(id))}</h2>
                    <label for="fp_pm_note">${escapeHtml(t('profileNote'))}</label>
                    <input id="fp_pm_note" type="text" maxlength="120" autocomplete="off">
                    <label for="fp_pm_alias">${escapeHtml(t('profileAlias'))}</label>
                    <input id="fp_pm_alias" type="text" maxlength="32" autocomplete="off">
                    <label for="fp_pm_tags">${escapeHtml(t('profileTags'))}</label>
                    <textarea id="fp_pm_tags" rows="1" autocomplete="off"></textarea>
                    <div id="fp_pm_tag_chips" class="fp-pm-row"></div>
                    <div class="fp-pm-row">
                        <select id="fp_pm_copy_tpl" aria-label="${escapeHtml(t('profileCopyTemplate'))}"></select>
                        <button id="fp_pm_copy_tpl_btn" type="button">${escapeHtml(t('profileCopyTemplate'))}</button>
                    </div>
                    <label for="fp_pm_custom_msg">${escapeHtml(t('profileCustom'))}</label>
                    <textarea id="fp_pm_custom_msg" rows="3" maxlength="${COMMENT_MAX_LEN}"></textarea>
                    <div>${escapeHtml(t('profilePreview'))}</div>
                    <div id="fp_pm_preview"></div>
                    <div class="fp-pm-row">
                        <button id="fp_pm_save" type="button">${escapeHtml(t('profileSave'))}</button>
                        <button id="fp_pm_clear" type="button">${escapeHtml(t('profileClear'))}</button>
                        <button id="fp_pm_cancel" type="button">${escapeHtml(t('profileCancel'))}</button>
                    </div>
                </section>
            </div>`).appendTo(document.body);
        $modal[0]._fpTrigger = trigger;
        const profile = FriendProfileStore.get(id);
        $('#fp_pm_note').val(profile?.note || '');
        $('#fp_pm_alias').val(profile?.alias || '');
        $('#fp_pm_tags').val(profile?.tags.join(', ') || '');
        $('#fp_pm_custom_msg').val(profile?.customMsg || '');
        refreshProfileModalOptions(FriendProfileStore.allTags());
        $modal.on('click', function (e) {
            if (e.target === this) closeProfileModal();
        }).on('keydown', function (e) {
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopImmediatePropagation();
                closeProfileModal();
            }
            if (e.key !== 'Tab') return;
            const first = this.querySelector('#fp_pm_note');
            const last = this.querySelector('#fp_pm_cancel');
            if ((e.shiftKey && e.target === first) || (!e.shiftKey && e.target === last)) {
                e.preventDefault();
                (e.shiftKey ? last : first).focus();
            }
        });
        $modal.on('input', 'input, textarea', refreshProfileModalPreview);
        $modal.on('click', '.fp-pm-tag-chip', function () {
            const tags = sanitizeFriendProfile(readProfileModal())?.tags || [];
            const tag = this.dataset.tag;
            const next = tags.includes(tag) ? tags.filter(value => value !== tag) : [...tags, tag].slice(0, 8);
            $('#fp_pm_tags').val(next.join(', '));
            refreshProfileModalPreview();
        });
        $('#fp_pm_copy_tpl_btn').on('click', () => {
            const template = TemplateStore.get($('#fp_pm_copy_tpl').val());
            if (template === null) return;
            $('#fp_pm_custom_msg').val(template.slice(0, COMMENT_MAX_LEN));
            refreshProfileModalPreview();
        });
        $('#fp_pm_cancel').on('click', closeProfileModal);
        $('#fp_pm_save, #fp_pm_clear').on('click', whenIdle(function () {
            const clear = this.id === 'fp_pm_clear';
            const data = readProfileModal();
            return writeProfileSettings(() => {
                if (!$modal[0].isConnected) return;
                if (clear) FriendProfileStore.remove(id);
                else FriendProfileStore.put(id, data);
                closeProfileModal();
                refreshProfileUI();
                appendLog(t(clear ? 'logProfileCleared' : 'logProfileSaved'));
            });
        }));
        $('#fp_pm_note')[0].focus();
    }

    function exportProfileBackup() {
        if (!accountMatches() || !isFriendsPage()) return;
        const backup = {
            kind: PROFILE_BACKUP_KIND,
            version: 1,
            account: dataAccount,
            exportedAt: new Date().toISOString(),
            profiles: FriendProfileStore.exportAll(),
            tagRules: TagRuleStore.exportAll(),
            templates: TemplateStore._load()
        };
        downloadTextFile(`steam-friends-profiles-${dataAccount}-${stampForFile()}.json`, JSON.stringify(backup, null, 2));
    }

    function mergeProfileBackup(data, account) {
        const profileImport = FriendProfileStore.prepareImport(data.profiles);
        const rules = TagRuleStore._normalize(data.tagRules);
        const templates = TemplateStore._load();
        const additions = Object.create(null);
        for (const key of Object.keys(data.templates || {})) {
            const name = sanitizeRuleTemplate(key);
            const template = TemplateStore.textFrom(data.templates, key);
            if (!name || !template || Object.hasOwn(templates, name) || Object.hasOwn(additions, name)) continue;
            const text = template.length > IMPORTED_TEMPLATE_MAX_LEN
                ? template.slice(0, IMPORTED_TEMPLATE_MAX_LEN).replace(/[\uD800-\uDBFF]$/, '').trimEnd()
                : template;
            if (text.trim()) additions[name] = { text, updatedAt: Date.now() };
        }
        const counts = {
            profiles: profileImport.imported,
            rules: rules.order.length,
            templates: Object.keys(additions).length
        };
        const sourceAccount = typeof data.account === 'string' && data.account ? data.account : '—';
        if (sourceAccount !== account && !confirm(t('confirmProfileAccount', { from: sourceAccount, to: account }))) return;
        if (!confirm(t('confirmProfileImport', counts))) return;
        if (_posting || account !== dataAccount || !accountMatches() || !isFriendsPage()) {
            return alert(t('alertImportContextChanged'));
        }
        const originals = [scoped(profilesKey), scoped(tagRulesKey), templatesKey]
            .map(key => [key, localStorage.getItem(key)]);
        let ruleResult;
        try {
            FriendProfileStore._save(profileImport.profiles);
            ruleResult = TagRuleStore.importData(data.tagRules, 'merge');
            if (counts.templates) localStorage.setItem(templatesKey, JSON.stringify({ ...templates, ...additions }));
        } catch (err) {
            // Restore earlier keys if a later write runs out of space.
            for (const [key, raw] of originals.reverse()) {
                try {
                    if (localStorage.getItem(key) === raw) continue;
                    if (raw === null) localStorage.removeItem(key);
                    else localStorage.setItem(key, raw);
                } catch { /* Further storage failure is reported by the caller. */ }
            }
            FriendProfileStore.resetMem();
            TagRuleStore.resetMem();
            throw err;
        }
        refreshTemplateSelect();
        refreshProfileUI();
        appendLog(t('logProfileImported', {
            ...counts, skipped: profileImport.skipped + ruleResult.skipped
        }));
    }

    function onProfileImportFileChange(e) {
        const input = e.target;
        const file = input.files?.[0];
        if (!file || _posting) return;
        if (file.size > PROFILE_BACKUP_MAX_BYTES) {
            input.value = '';
            return alert(t('alertProfileImportTooLarge'));
        }
        const account = dataAccount;
        const reader = new FileReader();
        reader.onload = () => {
            input.value = '';
            if (_posting || account !== dataAccount || !accountMatches() || !isFriendsPage()) {
                return alert(t('alertImportContextChanged'));
            }
            const data = readConfigObject(String(reader.result || ''));
            if (!plainObject(data) || data.kind !== PROFILE_BACKUP_KIND ||
                (data.version !== undefined && data.version !== 1) ||
                !plainObject(data.profiles) || !plainObject(data.tagRules) ||
                !Array.isArray(data.tagRules.order) || !plainObject(data.tagRules.bindings) ||
                (data.templates !== undefined && !plainObject(data.templates))) {
                return alert(t('alertInvalidProfileBackup'));
            }
            writeProfileSettings(() => mergeProfileBackup(data, account));
        };
        reader.onerror = () => {
            input.value = '';
            alert(t('alertFileReadFailed'));
        };
        reader.readAsText(file, 'UTF-8');
    }

    function setPanelCollapsed(next, persist = true) {
        const $gui = $('#fp_poster_gui');
        if (!$gui.length) return;
        const collapsed = next === true;
        $gui.toggleClass('fp-collapsed', collapsed);
        $('#fp_toggle_collapse').find('span').text(t(collapsed ? 'toggleExpand' : 'toggleCollapse'));
        $('#fp_toggle_collapse').attr('title', t('collapseTitle'));
        if (persist) savePrefs({ collapsed });
    }

    function togglePanelCollapsed() {
        const $gui = $('#fp_poster_gui');
        if (!$gui.length) return;
        setPanelCollapsed(!$gui.hasClass('fp-collapsed'));
    }

    function expandPanelIfCollapsed() {
        const $gui = $('#fp_poster_gui');
        if (!$gui.length || !$gui.hasClass('fp-collapsed')) return;
        setPanelCollapsed(false);
    }

    /* 按持久化的偏好重刷面板控件：跨标签 storage 同步、任务收尾（含暂停）后都走这里。 */
    function syncPrefsToUI(prefs = loadPrefs()) {
        const p = prefs && typeof prefs === 'object' ? prefs : {};
        $('#fp_lang_select').val(getLangPref());
        const storedLimit = Number(p.batchLimit);
        $('#fp_batch_limit').val(String(BATCH_LIMIT_VALUES.includes(storedLimit) ? storedLimit : 0));
        $('#fp_jitter').prop('checked', p.jitter === true);
        $('#fp_auto_cooldown').prop('checked', p.autoCooldown === true);
        $('#fp_notify').prop('checked', p.desktopNotify === true);
        $('#fp_auto_select_open').prop('checked', p.autoSelectOnOpen === true);
        $('#fp_board_check').val(sanitizeBoardCheck(p.boardCheck));
        const $gui = $('#fp_poster_gui');
        if ($gui.length) {
            const wantCollapsed = p.collapsed === true;
            if ($gui.hasClass('fp-collapsed') !== wantCollapsed) setPanelCollapsed(wantCollapsed, false);
        }
        updateDelayHint();
    }

    /* 预览箱已展开时，编辑文案 / 换模板 / 改上限后立刻重绘，不再需要手动点「换一批示例」。 */
    function refreshPreviewIfOpen() {
        const $box = $('#fp_preview_box');
        if (!$box.length || $box.css('display') === 'none') return;
        renderPreviewBox();
    }

    function previewHeaderText(plan) {
        let text = t('previewHeader', { n: plan.totalEligible });
        if (plan.deferredByLimit > 0) {
            text += t('previewHeaderCapped', { limit: getBatchLimit(), deferred: plan.deferredByLimit });
        }
        return text;
    }

    function renderPreviewBox() {
        if (_posting) return;
        const $box = $('#fp_preview_box');
        if (!$box.length) return;
        const msg = ($('#fp_textarea').val() || '').trim();
        const plan = computePostingPlan('send');
        if (!plan.ids.length) {
            $box.html(`<div style="color:#8f98a0;">${escapeHtml(t('previewEmpty'))}</div>`);
            return;
        }
        const config = readProfileConfig();
        const resolved = plan.ids.map(id => resolveFriendTemplate(id, msg, config.profiles[id] || null, config));
        const shown = plan.ids.slice(0, PREVIEW_LIMIT);
        const missing = shown.filter(id => !friendNameById(id, false)).length;
        const parts = [];
        let header = `<div style="color:#9fd8ff;font-weight:600;">${escapeHtml(previewHeaderText(plan))}`;
        if (missing > 0) header += escapeHtml(t('previewMissingNames', { n: missing }));
        header += '</div>';
        parts.push(header);
        if (resolved.every(row => row.source === 'missing')) {
            parts.push(`<div style="color:#8f98a0;">${escapeHtml(t('alertNoMessage'))}</div>`);
        }
        const showSources = resolved.some(row => row.source !== 'global' || hasAliasPlaceholder(row.template));
        // Index loop instead of shown.entries(): Steam loads Prototype.js, which overrides
        // Array.prototype.entries so it returns plain elements rather than [index, item] pairs.
        for (let index = 0; index < shown.length; index++) {
            const id = shown[index];
            const row = resolved[index];
            const profile = config.profiles[id] || null;
            const rendered = renderCommentForFriend(row.template, id, profile);
            const fallback = row.template && !friendNameById(id, false)
                ? ` <span style="color:#f0ad4e;">${escapeHtml(t('previewFallbackTag'))}</span>`
                : '';
            const snippet = rendered.length > 200 ? `${rendered.slice(0, 200)}…` : rendered;
            const source = showSources ? ' ' + sourcePill(row) : '';
            let noteHint = '';
            if (profile?.note) {
                const chars = [...profile.note];
                const note = chars.length > 60 ? `${chars.slice(0, 60).join('').trimEnd()}…` : profile.note;
                noteHint = `<span class="fp-preview-note" style="color:#8f98a0;font-size:11px;margin-left:6px;">` +
                    `${escapeHtml(t('previewPrivateNote', { note }))}</span>`;
            }
            const preview = row.template ? `<div class="fp-outgoing-preview">${escapeHtml(snippet)}</div>` : '';
            parts.push(`<div style="margin-top:4px;">${idLink(id)}${fallback}${source}${noteHint}${preview}</div>`);
        }
        const shownMessages = resolved.slice(0, shown.length);
        if (shownMessages.some(({ template }) => template)) {
            parts.push(`<div style="color:#8f98a0;font-size:11px;margin-top:6px;">${escapeHtml(t('previewNote'))}</div>`);
        }
        if (shownMessages.some(({ template }) => hasSpintax(template))) {
            parts.push(`<button id="fp_preview_reroll" type="button" class="btn_darkblue_white_innerfade btn_medium" style="margin-top:6px;">` +
                `<span>${escapeHtml(t('previewReroll'))}</span></button>`);
        }
        $box.html(parts.join(''));
    }

    function injectUI() {
        ensureStyles();
        closeProfileModal();
        const hadTextarea = $('#fp_textarea').length > 0;
        const prevMsg = hadTextarea ? $('#fp_textarea').val() : undefined;
        const prevLog = $('#fp_status').html();
        const prevLogVisible = $('#fp_status').length > 0 && $('#fp_status').css('display') !== 'none';
        const prevLogScrollTop = $('#fp_status').length ? $('#fp_status')[0].scrollTop : 0;
        const prevProgressVisible = $('#fp_progress_wrap').length > 0 && $('#fp_progress_wrap').css('display') !== 'none';
        const prevPreviewVisible = $('#fp_preview_box').length > 0 && $('#fp_preview_box').css('display') !== 'none';
        const prevSchemeName = $('#fp_scheme_name').val();
        const prevTplName = $('#fp_tpl_name').val();
        const prefs = loadPrefs();
        const advOpen = prefs.advancedOpen !== null && prefs.advancedOpen !== undefined
            ? !!prefs.advancedOpen
            : (!!SchemeStore.current() || ExcludeStore.size() > 0 || SchemeStore.names().length > 0);
        const helpOpen = !!prefs.helpOpen;
        const activeLang = currentLang();
        _uiLang = activeLang;
        const langPref = getLangPref();
        const helpLis = t('helpItems', { delayMin: DELAY_MIN, delayMax: DELAY_MAX })
            .map(item => `<li>${escapeHtml(item)}</li>`).join('');
        const collapsed = prefs.collapsed === true;
        // 重建面板时旧的 <select> 仍在 DOM 中，必须读持久化偏好而不是陈旧控件值。
        const storedLimit = Number(prefs.batchLimit);
        const currentLimit = BATCH_LIMIT_VALUES.includes(storedLimit) ? storedLimit : 0;

        const activePreview = _posting && prevPreviewVisible ? $('#fp_preview_box').contents().detach() : null;
        $('#fp_poster_gui').remove();

        const gui = `
        <div id="fp_poster_gui" data-lang="${escapeHtml(activeLang)}"${collapsed ? ' class="fp-collapsed"' : ''}>
            <div class="fp-header">
                <div style="color:#c6d4df; font-weight:bold; font-size:13px;">
                    ${escapeHtml(t('headerTitle'))} <span style="font-weight:normal;color:#66c0f4;font-size:11px;">v3.5.4</span>
                    <span style="font-weight:normal;color:#8ed621;font-size:11px;margin-left:8px;">${escapeHtml(t('headerAutoSave'))}</span>
                </div>
                <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                    <div id="fp_badges" class="fp-badges"></div>
                    <select id="fp_lang_select" class="fp-select" style="font-size:11px; padding:2px 6px;" title="${escapeHtml(t('langTitle'))}">
                        <option value="auto">${escapeHtml(t('langAuto'))}</option>
                        <option value="zh">简体中文</option>
                        <option value="en">English</option>
                    </select>
                    <button id="fp_toggle_collapse" type="button" class="btn_darkblue_white_innerfade btn_medium" title="${escapeHtml(t('collapseTitle'))}">
                        <span>${escapeHtml(t(collapsed ? 'toggleExpand' : 'toggleCollapse'))}</span>
                    </button>
                </div>
            </div>
            <div id="fp_progress_wrap" class="fp-progress-wrap" style="display:none;">
                <div class="fp-progress-track"><div id="fp_progress_bar" class="fp-progress-fill"></div></div>
                <div id="fp_progress_text" style="color:#9fd8ff; font-size:11px;">${escapeHtml(t('progressInit'))}</div>
            </div>
            <div id="fp_panel_body">
            <div class="fp-row" style="margin-top:4px; justify-content:space-between;">
                <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
                    <select id="fp_tpl_select" class="fp-select" style="max-width:190px;"></select>
                    <input id="fp_tpl_name" type="text" maxlength="30" class="fp-input" style="width:130px;" placeholder="${escapeHtml(t('tplNamePlaceholder'))}">
                    <button id="fp_tpl_save" type="button" class="btn_darkblue_white_innerfade btn_medium"><span>${escapeHtml(t('tplSaveBtn'))}</span></button>
                    <button id="fp_tpl_del" type="button" class="btn_darkblue_white_innerfade btn_medium"><span>${escapeHtml(t('tplDelBtn'))}</span></button>
                    <button id="fp_insert_name" type="button" class="btn_darkblue_white_innerfade btn_medium" title="${escapeHtml(t('insertNameTitle'))}"><span>${escapeHtml(t('insertNameBtn'))}</span></button>
                    <button id="fp_insert_alias" type="button" class="btn_darkblue_white_innerfade btn_medium" title="${escapeHtml(t('insertAliasTitle'))}"><span>${escapeHtml(t('insertAliasBtn'))}</span></button>
                    <button id="fp_clear_msg" type="button" class="btn_darkblue_white_innerfade btn_medium"><span>${escapeHtml(t('clearMsgBtn'))}</span></button>
                    <button id="fp_preview_btn" type="button" class="btn_darkblue_white_innerfade btn_medium" title="${escapeHtml(t('previewTitle'))}"><span>${escapeHtml(t('previewBtn'))}</span></button>
                </div>
                <span id="fp_char_hint" style="color:#8f98a0; font-size:11px;">${escapeHtml(t('charHint', { len: 0, max: COMMENT_MAX_LEN }))}</span>
            </div>
            <textarea id="fp_textarea" rows="4" style="
                margin-top:6px; width:100%; box-sizing:border-box;
                background:#16202d; color:#c6d4df;
                border:1px solid #417a9b; border-radius:3px;
                padding:8px; font-size:13px; resize:vertical;"
                placeholder="${escapeHtml(t('textareaPlaceholder'))}"></textarea>
            <div id="fp_preview_box" class="fp-preview-box" style="display:none;"></div>
            <div class="fp-row">
                <span style="color:#8f98a0; font-size:12px;">${escapeHtml(t('delayLabel'))}</span>
                <input id="fp_delay" type="number" min="${DELAY_MIN}" max="${DELAY_MAX}" step="1" value="${getDelaySec()}" class="fp-input" style="width:64px;">
                <span style="color:#8f98a0; font-size:12px;">${escapeHtml(t('delayUnit'))}</span>
                <span style="color:#556677; font-size:11px;">${escapeHtml(t('delayQuick'))}</span>
                ${[2, 4, 6, 8, 12].map((s) =>
                    `<button type="button" class="fp-delay-preset btn_darkblue_white_innerfade btn_medium" data-sec="${s}"><span>${s}s</span></button>`
                ).join('')}
                <span class="fp-inline-group">
                    <span style="color:#8f98a0; font-size:12px;">${escapeHtml(t('batchLimitLabel'))}</span>
                    <select id="fp_batch_limit" class="fp-select" style="font-size:11px; padding:2px 6px;" title="${escapeHtml(t('batchLimitTitle'))}">
                        ${BATCH_LIMIT_VALUES.map((n) => `<option value="${n}"${n === currentLimit ? ' selected' : ''}>${escapeHtml(n === 0 ? t('batchLimitUnlimited') : t('batchLimitOpt', { n }))}</option>`).join('')}
                    </select>
                </span>
                <label class="fp-check-label" title="${escapeHtml(t('jitterTitle'))}">
                    <input id="fp_jitter" type="checkbox"${prefs.jitter ? ' checked' : ''}>${escapeHtml(t('jitterLabel'))}
                </label>
                <label class="fp-check-label" title="${escapeHtml(t('autoCooldownTitle', { sec: RATE_COOLDOWN_SEC }))}">
                    <input id="fp_auto_cooldown" type="checkbox"${prefs.autoCooldown ? ' checked' : ''}>${escapeHtml(t('autoCooldownLabel'))}
                </label>
                <label class="fp-check-label" title="${escapeHtml(t('notifyTitle'))}">
                    <input id="fp_notify" type="checkbox"${prefs.desktopNotify ? ' checked' : ''}>${escapeHtml(t('notifyLabel'))}
                </label>
                <span class="fp-inline-group">
                    <span style="color:#8f98a0; font-size:12px;">${escapeHtml(t('boardCheckLabel'))}</span>
                    <select id="fp_board_check" class="fp-select" style="font-size:11px; padding:2px 6px;" title="${escapeHtml(t('boardCheckTitle'))}">
                        ${BOARD_CHECK_MODES.map((m) =>
                            `<option value="${m}"${sanitizeBoardCheck(prefs.boardCheck) === m ? ' selected' : ''}>${escapeHtml(boardCheckModeLabel(m))}</option>`
                        ).join('')}
                    </select>
                </span>
                <span id="fp_delay_hint" style="color:#8ed621; font-size:11px;"></span>
            </div>
            <div class="fp-row">
                <button id="fp_submit" class="btn_green_white_innerfade btn_medium">
                    <span>${escapeHtml(t('submitSend'))}</span>
                </button>
                <button id="fp_pause" type="button" class="btn_medium" disabled style="
                    background:#2a475e; color:#c6d4df; border:1px solid #66c0f4;
                    border-radius:2px; padding:0 14px; opacity:0.45; pointer-events:none; cursor:default;">
                    <span>${escapeHtml(t('pauseBtn'))}</span>
                </button>
                <button id="fp_abort" type="button" class="btn_medium" disabled style="
                    background:#6b2a2a; color:#f5d0d0; border:1px solid #a34545;
                    border-radius:2px; padding:0 14px; opacity:0.45; pointer-events:none; cursor:default;">
                    <span>${escapeHtml(t('abortBtn'))}</span>
                </button>
                <button id="fp_reset_round" type="button" class="btn_darkblue_white_innerfade btn_medium" title="${escapeHtml(t('resetRoundTitle'))}">
                    <span>${escapeHtml(t('resetRoundBtn'))}</span>
                </button>
                <button id="fp_view_failed" class="btn_darkblue_white_innerfade btn_medium">
                    <span>${escapeHtml(t('viewFailedBtn'))}</span>
                </button>
                <button id="fp_clear_log" class="btn_darkblue_white_innerfade btn_medium">
                    <span>${escapeHtml(t('clearLogBtn'))}</span>
                </button>
                <span id="fp_counter" style="color:#8ed621; font-size:12px;"></span>
            </div>
            <div class="fp-row">
                <span style="color:#8f98a0; font-size:12px;">${escapeHtml(t('quickSelectLabel'))}</span>
                <button id="fp_select_all" class="btn_darkblue_white_innerfade btn_medium">
                    <span>${escapeHtml(t('selectAllBtn'))}</span>
                </button>
                <button id="fp_invert_sel" type="button" class="btn_darkblue_white_innerfade btn_medium">
                    <span>${escapeHtml(t('invertSelBtn'))}</span>
                </button>
                <button id="fp_select_online" type="button" class="btn_darkblue_white_innerfade btn_medium">
                    <span>${escapeHtml(t('selectOnlineBtn'))}</span>
                </button>
                <button id="fp_select_visible" type="button" class="btn_darkblue_white_innerfade btn_medium">
                    <span>${escapeHtml(t('selectVisibleBtn'))}</span>
                </button>
                <button id="fp_unselect_visible" type="button" class="btn_darkblue_white_innerfade btn_medium">
                    <span>${escapeHtml(t('unselectVisibleBtn'))}</span>
                </button>
                <button id="fp_clear_sel" class="btn_darkblue_white_innerfade btn_medium" title="${escapeHtml(t('clearSelBtnTitle'))}">
                    <span>${escapeHtml(t('clearSelBtn'))}</span>
                </button>
                <button id="fp_select_new" type="button" class="btn_darkblue_white_innerfade btn_medium fp-edge-btn" style="display:none;" title="${escapeHtml(t('selectNewTitle'))}">
                    <span>${escapeHtml(t('selectNewBtn', { n: 0 }))}</span>
                </button>
                <button id="fp_clean_stale" type="button" class="btn_darkblue_white_innerfade btn_medium fp-edge-btn" style="display:none;" title="${escapeHtml(t('staleSelTitle', { n: 0 }))}">
                    <span>${escapeHtml(t('staleSelBtn', { n: 0 }))}</span>
                </button>
            </div>
            <div id="fp_filter_bar" class="fp-row">
                <span style="color:#8f98a0; font-size:12px;" title="${escapeHtml(t('filterTitle'))}">${escapeHtml(t('filterLabel'))}</span>
                ${CARD_FILTERS.map((f) =>
                    `<button type="button" class="fp-filter-btn${_activeFilter === f ? ' is-active' : ''}" data-filter="${f}" title="${escapeHtml(t('filterTitle'))}">${escapeHtml(filterLabelText(f))}</button>`
                ).join('')}
                <select id="fp_tag_filter" class="fp-select" aria-label="${escapeHtml(t('tagFilterAll'))}"></select>
                <input id="fp_search_input" type="search" class="fp-input" placeholder="${escapeHtml(t('searchFriends'))}" aria-label="${escapeHtml(t('searchFriends'))}">
            </div>
            <details id="fp_drawer_advanced" class="fp-drawer"${advOpen ? ' open' : ''}>
                <summary>${escapeHtml(t('drawerAdvancedSummary'))}</summary>
                <div class="fp-drawer-body">
                    <div class="fp-row" style="margin-top:0;">
                        <span style="color:#8f98a0; font-size:12px;">${escapeHtml(t('schemeLabel'))}</span>
                        <select id="fp_scheme_select" class="fp-select" style="max-width:220px;"></select>
                        <input id="fp_scheme_name" type="text" maxlength="40" placeholder="${escapeHtml(t('schemeNamePlaceholder'))}" class="fp-input" style="width:150px;">
                        <button id="fp_scheme_save" class="btn_darkblue_white_innerfade btn_medium"><span>${escapeHtml(t('schemeSaveBtn'))}</span></button>
                        <button id="fp_scheme_load" class="btn_darkblue_white_innerfade btn_medium"><span>${escapeHtml(t('schemeLoadBtn'))}</span></button>
                        <button id="fp_scheme_exclude" class="btn_darkblue_white_innerfade btn_medium"><span>${escapeHtml(t('schemeExcludeBtn'))}</span></button>
                        <button id="fp_scheme_del" class="btn_darkblue_white_innerfade btn_medium"><span>${escapeHtml(t('schemeDelBtn'))}</span></button>
                    </div>
                    <div class="fp-row">
                        <span style="color:#8f98a0; font-size:12px;">${escapeHtml(t('excludeMaintLabel'))}</span>
                        <button id="fp_save_exclude" class="btn_darkblue_white_innerfade btn_medium"><span>${escapeHtml(t('saveExcludeBtn'))}</span></button>
                        <button id="fp_clear_exclude" class="btn_darkblue_white_innerfade btn_medium"><span>${escapeHtml(t('clearExcludeBtn'))}</span></button>
                        <button id="fp_save_sel" class="btn_darkblue_white_innerfade btn_medium"><span>${escapeHtml(t('saveSelBtn'))}</span></button>
                        <a href="#" id="fp_restore_sel" style="color:#66c0f4; font-size:11px; margin:0 4px; text-decoration:underline; cursor:pointer;">${escapeHtml(t('restoreSelLink'))}</a>
                        <button id="fp_export_failed" class="btn_darkblue_white_innerfade btn_medium"><span>${escapeHtml(t('exportFailedBtn'))}</span></button>
                        <button id="fp_import_failed" class="btn_darkblue_white_innerfade btn_medium"><span>${escapeHtml(t('importFailedBtn'))}</span></button>
                        <input id="fp_import_failed_file" type="file" accept="application/json,.json" style="display:none">
                        <button id="fp_purge_not_allowed" class="btn_darkblue_white_innerfade btn_medium"><span>${escapeHtml(t('purgeNaBtn'))}</span></button>
                        <label class="fp-check-label" title="${escapeHtml(t('autoSelectOpenTitle'))}">
                            <input id="fp_auto_select_open" type="checkbox"${prefs.autoSelectOnOpen ? ' checked' : ''}>${escapeHtml(t('autoSelectOpenLabel'))}
                        </label>
                    </div>
                    <div id="fp_tag_rules_row" class="fp-row">
                        <span>${escapeHtml(t('tagRuleLabel'))}</span>
                        <select id="fp_rule_tag" class="fp-select" aria-label="${escapeHtml(t('ruleSelectTag'))}"></select>
                        <select id="fp_rule_tpl" class="fp-select" aria-label="${escapeHtml(t('tplDefaultOpt'))}"></select>
                        <button id="fp_rule_bind" type="button" class="btn_darkblue_white_innerfade btn_medium"><span>${escapeHtml(t('ruleBind'))}</span></button>
                        <button id="fp_rule_unbind" type="button" class="btn_darkblue_white_innerfade btn_medium"><span>${escapeHtml(t('ruleUnbind'))}</span></button>
                        <div id="fp_rule_list"></div>
                    </div>
                    <div id="fp_profile_backup_row" class="fp-row">
                        <span>${escapeHtml(t('profileBackup'))}</span>
                        <button id="fp_export_profiles" type="button" class="btn_darkblue_white_innerfade btn_medium"><span>${escapeHtml(t('profileExport'))}</span></button>
                        <button id="fp_import_profiles" type="button" class="btn_darkblue_white_innerfade btn_medium"><span>${escapeHtml(t('profileImport'))}</span></button>
                        <input id="fp_import_profiles_file" type="file" accept="application/json,.json" style="display:none">
                    </div>
                </div>
            </details>
            <div id="fp_status" style="
                margin-top:10px; color:#8ed621; font-size:12px; line-height:1.8;
                max-height:300px; overflow-y:auto; background:#0d1a26;
                padding:6px 8px; border-radius:3px; border:1px solid #2a475e;
                font-family:monospace; display:none; word-break:break-all;
            "></div>
            <details id="fp_drawer_help" class="fp-drawer"${helpOpen ? ' open' : ''}>
                <summary>${escapeHtml(t('drawerHelpSummary'))}</summary>
                <ul class="fp-help-list">${helpLis}</ul>
            </details>
            <div id="fp_disclaimer" class="fp-disclaimer">${escapeHtml(t('disclaimerBanner'))}</div>
            <div id="fp_credit" class="fp-disclaimer"><a href="https://github.com/cdja390/steam-friends-commenter" target="_blank" rel="noopener noreferrer">${escapeHtml(t('creditBy'))}</a> · <a href="https://steamcommunity.com/id/QALAN/" target="_blank" rel="noopener noreferrer">${escapeHtml(t('creditSteam'))}</a></div>
            </div>
        </div>`;

        const $anchor = $('#manage_friends > .row').last();
        ($anchor.length ? $anchor : $('#manage_friends')).before(gui);

        $('#fp_lang_select').val(langPref);
        $('#fp_batch_limit').val(String(currentLimit));
        $('#fp_toggle_collapse').on('click', togglePanelCollapsed);
        decorateRemoveButton();

        const initMsg = prevMsg !== undefined ? prevMsg : loadDraft();
        if (initMsg) $('#fp_textarea').val(initMsg);
        updateCharCount();

        if (prevLog) {
            $('#fp_status').html(prevLog);
            if (prevLogVisible) {
                $('#fp_status').show();
                if (prevLogScrollTop) $('#fp_status').scrollTop(prevLogScrollTop);
            }
        }

        if (prevSchemeName) $('#fp_scheme_name').val(prevSchemeName);
        if (prevTplName) $('#fp_tpl_name').val(prevTplName);
        refreshSchemeSelect(prevSchemeName || SchemeStore.current());
        refreshTemplateSelect(prevTplName || '');
        const tags = FriendProfileStore.allTags();
        refreshTagFilter(tags);
        refreshTagRules(tags);
        $('#fp_search_input').val(_activeSearchQuery);

        $('#fp_lang_select').on('change', function () {
            if (_posting) {
                $(this).val(getLangPref());
                appendLog(t('errWaitIdle'));
                return;
            }
            flushDraft();
            const val = $(this).val();
            savePrefs({ lang: val === 'zh' || val === 'en' ? val : 'auto' });
            injectUI();
        });

        $('#fp_textarea').on('input', function () {
            scheduleSaveDraft(this.value);
            updateCharCount();
            refreshPreviewIfOpen();
            refreshProfileModalPreview();
        }).on('blur', () => {
            flushDraft();
        }).on('focus', () => {
            if (!_posting) restoreDocumentTitle();
        }).on('keydown', function (e) {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                e.preventDefault();
                if (!_posting) startPosting();
            }
        });

        $('#fp_tpl_select').on('change', function () {
            const name = $(this).val();
            if (!name) return;
            const text = TemplateStore.get(name);
            if (text === null) return;
            $('#fp_tpl_name').val(name);
            $('#fp_textarea').val(text);
            saveDraft(text);
            updateCharCount();
            refreshPreviewIfOpen();
        });
        $('#fp_tpl_save').on('click', whenIdle(() => writeProfileSettings(saveTemplate)));
        $('#fp_tpl_del').on('click', whenIdle(() => writeProfileSettings(deleteTemplate)));
        $('#fp_insert_name').on('click', whenIdle(() => {
            insertAtCursor(document.getElementById('fp_textarea'), t('nameSnippet'));
            refreshPreviewIfOpen();
        }));
        $('#fp_insert_alias').on('click', whenIdle(() => {
            insertAtCursor(document.getElementById('fp_textarea'), t('aliasSnippet'));
            refreshPreviewIfOpen();
        }));
        $('#fp_clear_msg').on('click', whenIdle(() => {
            $('#fp_textarea').val('');
            saveDraft('');
            updateCharCount();
            refreshPreviewIfOpen();
        }));

        $('#fp_delay').on('change input', function () {
            setDelaySec(this.value);
        });
        $('#fp_poster_gui').on('click', '.fp-delay-preset', function (e) {
            e.preventDefault();
            setDelaySec($(this).attr('data-sec'));
        });
        $('#fp_jitter').on('change', function () {
            savePrefs({ jitter: this.checked });
            updateDelayHint();
        });
        $('#fp_auto_cooldown').on('change', function () {
            savePrefs({ autoCooldown: this.checked });
        });
        $('#fp_auto_select_open').on('change', function () {
            savePrefs({ autoSelectOnOpen: this.checked });
            if (this.checked) {
                // 主动打开这个开关表示不再保留空选取，本标签页的手动标记也一并清掉。
                _manualSel = false;
                try {
                    localStorage.removeItem(scoped('fp_keep_empty'));
                    sessionStorage.removeItem(scoped(MANUAL_KEY));
                } catch { /* ignore */ }
            }
        });
        $('#fp_drawer_advanced').on('toggle', function () {
            savePrefs({ advancedOpen: this.open });
        });
        $('#fp_drawer_help').on('toggle', function () {
            savePrefs({ helpOpen: this.open });
        });
        syncPrefsToUI(prefs);

        $('#fp_batch_limit').on('change', function () {
            const raw = Number($(this).val());
            const limit = BATCH_LIMIT_VALUES.includes(raw) ? raw : 0;
            $(this).val(String(limit));
            savePrefs({ batchLimit: limit });
            updateCounter();
        });
        $('#fp_notify').on('change', function () {
            const enabled = this.checked === true;
            savePrefs({ desktopNotify: enabled });
            if (enabled && typeof window.Notification === 'function' && Notification.permission === 'default') {
                try { Promise.resolve(Notification.requestPermission()).catch(() => {}); } catch { /* ignore */ }
            }
        });
        $('#fp_board_check').on('change', function () {
            const mode = sanitizeBoardCheck(this.value);
            if (String(this.value) !== mode) $(this).val(mode);
            savePrefs({ boardCheck: mode });
        });
        $('#fp_filter_bar').on('click', '.fp-filter-btn', function (e) {
            e.preventDefault();
            setActiveFilter($(this).attr('data-filter'));
        });
        $('#fp_tag_filter').on('change', function () {
            _activeTagFilter = this.value;
            applyCardFilter();
        });
        $('#fp_search_input').on('input search', function () {
            clearTimeout(_searchTimer);
            const value = this.value;
            _searchTimer = setTimeout(() => {
                _searchTimer = null;
                _activeSearchQuery = value.trim().toLocaleLowerCase();
                applyCardFilter();
            }, 120);
        });
        $('#fp_rule_bind').on('click', whenIdle(() => {
            const tag = $('#fp_rule_tag').val();
            const template = $('#fp_rule_tpl').val();
            if (!tag || !template) return alert(t('alertProfileInvalid'));
            return writeProfileSettings(() => {
                TagRuleStore.bind(tag, template);
                refreshProfileUI();
            });
        }));
        $('#fp_rule_unbind').on('click', whenIdle(() => {
            const tag = $('#fp_rule_tag').val();
            if (!tag) return;
            return writeProfileSettings(() => {
                TagRuleStore.unbind(tag);
                refreshProfileUI();
            });
        }));
        $('#fp_rule_list').on('click', '.fp-rule-move, .fp-rule-del', whenIdle(function () {
            const tag = this.closest('.fp-rule-pill').dataset.fpTag;
            const delta = Number(this.dataset.delta);
            return writeProfileSettings(() => {
                if (delta) TagRuleStore.move(tag, delta);
                else TagRuleStore.unbind(tag);
                refreshProfileUI();
            });
        }));
        $('#fp_preview_btn').on('click', whenIdle(function (e) {
            e.preventDefault();
            const $box = $('#fp_preview_box');
            if (!$box.length) return;
            if ($box.is(':visible')) {
                $box.hide();
                return;
            }
            renderPreviewBox();
            $box.show();
        }));

        $('#fp_submit').on('click', startPosting);
        $('#fp_pause').on('click', togglePausePosting);
        $('#fp_abort').on('click', abortPosting);
        $('#fp_reset_round').on('click', whenIdle(resetRoundProgress, true));
        $('#fp_view_failed').on('click', () => readProgress(showFailedList));
        $('#fp_export_failed').on('click', () => readProgress(exportFailedRecords));
        $('#fp_import_failed').on('click', whenIdle(pickFailedImportFile));
        $('#fp_import_failed_file').on('change', whenIdle(onFailedImportFileChange));
        $('#fp_export_profiles').on('click', exportProfileBackup);
        $('#fp_import_profiles').on('click', whenIdle(() => {
            const input = document.getElementById('fp_import_profiles_file');
            input.value = '';
            input.click();
        }));
        $('#fp_import_profiles_file').on('change', whenIdle(onProfileImportFileChange));
        $('#fp_purge_not_allowed').on('click', whenIdle(() => purgeNotAllowedFailed(), true));
        $('#fp_select_all').on('click', whenIdle(() => applyDefaultAll(true)));
        $('#fp_invert_sel').on('click', whenIdle(invertVisibleSelection));
        $('#fp_select_online').on('click', whenIdle(selectOnlineOnly));
        $('#fp_select_visible').on('click', whenIdle(() => applyVisibleFilterSelection(true)));
        $('#fp_unselect_visible').on('click', whenIdle(() => applyVisibleFilterSelection(false)));
        $('#fp_save_sel').on('click', whenIdle(saveCurrentSelection));
        $('#fp_scheme_save').on('click', whenIdle(saveAsScheme));
        $('#fp_scheme_load').on('click', whenIdle(loadScheme));
        $('#fp_scheme_exclude').on('click', whenIdle(loadSchemeAsExclude));
        $('#fp_save_exclude').on('click', whenIdle(saveUncheckedAsExclude));
        $('#fp_clear_exclude').on('click', whenIdle(clearExcludeList));
        $('#fp_scheme_del').on('click', whenIdle(deleteScheme));
        $('#fp_scheme_select').on('change', function () {
            const name = $(this).val();
            if (name) $('#fp_scheme_name').val(name);
        });
        $('#fp_scheme_name').on('keydown', whenIdle(function (e) {
            if (e.key === 'Enter') {
                e.preventDefault();
                saveAsScheme();
            }
        }));
        $('#fp_clear_sel').on('click', whenIdle(() => {
            let uncertainN = 0;
            for (const [, reason] of FailedStore.load()) {
                if (isNetworkUncertainError(reason)) uncertainN++;
            }
            const warnUncertain = uncertainN > 0
                ? t('confirmClearSelWarn', { n: uncertainN })
                : '';
            if (!confirm(t('confirmClearSel', { warn: warnUncertain }))) return;
            cancelRestore();
            markManual();
            // 只取消勾选：已发送 / 失败 / 待核实 / 不可留言记录一律保留，重置本轮交给「开启新一轮」。
            Store.clear();
            clearVisualSelection();
            updateCounter();
            appendLog(t('logClearedSel'));
        }, true));
        $('#fp_clean_stale').on('click', whenIdle(cleanStaleSelection, true));
        $('#fp_status').on('click', '.fp-undo-stale', whenIdle(function (e) {
            e.preventDefault();
            undoStaleCleanup(this);
        }, true));
        $('#fp_select_new').on('click', whenIdle(selectNewFriends, true));
        $('#fp_clear_log').on('click', () => {
            _lastJobSummary = null;
            $('#fp_status').empty().hide();
            if (!_posting) restoreDocumentTitle();
        });
        if (!_posting && _lastJobSummary) {
            const s = _lastJobSummary;
            const stats = t('jobStats', {
                success: s.success,
                denied: s.denied,
                rejected: s.rejected,
                uncertain: s.uncertain,
                skipped: s.skipped
            });
            const label = s.stopReasonKey
                ? t(s.stopReasonKey)
                : (s.stopReason || t(jobDoneKey(s.kind)));
            if (prevProgressVisible) {
                const pct = s.total ? Math.round((s.done / s.total) * 100) : 100;
                $('#fp_progress_wrap').show();
                $('#fp_progress_bar').css('width', `${pct}%`);
                $('#fp_progress_text').text(t('progressDoneText', { label, stats }));
            }
            if (_titlePatched) {
                if (s.stopped) {
                    setDocumentTitle(t(s.aborted ? 'titleAborted' : 'titlePaused', { orig: _origTitle }));
                } else if (s.kind === 'verify') {
                    setDocumentTitle(t('verifyTitleDone', { ok: s.success, total: s.total, orig: _origTitle }));
                } else {
                    setDocumentTitle(t('titleDone', { ok: s.success, total: s.total, orig: _origTitle }));
                }
            }
        }
        $('#fp_restore_sel').on('click', whenIdle(function (e) {
            e.preventDefault();
            restoreSelection(true);
        }));
        updateCounter();
        if (prevPreviewVisible) {
            if (activePreview) $('#fp_preview_box').append(activePreview);
            else renderPreviewBox();
            $('#fp_preview_box').show();
        }
    }

    /* ══════════════════════════════════════════
       5b. 绑定委托事件（只绑一次）
    ══════════════════════════════════════════ */
    let _delegatesBound = false;

    function markFailedRowResolved(id, statusText) {
        if (!id) return;
        const $rows = $('#fp_status').find('.fp-fail-row, .fp-inline-actions').filter((_, el) => el.getAttribute('data-id') === id);
        $rows.each(function () {
            const $row = $(this);
            $row.css('opacity', '0.55');
            $row.find('.fp-fail-reason').css('text-decoration', 'line-through');
            let $tag = $row.find('.fp-row-resolved');
            if (!$tag.length) {
                $tag = $('<span class="fp-row-resolved" style="color:#8ed621;margin-left:6px;text-decoration:none;"></span>');
                $row.append($tag);
            }
            $tag.text(statusText);
        });
    }

    function bindDelegates() {
        if (_delegatesBound) return;
        _delegatesBound = true;

        $(document).on('click', '.fp-badge-failed', function () {
            expandPanelIfCollapsed();
            readProgress(showFailedList);
        });
        $(document).on('click', '.fp-badge-exclude', function () {
            expandPanelIfCollapsed();
            const drawer = document.getElementById('fp_drawer_advanced');
            if (drawer) drawer.open = true;
            savePrefs({ advancedOpen: true });
        });
        $(document).on('click', '.fp-badge-pending', function () {
            expandPanelIfCollapsed();
            if (!_posting) startPosting();
        });

        /* 预览箱内的「换一批示例」只重新抽取 Spintax 分支，不发送任何请求。 */
        $(document).on('click', '#fp_preview_reroll', whenIdle(function (e) {
            e.preventDefault();
            renderPreviewBox();
        }));

        /* 单条重试也使用同一队列，并在点击时重新读取失败记录。 */
        $(document).on('click', '.fp-retry-one, .fp-inline-retry', whenIdle(function (e) {
            e.preventDefault();
            preparePosts('single', [$(this).attr('data-id')], true);
        }));

        /* 跳过单条 / 内联确认已送达 */
        $(document).on('click', '.fp-skip-one, .fp-inline-confirm-sent', whenIdle(function (e) {
            e.preventDefault();
            const isConfirmSent = $(this).hasClass('fp-inline-confirm-sent');
            const id = $(this).attr('data-id');
            const failed = FailedStore.load();
            if (!failed.has(id) || isCommentNotAllowedError(failed.get(id))) return;
            SentStore.add(id);
            FailedStore.remove(id);
            markFailedRowResolved(id, t(isConfirmSent ? 'resolvedConfirmed' : 'resolvedSkipped'));
            appendLog(t(isConfirmSent ? 'logConfirmedSent' : 'logSkippedOne', { link: idLink(id) }));
            updateCounter();
        }, true));

        /* 全部重试 */
        $(document).on('click', '.fp-retry-all-failed', whenIdle(function (e) {
            e.preventDefault();
            const $optIn = $(this).closest('.fp-retry-controls').find('.fp-include-uncertain');
            const includeUncertain = $optIn.prop('checked') === true;
            $optIn.prop('checked', false);
            retryAllFailed(includeUncertain);
        }));

        /* 一键核验「回执待核实」：只读留言板，命中即标记已完成。
           必须 return 队列 Promise，withProgressLock 才会把跨标签锁持有到 finishJob。 */
        $(document).on('click', '.fp-verify-uncertain', whenIdle(function (e) {
            e.preventDefault();
            return prepareVerifyUncertain();
        }, true));

        /* 全部跳过（不含不允许添加留言） */
        $(document).on('click', '.fp-skip-all-failed', whenIdle(function (e) {
            e.preventDefault();
            const failed = FailedStore.load();
            const toSkip = [];
            let notAllowedN = 0;
            for (const [id, reason] of failed) {
                if (isCommentNotAllowedError(reason)) notAllowedN++;
                else toSkip.push(id);
            }
            if (toSkip.length === 0) {
                appendLog(notAllowedN > 0
                    ? t('logNoSkipOnlyNa', { n: notAllowedN })
                    : t('logNoSkipEmpty'));
                return;
            }
            const confirmNaNote = notAllowedN > 0 ? t('confirmSkipAllNaNote', { n: notAllowedN }) : '';
            if (!confirm(t('confirmSkipAll', { n: toSkip.length, naNote: confirmNaNote }))) return;
            const map = FailedStore.load();
            SentStore.addMany(toSkip);
            for (const id of toSkip) map.delete(id);
            FailedStore.save(map);
            for (const id of toSkip) {
                clearReceipt(id);
                markFailedRowResolved(id, t('resolvedSkipped'));
            }
            const logNaNote = notAllowedN > 0 ? t('logSkippedAllNaNote', { n: notAllowedN }) : '';
            appendLog(t('logSkippedAll', { n: toSkip.length, naNote: logNaNote }));
            updateCounter();
        }, true));

        $(document).on('click', '.fp-toggle-not-allowed', function (e) {
            e.preventDefault();
            const $btn = $(this);
            const $wrap = $btn.closest('.fp-not-allowed-block').find('.fp-not-allowed-wrap');
            if (!$wrap.length) return;
            const opening = $wrap.is(':hidden');
            $wrap.toggle(opening);
            $btn.text(t(opening ? 'toggleCollapse' : 'toggleExpand'));
        });

        $(document).on('click', '.fp-purge-not-allowed', whenIdle(function (e) {
            e.preventDefault();
            purgeNotAllowedFailed();
        }, true));

        $(document).on('click', '.fp-purge-not-allowed-one', whenIdle(function (e) {
            e.preventDefault();
            const id = $(this).attr('data-id');
            if (!id) return;
            const $item = $(this).closest('.fp-na-item');
            const $block = $(this).closest('.fp-not-allowed-block');
            const removed = purgeNotAllowedFailed([id], { confirm: false });
            if (removed > 0) {
                $item.remove();
                if ($block.find('.fp-na-item').length === 0) $block.remove();
            }
        }, true));

        $(document).on('click', '.fp-export-failed', function (e) {
            e.preventDefault();
            readProgress(exportFailedRecords);
        });

        $(document).on('click', '.fp-import-failed', whenIdle(function (e) {
            e.preventDefault();
            pickFailedImportFile();
        }));
    }

    function updateBadges(n, vis, pendingN, ex, failN, notAllowedN) {
        const $badges = $('#fp_badges');
        if (!$badges.length) return;
        const pills = [];
        pills.push(`<span class="fp-badge">${escapeHtml(t('pillSelected', { n }))}${vis > 0 ? escapeHtml(t('pillSelectedVis', { vis })) : ''}</span>`);
        pills.push(`<span class="fp-badge ${pendingN > 0 ? 'is-good is-clickable fp-badge-pending' : ''}" title="${pendingN > 0 ? escapeHtml(t('pillPendingTitle')) : ''}">${escapeHtml(t('pillPending', { n: pendingN }))}</span>`);
        if (ex > 0) pills.push(`<span class="fp-badge is-clickable fp-badge-exclude" title="${escapeHtml(t('pillExcludedTitle'))}">${escapeHtml(t('pillExcluded', { n: ex }))}</span>`);
        if (failN > 0) pills.push(`<span class="fp-badge is-warn is-clickable fp-badge-failed" title="${escapeHtml(t('pillFailedTitle'))}">${escapeHtml(t('pillFailed', { n: failN }))}</span>`);
        if (notAllowedN > 0) pills.push(`<span class="fp-badge is-clickable fp-badge-failed" title="${escapeHtml(t('pillNaTitle'))}">${escapeHtml(t('pillNa', { n: notAllowedN }))}</span>`);
        $badges.html(pills.join(''));
    }


    /* ══════════════════════════════════════════
       4b. 已失效选取 ID 与新好友提示
    ══════════════════════════════════════════ */
    function currentFriendIdSet() {
        const ids = new Set();
        friendBlocks().forEach(el => {
            const id = getSteamId(el);
            if (id) ids.add(id);
        });
        return ids;
    }

    // 好友列表为空（尚未加载）时不判定，避免把全部选取误判为已失效。
    function staleSelectedIds() {
        const present = currentFriendIdSet();
        if (!present.size || !dataAccount) return [];
        return [...Store.load()].filter(id => !present.has(id));
    }

    const STALE_PREVIEW_LIMIT = 10;
    // 最近一次清理掉的选取，供日志中的「撤销」恢复。
    let _staleUndo = null;

    function clearStaleUndo() {
        _staleUndo?.link?.remove();
        _staleUndo = null;
    }

    function clearPageActions() {
        cancelRoundDialog?.();
        clearStaleUndo();
    }

    function staleListText(ids) {
        const shown = ids.slice(0, STALE_PREVIEW_LIMIT).map(friendDisplayText).join(t('previewJoiner'));
        return shown + (ids.length > STALE_PREVIEW_LIMIT ? t('previewEtc', { total: ids.length }) : '');
    }

    // 仍在当前好友列表中、尚未勾选且不在排除名单中的新好友。
    function selectableNewFriendIds() {
        if (!dataAccount) return [];
        const present = currentFriendIdSet();
        if (!present.size) return [];
        const fresh = NewFriendStore.load();
        if (!fresh.size) return [];
        const selected = Store.load();
        const excluded = ExcludeStore.load();
        return [...fresh].filter(id => present.has(id) && !selected.has(id) && !excluded.has(id));
    }

    function refreshEdgeButtons() {
        try {
            const $stale = $('#fp_clean_stale');
            if ($stale.length) {
                const missing = staleSelectedIds();
                const n = missing.length;
                // 只有确认好友列表已完整加载，缺失的选取才可信地视为已失效。
                const complete = isFriendListComplete();
                $stale.toggle(n > 0);
                $stale.prop('disabled', !complete);
                $stale.attr('aria-disabled', String(!complete));
                if (n > 0 && complete) {
                    $stale.find('span').text(t('staleSelBtn', { n }));
                    $stale.attr('title', t('staleSelTitle', { n }));
                } else if (n > 0) {
                    $stale.find('span').text(t('staleSelBtnWaiting'));
                    $stale.attr('title', t('staleSelWaitingTitle'));
                }
            }
            const $new = $('#fp_select_new');
            if ($new.length) {
                const n = selectableNewFriendIds().length;
                $new.toggle(n > 0);
                if (n > 0) $new.find('span').text(t('selectNewBtn', { n }));
            }
            const fresh = NewFriendStore.load();
            const excluded = fresh.size ? ExcludeStore.load() : null;
            friendBlocks().forEach(el => {
                const id = getSteamId(el);
                let badge = el.querySelector(':scope > .fp-new-badge');
                if (id && fresh.has(id) && !excluded.has(id)) {
                    if (!badge) {
                        badge = document.createElement('span');
                        badge.className = 'fp-new-badge';
                        el.appendChild(badge);
                    }
                    const label = t('badgeNewFriend');
                    if (badge.textContent !== label) badge.textContent = label;
                } else if (badge) {
                    badge.remove();
                }
            });
        } catch { /* ignore */ }
    }

    function cleanStaleSelection() {
        if (!isFriendListComplete()) {
            refreshEdgeButtons();
            appendLog(t('logStaleNotComplete'));
            return;
        }
        const stale = staleSelectedIds();
        if (!stale.length) {
            refreshEdgeButtons();
            return;
        }
        if (!confirm(t('confirmCleanStale', { n: stale.length, list: staleListText(stale) }))) return;
        // 确认期间列表或选取可能变化：再次核对完整性，并只移除此刻仍失效且仍被选取的 ID。
        if (!isFriendListComplete()) {
            refreshEdgeButtons();
            appendLog(t('logStaleNotComplete'));
            return;
        }
        const stillStale = new Set(staleSelectedIds());
        const remove = stale.filter(id => stillStale.has(id));
        if (!remove.length) {
            refreshEdgeButtons();
            return;
        }
        const selected = Store.load();
        for (const id of remove) selected.delete(id);
        Store.replace(selected);
        clearStaleUndo();
        updateCounter();
        appendLog(escapeHtml(t('logCleanedStale', { n: remove.length })) +
            ` <a href="#" class="fp-undo-stale" style="color:#66c0f4;margin-left:6px;">${escapeHtml(t('undoStaleLink'))}</a>`);
        _staleUndo = { account: dataAccount, ids: remove, link: document.querySelector('#fp_status .fp-undo-stale') };
    }

    function undoStaleCleanup(link) {
        if (!_staleUndo || link !== _staleUndo.link || !link.isConnected || _staleUndo.account !== dataAccount) return;
        const { ids } = _staleUndo;
        cancelRestore();
        markManual();
        const selected = Store.load();
        for (const id of ids) selected.add(id);
        Store.replace(selected);
        syncVisualFromStore();
        updateCounter();
        clearStaleUndo();
        appendLog(t('logUndoStale', { n: ids.length }));
    }

    function selectNewFriends() {
        const ids = selectableNewFriendIds();
        if (!ids.length) {
            refreshEdgeButtons();
            return;
        }
        cancelRestore();
        markManual();
        _restoring = true;
        try {
            ensureManageMode();
            const selected = Store.load();
            let changed = false;
            for (const id of ids) {
                selected.add(id);
                const el = friendBlocksOf(id);
                if (el && applySelectedClass(el)) changed = true;
            }
            Store.replace(selected);
            const fresh = NewFriendStore.load();
            for (const id of ids) fresh.delete(id);
            NewFriendStore.replace(fresh);
            if (changed) notifySteamSelectionChanged();
        } finally {
            _restoring = false;
        }
        updateCounter();
        appendLog(t('logSelectedNew', { n: ids.length }));
    }

    function updateCounter() {
        const selected = Store.load();
        const n = selected.size;
        const sent = SentStore.load();
        const failed = FailedStore.load();
        const excluded = ExcludeStore.load();
        let failN = 0;
        let notAllowedN = 0;
        for (const [, reason] of failed) {
            if (isCommentNotAllowedError(reason)) notAllowedN++;
            else failN++;
        }
        let text = n > 0 ? t('counterSaved', { n }) : t('counterEmpty');
        const vis = document.querySelectorAll('.friend_block_v2.selected').length;
        if (vis > 0) text += t('counterVis', { n: vis });
        const scheme = SchemeStore.current();
        if (scheme) text += t('counterScheme', { name: scheme });
        if (dataAccount) {
            const accName = currentAccountName();
            text += t('counterAccount', { acc: accName ? `${accName} (${dataAccount})` : dataAccount });
        }
        const ex = excluded.size;
        if (ex > 0) text += t('counterEx', { n: ex });
        if (failN > 0) text += t('counterFail', { n: failN });
        if (notAllowedN > 0) text += t('counterNa', { n: notAllowedN });
        const warning = progressWarning();
        $('#fp_counter').text(warning || text).css('color', warning ? '#ff9b85' : '');
        const pendingN = computePostingPlan('send').ids.length;
        updateBadges(n, vis, pendingN, ex, failN, notAllowedN);
        updateDelayHint();
        refreshCardBadges(null, { selected, sent, failed, excluded });
        if (!_posting) refreshPreviewIfOpen();
        refreshEdgeButtons();
    }

    /* ══════════════════════════════════════════
       6. 日志工具
    ══════════════════════════════════════════ */
    function idLink(steamID) {
        const id = escapeHtml(steamID);
        if (!isSteamId64(steamID)) return `[${id}]`;
        const name = friendNameById(steamID, false) || ImportedNames.get(steamID) || LegacyNames.get(steamID);
        const label = name
            ? `<strong style="color:#9fd8ff;font-weight:600;">${escapeHtml(name)}</strong> <span style="opacity:0.75;">[${id}]</span>`
            : `[${id}]`;
        return `<a href="https://steamcommunity.com/profiles/${id}" target="_blank"
            style="color:#66c0f4;text-decoration:none;border-bottom:1px dashed #66c0f4;cursor:pointer;"
            title="${escapeHtml(t('idLinkTitle', { target: name ? `${name} (${steamID})` : steamID }))}">${label}</a>`;
    }

    function friendDisplayText(steamID) {
        if (!isSteamId64(steamID)) return String(steamID || '');
        const name = friendNameById(steamID, false);
        return name ? `${name} (${steamID})` : steamID;
    }

    function appendLog(html) {
        const $s = $('#fp_status');
        if (!$s.length) return;
        const time = new Date().toLocaleTimeString();
        $s.show().append(`<div>[${time}] ${html}</div>`);
        $s.scrollTop($s[0].scrollHeight);
    }

    function isPostSuccess(res) {
        if (!res) return false;
        const s = res.success;
        return s === true || s === 1 || s === '1';
    }

    function postErrorText(res) {
        const raw = typeof res === 'string' ? res : res && (res.error || res.errmsg || res.strError);
        if (!raw) return '';
        const template = document.createElement('template');
        template.innerHTML = String(raw);
        template.content.querySelectorAll('script, style').forEach(el => el.remove());
        template.content.querySelectorAll('br').forEach(el => el.replaceWith(' '));
        return (template.content.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 500);
    }

    function mentionsSendingAccount(reason) {
        return /(?:您|你)的\s*(?:Steam\s*)?(?:[帐账帳][户戶號号]|个人|個人|隐私|隱私)|\byour (?:own )?(?:Steam )?(?:account|profile|privacy|settings?)\b/i.test(reason);
    }

    function isCommentNotAllowedError(reason, requireProfile = false) {
        const s = String(reason || '');
        if (/^(?:网络异常|回执待核实)[（(:：]|^留言过于频繁（HTTP 429）|^(?:Network error|Pending verification)\s*\(|^Rate limited \(HTTP 429\)/i.test(s)) return false;
        const refusal = /不允许.{0,6}添加留言|[帐账]户的设置不允许|个人设置不可留言/.test(s)
            || /不允許.{0,6}(?:添加|新增)?留言|[帐帳][戶號]的?設定不允許|個人設定不可留言/.test(s)
            || /not allowed to (?:post|add) comments?/i.test(s)
            || /settings?(?: on this (?:profile|account))? (?:do not|don't) allow you to (?:post|add) comments?/i.test(s)
            || /(?:this (?:user|profile|account)|profile owner)(?:['’]s (?:(?:profile|privacy) )?settings?)? (?:do not|does not|don't|doesn't) allow comments?/i.test(s);
        if (!requireProfile || !refusal) return refusal;
        if (mentionsSendingAccount(s)) return false;
        return /(?:此|该|該|這[个個位]?)(?:[帐账帳][户戶號]的?[设設][置定]|用户|用戶|使用者|玩家|个人资料|個人資料)(?:的?[个個]人資料)?|对方|對方|个人设置不可留言|個人設定不可留言/.test(s)
            || /\b(?:on|to) this (?:user|profile|account)\b|\btheir (?:profile|settings?)\b/i.test(s)
            || /\b(?:this (?:user|profile|account)|profile owner)(?:['’]s (?:(?:profile|privacy) )?settings?| (?:does not|doesn't) allow comments?)\b/i.test(s);
    }

    function isNetworkUncertainError(reason) {
        const s = String(reason || '');
        return /网络异常|可能已发送|回执待核实/.test(s)
            || /Pending verification|may already be sent/i.test(s);
    }

    function isRateLimitedError(reason) {
        const s = String(reason || '');
        return /过于频繁|過於頻繁/.test(s)
            || /^Rate limited \(HTTP 429\)/i.test(s)
            || /posting (?:comments? )?too frequently/i.test(s)
            || /cannot post again|無法再次張貼/i.test(s);
    }

    /* 读板兜底前的保守识别：覆盖更多语言 / 写法的限频与登录失效提示。只用于决定是否放弃主页兜底并暂停。 */
    function looksRateLimitedText(text) {
        const s = String(text || '');
        return isRateLimitedError(s) ||
            /too many requests|rate[\s_-]*limit|throttl|try again (?:later|in)|slow down|exceeded.{0,20}(?:limit|quota)/i.test(s) ||
            /请求过多|請求過多|太多请求|太多請求|访问频繁|訪問頻繁|操作频繁|操作頻繁|请稍后(?:再试|重试)|請稍後(?:再試|重試)|稍后再试|稍後再試/.test(s) ||
            /リクエストが多すぎ|しばらく(?:時間をおいて|してから)/.test(s) ||
            /잠시 후|너무 많은 요청|나중에 다시/.test(s) ||
            /слишком много запросов|попробуйте позже/i.test(s);
    }

    function looksLoginRequiredText(text) {
        const s = String(text || '');
        return /请先登录|請先登入|您必須(?:先)?登入|必須先登入|尚未登录|尚未登入|登录(?:状态)?已过期|登入(?:狀態)?已過期|please log in|\blog in to view\b|\bnot logged in\b|\bmust (?:be (?:logged|signed) in|(?:log|sign) in)\b/i.test(s) ||
            /please sign in|sign in to (?:continue|view)|log ?in to continue|login required|sign[- ]?in required|session (?:has )?expired|not signed in|unauthori[sz]ed|unauthenticated|authentication required|invalid session/i.test(s) ||
            /请登录|請登入|需要登录|需要登入|登录失效|登入失效|会话已过期|會話已過期|重新登录|重新登入/.test(s) ||
            /ログインしてください|ログインが必要|サインインしてください|ログインし直/.test(s) ||
            /로그인|로그인이 필요/.test(s) ||
            /войдите|необходимо войти|авторизуйтесь/i.test(s);
    }

    // 汇总错误响应里的全部文本字段（error / message / errmsg 等），避免只看某一个字段漏判。
    function renderFailureTexts(body) {
        if (typeof body === 'string') return [body];
        if (!body || typeof body !== 'object') return [];
        const out = [];
        for (const key of ['error', 'errmsg', 'strError', 'message', 'msg', 'error_msg', 'errorMessage', 'description']) {
            if (typeof body[key] === 'string' && body[key].trim()) out.push(postErrorText(body[key]));
        }
        return out;
    }

    /* ══════════════════════════════════════════
       5a. 同源留言板读取（离线模板解析，绝不挂载到 document）
    ══════════════════════════════════════════ */
    function parseProfileComments(html) {
        const tpl = document.createElement('template');
        tpl.innerHTML = String(html || '');
        const comments = [];
        for (const el of tpl.content.querySelectorAll('.commentthread_comment')) {
            let authorSteamId64 = '';
            const miniEl = el.querySelector('.commentthread_author_link[data-miniprofile]');
            const mp = miniEl ? String(miniEl.getAttribute('data-miniprofile') || '').trim() : '';
            if (/^[1-9]\d{0,9}$/.test(mp) && Number(mp) <= 4294967295) {
                authorSteamId64 = String(76561197960265728n + BigInt(mp));
            }
            if (!authorSteamId64) {
                // 只信任作者链接：留言正文里粘贴的 /profiles/<id> 绝不能被当成作者。
                const linkEl = el.querySelector('.commentthread_author_link[href]');
                const href = linkEl ? String(linkEl.getAttribute('href') || '') : '';
                const match = /\/profiles\/(\d{17})(?:[/?#]|$)/.exec(href);
                if (match) authorSteamId64 = match[1];
            }
            const tsEl = el.querySelector('.commentthread_comment_timestamp');
            const timestamp = Number(tsEl?.getAttribute('data-timestamp') || 0) || 0;
            let text = '';
            const textEl = el.querySelector('.commentthread_comment_text');
            if (textEl) {
                const clone = textEl.cloneNode(true);
                clone.querySelectorAll('script, style').forEach(node => node.remove());
                // Steam 表情渲染为 <img class="emoticon" alt=":steamhappy:">，还原成 alt 文本才能与发送内容比对。
                clone.querySelectorAll('img.emoticon').forEach(node => {
                    node.replaceWith(String(node.getAttribute('alt') || ''));
                });
                clone.querySelectorAll('br').forEach(node => node.replaceWith(' '));
                text = (clone.textContent || '').replace(/\s+/g, ' ').trim();
            }
            comments.push({ authorSteamId64, timestamp, text });
        }
        return comments;
    }

    /* 留言板 HTML 自身出现登录表单 / 登录提示，说明会话已失效，必须按 auth 处理。 */
    function boardLoginMarkup(text) {
        const s = String(text || '');
        return /please log in|\blog in to view\b|必須先登入|請先登入|尚未登入|请先登录/i.test(s) ||
            /<form\b[^>]*(?:\bid=["']login_?form["']|\baction=["']\/login(?:[/?"']))/i.test(s);
    }

    function classifyBoardFetch(res, xhr, textStatus) {
        const finalUrl = String(xhr?.getResponseHeader?.('X-Final-URL') || '');
        const loginRedirect = /\/login(?:[/?#]|$)/i.test(finalUrl);
        if (res && isPostSuccess(res) && typeof res.comments_html === 'string' &&
            (!xhr || (Number(xhr.status) || 0) === 200)) {
            const comments = parseProfileComments(res.comments_html);
            const totalCount = Number(res.total_count) || 0;
            // 解析不到留言时绝不当作「空留言板」：先判登录页，再判可疑标记，一律保守跳过。
            if (!comments.length) {
                if (boardLoginMarkup(res.comments_html)) {
                    return { ok: false, state: 'auth', reason: t('boardLoginRequired') };
                }
                if (totalCount > 0 ||
                    (res.comments_html.trim().length > 0 && !/commentthread/i.test(res.comments_html))) {
                    return { ok: false, state: 'error', reason: t('boardUnexpectedMarkup') };
                }
            }
            return { ok: true, comments, totalCount };
        }
        const status = xhr ? Number(xhr.status) || 0 : 200;
        const rawResponse = typeof xhr?.responseText === 'string' ? xhr.responseText.trim() : '';
        const htmlResponse = /<(?:!doctype|html|head|body)\b/i.test(rawResponse);
        let body = xhr ? xhr.responseJSON : res;
        if (!body && rawResponse) {
            if (rawResponse.startsWith('{')) {
                try { body = JSON.parse(rawResponse); } catch { /* 使用 HTTP 状态 */ }
            } else if (rawResponse.length < 2000 && !htmlResponse) {
                body = rawResponse;
            }
        }
        const detail = postErrorText(body);
        const fallbackUnknown = t('unknownError');
        const reason = detail || (xhr && String(xhr.statusText || textStatus || '')) || fallbackUnknown;
        if (status === 429) return { ok: false, state: 'rate', reason: t('rate429Reason', { reason }) };
        if (isRateLimitedError(reason) || looksRateLimitedText(reason)) return { ok: false, state: 'rate', reason };
        if (status === 401) return { ok: false, state: 'auth', reason: `HTTP 401 ${reason}` };
        const loginPage = loginRedirect || (xhr && (/^https?:\/\/steamcommunity\.com\/login(?:[/?#]|$)/i.test(xhr.responseURL || '') ||
            /<form\b[^>]*(?:\bid=["']login_?form["']|\baction=["']\/login(?:[/?"']))/i.test(xhr.responseText || '')));
        const loginError = /请先登录|請先登入|您必須(?:先)?登入|必須先登入|尚未登录|尚未登入|登录(?:状态)?已过期|登入(?:狀態)?已過期|please log in|\blog in to view\b|\bnot logged in\b|\bmust (?:be (?:logged|signed) in|(?:log|sign) in)\b/i.test(detail);
        if (status === 403) {
            const statusDetail = `HTTP 403 ${reason}`;
            if (loginPage || loginError) return { ok: false, state: 'auth', reason: statusDetail };
            if (mentionsSendingAccount(detail) && isCommentNotAllowedError(detail)) {
                return { ok: false, state: 'auth', reason: statusDetail };
            }
            if (isCommentNotAllowedError(detail, true)) return { ok: false, state: 'denied', reason: statusDetail };
            return { ok: false, state: 'error', reason: statusDetail };
        }
        if (loginPage || loginError || looksLoginRequiredText(detail) || looksLoginRequiredText(reason)) {
            return { ok: false, state: 'auth', reason };
        }
        return {
            ok: false,
            state: 'error',
            reason: t('boardReadFailed', {
                status,
                hint: textStatus || t('uncertainFallbackHint'),
                reason
            })
        };
    }

    /* render 接口对「仅好友可见」主页会返回 success:false，但报错文案随 Steam 界面语言变化
       （This profile is private. / 此个人资料是私密的。 / 此個人檔案未公開。 / 日韩俄等各不相同）。
       因此不依赖文案：HTTP 200 且明确 success:false，又不是限频或登录失效时，统一改读一次主页 HTML；
       主页 HTML 的判定（留言区 / .profile_private_info / 登录表单）本身与语言无关。 */
    function isRenderFailureBody(body) {
        if (!body || typeof body !== 'object' || Array.isArray(body)) return false;
        const v = body.success;
        return v === false || v === 0 || v === '0' || v === 'false';
    }

    // 同一套错误信号决定停队列或读取主页，避免登录异常只阻止兜底却放行下一位。
    function classifyRenderResponse(res, xhr, textStatus) {
        const status = xhr ? Number(xhr.status) || 0 : 200;
        const bodies = [res, xhr?.responseJSON].filter(body => body && typeof body === 'object');
        const raw = typeof xhr?.responseText === 'string' ? xhr.responseText.trim() : '';
        if (raw.startsWith('{')) {
            try {
                bodies.push(JSON.parse(raw));
            } catch { /* 非 JSON 交给通用的读板错误分类 */ }
        }
        const texts = bodies.flatMap(renderFailureTexts);
        const codes = bodies.flatMap(body => ['status', 'code', 'statusCode', 'errorCode', 'eresult'].map(key => Number(body[key])));
        const finalUrl = String(xhr?.responseURL || xhr?.getResponseHeader?.('X-Final-URL') || '');
        const signedOut = bodies.some(body => body.logged_in === false || body.loggedIn === false || body.bLoggedIn === false);
        const loginText = texts.find(text => looksLoginRequiredText(text) || boardLoginMarkup(text));
        // 登录异常优先，不能被同一响应中的限频提示改为等待冷却后自动继续。
        if (signedOut || status === 401 || codes.includes(401) || codes.includes(21) || loginText ||
            /\/login(?:[/?#]|$)/i.test(finalUrl) || (!raw.startsWith('{') && boardLoginMarkup(raw))) {
            return { ok: false, state: 'auth', reason: loginText || t('boardLoginRequired') };
        }
        const rateText = texts.find(looksRateLimitedText);
        if (status === 429 || codes.includes(429) || codes.includes(84) || rateText) {
            return { ok: false, state: 'rate', reason: rateText || t('rate429Reason', { reason: 'HTTP 429' }) };
        }
        // 403 也可能只针对某位好友，保留原有的权限判断。
        if (status === 200 && !codes.includes(403) && !bodies.some(isPostSuccess) && bodies.some(isRenderFailureBody)) {
            return { ok: false, state: 'fallback' };
        }
        return classifyBoardFetch(res, xhr, textStatus);
    }

    /* 主页 HTML 兜底解析：同样只在离线 <template> 中解析，绝不挂载到 document。 */
    function classifyProfileHtml(html, xhr, steamID) {
        const status = xhr ? Number(xhr.status) || 0 : 200;
        if (status !== 200 || typeof html !== 'string') {
            return classifyBoardFetch(undefined, xhr, '');
        }
        const finalUrl = String(xhr?.responseURL || xhr?.getResponseHeader?.('X-Final-URL') || '');
        if (/\/login(?:[/?#]|$)/i.test(finalUrl)) {
            return { ok: false, state: 'auth', reason: t('boardLoginRequired') };
        }
        // 页面脚本明确写出 g_steamID = false：会话已失效，即使主页仍显示留言区也按登录失效暂停。
        if (/\bg_steamID\s*=\s*(?:false|null)\b/.test(html)) {
            return { ok: false, state: 'auth', reason: t('boardLoginRequired') };
        }
        const tpl = document.createElement('template');
        tpl.innerHTML = html;
        const root = tpl.content;
        const own = /^\d{17}$/.test(String(steamID)) ? String(steamID) : '';
        const area = (own && root.querySelector(`#commentthread_Profile_${own}_area`)) ||
            root.querySelector('.commentthread_area');
        const list = (own && root.querySelector(`#commentthread_Profile_${own}_posts`)) ||
            root.querySelector('.commentthread_comments');
        const entry = root.querySelector('.commentthread_textarea, .commentthread_entry_quotebox');
        if (area || list || entry || root.querySelector('.commentthread_comment')) {
            const scope = list || area || root;
            const comments = parseProfileComments(scope.innerHTML).slice(0, 6);
            const countEl = (own && root.querySelector(`#commentthread_Profile_${own}_totalcount`)) ||
                root.querySelector('.commentthread_allcommentslink span');
            const totalCount = Math.max(Number(String(countEl?.textContent || '').replace(/\D/g, '')) || 0, comments.length);
            // 与 render 一致：有留言总数却一条都解析不到时保守跳过。
            if (!comments.length && totalCount > 0) {
                return { ok: false, state: 'error', reason: t('boardUnexpectedMarkup') };
            }
            return { ok: true, comments, totalCount };
        }
        if (boardLoginMarkup(html) || root.querySelector('form[id="login_form"], form[action^="/login"]')) {
            return { ok: false, state: 'auth', reason: t('boardLoginRequired') };
        }
        // 真正私密 / 无留言板：确定的不可读状态，跳过但不计入连续读板失败。
        if (root.querySelector('.profile_private_info')) {
            return { ok: false, state: 'unavailable', reason: t('boardProfilePrivate') };
        }
        if (root.querySelector('.profile_header, .profile_content, .profile_page')) {
            return { ok: false, state: 'unavailable', reason: t('boardNoCommentArea') };
        }
        return { ok: false, state: 'error', reason: t('boardUnexpectedMarkup') };
    }

    function fetchProfileComments(job, steamID, onSettled) {
        let response, failedXhr, failureType, settled = false;
        const deliver = (classified) => {
            if (settled || _job !== job) return;
            settled = true;
            // 成功转入 POST 后由其回执收尾。GET 回调自身抛错时不能遗留锁和 inFlight。
            try {
                onSettled(classified);
            } catch (err) {
                if (_job !== job) return;
                job.inFlight = false;
                setJobStop(job, err instanceof DamagedProgress ? 'stopQueueStorageRead' : 'stopReceiptSave');
                finishJob(job);
            }
        };
        const fetchProfileHtmlFallback = () => {
            let done = false;
            const finish = (html, xhr, textStatus, failed) => {
                if (done || settled || _job !== job) return;
                done = true;
                let classified;
                try {
                    classified = failed
                        ? classifyBoardFetch(undefined, xhr, textStatus)
                        : classifyProfileHtml(html, xhr, steamID);
                } catch {
                    classified = { ok: false, state: 'error', reason: t('unknownError') };
                }
                deliver(classified);
            };
            try {
                $.ajax({
                    url: `https://steamcommunity.com/profiles/${steamID}/`,
                    type: 'GET', dataType: 'html', timeout: 25000
                }).done((html, _textStatus, xhr) => {
                    finish(html, xhr, '', false);
                }).fail((xhr, textStatus) => {
                    finish(undefined, xhr, textStatus, true);
                });
            } catch {
                finish(undefined, undefined, '', true);
            }
        };
        const settle = () => {
            if (settled || _job !== job) return;
            let classified;
            try {
                classified = classifyRenderResponse(response, failedXhr, failureType);
            } catch {
                classified = { ok: false, state: 'error', reason: t('unknownError') };
            }
            if (classified.state === 'fallback') {
                fetchProfileHtmlFallback();
                return;
            }
            deliver(classified);
        };
        try {
            $.ajax({
                url: `https://steamcommunity.com/comment/Profile/render/${steamID}/-1/`,
                type: 'GET', dataType: 'json', timeout: 25000,
                data: { start: 0, count: 6 }
            }).done((data) => {
                response = data;
            }).fail((xhr, textStatus) => {
                failedXhr = xhr;
                failureType = textStatus;
            }).always(settle);
        } catch {
            settle();
        }
    }

    const SPINTAX_VARIANT_LIMIT = 512;

    /* 枚举模板所有 Spintax 分支的渲染结果（占位符按该好友替换）。组合数超过上限时返回 null，退回只比对本次渲染。 */
    function enumerateSpintaxVariants(template, steamID, profile) {
        if (!template || !hasSpintax(template)) return null;
        const { text, tokens } = guardPlaceholders(template);
        let variants = [text];
        for (;;) {
            const next = [];
            let expandedAny = false;
            for (const variant of variants) {
                const m = new RegExp(SPINTAX_GROUP.source).exec(variant);
                if (!m) {
                    next.push(variant);
                    continue;
                }
                expandedAny = true;
                for (const part of m[1].split('|')) {
                    next.push(variant.slice(0, m.index) + part + variant.slice(m.index + m[0].length));
                    if (next.length > SPINTAX_VARIANT_LIMIT) return null;
                }
            }
            variants = next;
            if (!expandedAny) break;
        }
        return variants.map(v => substitutePlaceholders(v, tokens, steamID, profile));
    }

    /* 发前读板判重：同一作者 + 相同文案（Spintax 模板比对全部分支），或落在指定时间窗内。 */
    function findDuplicateComment(comments, ownAccount, mode, renderedText, variants = null) {
        const own = (comments || []).filter(c => c && c.authorSteamId64 === ownAccount);
        if (!own.length) return null;
        if (mode === 'same') {
            const normalize = text => String(text || '').replace(/\s+/g, ' ').trim();
            const targets = new Set([normalize(renderedText)]);
            for (const variant of variants || []) {
                const v = normalize(variant);
                if (v) targets.add(v);
            }
            return own.find(c => targets.has(c.text)) || null;
        }
        const winSec = mode === '1d' ? 86400 : mode === '7d' ? 604800 : mode === '30d' ? 2592000 : 0;
        if (!winSec) return null;
        const nowSec = Math.floor(Date.now() / 1000);
        return own.find(c => {
            if (!(c.timestamp > 0)) return false;
            const age = nowSec - c.timestamp;
            // 允许 5 分钟时钟偏差，把「略未来」的时间戳仍算作近期留言。
            return age <= winSec && age >= -300;
        }) || null;
    }

    function computePostingPlan(kind, candidates = null, includeUncertain = false, strict = false) {
        const selected = kind === 'send' ? Store.load() : null;
        const failed = FailedStore.load(strict);
        const sent = SentStore.load(strict);
        const excluded = ExcludeStore.load(strict);
        let ids = [];
        const uncertainIds = new Set();
        const skipped = { excluded: 0, completed: 0, notAllowed: 0, uncertain: 0, other: 0, unavailable: 0 };
        if (progressWarning()) return { ids, uncertainIds, skipped, totalEligible: 0, deferredByLimit: 0 };
        for (const id of candidates || (kind === 'send' ? selected : failed.keys())) {
            const reason = failed.get(id);
            if (!isSteamId64(id) || (kind === 'send' ? !selected.has(id) : !failed.has(id))) {
                skipped.unavailable++;
            } else if (excluded.has(id)) {
                skipped.excluded++;
            } else if (isCommentNotAllowedError(reason)) {
                skipped.notAllowed++;
            } else if (isNetworkUncertainError(reason)) {
                // 2.8.8 的网络异常可能同时存在于 SentStore 和 FailedStore。
                uncertainIds.add(id);
                if (kind !== 'send' && includeUncertain) ids.push(id);
                else skipped.uncertain++;
            } else if (sent.has(id)) {
                skipped.completed++;
            } else if (failed.has(id) && kind !== 'single' && !isRateLimitedError(reason)) {
                skipped.other++;
            } else {
                ids.push(id);
            }
        }
        const totalEligible = ids.length;
        let deferredByLimit = 0;
        if (kind === 'send' && !candidates) {
            const limit = getBatchLimit();
            if (limit > 0 && ids.length > limit) {
                deferredByLimit = ids.length - limit;
                ids = ids.slice(0, limit);
            }
        }
        return { ids, uncertainIds, skipped, totalEligible, deferredByLimit };
    }

    function skipSummary(skipped) {
        const labels = (I18N[currentLang()] || I18N.zh).skipLabels;
        return Object.entries(skipped).filter(([, count]) => count)
            .map(([key, count]) => t('skipItem', { label: labels[key], count })).join(t('skipJoiner'));
    }

    function jobVerbText(kind) {
        if (kind === 'verify') return t('submitVerifying');
        return t(kind === 'send' ? 'submitSending' : 'submitRetrying');
    }

    function jobDoneKey(kind) {
        if (kind === 'verify') return 'jobDoneVerify';
        return kind === 'send' ? 'jobDoneSend' : 'jobDoneRetry';
    }

    function renderJobProgress(job) {
        const $wrap = $('#fp_progress_wrap');
        if (!$wrap.length || !job) return;
        const total = job.ids.length || 1;
        const pct = Math.min(100, Math.round((job.index / total) * 100));
        $wrap.show();
        $('#fp_progress_bar').css('width', `${pct}%`);
        const remainItems = Math.max(0, job.ids.length - job.index);
        const etaSec = (job.waitRemainSec || 0) + Math.max(0, remainItems - (job.waitMode === 'cooldown' ? 1 : 0)) * getDelaySec();
        let status = t('progressStatus', { done: job.index, total, pct });
        if (job.paused) {
            status += t('progressPaused');
        } else if (job.inFlight) {
            status += t('progressInFlight');
        } else if (job.waitMode === 'cooldown' && job.waitRemainSec > 0) {
            status += t('progressCooldown', { sec: job.waitRemainSec });
        } else if (job.waitMode === 'interval' && job.waitRemainSec > 0) {
            status += t('progressInterval', { sec: job.waitRemainSec });
        }
        if (!job.paused && remainItems > 0) status += t('progressEta', { dur: formatDuration(etaSec) });
        $('#fp_progress_text').text(status);
        $('#fp_submit').find('span').text(`${jobVerbText(job.kind)} (${job.index}/${total})…`);
        setDocumentTitle(job.paused
            ? t('titlePausedByUser', { orig: _origTitle })
            : t(job.kind === 'verify' ? 'titleVerifying' : 'titlePosting', { done: job.index, total, orig: _origTitle }));
    }

    function setPostingUI(on, kind, job = null) {
        $('#fp_submit').prop('disabled', on).find('span').text(on
            ? `${jobVerbText(kind)}${job ? ` (${job.index}/${job.ids.length})` : ''}…`
            : t('submitSend'));
        $('#fp_abort').prop('disabled', !on).css({
            opacity: on ? '1' : '0.45', pointerEvents: on ? 'auto' : 'none', cursor: on ? 'pointer' : 'default'
        });
        $('#fp_pause').prop('disabled', !on).css({
            opacity: on ? '1' : '0.45', pointerEvents: on ? 'auto' : 'none', cursor: on ? 'pointer' : 'default'
        });
        // SPA 重建面板时按任务真实暂停状态还原按钮文案，避免暂停中被改回「暂停」。
        $('#fp_pause span').text(t(on && job && job.paused ? 'resumeBtn' : 'pauseBtn'));
        $('#fp_poster_gui').find(
            '#fp_lang_select, #fp_reset_round, #fp_select_all, #fp_invert_sel, #fp_select_online, #fp_select_visible, #fp_unselect_visible, ' +
            '#fp_save_sel, #fp_clear_sel, #fp_select_new, #fp_clean_stale, #fp_import_failed, #fp_purge_not_allowed, ' +
            '#fp_scheme_select, #fp_scheme_name, #fp_scheme_save, #fp_scheme_load, #fp_scheme_exclude, #fp_scheme_del, ' +
            '#fp_save_exclude, #fp_clear_exclude, ' +
            '#fp_tpl_select, #fp_tpl_name, #fp_tpl_save, #fp_tpl_del, #fp_insert_name, #fp_insert_alias, #fp_clear_msg, #fp_preview_btn, ' +
            '#fp_rule_tag, #fp_rule_tpl, #fp_rule_bind, #fp_rule_unbind, #fp_import_profiles, ' +
            '.fp-rule-move:not([data-boundary]), .fp-rule-del, ' +
            '#fp_batch_limit, #fp_notify, #fp_board_check, ' +
            '#fp_jitter, #fp_auto_cooldown, #fp_auto_select_open'
        ).prop('disabled', on);
        $('.fp-card-edit-btn').prop('disabled', on);
        if (on) closeProfileModal();
        if (on && job) renderJobProgress(job);
    }

    function togglePausePosting() {
        const job = _job;
        if (!job || job.stopReason) return;
        const $label = $('#fp_pause').find('span');
        if (!job.paused) {
            job.paused = true;
            // 冷却倒计时中暂停：记住剩余冷却，恢复时继续冷却而不是立刻重试。
            if (job.waitMode === 'cooldown' && job.waitRemainSec > 0) {
                job.pendingCooldownMs = job.waitRemainSec * 1000;
            }
            clearJobTimers(job);
            $label.text(t('resumeBtn'));
            if (job.inFlight) appendLog(t('logPauseWaiting'));
            else appendLog(t('logPaused'));
            renderJobProgress(job);
            return;
        }
        job.paused = false;
        $label.text(t('pauseBtn'));
        appendLog(t('logResumed'));
        if (job.inFlight) {
            renderJobProgress(job);
            return;
        }
        if (job.index >= job.ids.length) finishJob(job);
        else job.resumeDispatch();
    }

    function currentAccountName() {
        const el = document.querySelector('#account_pulldown');
        return ((el && el.textContent) || '').replace(/\s+/g, ' ').trim().slice(0, 40);
    }

    function currentAccount() {
        const avatar = document.querySelector('#global_actions a.user_avatar[href]');
        for (const raw of [window.g_AccountID, avatar?.getAttribute('data-miniprofile')]) {
            const viewer = String(raw || '');
            if (/^[1-9]\d{0,9}$/.test(viewer) && Number(viewer) <= 4294967295) {
                return String(76561197960265728n + BigInt(viewer));
            }
        }
        const path = avatar?.pathname.replace(/\/$/, '') || '';
        return /^\/profiles\/(\d{17})$/.exec(path)?.[1] || (isSteamId64(window.g_steamID) ? window.g_steamID : '');
    }

    // 原生 Web Lock 随页面释放；IndexedDB 后备利用升级连接的排他性，同样不靠租约猜测旧页是否还在发送。
    function browserLock(name, work) {
        if (navigator.locks?.request) {
            return navigator.locks.request(name, { ifAvailable: true }, lock => work(!!lock));
        }
        return new Promise((resolve, reject) => {
            if (!window.indexedDB) throw new Error(t('errLockNoSupport'));
            let decided = false;
            function settle(callback) {
                if (decided) return;
                decided = true;
                clearTimeout(timer);
                try { resolve(callback()); } catch (err) { reject(err); }
            }
            const busy = () => settle(() => work(false));
            const failed = () => settle(() => { throw new Error(t('errLockCantOpen')); });
            const timer = setTimeout(busy, 2000);
            const probe = indexedDB.open(name);
            probe.onerror = failed;
            probe.onsuccess = () => {
                const version = probe.result.version;
                probe.result.close();
                if (decided) return;
                const upgrade = indexedDB.open(name, version + 1);
                let upgraded = false;
                upgrade.onblocked = busy;
                upgrade.onerror = () => upgrade.error?.name === 'VersionError' ? busy() : failed();
                upgrade.onupgradeneeded = () => {
                    if (decided) upgrade.transaction.abort();
                    else upgraded = true;
                };
                upgrade.onsuccess = () => {
                    const db = upgrade.result;
                    if (!upgraded || decided) {
                        db.close();
                        busy();
                        return;
                    }
                    // 其它升级需等此连接关闭；回调返回的 Promise 包含整个发送批次。
                    settle(async () => {
                        try { return await work(true); } finally { db.close(); }
                    });
                };
            };
        });
    }

    function recoverPending(account) {
        const key = 'fp_inflight:' + account;
        const id = localStorage.getItem(key);
        if (id === null) return false;
        if (!isSteamId64(id)) throw new Error(t('errInflightInvalid'));
        const prior = FailedStore.load().get(id);
        if (!SentStore.load().has(id) || isNetworkUncertainError(prior)) {
            FailedStore.add(id, t('recoverUncertainReason'));
        } else {
            clearReceipt(id);
        }
        localStorage.removeItem(key);
        return true;
    }

    function withProgressLock(action, { quiet = false, readWhileBusy = false } = {}) {
        const account = dataAccount;
        if (!accountMatches() || !isFriendsPage()) {
            if (isFriendsPage()) onNavigate(t('navReasonAccount'));
            if (!quiet) alert(t('alertReconfirmAccount'));
            return;
        }
        return browserLock('fp:posting:' + account, held => {
            if (dataAccount !== account || !accountMatches() || !isFriendsPage()) return;
            if (!held) {
                if (readWhileBusy) return action();
                if (!quiet) alert(t('alertOtherTabBusy'));
                return;
            }
            checkProgress();
            if (recoverPending(account)) updateCounter();
            return action();
        }).catch(err => {
            if (!quiet) alert(err instanceof DamagedProgress ? err.message : t('alertLockStorageFailed'));
        });
    }

    function readProgress(action) {
        if (!accountMatches() || !isFriendsPage()) return;
        if (_posting || !localStorage.getItem('fp_inflight:' + dataAccount)) return action();
        return withProgressLock(action, { readWhileBusy: true });
    }

    function accountNotice(host, message) {
        let note = document.getElementById('fp_account_notice');
        if (!note) {
            note = document.createElement('p');
            note.id = 'fp_account_notice';
            host.before(note);
        }
        if (note.textContent !== message) note.textContent = message;
    }

    function prepareAccount(host) {
        const account = currentAccount();
        if (account && account === dataAccount) return true;
        clearPageActions();
        if (dataAccount) {
            flushDraft();
            cancelRestore();
            disconnectSelectionObservers();
            $('#fp_poster_gui').remove();
            clearVisualSelection();
            clearCardBadges();
            _activeFilter = 'all';
            resetNameCaches();
            FriendProfileStore.resetMem();
            TagRuleStore.resetMem();
            _profileRefreshPending = false;
            _lastJobSummary = null;
            restoreDocumentTitle();
            _activeContainer = null;
            dataAccount = '';
        }
        if (!account) {
            accountNotice(host, t('noticeWaitingAccount'));
            return false;
        }
        if (bindingAccount === account || accountError === account) return false;
        function activate(owner) {
            accountSuffix = owner === account ? '' : ':' + account;
            resetNameCaches();
            FriendProfileStore.resetMem();
            TagRuleStore.resetMem();
            try {
                _manualSel = sessionStorage.getItem(scoped(MANUAL_KEY)) === '1' ||
                    (localStorage.getItem(scoped('fp_keep_empty')) === '1' && !Store.size());
                followAll = !_manualSel && sessionStorage.getItem(scoped('fp_follow_all')) === '1';
            } catch { _manualSel = false; followAll = false; }
            dataAccount = account;
            accountError = '';
            $('#fp_account_notice').remove();
            if (localStorage.getItem('fp_inflight:' + account) !== null) {
                withProgressLock(updateCounter, { quiet: true });
            }
        }
        const separateKey = 'fp_separate:' + account;
        function unavailable() {
            accountError = account;
            dataAccount = '';
            accountNotice(host, t('noticeStorageBlocked'));
        }
        try {
            const owner = localStorage.getItem(legacyOwnerKey);
            if (owner || localStorage.getItem(separateKey)) {
                activate(owner);
                return true;
            }
        } catch { unavailable(); return false; }
        bindingAccount = account;
        accountNotice(host, t('noticeOpeningAccount'));
        browserLock('fp:legacy-ownership', held => {
            if (account !== currentAccount() || !isFriendsPage()) return;
            if (!held) return;
            let claimed = localStorage.getItem(legacyOwnerKey);
            if (!claimed && !localStorage.getItem(separateKey)) {
                const hasLegacy = [STORE_KEY, SENT_KEY, FAILED_KEY, EXCLUDE_KEY, KNOWN_KEY, SCHEMES_KEY, SCHEME_CURRENT_KEY]
                    .some(key => ![null, '', '[]', '{}'].includes(localStorage.getItem(key)));
                if (!hasLegacy || confirm(t('confirmLegacyClaim', { account }))) {
                    if (account !== currentAccount() || !isFriendsPage()) return;
                    localStorage.setItem(legacyOwnerKey, account);
                    claimed = account;
                } else {
                    if (account !== currentAccount() || !isFriendsPage()) return;
                    localStorage.setItem(separateKey, '1');
                }
            }
            activate(claimed);
        }).then(() => {
            if (bindingAccount !== account) return;
            bindingAccount = '';
            if (dataAccount === account) initScript();
            else setTimeout(initScript, 500);
        }).catch(() => {
            if (bindingAccount !== account) return;
            bindingAccount = '';
            unavailable();
        });
        return false;
    }

    function clearJobTimers(job) {
        clearTimeout(job.timer);
        clearTimeout(job.tickTimer);
        job.timer = null;
        job.tickTimer = null;
        job.waitMode = '';
        job.waitRemainSec = 0;
    }

    function startWaitCountdown(job, delayMs, mode) {
        clearTimeout(job.tickTimer);
        job.tickTimer = null;
        job.waitMode = mode;
        job.waitRemainSec = Math.max(1, Math.ceil(delayMs / 1000));
        renderJobProgress(job);
        function step() {
            if (_job !== job || job.stopReason || job.waitRemainSec <= 1) {
                job.tickTimer = null;
                return;
            }
            job.waitRemainSec--;
            renderJobProgress(job);
            if (job.waitRemainSec > 1) {
                job.tickTimer = setTimeout(step, 1000);
            } else {
                job.tickTimer = null;
            }
        }
        if (job.waitRemainSec > 1) {
            job.tickTimer = setTimeout(step, 1000);
        }
    }

    function setJobStop(job, key, aborted = false) {
        if (!job) return;
        if (aborted) job.aborted = true;
        if (!job.stopReason) {
            job.stopReasonKey = key;
            job.stopReason = t(key);
        }
    }

    function finishJob(job) {
        if (_job !== job) return;
        clearJobTimers(job);
        _job = null;
        _posting = false;
        job.release();
        setPostingUI(false);
        if (_profileRefreshPending) {
            _profileRefreshPending = false;
            if (!job.unloading && accountMatches() && isFriendsPage()) {
                refreshTemplateSelect();
                refreshProfileUI();
            }
        }
        const remain = job.ids.length - job.index;
        const stats = t('jobStats', {
            success: job.success,
            denied: job.denied,
            rejected: job.rejected,
            uncertain: job.uncertain,
            skipped: job.skipped
        });
        const label = job.stopReasonKey
            ? t(job.stopReasonKey)
            : (job.stopReason || t(jobDoneKey(job.kind)));
        _lastJobSummary = {
            kind: job.kind,
            done: job.index,
            total: job.ids.length,
            success: job.success,
            denied: job.denied,
            rejected: job.rejected,
            uncertain: job.uncertain,
            skipped: job.skipped,
            aborted: !!job.aborted,
            stopped: !!(job.stopReason || job.stopReasonKey),
            stopReasonKey: job.stopReasonKey || '',
            stopReason: job.stopReason || ''
        };
        const deferredNote = job.deferredByLimit > 0
            ? t('logBatchDeferredNote', { limit: job.batchLimit, deferred: job.deferredByLimit })
            : '';
        appendLog(t('logJobSummary', { label, stats, remain }) + escapeHtml(deferredNote));
        const $wrap = $('#fp_progress_wrap');
        if ($wrap.length) {
            const pct = job.ids.length ? Math.round((job.index / job.ids.length) * 100) : 100;
            $('#fp_progress_bar').css('width', `${pct}%`);
            $('#fp_progress_text').text(t('progressDoneText', { label, stats }));
        }
        if (job.stopReason || job.stopReasonKey) {
            setDocumentTitle(t(job.aborted ? 'titleAborted' : 'titlePaused', { orig: _origTitle }));
        } else if (job.kind === 'verify') {
            setDocumentTitle(t('verifyTitleDone', { ok: job.success, total: job.ids.length, orig: _origTitle }));
        } else {
            setDocumentTitle(t('titleDone', { ok: job.success, total: job.ids.length, orig: _origTitle }));
        }
        if (!job.unloading && loadPrefs().desktopNotify === true &&
            typeof window.Notification === 'function' && Notification.permission === 'granted') {
            try {
                const stopped = !!(job.stopReason || job.stopReasonKey);
                const title = stopped
                    ? t('notifyStoppedTitle')
                    : (job.kind === 'verify' ? t('verifyDoneTitle') : t('notifyDoneTitle'));
                new Notification(title, {
                    body: t('notifyBody', { label, stats })
                });
            } catch { /* 桌面通知失败不影响发送结果 */ }
        }
        try {
            if (!job.unloading && accountMatches() && isFriendsPage()) {
                // 其它标签页已保存名单时，storage 事件可能晚于当前回调。
                if (job.selectionChanged || localStorage.getItem(scoped('fp_keep_empty')) === '1') syncManualMode();
                syncVisualFromStore();
                if (job.selectionChanged) refreshSchemeSelect();
            }
            if (job.kind === 'send') {
                const failed = FailedStore.load();
                const completed = [...SentStore.load()].filter(id => !isNetworkUncertainError(failed.get(id))).length;
                appendLog(t('logTotalCompleted', { count: completed }));
            }
            updateCounter();
        } catch {
            _postingLockLang = '';
            appendLog(t('logReadProgressErr'));
            return;
        }
        const needPostJobLangSync = !!(_postingLockLang && _postingLockLang !== resolveLang());
        _postingLockLang = '';
        if (!accountMatches() || !isFriendsPage() || document.getElementById('manage_friends') !== _activeContainer ||
            selectionRoot() !== _observedList || !$('#fp_poster_gui').length) {
            onNavigate(t('navReasonJobEnd'));
        } else {
            if (!job.unloading) {
                // 任务期间其它标签页改过 fp_ui_prefs；结束（含暂停/中止）后统一按持久化值重建控件。
                if (needPostJobLangSync) {
                    flushDraft();
                    injectUI();
                } else {
                    syncPrefsToUI();
                }
            }
            scanSelection?.();
        }
    }

    function abortPosting() {
        const job = _job;
        if (!job || job.stopReason) return;
        setJobStop(job, 'stopAborted', true);
        job.paused = false;
        job.pendingCooldownMs = 0;
        clearJobTimers(job);
        if (job.inFlight) appendLog(t('logAbortWaiting'));
        else finishJob(job);
    }

    function classifyPost(res, xhr, textStatus) {
        if (!xhr && isPostSuccess(res)) return { state: 'success' };
        const status = xhr ? Number(xhr.status) || 0 : 200;
        const rawResponse = typeof xhr?.responseText === 'string' ? xhr.responseText.trim() : '';
        const htmlResponse = /<(?:!doctype|html|head|body)\b/i.test(rawResponse);
        let body = xhr ? xhr.responseJSON : res;
        if (!body && rawResponse) {
            if (rawResponse.startsWith('{')) {
                try { body = JSON.parse(rawResponse); } catch { /* 使用 HTTP 状态 */ }
            } else if (rawResponse.length < 2000 && !htmlResponse) {
                body = rawResponse;
            }
        }
        const detail = postErrorText(body);
        const fallbackUnknown = t('unknownError');
        const reason = detail || (xhr && String(xhr.statusText || textStatus || '')) || fallbackUnknown;
        if (status === 429) return { state: 'rate', reason: t('rate429Reason', { reason }) };
        if (status === 401) return { state: 'auth', reason: `HTTP 401 ${reason}` };
        const loginPage = xhr && (/^https?:\/\/steamcommunity\.com\/login(?:[/?#]|$)/i.test(xhr.responseURL || '') ||
            /<form\b[^>]*(?:\bid=["']login_?form["']|\baction=["']\/login(?:[/?"']))/i.test(xhr.responseText || ''));
        const loginError = /请先登录|請先登入|您必須(?:先)?登入|必須先登入|尚未登录|尚未登入|登录(?:状态)?已过期|登入(?:狀態)?已過期|\bnot logged in\b|\bmust (?:be (?:logged|signed) in|(?:log|sign) in)\b/i.test(detail);
        if (status === 403) {
            const statusDetail = `HTTP 403 ${reason}`;
            if (loginPage || loginError || (mentionsSendingAccount(detail) && isCommentNotAllowedError(detail))) {
                return { state: 'auth', reason: statusDetail };
            }
            if (isCommentNotAllowedError(detail, true)) return { state: 'denied', reason: statusDetail };
            let format = '';
            if (body && typeof body === 'object') format = 'JSON';
            else if (htmlResponse) format = 'HTML';
            else if (rawResponse) format = t('formatText');
            const replyNote = format ? t('replyNoteFormat', { format }) : t('replyNoteEmpty');
            return {
                state: 'uncertain',
                reason: t('uncertain403Reason', { note: replyNote }),
                stopReasonKey: 'uncertain403Stop',
                stopReason: t('uncertain403Stop')
            };
        }
        if (status > 0 && status < 500 && (loginPage || loginError)) return { state: 'auth', reason };
        if (status === 0 || status >= 500 || textStatus === 'timeout' ||
            (xhr && status >= 200 && status < 300) || (!xhr && (!res || res.success == null) && reason === fallbackUnknown)) {
            return {
                state: 'uncertain',
                reason: t('uncertainNetReason', {
                    status,
                    hint: textStatus || t('uncertainFallbackHint'),
                    reason
                })
            };
        }
        if (isRateLimitedError(reason)) return { state: 'rate', reason };
        if (isCommentNotAllowedError(reason)) {
            return { state: isCommentNotAllowedError(reason, true) ? 'denied' : 'auth', reason };
        }
        return { state: 'rejected', reason };
    }

    function handlePostResult(job, id, result) {
        const prefix = `${job.index}/${job.ids.length} | ${idLink(id)}`;
        job.consecutiveUncertain = result.state === 'uncertain' ? job.consecutiveUncertain + 1 : 0;
        if (result.state !== 'rejected') job.consecutiveRejected = 0;
        if (result.state === 'success') {
            job.consecutiveRate = 0;
            job.consecutiveRejected = 0;
            SentStore.add(id);
            FailedStore.remove(id);
            job.success++;
            markFailedRowResolved(id, t('resolvedSuccess'));
            appendLog(t('logPostSuccess', { prefix }));
            return;
        }
        const reason = escapeHtml(result.reason);
        if (result.state === 'auth') {
            job.rejected++;
            setJobStop(job, 'stopAuth');
            appendLog(t('logPostAuth', { prefix, reason }));
            return;
        }
        if (result.state === 'uncertain') {
            FailedStore.add(id, result.reason);
            job.uncertain++;
            if (result.stopReasonKey || result.stopReason) {
                if (!job.stopReason) {
                    job.stopReasonKey = result.stopReasonKey || '';
                    job.stopReason = result.stopReason || (result.stopReasonKey ? t(result.stopReasonKey) : '');
                }
            }
            if (job.consecutiveUncertain >= 2) setJobStop(job, 'stopConsecutiveUncertain');
            const safeId = escapeHtml(id);
            const actions = isSteamId64(id)
                ? `<span class="fp-inline-actions" data-id="${safeId}" style="margin-left:6px;">` +
                  `<a href="https://steamcommunity.com/profiles/${safeId}/#commentthread" target="_blank" style="color:#66c0f4;margin-right:6px;">${escapeHtml(t('inlineOpenComments'))}</a>` +
                  `<a href="#" class="fp-inline-confirm-sent" data-id="${safeId}" style="color:#8ed621;margin-right:6px;">${escapeHtml(t('inlineConfirmSent'))}</a>` +
                  `<a href="#" class="fp-inline-retry" data-id="${safeId}" style="color:#ffa;">${escapeHtml(t('inlineRetryOne'))}</a>` +
                  `</span>`
                : '';
            appendLog(t('logPostUncertain', { prefix, reason, actions }));
            return;
        }
        // 补发被拒只能确认本次未成功，先前的未知回执仍需本人核实。
        const priorWarning = job.uncertainIds.has(id) ? priorUncertainNote() : '';
        FailedStore.add(id, result.reason + priorWarning);
        if (result.state === 'denied') {
            job.consecutiveRate = 0;
            job.consecutiveRejected = 0;
            job.denied++;
            appendLog(t('logPostDenied', { prefix, reason, prior: escapeHtml(priorWarning) }));
        } else {
            job.rejected++;
            if (result.state === 'rate') {
                setJobStop(job, job.consecutiveRate >= 2 ? 'stopRateRetry' : 'stopRateFirst');
            } else {
                job.consecutiveRejected++;
                if (job.consecutiveRejected >= 2) {
                    setJobStop(job, 'stopConsecutiveRejected');
                }
            }
            appendLog(`${prefix} ❌ ${reason}${escapeHtml(priorWarning)}`);
        }
    }

    function queuePosts(kind, plan, message, profileConfig) {
        if (_posting || !plan.ids.length) return;
        cancelRestore();
        let release;
        const finished = new Promise(resolve => { release = resolve; });
        const job = {
            kind, ids: plan.ids, uncertainIds: plan.uncertainIds, index: 0, profileConfig,
            account: dataAccount, release, consecutiveUncertain: 0, consecutiveRate: 0, consecutiveRejected: 0,
            consecutiveBoardErr: 0,
            inFlight: false, timer: null, tickTimer: null, waitMode: '', waitRemainSec: 0,
            aborted: false, unloading: false, stopReasonKey: '', stopReason: '', success: 0, denied: 0, rejected: 0, uncertain: 0, skipped: 0,
            deferredByLimit: plan.deferredByLimit || 0, batchLimit: getBatchLimit(),
            paused: false, pendingCooldownMs: 0, resumeDispatch: null
        };
        _lastJobSummary = null;
        _postingLockLang = _uiLang || resolveLang();
        _job = job;
        _posting = true;
        setPostingUI(true, kind, job);

        function dispatchNext() {
            if (_job !== job) return;
            clearJobTimers(job);
            try { sendNext(); } catch {
                if (_job !== job) return;
                setJobStop(job, 'stopQueueStorageRead');
                finishJob(job);
            }
        }

        job.resumeDispatch = () => {
            if (_job !== job) return;
            const ms = job.pendingCooldownMs;
            job.pendingCooldownMs = 0;
            if (ms > 0) {
                job.timer = setTimeout(dispatchNext, ms);
                startWaitCountdown(job, ms, 'cooldown');
            } else {
                dispatchNext();
            }
        };

        /* 写入在途保护并发出 POST：只有通过（或未开启）发前读板才会走到这里。 */
        function dispatchCommentPost(id, renderedComment) {
            const sid = window.g_sessionID;
            if (!sid || currentAccount() !== job.account) {
                job.index--;
                setJobStop(job, 'stopAccountChanged');
                finishJob(job);
                return;
            }
            let settleAttempt;
            try {
                settleAttempt = beginAttempt(job.account, id, renderedComment, job.uncertainIds.has(id));
            } catch {
                job.index--;
                setJobStop(job, 'stopInflightWrite');
                finishJob(job);
                return;
            }
            job.inFlight = true;
            renderJobProgress(job);
            let response, failedXhr, failureType;
            try {
                $.ajax({
                    url: `https://steamcommunity.com/comment/Profile/post/${id}/-1/`,
                    type: 'POST', dataType: 'json', timeout: 25000,
                    data: { comment: renderedComment, count: 6, sessionid: sid }
                }).done((data) => {
                    response = data;
                }).fail((xhr, textStatus) => {
                    failedXhr = xhr;
                    failureType = textStatus;
                }).always(() => {
                    if (_job !== job) return;
                    job.inFlight = false;
                    let cooldownWaitMs = 0;
                    try {
                        const classified = classifyPost(response, failedXhr, failureType);
                        if (classified.state === 'rate' && isAutoCooldownEnabled() && !job.stopReason && job.consecutiveRate === 0) {
                            job.consecutiveRate = 1;
                            job.consecutiveUncertain = 0;
                            const priorWarning = job.uncertainIds.has(id) ? priorUncertainNote() : '';
                            FailedStore.add(id, classified.reason + priorWarning);
                            job.index--;
                            settleAttempt(classified.state);
                            updateCounter();
                            cooldownWaitMs = RATE_COOLDOWN_SEC * 1000;
                            appendLog(t('logCooldownWait', {
                                idx: job.index + 1,
                                total: job.ids.length,
                                link: idLink(id),
                                sec: RATE_COOLDOWN_SEC
                            }));
                        } else {
                            if (classified.state === 'rate') job.consecutiveRate++;
                            handlePostResult(job, id, classified);
                            settleAttempt(classified.state);
                            updateCounter();
                        }
                    } catch {
                        setJobStop(job, 'stopReceiptSave');
                    }
                    if (job.stopReason || job.index === job.ids.length) {
                        finishJob(job);
                    } else if (job.paused) {
                        // 暂停期间不排程下一批；恢复时按是否有冷却剩余决定立即派发或续跑冷却。
                        job.pendingCooldownMs = cooldownWaitMs;
                        renderJobProgress(job);
                    } else if (cooldownWaitMs > 0) {
                        job.timer = setTimeout(dispatchNext, cooldownWaitMs);
                        startWaitCountdown(job, cooldownWaitMs, 'cooldown');
                    } else {
                        const delayMs = computeNextDelayMs();
                        job.timer = setTimeout(dispatchNext, delayMs);
                        startWaitCountdown(job, delayMs, 'interval');
                    }
                });
            } catch {
                job.inFlight = false;
                setJobStop(job, 'stopCatchUncertain');
                try {
                    handlePostResult(job, id, { state: 'uncertain', reason: t('uncertainCatchReason') });
                    settleAttempt('uncertain');
                } finally { finishJob(job); }
            }
        }

        /* 读板回调的统一收尾：停止 / 完成 / 暂停 / 排程下一间隔。 */
        function afterBoardSettle() {
            if (_job !== job) return;
            job.inFlight = false;
            if (job.stopReason || job.index >= job.ids.length) {
                finishJob(job);
                return;
            }
            if (job.paused) {
                renderJobProgress(job);
                return;
            }
            const delayMs = computeNextDelayMs();
            job.timer = setTimeout(dispatchNext, delayMs);
            startWaitCountdown(job, delayMs, 'interval');
        }

        /* 发前读板结果：命中重复直接记为已完成，读板失败绝不写任何记录。 */
        function onBoardFetched(id, renderedComment, boardRes, template = '', profile = null) {
            if (_job !== job) return;
            if (job.stopReason) {
                job.inFlight = false;
                finishJob(job);
                return;
            }
            const prefix = `${job.index}/${job.ids.length} | ${idLink(id)}`;
            const mode = getBoardCheckMode();
            if (boardRes.ok) {
                job.consecutiveBoardErr = 0;
                // 等待读板时其它标签页仍可改变名单。重新核对本条，再决定记为重复或发出 POST。
                const eligible = computePostingPlan(kind, [id], job.uncertainIds.has(id), true);
                if (!eligible.ids.length) {
                    job.skipped++;
                    appendLog(idLink(id) + ' ⏭️ ' + skipSummary(eligible.skipped));
                    afterBoardSettle();
                    return;
                }
                // 补发时草稿、昵称或随机分支可能已经变化。先核验原派发记录，再按当前文案防重。
                const pending = job.uncertainIds.has(id) && isNetworkUncertainError(FailedStore.load(true).get(id));
                const confirmed = pending && receiptConfirmsDelivery(id, boardRes.comments, job.account);
                if (confirmed || findDuplicateComment(boardRes.comments, job.account, mode, renderedComment,
                    mode === 'same' ? enumerateSpintaxVariants(template, id, profile) : null)) {
                    job.consecutiveRate = 0;
                    // 只命中历史留言时保留待核实状态，也不补发。
                    if (pending && !confirmed) {
                        job.uncertain++;
                        appendLog(t('logBoardDupKeepUncertain', { prefix, mode: boardCheckModeLabel(mode) }));
                        try { updateCounter(); } catch { /* 计数刷新失败不影响收尾 */ }
                        afterBoardSettle();
                        return;
                    }
                    let saved = true;
                    // 先写已完成、再清失败记录：写入失败时绝不抹掉待核实的回执。
                    try {
                        SentStore.add(id);
                        FailedStore.remove(id);
                    } catch {
                        saved = false;
                        setJobStop(job, 'stopReceiptSave');
                    }
                    if (saved) {
                        markFailedRowResolved(id, t(confirmed ? 'resolvedConfirmed' : 'resolvedBoardDup'));
                        job.skipped++;
                        appendLog(confirmed ? t('logVerifyConfirmed', { prefix }) :
                            t('logBoardDupSkip', { prefix, mode: boardCheckModeLabel(mode) }));
                    }
                    try { updateCounter(); } catch { /* 计数刷新失败不影响收尾 */ }
                    afterBoardSettle();
                    return;
                }
                if (job.paused) {
                    // 暂停期间绝不写入在途记录：退回本条，点「继续」后重新读板再发。
                    job.index--;
                    job.inFlight = false;
                    renderJobProgress(job);
                    return;
                }
                dispatchCommentPost(id, renderedComment);
                return;
            }
            if (boardRes.state === 'rate') {
                job.consecutiveRate++;
                if (isAutoCooldownEnabled() && job.consecutiveRate === 1 && !job.stopReason) {
                    job.index--;
                    appendLog(t('logCooldownWait', {
                        idx: job.index + 1,
                        total: job.ids.length,
                        link: idLink(id),
                        sec: RATE_COOLDOWN_SEC
                    }));
                    job.inFlight = false;
                    if (job.paused) {
                        job.pendingCooldownMs = RATE_COOLDOWN_SEC * 1000;
                        renderJobProgress(job);
                        return;
                    }
                    job.timer = setTimeout(dispatchNext, RATE_COOLDOWN_SEC * 1000);
                    startWaitCountdown(job, RATE_COOLDOWN_SEC * 1000, 'cooldown');
                    return;
                }
                job.rejected++;
                setJobStop(job, job.consecutiveRate >= 2 ? 'stopRateRetry' : 'stopRateFirst');
                appendLog(`${prefix} ❌ ${escapeHtml(boardRes.reason)}`);
                afterBoardSettle();
                return;
            }
            if (boardRes.state === 'auth') {
                job.rejected++;
                setJobStop(job, 'stopAuth');
                appendLog(t('logPostAuth', { prefix, reason: escapeHtml(boardRes.reason) }));
                afterBoardSettle();
                return;
            }
            if (boardRes.state === 'denied') {
                const priorWarning = job.uncertainIds.has(id) ? priorUncertainNote() : '';
                FailedStore.add(id, boardRes.reason + priorWarning);
                job.denied++;
                appendLog(t('logPostDenied', {
                    prefix,
                    reason: escapeHtml(boardRes.reason),
                    prior: escapeHtml(priorWarning)
                }));
                updateCounter();
                afterBoardSettle();
                return;
            }
            if (boardRes.state === 'unavailable') {
                // 主页 HTML 确认私密或无留言板：跳过、不写任何记录，也不计入连续读板失败。
                job.skipped++;
                job.consecutiveBoardErr = 0;
                appendLog(t('logBoardUnavailableSkip', { prefix, reason: escapeHtml(boardRes.reason) }));
                afterBoardSettle();
                return;
            }
            // 读板失败：保守跳过，不写 SentStore / FailedStore，连续两条即暂停。
            job.skipped++;
            job.consecutiveBoardErr++;
            appendLog(t('logBoardReadErrSkip', { prefix, reason: escapeHtml(boardRes.reason) }));
            if (job.consecutiveBoardErr >= 2) setJobStop(job, 'stopBoardReadFailed');
            afterBoardSettle();
        }

        function sendNext() {
            while (!job.stopReason && job.index < job.ids.length) {
                const id = job.ids[job.index];
                const account = currentAccount();
                const sid = window.g_sessionID;
                if (!sid || account !== job.account) {
                    setJobStop(job, 'stopAccountChanged');
                    break;
                }
                const eligible = computePostingPlan(kind, [id], job.uncertainIds.has(id), true);
                job.index++;
                if (!eligible.ids.length) {
                    job.skipped++;
                    appendLog(`${idLink(id)} ⏭️ ${skipSummary(eligible.skipped)}`);
                    renderJobProgress(job);
                    continue;
                }
                // 实际渲染为空时不派发，也不写在途标记。
                const profile = profileConfig.profiles[id] || null;
                const resolved = resolveFriendTemplate(id, message, profile, profileConfig);
                const renderedComment = resolved.template ? renderCommentForFriend(resolved.template, id, profile) : '';
                if (!renderedComment || !renderedComment.trim()) {
                    job.skipped++;
                    appendLog(`${idLink(id)} ⏭️ ${t('logSkipEmptyRendered')}`);
                    renderJobProgress(job);
                    continue;
                }
                // 3.3.0 发前读板防重：先读对方最近 6 条留言，命中即跳过，绝不写 fp_inflight。
                // 重试 / 单条补发同样先读板，避免对回执不明的好友重复留言。
                if (job.kind !== 'verify' && getBoardCheckMode() !== 'off') {
                    job.inFlight = true;
                    renderJobProgress(job);
                    fetchProfileComments(job, id, (boardRes) => onBoardFetched(id, renderedComment, boardRes, resolved.template, profile));
                    return;
                }
                dispatchCommentPost(id, renderedComment);
                return;
            }
            finishJob(job);
        }
        dispatchNext();
        return finished;
    }

    /* ══════════════════════════════════════════
       6b. 一键核验「回执待核实」：只读留言板，绝不发 POST
    ══════════════════════════════════════════ */
    function queueVerify(ids) {
        if (_posting || !ids.length) return;
        cancelRestore();
        let release;
        const finished = new Promise(resolve => { release = resolve; });
        const job = {
            kind: 'verify', ids, uncertainIds: new Set(), index: 0, profileConfig: readProfileConfig(),
            account: dataAccount, release, consecutiveUncertain: 0, consecutiveRate: 0, consecutiveRejected: 0,
            consecutiveBoardErr: 0,
            inFlight: false, timer: null, tickTimer: null, waitMode: '', waitRemainSec: 0,
            aborted: false, unloading: false, stopReasonKey: '', stopReason: '', success: 0, denied: 0, rejected: 0, uncertain: 0, skipped: 0,
            deferredByLimit: 0, batchLimit: getBatchLimit(),
            paused: false, pendingCooldownMs: 0, resumeDispatch: null
        };
        _lastJobSummary = null;
        _postingLockLang = _uiLang || resolveLang();
        _job = job;
        _posting = true;
        setPostingUI(true, 'verify', job);
        function dispatchNextVerify() {
            if (_job !== job) return;
            clearJobTimers(job);
            try { sendNextVerify(); } catch {
                if (_job !== job) return;
                setJobStop(job, 'stopQueueStorageRead');
                finishJob(job);
            }
        }

        job.resumeDispatch = () => {
            if (_job !== job) return;
            const ms = job.pendingCooldownMs;
            job.pendingCooldownMs = 0;
            if (ms > 0) {
                job.timer = setTimeout(dispatchNextVerify, ms);
                startWaitCountdown(job, ms, 'cooldown');
            } else {
                dispatchNextVerify();
            }
        };

        function afterVerifySettle() {
            if (_job !== job) return;
            job.inFlight = false;
            if (job.stopReason || job.index >= job.ids.length) {
                finishJob(job);
                return;
            }
            if (job.paused) {
                renderJobProgress(job);
                return;
            }
            const delayMs = computeNextDelayMs();
            job.timer = setTimeout(dispatchNextVerify, delayMs);
            startWaitCountdown(job, delayMs, 'interval');
        }

        function onVerifyFetched(id, boardRes) {
            if (_job !== job) return;
            if (job.stopReason) {
                job.inFlight = false;
                finishJob(job);
                return;
            }
            const prefix = `${job.index}/${job.ids.length} | ${idLink(id)}`;
            if (boardRes.ok) {
                job.consecutiveBoardErr = 0;
                // 读板成功即视为限频已解除：429 → ok → 429 会重新开始冷却，而不是直接中止。
                job.consecutiveRate = 0;
                const matched = receiptConfirmsDelivery(id, boardRes.comments, job.account);
                if (matched) {
                    let saved = true;
                    // 先写已完成、再清失败记录：写入失败时绝不抹掉待核实的回执。
                    try {
                        SentStore.add(id);
                        FailedStore.remove(id);
                    } catch {
                        saved = false;
                        setJobStop(job, 'stopReceiptSave');
                    }
                    if (saved) {
                        markFailedRowResolved(id, t('resolvedConfirmed'));
                        job.success++;
                        appendLog(t('logVerifyConfirmed', { prefix }));
                    }
                } else {
                    job.uncertain++;
                    appendLog(t('logVerifyNotFound', { prefix }));
                }
                try { updateCounter(); } catch { /* 计数刷新失败不影响收尾 */ }
                afterVerifySettle();
                return;
            }
            if (boardRes.state === 'rate') {
                job.consecutiveRate++;
                if (isAutoCooldownEnabled() && job.consecutiveRate === 1 && !job.stopReason) {
                    job.index--;
                    appendLog(t('logCooldownWait', {
                        idx: job.index + 1,
                        total: job.ids.length,
                        link: idLink(id),
                        sec: RATE_COOLDOWN_SEC
                    }));
                    job.inFlight = false;
                    if (job.paused) {
                        job.pendingCooldownMs = RATE_COOLDOWN_SEC * 1000;
                        renderJobProgress(job);
                        return;
                    }
                    job.timer = setTimeout(dispatchNextVerify, RATE_COOLDOWN_SEC * 1000);
                    startWaitCountdown(job, RATE_COOLDOWN_SEC * 1000, 'cooldown');
                    return;
                }
                job.rejected++;
                setJobStop(job, job.consecutiveRate >= 2 ? 'stopRateRetry' : 'stopRateFirst');
                appendLog(`${prefix} ❌ ${escapeHtml(boardRes.reason)}`);
                afterVerifySettle();
                return;
            }
            if (boardRes.state === 'auth') {
                job.rejected++;
                setJobStop(job, 'stopAuth');
                appendLog(t('logPostAuth', { prefix, reason: escapeHtml(boardRes.reason) }));
                afterVerifySettle();
                return;
            }
            if (boardRes.state === 'unavailable') {
                // 主页 HTML 确认私密或无留言板：保持待核实，不计入连续读板失败。
                job.uncertain++;
                appendLog(t('logVerifyUnavailable', { prefix, reason: escapeHtml(boardRes.reason) }));
                afterVerifySettle();
                return;
            }
            // 读板失败 / 拒评：保持 FailedStore 原样，连续两条即暂停。
            job.uncertain++;
            job.consecutiveBoardErr++;
            appendLog(t('logVerifyReadErr', { prefix, reason: escapeHtml(boardRes.reason) }));
            if (job.consecutiveBoardErr >= 2) setJobStop(job, 'stopBoardReadFailed');
            afterVerifySettle();
        }

        function sendNextVerify() {
            while (!job.stopReason && job.index < job.ids.length) {
                const id = job.ids[job.index];
                if (currentAccount() !== job.account) {
                    setJobStop(job, 'stopAccountChanged');
                    break;
                }
                job.index++;
                if (!isSteamId64(id)) {
                    job.skipped++;
                    renderJobProgress(job);
                    continue;
                }
                job.inFlight = true;
                renderJobProgress(job);
                fetchProfileComments(job, id, (boardRes) => onVerifyFetched(id, boardRes));
                return;
            }
            finishJob(job);
        }

        dispatchNextVerify();
        return finished;
    }

    /* ══════════════════════════════════════════
       7. 失败记录导出 / 导入
    ══════════════════════════════════════════ */
    function friendNameById(id, includeRemark = false) {
        if (!isSteamId64(id)) return '';
        const el = document.querySelector(`.friend_block_v2[data-steamid="${id}"]`);
        if (el) {
            const name = extractCardName(el, includeRemark);
            if (name) {
                if (!includeRemark) PublicNames.rememberMem(id, name);
                return name;
            }
        }
        return PublicNames.get(id);
    }

    function stampForFile() {
        const d = new Date();
        const p = (n) => String(n).padStart(2, '0');
        return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
    }

    function downloadTextFile(filename, text) {
        const blob = new Blob([text], { type: 'application/json;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
    }

    function exportFailedRecords() {
        const failed = FailedStore.load();
        if (failed.size === 0) {
            appendLog(t('logNoExport'));
            return;
        }
        const entries = [];
        for (const [id, reason] of failed) {
            const rec = { id: String(id), reason: String(reason || '') };
            const name = friendNameById(id, false);
            if (name) rec.name = name;
            entries.push(rec);
        }
        const payload = {
            kind: FAILED_EXPORT_KIND,
            version: 1,
            account: dataAccount || '',
            exportedAt: new Date().toISOString(),
            count: entries.length,
            entries
        };
        const filename = `steam-friends-failed-${stampForFile()}.json`;
        downloadTextFile(filename, JSON.stringify(payload, null, 2));
        appendLog(t('logExported', { count: entries.length, filename: escapeHtml(filename) }));
    }

    function isSteamId64(id) {
        return typeof id === 'string' && /^\d{17}$/.test(id);
    }

    function fitImportReason(reason, pending) {
        const short = reason.slice(0, 500).replace(/[\uD800-\uDBFF]$/, '');
        if (!pending || isNetworkUncertainError(short)) return short;
        const marker = priorUncertainNote();
        return reason.slice(0, 500 - marker.length).replace(/[\uD800-\uDBFF]$/, '') + marker;
    }

    function parseFailedImport(text) {
        let data;
        try { data = JSON.parse(text); } catch { throw new Error(t('errInvalidJson')); }
        let items;
        if (Array.isArray(data)) items = data;
        else if (data && typeof data === 'object') {
            items = [data.entries, data.failed, data.items, data.records].find(Array.isArray);
            if (!items) {
                items = Object.entries(data).filter(([key, value]) =>
                    !['kind', 'version', 'account', 'exportedAt', 'count'].includes(key) &&
                    (typeof value === 'string' || typeof value === 'number'));
            }
        } else throw new Error(t('errUnrecognizedImport'));

        const entries = new Map();
        const names = new Map();
        let invalid = 0;
        let numeric = 0;
        for (const item of items) {
            let raw = item;
            let reason;
            let name = '';
            if (Array.isArray(item)) [raw, reason] = item;
            else if (item && typeof item === 'object') {
                raw = item.id ?? item.steamID ?? item.steamid ?? item.steamId;
                reason = item.reason ?? item.error;
                if (typeof item.name === 'string') name = item.name.replace(/\s+/g, ' ').trim().slice(0, 64);
            }
            // JSON 数字在解析时已经可能舍入，不能把它再转换成收件人。
            if (typeof raw === 'number') { numeric++; continue; }
            const id = typeof raw === 'string' ? raw.trim() : '';
            if (!isSteamId64(id)) { invalid++; continue; }
            if (name && !names.has(id)) names.set(id, name);
            const full = String(reason ?? '').replace(/\s+/g, ' ').trim() || t('importedReason');
            const pending = isNetworkUncertainError(full);
            // 同一文件内的重复 ID 也不得用普通原因覆盖待核实状态。
            if (!entries.has(id) || (pending && !isNetworkUncertainError(entries.get(id)))) {
                entries.set(id, fitImportReason(full, pending));
            }
        }
        const account = data && !Array.isArray(data) && typeof data.account === 'string' && isSteamId64(data.account.trim())
            ? data.account.trim()
            : '';
        return { entries: [...entries], names: [...names], invalid, numeric, account };
    }

    function importFailedRecordsFromText(text, filename) {
        if (_posting || !accountMatches() || !isFriendsPage()) return alert(t('alertImportNotReady'));
        const { entries, names, invalid, numeric, account } = parseFailedImport(text);
        const listJoiner = currentLang() === 'en' ? ', ' : '，';
        const numericNote = numeric ? t('importNumericNote', { n: numeric }) : '';
        if (!entries.length) {
            const notes = [invalid && t('importInvalidNote', { n: invalid }), numericNote].filter(Boolean);
            alert(notes.length ? t('alertImportNoValidIds', { notes: notes.join(listJoiner) }) : t('alertImportEmpty'));
            return;
        }
        const current = FailedStore.load();
        const sent = SentStore.load();
        const toImport = [];
        let added = 0;
        let updated = 0;
        let completed = 0;
        for (const [id, reason] of entries) {
            const priorUncertain = isNetworkUncertainError(current.get(id));
            // 旧版双写仍按待核实处理。已完成的好友不会因导入变成待补发。
            if (sent.has(id) && !priorUncertain) {
                completed++;
                continue;
            }
            toImport.push([id, priorUncertain ? fitImportReason(reason, true) : reason]);
            if (current.has(id)) updated++;
            else added++;
        }
        const skipped = [
            completed > 0 && t('importCompletedNote', { n: completed }),
            invalid > 0 && t('importInvalidNote', { n: invalid }),
            numericNote
        ].filter(Boolean).join(listJoiner);
        const skipNote = skipped ? listJoiner + skipped : '';
        if (toImport.length === 0) {
            alert(t('alertImportNoneApplicable', { note: skipNote }));
            return;
        }
        const fileLabel = filename ? t('importFileLabel', { filename }) : '';
        const mergeNote = t('importMergeNote', { added, updated, skipNote });
        // 另一个账号的失败记录在这里补发，会把留言发给那个账号的好友。
        if (account && account !== dataAccount &&
            !confirm(t('confirmImportOtherAccount', { from: account, to: dataAccount, count: toImport.length }))) return;
        if (!confirm(t('confirmImport', { count: toImport.length, mergeNote, fileLabel }))) return;
        // 导入文件不携带派发凭据，只沿用同一账号本地仍待核实的记录。
        for (const [id] of toImport) {
            if (!isNetworkUncertainError(current.get(id))) clearReceipt(id);
        }
        FailedStore.merge(toImport);
        if (names.length) ImportedNames.putMany(names);
        appendLog(t('logImported', { count: toImport.length, mergeNote }));
        updateCounter();
    }

    function pickFailedImportFile() {
        if (_posting) return alert(t('alertAbortBeforeImport'));
        const input = document.getElementById('fp_import_failed_file');
        if (!input) return;
        input.value = '';
        input.click();
    }

    function onFailedImportFileChange(e) {
        const input = e.target;
        const file = input && input.files && input.files[0];
        if (!file) return;
        const account = dataAccount;
        const reader = new FileReader();
        reader.onload = () => {
            try {
                if (_posting || account !== dataAccount || !accountMatches()) return alert(t('alertImportContextChanged'));
                withProgressLock(() => {
                    try { importFailedRecordsFromText(String(reader.result || ''), file.name); }
                    catch (err) { alert(t('alertImportFailed', { msg: err.message || err })); }
                });
            } catch (err) {
                alert(t('alertImportFailed', { msg: err && err.message ? err.message : err }));
            } finally {
                input.value = '';
            }
        };
        reader.onerror = () => {
            input.value = '';
            alert(t('alertFileReadFailed'));
        };
        reader.readAsText(file, 'UTF-8');
    }

    /* ══════════════════════════════════════════
       7b. 查看失败/可疑列表
    ══════════════════════════════════════════ */
    function purgeNotAllowedFailed(onlyIds, opts) {
        const failed = FailedStore.load();
        const want = onlyIds && onlyIds.length
            ? new Set(onlyIds.map(String))
            : null;
        const ids = [];
        let uncertainSkipped = 0;
        for (const [id, reason] of failed) {
            if (!isCommentNotAllowedError(reason)) continue;
            if (want && !want.has(String(id))) continue;
            if (isNetworkUncertainError(reason)) {
                uncertainSkipped++;
                continue;
            }
            ids.push(id);
        }
        if (ids.length === 0) {
            appendLog(uncertainSkipped > 0
                ? t('logNaSkippedUncertain', { n: uncertainSkipped })
                : t('logNoNaToPurge'));
            return 0;
        }
        const needConfirm = !opts || opts.confirm !== false;
        if (needConfirm && !confirm(t('confirmPurgeNa', { n: ids.length }))) return 0;

        const map = FailedStore.load();
        const sent = SentStore.load();
        let n = 0;
        const purgedIds = [];
        for (const id of ids) {
            const reason = map.get(id);
            if (!map.has(id) || !isCommentNotAllowedError(reason) || isNetworkUncertainError(reason)) continue;
            sent.add(id);
            map.delete(id);
            purgedIds.push(id);
            n++;
        }
        SentStore.replace(sent);
        FailedStore.save(map);
        appendLog(t('logPurgedNa', { n }) + (uncertainSkipped > 0 ? t('logNaSkippedUncertainNote', { n: uncertainSkipped }) : ''));
        if (!onlyIds) {
            if (uncertainSkipped === 0) {
                $('.fp-not-allowed-block').remove();
            } else {
                const purgedSet = new Set(purgedIds);
                $('.fp-not-allowed-block .fp-na-item').filter((_, el) =>
                    purgedSet.has($(el).find('.fp-purge-not-allowed-one').attr('data-id') || '')
                ).remove();
            }
        }
        updateCounter();
        return n;
    }

    function showFailedList() {
        const failed = FailedStore.load();
        if (failed.size === 0) {
            appendLog(t('logFailedEmpty'));
            appendLog(`<a href="#" class="fp-import-failed" style="color:#66c0f4;">${escapeHtml(t('linkImportFailedRecord'))}</a>`);
            return;
        }
        const actionable = [];
        const notAllowed = [];
        for (const [id, reason] of failed) {
            if (isCommentNotAllowedError(reason)) notAllowed.push([id, reason]);
            else actionable.push([id, reason]);
        }
        appendLog(escapeHtml(t('logFailedHeader', { n: failed.size })));
        appendLog(`<a href="#" class="fp-export-failed" style="color:#66c0f4;margin-right:12px;">${escapeHtml(t('linkExportFailed'))}</a>
                   <a href="#" class="fp-import-failed" style="color:#66c0f4;">${escapeHtml(t('linkImportFailed'))}</a>`);
        if (actionable.length > 0) {
            const possible = computePostingPlan('retry').uncertainIds.size;
            const optIn = possible ? `<label><input type="checkbox" class="fp-include-uncertain">${escapeHtml(t('includeUncertainLabel', { n: possible }))}</label> ` : '';
            const verifyLink = possible
                ? `<a href="#" class="fp-verify-uncertain" style="color:#66c0f4;margin-right:12px;">${escapeHtml(t('linkVerifyUncertain', { n: possible }))}</a>`
                : '';
            appendLog(`<span class="fp-retry-controls">${optIn}<a href="#" class="fp-retry-all-failed" style="color:#ffa;margin-right:12px;">${escapeHtml(t('linkRetryAll'))}</a>${verifyLink}</span>
                       <a href="#" class="fp-skip-all-failed" style="color:#f66;">${escapeHtml(t('linkSkipAll'))}</a>`);
            for (const [id, reason] of actionable) {
                const safeId = escapeHtml(id);
                const manual = isNetworkUncertainError(reason)
                    ? '<a href="#" class="fp-inline-confirm-sent" data-id="' + safeId + '" style="color:#8ed621;margin-left:8px;">' +
                      escapeHtml(t('inlineConfirmSent')) + '</a>'
                    : '';
                appendLog(
                    `<span class="fp-fail-row" data-id="${safeId}">${idLink(id)} → <span class="fp-fail-reason" style="color:#f93;">${escapeHtml(reason)}</span>` +
                    manual + `<a href="#" class="fp-retry-one" data-id="${safeId}" style="color:#ffa;margin-left:8px;">${escapeHtml(t('linkRetryOne'))}</a>` +
                    `<a href="#" class="fp-skip-one" data-id="${safeId}" style="color:#f66;margin-left:4px;">${escapeHtml(t('linkSkipOne'))}</a></span>`
                );
            }
        }
        if (notAllowed.length > 0) {
            const itemsHtml = notAllowed.map(([id, reason]) =>
                `<div class="fp-na-item">${idLink(id)} → <span style="color:#f93;">${escapeHtml(reason)}</span>` +
                `<a href="#" class="fp-purge-not-allowed-one" data-id="${escapeHtml(id)}" style="color:#f66;margin-left:8px;">${escapeHtml(t('linkRemoveOne'))}</a></div>`
            ).join('');
            appendLog(
                `<span class="fp-not-allowed-block">` +
                `${escapeHtml(t('naBlockHeader', { n: notAllowed.length }))}` +
                `<a href="#" class="fp-toggle-not-allowed" style="color:#66c0f4;text-decoration:underline;cursor:pointer;">${escapeHtml(t('toggleExpand'))}</a>` +
                `<a href="#" class="fp-purge-not-allowed" style="color:#f66;margin-left:10px;text-decoration:underline;cursor:pointer;">${escapeHtml(t('linkPurgeNaAll'))}</a>` +
                `<div class="fp-not-allowed-wrap" style="display:none;margin-top:4px;padding:4px 0 0 8px;border-left:2px solid #2a475e;">${itemsHtml}</div>` +
                `</span>`
            );
        }
        appendLog(`━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
        appendLog(escapeHtml(t('logFailedFooterNote')));
    }

    /* ══════════════════════════════════════════
       8. 全部重试失败项
    ══════════════════════════════════════════ */
    function preparePosts(kind, candidates = null, includeUncertain = false) {
        if (_posting) return alert(t('alertAlreadyPosting'));
        if (!isFriendsPage()) return alert(t('alertNotFriendsPage'));
        return withProgressLock(() => confirmPosts(kind, candidates, includeUncertain));
    }

    function confirmPosts(kind, candidates, includeUncertain) {
        flushDraft();
        if (!_posting) syncVisualFromStore();
        const plan = computePostingPlan(kind, candidates, includeUncertain);
        const total = plan.ids.length;
        const skipped = skipSummary(plan.skipped);
        if (!total) {
            const text = t('noEligibleRecipients') + (skipped ? (currentLang() === 'en' ? ` (${skipped})` : `（${skipped}）`) : '');
            if (kind === 'send') alert(text);
            else appendLog(text);
            return;
        }
        const message = ($('#fp_textarea').val() || '').trim();
        const profileConfig = readProfileConfig();
        const recipients = plan.ids.map(id => {
            const profile = profileConfig.profiles[id] || null;
            return { id, profile, ...resolveFriendTemplate(id, message, profile, profileConfig) };
        });
        const counts = { custom: 0, tag: 0, global: 0, missing: 0 };
        recipients.forEach(({ source }) => counts[source]++);
        if (counts.missing) {
            return alert(counts.custom || counts.tag
                ? t('alertMissingPerFriendTemplate', { n: counts.missing })
                : t('alertNoMessage'));
        }
        let maxLength = 0;
        let sample = '';
        let missingNames = 0;
        let usesName = false;
        let usesAlias = false;
        // Index loop instead of recipients.entries(): see the Prototype.js note in the preview renderer.
        for (let index = 0; index < recipients.length; index++) {
            const { id, profile, template } = recipients[index];
            const namePlaceholder = hasNamePlaceholder(template);
            const aliasPlaceholder = hasAliasPlaceholder(template);
            const rendered = renderCommentForFriend(template, id, profile);
            if ((namePlaceholder || aliasPlaceholder) && !rendered.trim()) return alert(t('alertEmptyRenderedName'));
            if (canRenderBlankSpintax(template)) return alert(t('alertNoMessage'));
            if ((namePlaceholder || aliasPlaceholder) && canRenderBlankSpintax(template, id, profile)) {
                return alert(t('alertEmptyRenderedName'));
            }
            if (namePlaceholder && !friendNameById(id, false)) missingNames++;
            usesName ||= namePlaceholder;
            usesAlias ||= aliasPlaceholder;
            maxLength = Math.max(maxLength, rendered.length, longestRenderLength(template, id, profile));
            if (index === 0) sample = rendered;
        }
        if (!window.g_sessionID) return alert(t('alertNoSessionId'));
        const sec = getDelaySec();
        const uncertainCount = includeUncertain ? plan.uncertainIds.size : 0;
        const action = t(kind === 'send' ? 'actionSend' : 'actionRetry');
        const lines = [t('confirmPlanSummary', {
            action,
            total,
            sec,
            est: waitEstimate(total, sec),
            jitter: isJitterEnabled() ? t('jitterNote') : ''
        })];
        if (kind === 'single') {
            lines.push(t('confirmSingleTarget', { target: friendDisplayText(plan.ids[0]) }));
        } else {
            const previewLimit = 5;
            const previewList = plan.ids.slice(0, previewLimit).map(id => friendDisplayText(id)).join(t('previewJoiner'));
            lines.push(t('confirmPreviewList', {
                list: `${previewList}${total > previewLimit ? t('previewEtc', { total }) : ''}`
            }));
        }
        if (maxLength > COMMENT_MAX_LEN) {
            lines.push(t('confirmMsgTooLong', { len: maxLength, max: COMMENT_MAX_LEN }));
        }
        const personalized = counts.custom || counts.tag || usesAlias;
        if (personalized) lines.push(t('confirmProfileSources', counts));
        const missingRuleCount = recipients.filter(({ source, missingTemplate }) => source === 'global' && missingTemplate).length;
        if (missingRuleCount) lines.push(t('confirmMissingRule', { n: missingRuleCount }));
        if (usesName || personalized) {
            lines.push(t('confirmNamePreview', { sample: `${sample.slice(0, 120)}${sample.length > 120 ? '…' : ''}` }));
        }
        if (usesName) {
            lines.push(t('confirmNameRemarkWarn'));
            if (missingNames > 0) lines.push(t('confirmNameMissingCount', { n: missingNames }));
        }
        const visibleIds = new Set(allFriendIds());
        const absent = plan.ids.filter(id => !visibleIds.has(id)).length;
        if (absent) lines.push(t(kind === 'send' ? 'confirmAbsentCount' : 'confirmAbsentRetryCount', { n: absent }));
        if (kind === 'send') {
            const boardMode = getBoardCheckMode();
            if (boardMode !== 'off') {
                lines.push(t('confirmBoardCheck', { mode: boardCheckModeLabel(boardMode) }));
            } else {
                lines.push(t('confirmBoardCheckOffTip'));
            }
        }
        if (uncertainCount) lines.push(t('confirmUncertainWarn', { n: uncertainCount }));
        if (plan.deferredByLimit > 0) {
            lines.push(t('confirmBatchDeferred', { limit: getBatchLimit(), deferred: plan.deferredByLimit }));
        }
        if (skipped) lines.push(t('confirmSkippedLine', { skipped }));
        lines.push(t('confirmStartQuestion'));
        if (!confirm(lines.join('\n'))) return;
        if (!accountMatches() || !isFriendsPage()) return alert(t('alertContextChangedBeforeStart'));
        if (kind === 'send') $('#fp_status').empty().show();
        appendLog(t('logStartJob', { action, total }) + (skipped ? t('logStartJobSkipped', { skipped: escapeHtml(skipped) }) : ''));
        return queuePosts(kind, plan, message, profileConfig);
    }

    function retryAllFailed(includeUncertain = false) {
        preparePosts('retry', null, includeUncertain);
    }

    /* 一键核验：只读取留言板，不需要留言文案，也不写入任何在途记录。 */
    function prepareVerifyUncertain() {
        if (_posting) return alert(t('alertAlreadyPosting'));
        if (!isFriendsPage()) return alert(t('alertNotFriendsPage'));
        const pending = [...computePostingPlan('retry', null, true).uncertainIds];
        const ids = pending.filter(id => loadReceipt(id));
        if (ids.length < pending.length) {
            appendLog(t('verifyManual', { n: pending.length - ids.length }));
            if (!ids.length) return;
        }
        if (!ids.length) {
            appendLog(t('logVerifyNone'));
            return;
        }
        const sec = getDelaySec();
        const lines = [t('confirmVerifyUncertain', {
            n: ids.length,
            sec,
            est: waitEstimate(ids.length, sec)
        })];
        if (!confirm(lines.join('\n'))) return;
        if (!accountMatches() || !isFriendsPage()) return alert(t('alertContextChangedBeforeStart'));
        appendLog(t('logStartVerify', { n: ids.length }));
        return queueVerify(ids);
    }

    function startPosting() {
        preparePosts('send');
    }

    /* ══════════════════════════════════════════
       10. 判断当前是否在好友列表页
    ══════════════════════════════════════════ */
    function isFriendsRoute() {
        const match = /^\/(?:id\/[^/]+|profiles\/7656119\d{10})(?:\/(friends))?\/?$/.exec(location.pathname);
        if (!match) return false;
        const active = document.querySelector('.friends_nav a[data-navid].active');
        return active ? active.getAttribute('data-navid') === 'friends' : match[1] === 'friends';
    }

    function isFriendsPage() {
        return isFriendsRoute() && !!document.getElementById('manage_friends');
    }

    const _dangerObserver = new MutationObserver(removeDangerButtons);
    let _observedActions = null;
    let _activeContainer = null;
    let _lastInitURL = '';
    let _navTimer = null;
    let _readyTimer = null;
    let _readyAttempts = 0;
    let _observedURL = '';
    let _observedHost = null;
    let _observedRoute = false;

    function syncManageActionObserver(host) {
        const actions = host
            ? host.querySelector('.manage_friend_actions_ctn') || document.querySelector('.manage_friend_actions_ctn')
            : null;
        if (_observedActions === actions) return;
        _dangerObserver.disconnect();
        _observedActions = actions;
        if (actions) {
            removeDangerButtons();
            _dangerObserver.observe(actions, { childList: true, subtree: true, attributes: true, attributeFilter: ['onclick'] });
        }
    }

    function initScript() {
        const route = isFriendsRoute();
        const host = route && document.getElementById('manage_friends');
        const panel = $('#fp_poster_gui');
        if (_posting) {
            if (host && !panel.length) {
                injectUI();
                setPostingUI(true, _job.kind, _job);
            }
            return;
        }
        if (host && !prepareAccount(host)) return;
        if (host && host === _activeContainer && _lastInitURL === location.href && panel.length) {
            if (selectionRoot() !== _observedList) watchSelection();
            if (_restoreTimer === null && needsRestore()) restoreSelection();
            return;
        }
        cancelRestore();
        disconnectSelectionObservers();
        _activeContainer = host || null;
        if (!host) {
            flushDraft();
            clearCardBadges();
            panel.remove();
            $('#fp_account_notice').remove();
            restoreDocumentTitle();
            if (route && _readyTimer === null && _readyAttempts < 12) {
                _readyAttempts++;
                _readyTimer = setTimeout(() => {
                    _readyTimer = null;
                    initScript();
                }, 500);
            }
            return;
        }
        clearTimeout(_readyTimer);
        _readyTimer = null;
        _readyAttempts = 0;
        _lastInitURL = location.href;
        wrapExecFriendAction();
        removeDangerButtons();
        syncManageActionObserver(host);
        injectUI();
        bindDelegates();
        watchSelection();
        if (Store.size() > 0 || followAll || isAutoSelectOnOpenEnabled()) {
            ensureManageMode();
            scheduleRestore(() => {
                if (Store.size() > 0) restoreSelection();
                else if (isAutoSelectOnOpenEnabled() && !_manualSel) applyDefaultAll();
                else if (_manualSel) restoreSelection();
            }, 600);
        } else {
            updateCounter();
        }
    }

    function syncManualMode() {
        if (localStorage.getItem(scoped('fp_keep_empty')) !== '1' && Store.size() > 0) return;
        _manualSel = true;
        followAll = false;
        try {
            sessionStorage.setItem(scoped(MANUAL_KEY), '1');
            sessionStorage.removeItem(scoped('fp_follow_all'));
        } catch { /* ignore */ }
    }

    function onExternalStorageChange(event) {
        if (!event || !event.key) return;
        if (event.storageArea && event.storageArea !== localStorage) return;
        if (!accountMatches() || !isFriendsPage()) return;
        const k = event.key;
        if (k === scoped(profilesKey) || k === scoped(tagRulesKey) || k === templatesKey) {
            FriendProfileStore.resetMem();
            TagRuleStore.resetMem();
            if (_posting) {
                _profileRefreshPending = true;
            } else {
                refreshTemplateSelect();
                refreshProfileUI();
            }
            return;
        }
        const selectionChanged = k === scoped(STORE_KEY) || k === scoped('fp_keep_empty');
        const namesChanged = k === scoped(publicNamesKey) || k === scoped(importedNamesKey) || k === scoped(legacyNamesKey);
        if (namesChanged) resetNameCaches();
        if (_posting) {
            if (selectionChanged || k === scoped(EXCLUDE_KEY)) _job.selectionChanged = true;
            return;
        }
        if (selectionChanged) {
            syncManualMode();
            if (k === scoped(STORE_KEY)) {
                cancelRestore();
                syncVisualFromStore();
                updateCounter();
            }
        } else if (k === scoped(SENT_KEY) || k === scoped(FAILED_KEY) || k === scoped(EXCLUDE_KEY) ||
            k === scoped(SCHEMES_KEY) || k === scoped(SCHEME_CURRENT_KEY)) {
            refreshSchemeSelect();
            updateCounter();
        } else if (k === DELAY_KEY) {
            const v = clampDelay(localStorage.getItem(DELAY_KEY));
            const $el = $('#fp_delay');
            if ($el.length && String($el.val()) !== String(v)) $el.val(v);
            updateDelayHint();
        } else if (k === prefsKey) {
            const prefs = loadPrefs();
            const prevRendered = $('#fp_poster_gui').attr('data-lang');
            if (prevRendered && prevRendered !== currentLang()) {
                flushDraft();
                injectUI();
                return;
            }
            syncPrefsToUI(prefs);
            updateCounter();
        } else if (namesChanged) {
            updateCounter();
        }
    }

    function onNavigate(source) {
        const route = isFriendsRoute();
        const host = document.getElementById('manage_friends');
        const changed = _observedURL !== location.href || _observedHost !== host || _observedRoute !== route;
        if (changed || source === '导航点击' || source === t('navReasonClick')) {
            clearPageActions();
            flushDraft();
            cancelRestore();
            clearTimeout(_readyTimer);
            _readyTimer = null;
            _readyAttempts = 0;
            _observedURL = location.href;
            _observedHost = host;
            _observedRoute = route;
        }
        syncManageActionObserver(route ? host : null);
        if (_posting && $('#fp_poster_gui').length) return;
        if (_navTimer !== null && !changed) return;
        clearTimeout(_navTimer);
        _navTimer = setTimeout(() => {
            _navTimer = null;
            initScript();
        }, changed ? 0 : 400);
    }

    function watchAjaxNavigation() {
        for (const name of ['pushState', 'replaceState']) {
            const original = history[name];
            history[name] = function () {
                const result = original.apply(this, arguments);
                onNavigate(name);
                return result;
            };
        }
        window.addEventListener('pagehide', () => {
            clearPageActions();
            flushDraft();
            if (!_job) return;
            _job.paused = false;
            _job.unloading = true;
            setJobStop(_job, 'stopPageHide');
            finishJob(_job);
        });
        window.addEventListener('storage', onExternalStorageChange);
        window.addEventListener('pageshow', event => {
            if (!event.persisted) return;
            onNavigate(t('navReasonRestore'));
            if (accountMatches()) withProgressLock(updateCounter, { quiet: true });
        });
        window.addEventListener('popstate', () => onNavigate('popstate'));
        window.addEventListener('hashchange', () => onNavigate('hashchange'));
        $(document).on('click', '.friends_nav a[data-navid]', () => onNavigate(t('navReasonClick')));
        // 外层容器也可能由 SPA 替换。只处理导航、好友列表和管理面板的挂载变化。
        new MutationObserver((mutations) => {
            // 好友卡片的 class 由列表观察器处理。全页只关心导航标签及结构变化。
            const structural = mutations.some(m => m.type === 'childList' && !m.target.closest?.('#fp_poster_gui'));
            const navChanged = mutations.some(m => m.type === 'attributes' && m.target.matches('.friends_nav a[data-navid]'));
            if (!structural && !navChanged) return;
            const host = document.getElementById('manage_friends');
            const route = isFriendsRoute();
            const accountChanged = host && route && !_posting && !bindingAccount && currentAccount() !== (accountError || dataAccount);
            if (_observedHost !== host || _observedRoute !== route ||
                (host && route && !document.getElementById('fp_poster_gui') && !document.getElementById('fp_account_notice')) ||
                accountChanged) {
                onNavigate(t('navReasonContainer'));
                return;
            }
            if (host && route && structural) syncManageActionObserver(host);
            if (_posting || _restoring || !host) return;
            if (_activeContainer === host && selectionRoot() !== _observedList) onNavigate(t('navReasonList'));
            else if (mutations.some(m => m.target.id === 'menu_friends_ct' ||
                [...m.addedNodes].some(el => el.id === 'menu_friends_ct'))) scanSelection?.();
        }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    }

    setTimeout(() => {
        watchAjaxNavigation();
        onNavigate(t('navReasonStart'));
    }, 1200);
})();
