'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright-core');

const start = 'https://cdja390.github.io/steam-friends-commenter/';
const friends = 'https://steamcommunity.com/id/offline/friends/';
const wrong = 'https://steamcommunity.com.invalid/id/offline/friends/';
const filename = 'steam-friends-commenter.user.js';
const read = file => fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8');
const source = read(filename);
const jquery = read(require.resolve('jquery'));
const assets = new Map([
    [start, ['text/html', read('index.html')]],
    [start + 'docs/start.js', ['application/javascript', read('docs/start.js')]],
    [start + 'docs/start.css', ['text/css', read('docs/start.css')]],
    [start + filename, ['application/javascript', source]]
]);
const fixture = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>Steam 好友列表</title>
<style>.manage_friend_actions_ctn{display:none} #manage_friends.managing .manage_friend_actions_ctn{display:block}</style>
<main class="pagecontent">
<div class="friends_nav"><a class="active" data-navid="friends"></a><a data-navid="blocked"></a></div>
<div id="manage_friends"><div class="row"></div><div class="manage_friend_actions_ctn"></div>
<div class="friends_content"><div class="friend_block_v2 online" data-steamid="12345000000000001">
<input type="checkbox"><span class="friend_block_name">PlayerOne</span></div></div></div></main>
<script src="/jquery.js"></script><script>
window.$J = window.jQuery;
window.g_steamID = '12345999999999998'; window.g_sessionID = 'offline';
window.ToggleManageFriends = () => document.getElementById('manage_friends').classList.toggle('managing');
window.attempts = 0;
$J.ajax = () => { window.attempts++; return $J.Deferred().promise(); };
</script>`;
for (const url of [friends, wrong]) {
    assets.set(url, ['text/html', fixture]);
    assets.set(new URL('/jquery.js', url).href, ['application/javascript', jquery]);
}

let browser;
before(async () => {
    const candidates = [
        process.env.CHROME_PATH,
        ...[process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(Boolean)
            .map(dir => path.join(dir, 'Google/Chrome/Application/chrome.exe')),
        '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'
    ];
    browser = await chromium.launch({
        executablePath: candidates.find(p => p && fs.existsSync(p)),
        headless: true, args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND']
    });
});
after(async () => browser?.close());

async function offlinePage(t, failOnce = false, locale = 'zh-CN') {
    const ctx = await browser.newContext({ serviceWorkers: 'block', locale });
    const errors = [];
    t.after(async () => {
        await ctx.close();
        assert.deepEqual(errors, []);
    });
    await ctx.route('**/*', route => {
        const request = route.request();
        const url = new URL(request.url());
        const key = url.origin + url.pathname;
        const asset = assets.get(key);
        if (!asset || request.method() !== 'GET') {
            errors.push(`${request.method()} ${key.slice(0, 160)}`);
            return route.abort();
        }
        if (failOnce && key === start + filename) {
            failOnce = false;
            return route.fulfill({ status: 503, body: 'offline' });
        }
        return route.fulfill({ contentType: asset[0] + '; charset=utf-8', body: asset[1] });
    });
    await ctx.routeWebSocket(/.*/, socket => {
        errors.push('WebSocket');
        return socket.close();
    });
    await ctx.addInitScript(() => {
        Object.defineProperty(navigator, 'clipboard', {
            value: { async writeText(text) { window.copied = text; } }
        });
        document.addEventListener('copy', event => event.preventDefault(), true);
    });
    const page = await ctx.newPage();
    page.setDefaultTimeout(12000);
    page.on('dialog', dialog => dialog.dismiss());
    page.on('pageerror', error => errors.push(error.message.slice(0, 160)));
    return page;
}

async function copy(page, kind) {
    await page.evaluate(() => { window.copied = null; });
    await page.locator('#copy-' + kind).click();
    await page.waitForFunction(() => typeof window.copied === 'string' && window.copied.length > 0);
    return page.evaluate(() => window.copied);
}

async function decodeCompact(page, code) {
    return page.evaluate(async raw => {
        const match = /const t="([A-Za-z0-9\-_]+)"/.exec(raw);
        if (!match) return null;
        const b64 = match[1].replace(/-/g, '+').replace(/_/g, '/');
        const padded = b64 + '='.repeat((4 - b64.length % 4) % 4);
        const bytes = Uint8Array.from(atob(padded), c => c.charCodeAt(0));
        return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
    }, code);
}

async function execute(page, kind, text) {
    await page.evaluate(({ kind, text }) => {
        if (kind === 'bookmark') {
            const link = document.createElement('a');
            link.href = text;
            document.body.append(link);
            link.click();
            link.remove();
        } else if (kind === 'console') {
            (0, eval)(text);
        } else {
            const script = document.createElement('script');
            script.textContent = text;
            document.head.append(script);
        }
    }, { kind, text });
}

for (const kind of ['console', 'bookmark', 'userscript']) {
    test(`${kind}：离线启动、重复执行只显示一个面板且不发送`, async t => {
        const page = await offlinePage(t);
        let text = source;
        if (kind !== 'userscript') {
            await page.goto(start);
            text = await copy(page, kind);
            // 只断言布尔值，避免失败时输出整个脚本或书签。
            if (kind === 'console') {
                const full = await copy(page, 'console-full');
                assert.ok(!text.includes('\n'), '精简控制台代码应为单行');
                assert.ok(text.length < 160000 && text.length < full.length / 2, `精简版未明显压缩: ${text.length} vs ${full.length}`);
                assert.ok(full.includes(source.trim()), '可读源码未包含当前用户脚本');
                assert.equal(await decodeCompact(page, text), full, '精简版解压内容与可读源码不一致');
            } else {
                assert.ok(text.startsWith('javascript:') && !text.includes('\n'), '书签格式异常');
                assert.ok(text.length < 160000, `压缩书签体积过大: ${text.length}`);
                assert.ok(text === await page.locator('#bookmark-link').getAttribute('href'), '书签与复制内容不一致');
                const full = await copy(page, 'console-full');
                assert.equal(await decodeCompact(page, decodeURIComponent(text.slice('javascript:'.length))), full, '书签解压内容与可读源码不一致');
            }
        }
        const panels = page.locator('[id="fp_poster_gui"]');
        await page.goto(friends);
        await execute(page, kind, text);
        await panels.waitFor();
        await execute(page, kind, text);
        // 原脚本在 1200 ms 后才开始初始化，已有面板不能作为第二次启动完成的信号。
        await page.waitForTimeout(2200);
        assert.equal(await panels.count(), 1);
        assert.equal(await page.evaluate(() => window.attempts), 0);
        if (kind !== 'userscript') {
            await page.goto(wrong);
            await execute(page, kind, text);
            await page.waitForTimeout(2200);
            assert.equal(page.url(), wrong);
            assert.equal(await panels.count(), 0);
            assert.equal(await page.evaluate(() => window.attempts), 0);
        }
    });
}

test('手动入口和油猴同时运行也只注册一次，导航仍可用', async t => {
    const page = await offlinePage(t);
    await page.goto(start);
    const manual = await copy(page, 'console-full');
    const compact = await copy(page, 'console');
    const bookmark = await copy(page, 'bookmark');
    assert.equal(await decodeCompact(page, compact), manual);
    assert.equal(await decodeCompact(page, decodeURIComponent(bookmark.slice('javascript:'.length))), manual);
    assert.equal(await page.locator('#version').textContent(), 'v' + require('../package.json').version);
    assert.equal(await page.locator('pre, textarea, code').count(), 0);
    for (const id of ['userscript', 'bookmark', 'console']) {
        await page.locator(`nav a[href="#${id}"]`).click();
        assert.equal(await page.evaluate(() => location.hash), '#' + id);
        await page.locator('#' + id).waitFor();
    }
    await page.goto(friends);
    await page.evaluate(() => {
        const add = window.addEventListener;
        window.storageListeners = 0;
        window.addEventListener = function (type, ...rest) {
            if (type === 'storage') window.storageListeners++;
            return add.call(this, type, ...rest);
        };
    });
    await execute(page, 'userscript', source);
    await execute(page, 'console', compact);
    await execute(page, 'bookmark', bookmark);
    await page.locator('#fp_poster_gui').waitFor();
    await page.waitForTimeout(1500);
    assert.equal(await page.evaluate(() => window.storageListeners), 1);
    assert.equal(await page.evaluate(() => window.attempts), 0);
});

test('剪贴板被拒后尝试备用复制，失败时提供提示并清理临时控件', async t => {
    const page = await offlinePage(t);
    await page.goto(start);
    await page.evaluate(() => {
        navigator.clipboard.writeText = async () => { throw new Error('Denied'); };
        document.execCommand = name => {
            if (name !== 'copy') return false;
            window.copied = document.activeElement.value;
            return true;
        };
    });
    assert.ok((await copy(page, 'console-full')).includes(source.trim()));
    await page.evaluate(() => { document.execCommand = () => false; });
    await page.locator('#copy-bookmark').click();
    await page.locator('#bookmark-status', { hasText: '复制失败' }).waitFor();
    assert.equal(await page.locator('textarea').count(), 0);
});

async function checkEnglishGuide(page) {
    assert.equal(await page.locator('html').getAttribute('lang'), 'en');
    assert.match(await page.title(), /Steam/);
    const content = await page.evaluate(() => [document.title, document.querySelector('main').innerText,
        document.querySelector('footer').innerText, ...Array.from(document.querySelectorAll('[aria-label], [title]'),
            node => node.getAttribute('aria-label') || node.title)].join('\n'));
    assert.doesNotMatch(content, /[\u3400-\u9fff]/);
    for (const id of ['console', 'bookmark', 'userscript', 'first-use']) {
        const section = page.locator('#' + id);
        assert.equal(await section.locator('li').count(), 3);
        assert.ok((await section.locator('h2').innerText()).trim());
    }
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
}

test('英文导航覆盖所有步骤、重试与复制提示，三个入口仍指向同一脚本', async t => {
    const page = await offlinePage(t, true, 'en-US');
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(start + '#bookmark');
    await page.locator('#retry').waitFor();
    await checkEnglishGuide(page);
    assert.match(await page.locator('#version').innerText(), /failed|unable|unavailable|could not/i);
    await page.locator('#retry').click();
    const manual = await copy(page, 'console-full');
    const compact = await copy(page, 'console');
    const bookmark = await copy(page, 'bookmark');
    assert.ok(manual.includes(source.trim()));
    assert.equal(await decodeCompact(page, compact), manual);
    assert.equal(await decodeCompact(page, decodeURIComponent(bookmark.slice('javascript:'.length))), manual);
    assert.ok(bookmark === await page.locator('#bookmark-link').getAttribute('href'));
    assert.equal(await copy(page, 'install'), await page.locator('#install-link').getAttribute('href'));
    for (const id of ['console', 'bookmark', 'install']) {
        assert.match(await page.locator(`#${id}-status`).innerText(), /copied/i);
    }
    await page.evaluate(() => {
        navigator.clipboard.writeText = async () => { throw new Error('Denied'); };
        document.execCommand = () => false;
    });
    await page.locator('#copy-console').click();
    await page.locator('#console-status', { hasText: /GitHub/i }).waitFor();
    await checkEnglishGuide(page);
    assert.equal(await page.evaluate(() => location.hash), '#bookmark');
});

