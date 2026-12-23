(() => {
    'use strict';

    const byId = id => document.getElementById(id);
    const bookmark = byId('bookmark-link');
    const retry = byId('retry');
    const version = byId('version');
    const originals = new Map();
    let manual = '';
    let uiLang = 'zh-CN';

    const EN = {
        title: 'Steam Friends Commenter · Setup guide',
        brand: 'Friends Commenter',
        titleRest: 'Friends Commenter',
        intro: 'Use it in a desktop browser. Choose one method and open its steps.',
        noscript: 'Copying requires JavaScript. You can also use the GitHub source file or the userscript install link below.',
        navLabel: 'Choose how to run it',
        navConsole: 'F12 console',
        navConsoleNote: 'Try it once, with nothing to install',
        navBookmark: 'Browser bookmark',
        navBookmarkNote: 'Launch it with one click when you need it',
        navScript: 'Userscript',
        navScriptNote: 'Install it once for regular use',
        aside: '<strong>Opening the assistant does not send anything.</strong> Select one friend first, check the preview, and then confirm. <a href="#first-use">See how to use the panel</a>',
        consoleTitle: 'F12 console',
        console1: 'Sign in to your own Steam account and open <a href="https://steamcommunity.com/my/friends/" target="_blank" rel="noopener noreferrer">your friends list<svg viewBox="0 0 24 24" aria-hidden="true"><use href="#out"/></svg></a>.',
        console2: 'Come back here and copy the code. Run only code you have read and trust.',
        copyConsole: 'Copy console code',
        console3: 'Only on your own signed-in friends list, press <kbd>F12</kbd>, choose <strong>Console</strong>, paste the code, and press Enter.',
        consoleNote: 'Run it once per page. Copy and run it again after a refresh. Stop if the browser shows a security warning.',
        consoleFallback: 'Copy failed? Open the <a href="https://github.com/cdja390/steam-friends-commenter/blob/main/steam-friends-commenter.user.js" target="_blank" rel="noopener noreferrer">GitHub source file</a> and use the copy button at the top of the file.',
        bookmarkTitle: 'Browser bookmark',
        bookmarkLead: 'This JavaScript bookmark contains the complete script, so launching it does not download code.',
        bookmark1: 'Drag “Friend comments” to the bookmarks bar, or use the copy button beside it.',
        bookmarkName: 'Friend comments',
        copyBookmark: 'Copy the full bookmark URL',
        bookmark2: 'If you copied it, create a bookmark, give it a name, paste the URL into the bookmark’s <strong>URL field</strong>, and save it. Do not paste it into the browser address bar.',
        bookmark3: 'Sign in to Steam, open <a href="https://steamcommunity.com/my/friends/" target="_blank" rel="noopener noreferrer">your friends list<svg viewBox="0 0 24 24" aria-hidden="true"><use href="#out"/></svg></a>, and click the bookmark you just saved.',
        bookmarkNote: 'Save the bookmark again after the script is updated. Some browsers shorten long bookmarks. If it does not run, use the <a href="#console">F12 console</a> or the <a href="#userscript">userscript</a> instead.',
        scriptTitle: 'Userscript',
        script1: 'Install a userscript manager first. You can use the <a href="https://www.tampermonkey.net/" target="_blank" rel="noopener noreferrer">Tampermonkey website</a> or the <a href="https://violentmonkey.github.io/" target="_blank" rel="noopener noreferrer">Violentmonkey website</a>.',
        script2: 'Click Install and confirm it in the manager. You can also copy the link and choose install from a URL.',
        installLabel: 'Install userscript',
        copyInstall: 'Copy install link',
        script3: 'Sign in to Steam, then open or refresh <a href="https://steamcommunity.com/my/friends/" target="_blank" rel="noopener noreferrer">your friends list<svg viewBox="0 0 24 24" aria-hidden="true"><use href="#out"/></svg></a>. Install it once; the assistant appears whenever you open your friends list.',
        firstTitle: 'What do I do after the panel opens?',
        first1: 'Click Manage Friends in Steam and select just one friend first.',
        first2: 'Write a greeting in the panel, open the preview, and check the recipient and public nickname.',
        first3: 'Click Send to Selected Friends, then check the names and text in the confirmation. Choose Cancel if you only want to try the panel.',
        firstNote: 'If you do not see the panel, make sure you are signed in on the website, wait for your own friends list to finish loading, and then follow the method you chose. If an item says Pending verification, check that friend’s comment board before sending again.',
        storage: '<strong>Keep site storage enabled for Steam Community.</strong> Clearing it removes drafts, sent history, and exclusions, which can cause duplicate comments.',
        footerRule: 'For greetings and good wishes between friends only. Advertising, harassment, and flooding are prohibited. Follow the Steam platform rules.',
        footerRepo: 'GitHub repository',
        footerTerms: 'Disclaimer',
        retry: 'Reload',
        reading: 'Reading version',
        readingDots: 'Reading version…',
        loadFailed: 'Could not load the script',
        copying: 'Copying…',
        copiedConsole: 'Copied. Return to your Steam friends list and open the console.',
        copiedBookmark: 'Copied. Paste it into the URL field of a new bookmark.',
        copiedInstall: 'Copied. Install it from a URL in your userscript manager.',
        copyFailed: 'Could not copy. ',
        failConsole: 'Use the copy button on the GitHub source file below.',
        failBookmark: 'Drag the bookmark on the left to your bookmarks bar.',
        failInstall: 'Right-click the install button and choose copy link.',
        bookmarkClick: 'Drag this button to the bookmarks bar, then click the saved bookmark on your Steam friends list.',
        loadFailConsole: 'Reload at the top of the page, or copy the code from the GitHub source file below.',
        loadFailBookmark: 'Reload at the top of the page, or use the userscript install.',
        alertOrigin: 'Sign in to Steam in your browser and open your own friends list before starting the assistant.',
        alertMissing: 'The friends list is not ready yet. Wait for the page to finish loading, make sure you are signed in to your own account, and try again.'
    };

    function normalizeLang(value) {
        const lang = String(value || '').toLowerCase();
        if (lang === 'en' || lang.startsWith('en-')) return 'en';
        if (lang === 'zh-cn' || lang === 'zh' || lang.startsWith('zh-')) return 'zh-CN';
        return '';
    }

    function storedLang() {
        try { return normalizeLang(localStorage.getItem('fp_guide_lang')); }
        catch { return ''; }
    }

    function detectLang() {
        const requested = normalizeLang(new URL(location.href).searchParams.get('lang'));
        return requested || storedLang() || normalizeLang(navigator.language) || 'zh-CN';
    }

    function text(key, fallback) {
        return uiLang === 'en' ? EN[key] : fallback;
    }

    function applyLang(lang, persist) {
        uiLang = lang === 'en' ? 'en' : 'zh-CN';
        document.documentElement.lang = uiLang;
        document.title = text('title', 'Steam 好友批量留言助手 · 使用指南');
        for (const el of document.querySelectorAll('[data-i18n], [data-i18n-html], [data-i18n-aria]')) {
            if (!originals.has(el)) {
                originals.set(el, {
                    text: el.textContent,
                    html: el.innerHTML,
                    label: el.getAttribute('aria-label')
                });
            }
            const saved = originals.get(el);
            const key = el.getAttribute('data-i18n') || el.getAttribute('data-i18n-html') || el.getAttribute('data-i18n-aria');
            if (el.hasAttribute('data-i18n')) el.textContent = text(key, saved.text);
            if (el.hasAttribute('data-i18n-html')) el.innerHTML = text(key, saved.html);
            if (el.hasAttribute('data-i18n-aria')) el.setAttribute('aria-label', text(key, saved.label));
        }
        byId('lang-zh').setAttribute('aria-pressed', String(uiLang === 'zh-CN'));
        byId('lang-en').setAttribute('aria-pressed', String(uiLang === 'en'));
        if (!persist) return;
        try { localStorage.setItem('fp_guide_lang', uiLang); } catch { /* private browsing can block storage */ }
        const url = new URL(location.href);
        url.searchParams.set('lang', uiLang);
        history.replaceState(null, '', url.pathname + url.search + url.hash);
    }

    // Both manual entry points carry the full userscript without a remote loader.
    function manualScript(source) {
        const wrongPage = text('alertOrigin', '请在浏览器中登录 Steam，打开自己的好友列表后再启动助手。');
        const missingList = text('alertMissing', '还没找到好友列表。请等页面加载完毕，确认已登录自己的账号后再试。');
        return `void (function () {
    if (location.origin !== 'https://steamcommunity.com' || window.top !== window ||
        !/^\\/(?:id\\/[^/]+|profiles\\/7656119\\d{10})\\/friends\\/?$/.test(location.pathname)) {
        window.alert(${JSON.stringify(wrongPage)});
        return;
    }
    if (!document.getElementById('manage_friends') || !(window.$J || window.jQuery)) {
        window.alert(${JSON.stringify(missingList)});
        return;
    }
    if (document.getElementById('fp_poster_gui')) {
        document.getElementById('fp_poster_gui').scrollIntoView({ block: 'center' });
        return;
    }
${source}
})();`;
    }

    async function copyText(value) {
        if (!value) return false;
        try {
            await navigator.clipboard.writeText(value);
            return true;
        } catch {
            const previous = document.activeElement;
            const field = document.createElement('textarea');
            field.readOnly = true;
            field.value = value;
            field.style.cssText = 'position:fixed;top:0;left:-10000px;opacity:0';
            document.body.append(field);
            try {
                field.select();
                return document.execCommand('copy');
            } catch {
                return false;
            } finally {
                field.remove();
                previous?.focus({ preventScroll: true });
            }
        }
    }

    function copyButton(name, getText, successKey, successFallback, failureKey, failureFallback) {
        byId('copy-' + name).addEventListener('click', async () => {
            const status = byId(name + '-status');
            status.textContent = text('copying', '正在复制…');
            const failed = text('copyFailed', '复制失败。') + text(failureKey, failureFallback);
            status.textContent = await copyText(getText()) ? text(successKey, successFallback) : failed;
        });
    }

    applyLang(detectLang(), false);
    copyButton('console', () => manual, 'copiedConsole', '已复制，回到 Steam 好友页打开控制台。', 'failConsole', '请使用下方的 GitHub 源文件复制按钮。');
    copyButton('bookmark', () => bookmark.href, 'copiedBookmark', '已复制，请粘贴到新书签的网址栏。', 'failBookmark', '请直接拖动左侧书签到书签栏。');
    copyButton('install', () => byId('install-link').href, 'copiedInstall', '已复制，请在脚本管理器中从网址安装。', 'failInstall', '可右键点击安装按钮，选择复制链接。');
    bookmark.addEventListener('click', event => {
        event.preventDefault();
        byId('bookmark-status').textContent = text('bookmarkClick', '请把这个按钮拖到书签栏，之后在 Steam 好友页点击保存的书签。');
    });
    byId('lang-zh').addEventListener('click', () => applyLang('zh-CN', true));
    byId('lang-en').addEventListener('click', () => applyLang('en', true));

    async function load() {
        retry.hidden = true;
        version.textContent = text('readingDots', '正在读取版本…');
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 15000);
        try {
            const response = await fetch('./steam-friends-commenter.user.js', {
                mode: 'same-origin', redirect: 'error', cache: 'no-cache', signal: controller.signal
            });
            if (!response.ok) throw new Error('Unavailable');
            const source = (await response.text()).trim();
            const number = /^\/\/\s+@version\s+(\d+\.\d+\.\d+)\s*$/m.exec(source)?.[1];
            if (!number || !source.startsWith('// ==UserScript==') || !source.endsWith('})();') ||
                !source.includes('// @namespace    https://github.com/cdja390/steam-friends-commenter')) {
                throw new Error('Unexpected userscript');
            }
            manual = manualScript(source);
            bookmark.href = 'javascript:' + encodeURIComponent(manual);
            bookmark.draggable = true;
            bookmark.removeAttribute('aria-disabled');
            byId('copy-console').disabled = false;
            byId('copy-bookmark').disabled = false;
            byId('console-status').textContent = '';
            byId('bookmark-status').textContent = '';
            version.textContent = 'v' + number;
        } catch {
            version.textContent = text('loadFailed', '脚本加载失败');
            retry.hidden = false;
            byId('console-status').textContent = text('loadFailConsole', '请在页首重新加载，或从下方的 GitHub 源文件复制。');
            byId('bookmark-status').textContent = text('loadFailBookmark', '请在页首重新加载，或使用油猴安装。');
        } finally {
            clearTimeout(timer);
        }
    }
    retry.addEventListener('click', load);
    load();
})();
