'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { receipt } = require('./fixture.cjs');
function resolveModule(subpath, fallbackSubpath) {
    const rootCandidate = path.resolve(__dirname, '../node_modules', subpath);
    if (fs.existsSync(rootCandidate)) return rootCandidate;
    return path.resolve(__dirname, '../.agents/workspaces/codex--a41b4c07/scratch', fallbackSubpath);
}

const { chromium } = require(resolveModule('playwright-core', 'browser-deps/node_modules/playwright-core'));
const root = path.resolve(__dirname, '..');
const code = fs.readFileSync(path.join(root, 'steam-friends-commenter.user.js'), 'utf8');
const jquery = fs.readFileSync(resolveModule('jquery/dist/jquery.js', 'test-deps/node_modules/jquery/dist/jquery.js'), 'utf8');
const one = '12345999999999998', two = '12345999999999997';
const id = '12345000000000001', other = '12345000000000002';
const base = 'https://fixture.invalid';
let browser;

before(async () => {
    const candidates = [
        process.env.CHROME_PATH,
        process.env.ProgramFiles && path.join(process.env.ProgramFiles, 'Google/Chrome/Application/chrome.exe'),
        process.env['ProgramFiles(x86)'] && path.join(process.env['ProgramFiles(x86)'], 'Google/Chrome/Application/chrome.exe'),
        '/usr/bin/google-chrome',
        '/usr/bin/chromium',
        '/usr/bin/chromium-browser'
    ].filter(Boolean);
    const executablePath = candidates.find(p => fs.existsSync(p));
    browser = await chromium.launch({
        ...(executablePath ? { executablePath } : {}),
        headless: true,
        args: ['--disable-background-networking']
    });
    console.log('Chrome ' + browser.version());
});

after(async () => {
    await browser?.close();
});

async function environment(t, fallback = false, oldRecipient = '', htmlLang = '') {
    const ctx = await browser.newContext({ serviceWorkers: 'block' });
    const errors = [], outside = [];
    t.after(async () => {
        await ctx.close();
        assert.deepEqual(errors, []);
        assert.deepEqual(outside, []);
    });
    if (fallback) await ctx.addInitScript(() => Object.defineProperty(navigator, 'locks', { value: undefined }));
    if (oldRecipient) {
        await ctx.addInitScript(old => {
            if (location.hostname === 'fixture.invalid' && !localStorage.getItem('fixture_seeded')) {
                localStorage.setItem('fp_sent_ids', JSON.stringify([old]));
                localStorage.setItem('fixture_seeded', '1');
            }
        }, oldRecipient);
    }
    const html = account => {
        const member = account === one ? id : other;
        const member2 = account === one ? other : id;
        const langAttr = htmlLang ? ` lang="${htmlLang}"` : '';
        return `<!doctype html><html${langAttr}><meta charset="utf-8"><title>${htmlLang === 'en' ? 'Steam Friends' : 'Steam 好友列表'}</title>
        <style>.manage_friend_actions_ctn{display:none} #manage_friends.managing .manage_friend_actions_ctn{display:block}</style>
        <main class="pagecontent">
        <div class="friends_nav"><a class="active" data-navid="friends"></a><a data-navid="blocked"></a></div>
        <div id="manage_friends"><div class="row"></div><div class="manage_friend_actions_ctn"></div>
        <div class="friends_content">
            <div class="friend_block_v2 online" data-steamid="${member}"><input type="checkbox"><span class="friend_block_name">PlayerOne<span class="nickname_block">(备注一)</span></span></div>
            <div class="friend_block_v2" data-steamid="${member2}" style="display:none"><input type="checkbox"><span class="friend_block_name">HiddenFriend</span></div>
        </div></div>
        </main><script src="/jquery.js"></script><script>
        window.$J=window.jQuery; window.g_steamID='${account}'; window.g_sessionID='offline';
        window.ToggleManageFriends=()=>{document.getElementById('manage_friends')?.classList.toggle('managing');};
        window.attempts=[]; window.replies=[]; window.dialogs=[]; window.lastPayloads=[];
        window.confirm=s=>{dialogs.push(s);return true}; window.alert=s=>dialogs.push(s);
        window.$J.ajax=opt=>{const d=$J.Deferred();window.attempts.push(new URL(opt.url).pathname.split('/')[4]);window.lastPayloads.push(opt.data);window.replies.push(d);return d.promise()};
        </script><script src="/script.js"></script>`;
    };
    await ctx.route('**/*', q => {
        const u = new URL(q.request().url());
        if (u.origin !== base) { outside.push(u.origin); return q.abort(); }
        if (u.pathname.endsWith('/friends/')) return q.fulfill({ contentType: 'text/html; charset=utf-8', body: html(u.searchParams.get('account') || one) });
        if (u.pathname === '/jquery.js') return q.fulfill({ contentType: 'application/javascript', body: jquery });
        if (u.pathname === '/script.js') return q.fulfill({ contentType: 'application/javascript; charset=utf-8', body: code });
        return q.fulfill({ status: 204, body: '' });
    });
    async function ready(p) {
        await p.locator('#fp_poster_gui').waitFor({ timeout: 12000 });
        await p.locator('#fp_textarea').fill('offline message');
    }
    async function open(account = one) {
        const p = await ctx.newPage();
        p.on('pageerror', e => errors.push(e.message));
        await p.goto(base + '/id/fixture/friends/?account=' + account);
        await ready(p);
        return p;
    }
    return { open, ready };
}