test('加载后切换语言，书签与控制台代码里的提示随之切换，内容仍与可读源码一致', async t => {
    const page = await offlinePage(t);
    await page.goto(start);
    await page.locator('#copy-console').waitFor();
    await page.waitForFunction(() => !document.getElementById('copy-console').disabled);
    const zhFull = await copy(page, 'console-full');
    assert.ok(zhFull.includes('请在浏览器中登录 Steam'), '中文可读源码缺少中文提示');
    await page.locator('#lang-en').click();
    await page.waitForFunction(() => document.getElementById('bookmark-link').href.includes('compact%20launcher') ||
        decodeURIComponent(document.getElementById('bookmark-link').href).includes('compact launcher'));
    const enFull = await copy(page, 'console-full');
    const enCompact = await copy(page, 'console');
    const enBookmark = await copy(page, 'bookmark');
    assert.ok(enFull.includes('Sign in to Steam in your browser'), '切换后可读源码未换成英文提示');
    assert.ok(!enFull.includes('请在浏览器中登录 Steam'), '切换后可读源码仍是中文提示');
    assert.ok(enCompact.includes('compact launcher'), '切换后精简版的解压失败提示未换成英文');
    assert.equal(await decodeCompact(page, enCompact), enFull);
    assert.equal(await decodeCompact(page, decodeURIComponent(enBookmark.slice('javascript:'.length))), enFull);
    assert.ok(enBookmark === await page.locator('#bookmark-link').getAttribute('href'));
});

