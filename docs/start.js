(() => {
    'use strict';

    const byId = id => document.getElementById(id);
    const bookmark = byId('bookmark-link');
    const retry = byId('retry');
    const version = byId('version');
    let manual = '';

    // Both manual entry points carry the full userscript without a remote loader.
    function manualScript(source) {
        return `void (function () {
    if (location.origin !== 'https://steamcommunity.com' || window.top !== window ||
        !/^\\/(?:id\\/[^/]+|profiles\\/7656119\\d{10})\\/friends\\/?$/.test(location.pathname)) {
        window.alert('请在浏览器中登录 Steam，打开自己的好友列表后再启动助手。');
        return;
    }
    if (!document.getElementById('manage_friends') || !(window.$J || window.jQuery)) {
        window.alert('还没找到好友列表。请等页面加载完毕，确认已登录自己的账号后再试。');
        return;
    }
    if (document.getElementById('fp_poster_gui')) {
        document.getElementById('fp_poster_gui').scrollIntoView({ block: 'center' });
        return;
    }
${source}
})();`;
    }

    // Use a selection only during the copy event. Never display the source in the UI.
    async function copyText(text) {
        if (!text) return false;
        try {
            await navigator.clipboard.writeText(text);
            return true;
        } catch {
            const previous = document.activeElement;
            const field = document.createElement('textarea');
            field.readOnly = true;
            field.value = text;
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

    function copyButton(name, getText, success, fallback) {
        byId('copy-' + name).addEventListener('click', async () => {
            const status = byId(name + '-status');
            status.textContent = '正在复制…';
            status.textContent = await copyText(getText()) ? success : '复制失败。' + fallback;
        });
    }
    copyButton('console', () => manual, '已复制，回到 Steam 好友页打开控制台。', '请使用下方的 GitHub 源文件复制按钮。');
    copyButton('bookmark', () => bookmark.href, '已复制，请粘贴到新书签的网址栏。', '请直接拖动左侧书签到书签栏。');
    copyButton('install', () => byId('install-link').href, '已复制，请在脚本管理器中从网址安装。', '可右键点击安装按钮，选择复制链接。');
    bookmark.addEventListener('click', event => {
        event.preventDefault();
        byId('bookmark-status').textContent = '请把这个按钮拖到书签栏，之后在 Steam 好友页点击保存的书签。';
    });

    async function load() {
        retry.hidden = true;
        version.textContent = '正在读取版本…';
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
            // Encode percent signs, line breaks, hashes and non-ASCII exactly once.
            bookmark.href = 'javascript:' + encodeURIComponent(manual);
            bookmark.draggable = true;
            bookmark.removeAttribute('aria-disabled');
            byId('copy-console').disabled = false;
            byId('copy-bookmark').disabled = false;
            byId('console-status').textContent = '';
            byId('bookmark-status').textContent = '';
            version.textContent = 'v' + number;
        } catch {
            version.textContent = '脚本加载失败';
            retry.hidden = false;
            byId('console-status').textContent = '请在页首重新加载，或从下方的 GitHub 源文件复制。';
            byId('bookmark-status').textContent = '请在页首重新加载，或使用油猴安装。';
        } finally {
            clearTimeout(timer);
        }
    }
    retry.addEventListener('click', load);
    load();
})();