for (const fallback of [false, true]) {
    const type = fallback ? 'IndexedDB' : 'Web Locks';
    test(type + '：两个账号同时认领同一份旧记录，仅一个账号获得它', async t => {
        const legacy = '12345000000000888';
        const env = await environment(t, fallback, legacy);
        const [a, b] = await Promise.all([env.open(one), env.open(two)]);
        const confirmations = await Promise.all([a, b].map(p => p.evaluate(() => dialogs.filter(s => s.startsWith('旧版保存')).length)));
        const owner = await a.evaluate(() => localStorage.fp_legacy_owner);
        assert.equal(confirmations[0] + confirmations[1], 1);
        assert.equal(owner, confirmations[0] ? one : two);
        await Promise.all([a.locator('#fp_select_online').click(), b.locator('#fp_select_online').click()]);
        await Promise.all([a, b].map(p => p.locator('#fp_submit').click()));
        await Promise.all([a, b].map(p => p.waitForFunction(() => attempts.length === 1)));
        await Promise.all([a, b].map(p => p.evaluate(() => replies[0].resolve({ success: 1 }))));
        const separate = owner === one ? two : one;
        const sent = await a.evaluate(n => [JSON.parse(localStorage.fp_sent_ids), JSON.parse(localStorage.getItem('fp_sent_ids:' + n))], separate);
        assert.deepEqual(sent, [[legacy, owner === one ? id : other], [separate === one ? id : other]]);
    });

    test(type + '：两页同时点击只有一条请求，持锁窗口关闭后默认跳过并允许人工补发', async t => {
        const env = await environment(t, fallback);
        const [p, q] = await Promise.all([env.open(), env.open()]);
        assert.equal(await p.evaluate(() => !!navigator.locks), !fallback);
        await p.locator('#fp_select_online').click();
        // storage 事件会把勾选同步到 q
        await q.waitForFunction(() => document.querySelectorAll('.friend_block_v2.selected').length === 1);
        await Promise.all([p.locator('#fp_submit').click(), q.locator('#fp_submit').click()]);
        const dispatch = tab => tab.waitForFunction(() => attempts.length === 1 || dialogs.some(s => s.includes('另一标签页')));
        await Promise.all([dispatch(p), dispatch(q)]);
        const counts = await Promise.all([p, q].map(tab => tab.evaluate(() => attempts.length)));
        assert.equal(counts[0] + counts[1], 1);
        const sender = counts[0] ? p : q, reader = counts[0] ? q : p;
        assert.equal(await reader.evaluate(key => localStorage.getItem(key), 'fp_inflight:' + one), id);
        await reader.locator('#fp_clear_sel').click();
        await reader.waitForFunction(() => dialogs.filter(s => s.includes('另一标签页')).length >= 2);
        assert.equal(await reader.evaluate(() => JSON.parse(localStorage.fp_selected_ids).length), 1);
        await sender.close();
        await reader.locator('#fp_view_failed').click();
        await reader.locator('.fp-retry-one').waitFor();
        await reader.locator('#fp_submit').click();
        await reader.waitForFunction(() => dialogs.some(s => s.includes('没有符合条件的收件人')));
        assert.deepEqual(await reader.evaluate(() => attempts), []);
        await reader.locator('.fp-retry-one').click();
        await reader.waitForFunction(() => attempts.length === 1);
        assert.deepEqual(await reader.evaluate(() => attempts), [id]);
        await reader.evaluate(() => replies[0].resolve({ success: 1 }));
        await reader.waitForFunction(() => JSON.parse(localStorage.fp_sent_ids).length === 1);
    });
}

test('Chrome 真刷新：在途收件人落入待核实，默认发送与默认重试均为零，开启新一轮仍保留待核实', async t => {
    const env = await environment(t);
    const p = await env.open();
    await p.locator('#fp_select_online').click();
    await p.locator('#fp_submit').click();
    await p.waitForFunction(() => attempts.length === 1);
    await p.reload();
    await env.ready(p);
    await p.locator('#fp_view_failed').click();
    await p.locator('.fp-retry-one').waitFor();
    await p.locator('.fp-retry-all-failed').click();
    await p.locator('#fp_submit').click();
    await p.waitForFunction(() => dialogs.some(s => s.includes('没有符合条件的收件人')));
    assert.deepEqual(await p.evaluate(() => attempts), []);
    assert.match(await p.locator('#fp_status').textContent(), /可能已发送/);

    await p.locator('#fp_reset_round').click();
    assert.equal(await p.evaluate(() => JSON.parse(localStorage.fp_failed_ids).length), 1);
});