test('精简启动器里脚本自身报错时，不会误报成浏览器不支持精简版', async t => {
    const page = await offlinePage(t);
    await page.goto(start);
    await page.waitForFunction(() => !document.getElementById('copy-console').disabled);
    const compact = await copy(page, 'console');
    const alerts = [];
    page.removeAllListeners('dialog');
    page.on('dialog', dialog => { alerts.push(dialog.message()); return dialog.dismiss(); });
    const result = await page.evaluate(async raw => {
        // 把解压出的脚本换成一段会抛错的代码，只验证启动器外壳的报错分流。
        const thrower = 'throw new Error("script-level failure")';
        const bytes = new Uint8Array(await new Response(new Blob([thrower]).stream()
            .pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
        let binary = '';
        for (const b of bytes) binary += String.fromCharCode(b);
        const b64 = btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
        const swapped = raw.replace(/const t="[A-Za-z0-9\-_]+"/, `const t="${b64}"`);
        const errors = [];
        const onError = event => { errors.push(String(event.reason?.message || event.reason)); event.preventDefault(); };
        window.addEventListener('unhandledrejection', onError);
        (0, eval)(swapped);
        await new Promise(resolve => setTimeout(resolve, 500));
        window.removeEventListener('unhandledrejection', onError);
        return errors;
    }, compact);
    assert.deepEqual(alerts, [], '脚本自身的错误不应弹出「浏览器不支持」提示');
    assert.ok(result.some(message => message.includes('script-level failure')), '脚本自身的错误应照常抛出');
});

test('站点存储不可用时仍能通过英文深链启动并复制', async t => {
    const page = await offlinePage(t);
    await page.addInitScript(() => Object.defineProperty(window, 'localStorage', {
        get() { throw new DOMException('Blocked', 'SecurityError'); }
    }));
    await page.goto(start + '?lang=en#console');
    assert.ok((await copy(page, 'console-full')).includes(source.trim()));
    await checkEnglishGuide(page);
});

test('安装链接指向 GitHub Pages 上的同源脚本', async t => {
    const page = await offlinePage(t);
    await page.goto(start);
    const install = await copy(page, 'install');
    assert.ok(install === await page.locator('#install-link').getAttribute('href'), '安装链接与复制内容不一致');
    // Pages 与引导页同源部署，比 raw.githubusercontent.com 更稳定；油猴会从安装地址检查更新。
    assert.equal(install, start + filename, '安装链接未指向 Pages 上的脚本');
});

test('手机宽度下用户脚本加载失败后可重试，页面无横向溢出', async t => {
    const page = await offlinePage(t, true);
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(start);
    await page.locator('#retry').click();
    assert.ok((await copy(page, 'console-full')).includes(source.trim()), '重试后未取得当前脚本');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), '页面横向溢出');
});

test('不支持 CompressionStream 时自动回退未压缩源码与书签', async t => {
    const page = await offlinePage(t);
    await page.addInitScript(() => {
        Object.defineProperty(window, 'CompressionStream', { value: undefined, configurable: true });
    });
    await page.goto(start);
    const manual = await copy(page, 'console-full');
    const fallbackConsole = await copy(page, 'console');
    const fallbackBookmark = await copy(page, 'bookmark');
    assert.equal(fallbackConsole, manual);
    assert.equal(decodeURIComponent(fallbackBookmark.slice('javascript:'.length)), manual);
    await page.goto(friends);
    await execute(page, 'bookmark', fallbackBookmark);
    await page.locator('#fp_poster_gui').waitFor();
    assert.equal(await page.evaluate(() => window.attempts), 0);
});