test('两账号同时运行：各自锁与在途记录独立，原始键仍归首次账号', async t => {
    const env = await environment(t);
    const a = await env.open(one), b = await env.open(two);
    await Promise.all([a.locator('#fp_select_online').click(), b.locator('#fp_select_online').click()]);
    await Promise.all([a.locator('#fp_submit').click(), b.locator('#fp_submit').click()]);
    await Promise.all([a, b].map(p => p.waitForFunction(() => attempts.length === 1)));
    assert.deepEqual(await a.evaluate(() => attempts), [id]);
    assert.deepEqual(await b.evaluate(() => attempts), [other]);
    assert.deepEqual(await a.evaluate(([a, b]) => [localStorage.getItem('fp_inflight:' + a), localStorage.getItem('fp_inflight:' + b)], [one, two]), [id, other]);
    await Promise.all([a, b].map(p => p.evaluate(() => replies[0].resolve({ success: 1 }))));
    assert.deepEqual(await a.evaluate(b => [JSON.parse(localStorage.fp_sent_ids), JSON.parse(localStorage.getItem('fp_sent_ids:' + b))], two), [[id], [other]]);
});

test('Chrome 干净首次打开默认空选且未强制进管理模式，快速 SPA 切离保留草稿与双标签同步', async t => {
    const env = await environment(t);
    const p = await env.open();
    // 干净首次打开默认为 0 选取且未强制进入管理模式
    assert.equal(await p.evaluate(() => document.getElementById('manage_friends').classList.contains('managing')), false);
    assert.equal(await p.evaluate(() => document.querySelectorAll('.friend_block_v2.selected').length), 0);
    assert.equal(await p.evaluate(() => JSON.parse(localStorage.fp_selected_ids || '[]').length), 0);
    assert.equal(await p.locator('#fp_submit').isVisible(), true);
    assert.equal(await p.locator('#fp_reset_round').isVisible(), true);
    assert.equal(await p.locator('#fp_view_failed').isVisible(), true);
    assert.equal(await p.locator('#fp_select_online').isVisible(), true);
    assert.equal(await p.evaluate(() => document.getElementById('fp_drawer_help').open), false);

    // 另一同账号标签打开后，在 p 勾选在线好友（自动激活管理模式），q 通过原生 storage 事件即时同步
    const q = await env.open();
    await p.locator('#fp_select_online').click();
    assert.equal(await p.evaluate(() => document.getElementById('manage_friends').classList.contains('managing')), true);
    await q.waitForFunction(() => document.querySelectorAll('.friend_block_v2.selected').length === 1);
    await q.close();

    // 验证快速 SPA 切离再切回（300ms 去抖内）草稿不丢失
    await p.locator('#fp_textarea').fill('快速切页草稿');
    await p.evaluate(() => {
        const blocked = document.querySelector('.friends_nav a[data-navid="blocked"]');
        document.querySelector('.friends_nav a.active').classList.remove('active');
        blocked.classList.add('active');
        history.pushState({}, '', '/id/fixture/friends/blocked');
    });
    await p.waitForFunction(() => !document.getElementById('fp_poster_gui'));
    await p.evaluate(() => {
        const friends = document.querySelector('.friends_nav a[data-navid="friends"]');
        document.querySelector('.friends_nav a.active').classList.remove('active');
        friends.classList.add('active');
        history.pushState({}, '', '/id/fixture/friends/');
    });
    await p.locator('#fp_poster_gui').waitFor({ timeout: 5000 });
    assert.equal(await p.locator('#fp_textarea').inputValue(), '快速切页草稿');

    // 插入 {name|朋友} + 保存模板 + 发送（验证私人备注不被泄露）
    await p.locator('#fp_textarea').fill('嗨 ');
    await p.locator('#fp_insert_name').click();
    await p.locator('#fp_tpl_name').fill('招呼');
    await p.locator('#fp_tpl_save').click();
    await p.locator('#fp_submit').click();
    await p.waitForFunction(() => attempts.length === 1);
    assert.equal(await p.locator('#fp_progress_wrap').isVisible(), true);
    assert.equal(await p.evaluate(() => window.lastPayloads[0].comment), '嗨 PlayerOne');
    await p.evaluate(() => replies[0].resolve({ success: 1 }));
    await p.waitForFunction(() => document.title.includes('✅已完成'));

    assert.equal(await p.locator(`.friend_block_v2[data-steamid="${id}"]`).getAttribute('data-fp-state'), 'sent');

    await p.locator('#fp_drawer_help > summary').click();
    await p.waitForFunction(() => document.getElementById('fp_drawer_help')?.open === true);
    await p.locator('#fp_reset_round').click();
    await p.waitForFunction(() => JSON.parse(localStorage.fp_sent_ids || '[]').length === 0);
    assert.equal(await p.evaluate(() => JSON.parse(localStorage.fp_selected_ids).length), 1);

    await p.reload();
    await env.ready(p);
    assert.equal(await p.evaluate(() => document.getElementById('fp_drawer_help').open), true);
    assert.equal(await p.locator('#fp_tpl_select').evaluate(s => s.options.length >= 2), true);
});

test('Chrome <html lang="en"> 自动英文渲染、双标签语言同步与英文发送完成流程', async t => {
    const env = await environment(t, false, '', 'en');
    const p = await env.open();
    const q = await env.open();

    assert.equal(await p.locator('#fp_poster_gui').getAttribute('data-lang'), 'en');
    assert.equal(await p.locator('#fp_submit').innerText(), 'Send to Selected Friends');

    // 验证英文模式 UI 无任何中文文本泄漏（排除 语言选择器中的「简体中文」选项）
    const leaked = await p.evaluate(() => {
        const clone = document.getElementById('fp_poster_gui').cloneNode(true);
        clone.querySelector('#fp_lang_select option[value="zh"]')?.remove();
        return /[\u4e00-\u9fff]/.test(clone.textContent || '');
    });
    assert.equal(leaked, false);

    await p.locator('#fp_select_online').click();
    await p.locator('#fp_textarea').fill('Hello ');
    await p.locator('#fp_insert_name').click();
    assert.equal(await p.locator('#fp_textarea').inputValue(), 'Hello {name|friend}');

    await p.locator('#fp_submit').click();
    await p.waitForFunction(() => attempts.length === 1);
    assert.equal(await p.evaluate(() => window.lastPayloads[0].comment), 'Hello PlayerOne');
    await p.evaluate(() => replies[0].resolve({ success: 1 }));
    await p.waitForFunction(() => document.title.includes('✅Done'));
    assert.equal(await p.locator(`.friend_block_v2[data-steamid="${id}"]`).getAttribute('data-fp-badge'), '✓ Sent');

    // 在 q 中切回中文并验证通过原生 storage 事件同步至 p，且 p 草稿、进度条与页面标题同步重译
    await q.locator('#fp_lang_select').selectOption('zh');
    await p.waitForFunction(() => document.getElementById('fp_poster_gui')?.getAttribute('data-lang') === 'zh');
    assert.equal(await p.locator('#fp_textarea').inputValue(), 'Hello {name|friend}');
    assert.equal(await p.locator(`.friend_block_v2[data-steamid="${id}"]`).getAttribute('data-fp-badge'), '✓ 已发');
    assert.equal(await p.locator('#fp_progress_wrap').isVisible(), true);
    assert.match(await p.locator('#fp_progress_text').innerText(), /发送完毕/);
    assert.match(await p.title(), /\[✅已完成 1\/1\]/);
});

test('Chrome v3.2.0：折叠跨刷新记忆、批量上限 10 人、状态筛选、Spintax 预览与暂停续发', async t => {
    const env = await environment(t);
    const p = await env.open();
    const gui = p.locator('#fp_poster_gui');
    const collapsed = () => gui.evaluate(el => el.classList.contains('fp-collapsed'));

    // 折叠 -> 真刷新后仍保持收起（进度条容器仍在面板主体之外）-> 展开
    await p.locator('#fp_toggle_collapse').click();
    assert.equal(await collapsed(), true);
    assert.equal(await p.evaluate(() => JSON.parse(localStorage.fp_ui_prefs).collapsed), true);
    await p.reload();
    await p.locator('#fp_poster_gui').waitFor({ timeout: 12000 });
    assert.equal(await collapsed(), true);
    assert.equal(await p.locator('#fp_panel_body').isVisible(), false);
    await p.locator('#fp_toggle_collapse').click();
    assert.equal(await collapsed(), false);
    await env.ready(p);

    // 注入第三张可见卡片：状态筛选只加 class，不改内联 display
    await p.evaluate(() => {
        const card = document.createElement('div');
        card.className = 'friend_block_v2';
        card.dataset.steamid = '12345000000000003';
        card.innerHTML = '<input type="checkbox"><span class="friend_block_name">PlayerThree</span>';
        document.querySelector('.friends_content').append(card);
    });
    await p.locator('#fp_select_online').click();
    const third = p.locator('.friend_block_v2[data-steamid="12345000000000003"]');
    await p.locator('#fp_filter_bar .fp-filter-btn[data-filter="selected"]').click();
    assert.equal(await third.evaluate(el => el.classList.contains('fp-filter-hidden')), true);
    assert.equal(await third.evaluate(el => el.getAttribute('style')), null);
    assert.equal(await p.locator(`.friend_block_v2[data-steamid="${id}"]`).evaluate(el => el.classList.contains('fp-filter-hidden')), false);
    await p.locator('#fp_filter_bar .fp-filter-btn[data-filter="all"]').click();
    assert.equal(await p.evaluate(() => document.querySelectorAll('.friend_block_v2.fp-filter-hidden').length), 0);

    // Spintax + {name|friend} 预览：只显示公开昵称，再次点击收起
    await p.locator('#fp_textarea').fill('{Hi|Hello} {name|friend}');
    await p.locator('#fp_preview_btn').click();
    const preview = p.locator('#fp_preview_box');
    assert.equal(await preview.isVisible(), true);
    const previewText = await preview.innerText();
    assert.match(previewText, /(?:Hi|Hello) PlayerOne/);
    assert.equal(previewText.includes('备注一'), false);
    await p.locator('#fp_preview_btn').click();
    assert.equal(await preview.isVisible(), false);

    // 批量上限 10 人：14 位全选后只派发前 10 位，余 4 位留在选取中
    await p.evaluate(() => {
        const list = document.querySelector('.friends_content');
        for (let i = 0; i < 11; i++) {
            const card = document.createElement('div');
            card.className = 'friend_block_v2';
            card.dataset.steamid = '12345000000001' + String(i).padStart(3, '0');
            card.innerHTML = '<input type="checkbox"><span class="friend_block_name">Extra' + i + '</span>';
            list.append(card);
        }
    });
    await p.locator('#fp_select_all').click();
    await p.locator('#fp_batch_limit').selectOption('10');
    assert.equal(await p.evaluate(() => JSON.parse(localStorage.fp_ui_prefs).batchLimit), 10);
    await p.locator('#fp_delay').fill('2');
    await p.locator('#fp_submit').click();
    await p.waitForFunction(() => attempts.length === 1);
    assert.match(await p.evaluate(() => dialogs.at(-1)), /单次上限 10 人/);
    assert.equal(await p.evaluate(() => JSON.parse(localStorage.fp_selected_ids).length), 14);

    // 在途暂停 -> 回执落地后停止派发 -> 继续后立即恢复
    await p.evaluate(() => replies[0].resolve({ success: 1 }));
    await p.waitForFunction(() => attempts.length === 2, null, { timeout: 15000 });
    await p.locator('#fp_pause').click();
    assert.equal((await p.locator('#fp_pause').innerText()).trim(), '继续');
    await p.evaluate(() => replies[1].resolve({ success: 1 }));
    await p.waitForTimeout(3000);
    assert.equal(await p.evaluate(() => attempts.length), 2);
    assert.match(await p.locator('#fp_progress_text').innerText(), /已暂停/);
    await p.locator('#fp_pause').click();
    await p.waitForFunction(() => attempts.length === 3, null, { timeout: 15000 });
    await p.locator('#fp_delay').fill('1');

    for (let i = 2; i < 10; i++) {
        await p.waitForFunction(n => window.replies.length > n, i, { timeout: 15000 });
        await p.evaluate(n => replies[n].resolve({ success: 1 }), i);
    }
    await p.waitForFunction(() => document.title.includes('✅已完成 10/10'), null, { timeout: 20000 });
    assert.match(await p.locator('#fp_progress_text').innerText(), /发送完毕/);
    assert.equal(await p.evaluate(() => JSON.parse(localStorage.fp_sent_ids).length), 10);
    assert.equal(await p.evaluate(() => JSON.parse(localStorage.fp_selected_ids).length), 14);

    // 第二批：剩余 4 人继续发送至完成
    await p.locator('#fp_submit').click();
    await p.waitForFunction(() => attempts.length === 11, null, { timeout: 15000 });
    for (let i = 10; i < 14; i++) {
        await p.waitForFunction(n => window.replies.length > n, i, { timeout: 15000 });
        await p.evaluate(n => replies[n].resolve({ success: 1 }), i);
    }
    await p.waitForFunction(() => JSON.parse(localStorage.fp_sent_ids).length === 14, null, { timeout: 20000 });
    assert.match(await p.locator('#fp_progress_text').innerText(), /发送完毕/);
});

test('Chrome v3.3.0：发前读板 1d 跳过本人近期留言只发另一位，一键核验确认待核实记录', async t => {
    const env = await environment(t);
    const p = await env.open();
    const pending = '12345000000000009';
    const boardComment = (author, ts, text) => '<div class="commentthread_comment">' +
        `<a class="commentthread_author_link" href="https://steamcommunity.com/profiles/${author}/">Renamed</a>` +
        `<span class="commentthread_comment_timestamp" data-timestamp="${ts}">t</span>` +
        `<div class="commentthread_comment_text">${text}</div></div>`;
    const recent = Math.floor(Date.now() / 1000) - 600;
    const ownBoard = boardComment(one, recent, 'offline message');
    const pendingBoard = boardComment(one, recent, 'offline message');

    // 模拟本地派发后刷新，待核实记录与本次凭据均保留。
    await p.evaluate(([id, reason, attempt]) => {
        localStorage.setItem('fp_failed_ids', JSON.stringify([[id, reason]]));
        localStorage.setItem('fp_receipt:' + window.g_steamID + ':' + id, JSON.stringify(attempt));
    }, [pending, '网络异常: timeout (可能已发送)', receipt('offline message', recent)]);
    await p.reload();
    await env.ready(p);

    // 把 GET /comment/Profile/render/ 与 POST 分开：GET 只记录，POST 交回原桩
    await p.evaluate(() => {
        window.boardGets = [];
        window.boardReplies = [];
        const post = window.$J.ajax;
        window.$J.ajax = function (opt) {
            if (opt && opt.type === 'GET') {
                const d = window.$J.Deferred();
                window.boardGets.push(new URL(opt.url).pathname);
                window.boardReplies.push(d);
                return d.promise();
            }
            return post.apply(this, arguments);
        };
    });

    await p.locator('#fp_delay').fill('1');
    await p.locator('#fp_board_check').selectOption('1d');
    assert.equal(await p.evaluate(() => JSON.parse(localStorage.fp_ui_prefs).boardCheck), '1d');
    await p.locator('#fp_select_all').click();
    assert.equal(await p.evaluate(() => JSON.parse(localStorage.fp_selected_ids).length), 2);

    // 第一位好友的留言板已有本人 1d 内留言 → 跳过，不写 fp_inflight、不发 POST
    await p.locator('#fp_submit').click();
    await p.waitForFunction(() => window.boardGets.length === 1, null, { timeout: 15000 });
    assert.deepEqual(await p.evaluate(() => window.boardGets), ['/comment/Profile/render/' + id + '/-1/']);
    await p.evaluate(html => boardReplies[0].resolve({ success: 1, comments_html: html, total_count: 6 }), ownBoard);
    await p.waitForFunction(() => JSON.parse(localStorage.fp_sent_ids).length === 1, null, { timeout: 15000 });
    assert.deepEqual(await p.evaluate(() => JSON.parse(localStorage.fp_sent_ids)), [id]);
    assert.equal(await p.evaluate(a => localStorage.getItem('fp_inflight:' + a), one), null);
    assert.match(await p.locator('#fp_status').innerText(), /留言板已有相同或近期留言（查最新6条：24h内已留跳过）/);

    // 第二位好友的留言板为空 → 正常 POST
    await p.waitForFunction(() => window.boardGets.length === 2, null, { timeout: 15000 });
    assert.equal(await p.evaluate(() => window.boardGets[1]), '/comment/Profile/render/' + other + '/-1/');
    await p.evaluate(() => boardReplies[1].resolve({ success: 1, comments_html: '', total_count: 0 }));
    await p.waitForFunction(() => window.attempts.length === 1, null, { timeout: 15000 });
    assert.deepEqual(await p.evaluate(() => window.attempts), [other]);
    await p.evaluate(() => replies[0].resolve({ success: 1 }));
    await p.waitForFunction(() => JSON.parse(localStorage.fp_sent_ids).length === 2, null, { timeout: 15000 });
    assert.deepEqual(await p.evaluate(() => JSON.parse(localStorage.fp_sent_ids).sort()), [id, other].sort());

    // 同一作者、同一收件人、实际派发时间及正文均匹配。
    await p.locator('#fp_view_failed').click();
    const verify = p.locator('.fp-verify-uncertain');
    await verify.waitFor({ timeout: 15000 });
    assert.equal((await verify.innerText()).trim(), '🔍 一键核验待核实 1 条');
    await verify.click();
    await p.waitForFunction(() => window.boardGets.length === 3, null, { timeout: 15000 });
    assert.equal(await p.evaluate(() => window.boardGets[2]), '/comment/Profile/render/' + pending + '/-1/');
    assert.deepEqual(await p.evaluate(() => window.attempts), [other], '核验绝不发 POST');
    await p.evaluate(html => boardReplies[2].resolve({ success: 1, comments_html: html, total_count: 6 }), pendingBoard);
    await p.waitForFunction(() => JSON.parse(localStorage.fp_failed_ids).length === 0, null, { timeout: 15000 });
    assert.equal(await p.evaluate(id => JSON.parse(localStorage.fp_sent_ids).includes(id), pending), true);
    await p.waitForFunction(() => document.querySelector('.fp-row-resolved')?.textContent === '✓ 已确认送达', null, { timeout: 15000 });
    assert.match(await p.locator('#fp_status').innerText(), /留言板已确认留言，标记为已完成/);
    assert.equal(await p.locator('#fp_board_check').inputValue(), '1d');
});

test('Chrome v3.4.0：好友资料与标签模板跨刷新保留，空草稿混发且私密备注不进入留言', async t => {
    const env = await environment(t, false, '', 'en');
    const p = await env.open();
    const cardA = p.locator(`.friend_block_v2[data-steamid="${id}"]`);
    const cardB = p.locator(`.friend_block_v2[data-steamid="${other}"]`);
    const modal = p.locator('#fp_profile_modal');
    const privateNote = 'PRIVATE_CHROME_DO_NOT_SEND';
    const alias = 'Captain';
    const tag = 'Crew';
    const custom = 'Personal greeting for {alias}';
    const template = 'Thanks, {alias|friend}!';
    const templateName = 'Crew greeting';
    const selected = card => card.evaluate(el => el.classList.contains('selected'));
    // 第二张 fixture 卡片默认隐藏，此场景需要在真实布局中操作两位好友。
    const showSecondCard = () => cardB.evaluate(el => el.style.removeProperty('display'));
    await showSecondCard();

    await cardA.locator('.fp-card-edit-btn').click();
    assert.equal(await selected(cardA), false);
    assert.equal(await modal.getAttribute('data-fp-id'), id);
    await modal.locator('#fp_pm_note').fill(privateNote);
    await modal.locator('#fp_pm_alias').fill(alias);
    await modal.locator('#fp_pm_tags').fill(tag);
    await modal.locator('#fp_pm_custom_msg').fill(custom);
    assert.equal(await modal.locator('.fp-outgoing-preview').textContent(), 'Personal greeting for Captain');
    await modal.locator('#fp_pm_save').click();
    await modal.waitFor({ state: 'detached' });
    await cardA.locator('.fp-meta-note').click();
    assert.equal(await selected(cardA), false);
    assert.equal(await p.locator('#manage_friends').evaluate(el => el.classList.contains('managing')), false);

    await cardB.locator('.fp-card-edit-btn').click();
    assert.equal(await selected(cardB), false);
    await modal.locator('#fp_pm_tags').fill(tag);
    await modal.locator('#fp_pm_save').click();
    await modal.waitFor({ state: 'detached' });

    const draft = p.locator('#fp_textarea');
    await draft.fill(template);
    await p.locator('#fp_tpl_name').fill(templateName);
    await p.locator('#fp_tpl_save').click();
    const advanced = p.locator('#fp_drawer_advanced');
    await advanced.locator('summary').click();
    await advanced.locator('#fp_rule_tag').selectOption(tag);
    await advanced.locator('#fp_rule_tpl').selectOption(templateName);
    await advanced.locator('#fp_rule_bind').click();
    await advanced.locator('.fp-rule-pill').waitFor();
    assert.match(await advanced.locator('.fp-rule-pill').textContent(), /Crew → Crew greeting/);

    const tagFilter = p.locator('#fp_tag_filter');
    const search = p.locator('#fp_search_input');
    await tagFilter.selectOption('__custom_msg__');
    await cardB.waitFor({ state: 'hidden' });
    assert.equal(await cardA.isVisible(), true);
    await tagFilter.selectOption(tag);
    await cardB.waitFor({ state: 'visible' });
    await search.fill(privateNote);
    await cardB.waitFor({ state: 'hidden' });
    assert.equal(await cardA.isVisible(), true);
    assert.equal(await selected(cardA), false);
    assert.equal(await selected(cardB), false);
    await search.fill('');
    await cardB.waitFor({ state: 'visible' });

    await draft.fill('');
    await p.locator('#fp_delay').fill('1');
    await p.locator('#fp_select_all').click();
    assert.equal(await selected(cardA), true);
    assert.equal(await selected(cardB), true);
    assert.equal(await draft.inputValue(), '');
    await p.locator('#fp_submit').click();
    for (const index of [0, 1]) {
        await p.waitForFunction(n => window.replies.length > n, index);
        await p.evaluate(n => replies[n].resolve({ success: 1 }), index);
    }
    await p.waitForFunction(() => document.title.includes('✅Done 2/2'));
    const sent = await p.evaluate(() => attempts.map((recipient, index) => [recipient, lastPayloads[index].comment]));
    assert.deepEqual(sent, [[id, 'Personal greeting for Captain'], [other, 'Thanks, HiddenFriend!']]);
    assert.equal(JSON.stringify(sent).includes(privateNote), false);
    assert.match(await p.evaluate(() => dialogs.at(-1)), /Message sources: 1 custom, 1 tag template, 0 global/);

    await p.reload();
    await p.locator('#fp_poster_gui').waitFor();
    await showSecondCard();
    assert.equal(await draft.inputValue(), '');
    assert.deepEqual(await p.evaluate(() => JSON.parse(localStorage.fp_sent_ids)), [id, other]);
    assert.match(await advanced.locator('.fp-rule-pill').textContent(), /Crew → Crew greeting/);
    assert.equal(await advanced.locator('#fp_rule_tpl option').filter({ hasText: templateName }).count(), 1);
    assert.equal(await cardA.locator('.fp-meta-note').getAttribute('title'), privateNote);
    await cardA.locator('.fp-card-edit-btn').click();
    assert.equal(await modal.locator('#fp_pm_note').inputValue(), privateNote);
    assert.equal(await modal.locator('#fp_pm_alias').inputValue(), alias);
    assert.equal(await modal.locator('#fp_pm_tags').inputValue(), tag);
    assert.equal(await modal.locator('#fp_pm_custom_msg').inputValue(), custom);
    await modal.locator('#fp_pm_cancel').click();
    await cardB.locator('.fp-card-edit-btn').click();
    assert.equal(await modal.locator('#fp_pm_tags').inputValue(), tag);
    assert.equal(await modal.locator('.fp-outgoing-preview').textContent(), 'Thanks, HiddenFriend!');
});

test('Chrome 双页：甲读板时乙取消并排除，甲不写入在途记录或 POST，勾选同步清空', async t => {
    const { open } = await environment(t);
    const a = await open();
    await a.locator('#fp_select_online').click();
    const b = await open();
    await b.waitForSelector('.friend_block_v2.selected');
    await a.evaluate(() => {
        window.writes = [];
        const original = Storage.prototype.setItem;
        Storage.prototype.setItem = function (k, v) {
            if (/^fp_(inflight|receipt):/.test(k)) writes.push(k);
            return original.call(this, k, v);
        };
    });
    await a.locator('#fp_board_check').selectOption('same');
    await a.locator('#fp_submit').click();
    await a.waitForFunction(() => replies.length === 1);
    assert.equal(await a.evaluate(() => lastPayloads[0].count), 6);
    await b.evaluate(() => {
        document.querySelector('#fp_unselect_visible').click();
        document.querySelector('#fp_save_exclude').click();
    });
    await a.waitForFunction(target => localStorage.fp_selected_ids === '[]' &&
        JSON.parse(localStorage.fp_excluded_ids || '[]').includes(target), id);
    await a.evaluate(() => { replies[0].resolve({ success: 1, comments_html: '', total_count: 0 }); });
    assert.deepEqual(await a.evaluate(() => [writes, replies.length, document.querySelector('#fp_submit').disabled]),
        [[], 1, false]);
    assert.equal(await a.locator('.friend_block_v2.selected').count(), 0);
    assert.equal(await a.evaluate(() => localStorage.fp_selected_ids), '[]');
});

test('Chrome Web Locks：拒评写入失败后无需关页即可在另一页发送，正常 POST 期间仍持锁', async t => {
    const { open } = await environment(t);
    const a = await open();
    await a.locator('#fp_select_online').click();
    const b = await open();
    await a.locator('#fp_board_check').selectOption('same');
    await a.locator('#fp_submit').click();
    await a.waitForFunction(() => replies.length === 1);
    await a.evaluate(() => {
        const original = Storage.prototype.setItem;
        Storage.prototype.setItem = function (key, value) {
            if (key === 'fp_failed_ids') throw new DOMException('Quota', 'QuotaExceededError');
            return original.call(this, key, value);
        };
        try {
            replies[0].reject({ status: 403, responseJSON: { error: '此帐户的设置不允许添加留言' } }, 'error');
        } finally {
            Storage.prototype.setItem = original;
        }
    });
    assert.equal(await a.locator('#fp_submit').isDisabled(), false);
    await b.waitForFunction(async () => !(await navigator.locks.query()).held.some(x => x.name.startsWith('fp:posting:')));
    await b.locator('#fp_board_check').selectOption('same');
    await b.locator('#fp_submit').click();
    await b.waitForFunction(() => replies.length === 1);
    await b.evaluate(() => { replies[0].resolve({ success: 1, comments_html: '', total_count: 0 }); });
    assert.equal(await b.evaluate(() => lastPayloads[1].comment), 'offline message');
    assert.equal(await b.evaluate(async () =>
        (await navigator.locks.query()).held.some(x => x.name === 'fp:posting:' + g_steamID)), true);
    await b.evaluate(() => { replies[1].resolve({ success: 1 }); });
    await a.waitForFunction(async () => !(await navigator.locks.query()).held.some(x => x.name.startsWith('fp:posting:')));
});
