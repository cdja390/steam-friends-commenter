'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
    fixture, script, A, B, C, D, E, F, G, H,
    unknown, rate, denied, listPath, syntheticAccount
} = require('./fixture.cjs');

const accountB = '12345999999999992';
const pending = 'fp_inflight:' + syntheticAccount;

function card(f, id) {
    const el = f.doc.createElement('div');
    el.className = 'friend_block_v2';
    if (id) el.dataset.steamid = id;
    el.innerHTML = '<input type="checkbox">';
    return el;
}

function importText(f, contents) {
    const input = f.find('#fp_import_failed_file');
    Object.defineProperty(input, 'files', { configurable: true, value: [{ name: 'synthetic.json' }] });
    f.w.FileReader = class { readAsText() { this.result = contents; this.onload(); } };
    f.$(input).trigger('change');
}

test('元数据、独立开源署名、键名、UTF-8 与单文件入口', () => {
    const legacyKeys = [
        'fp_delay_sec', 'fp_excluded_ids', 'fp_failed_ids', 'fp_known_ids',
        'fp_manual_sel', 'fp_new_friend_ids', 'fp_scheme_current', 'fp_schemes', 'fp_selected_ids', 'fp_sent_ids'
    ];
    const keys = text => [...text.matchAll(/const \w+_KEY = '(fp_[^']+)'/g)].map(match => match[1]).sort();
    assert.deepEqual(keys(script), legacyKeys);
    assert.ok(script.includes('// @name         Steam 好友批量留言助手'));
    assert.ok(script.includes('// @namespace    https://github.com/cdja390/steam-friends-commenter'));
    assert.ok(script.includes('// @author       QALAN'));
    const { version } = require('../package.json');
    assert.ok(script.includes('// @version      ' + version));
    assert.ok(script.includes('// @license      MIT'));
    assert.ok(script.includes('// @match        https://steamcommunity.com/id/*/friends*'));
    assert.ok(script.includes('// @match        https://steamcommunity.com/profiles/*/friends*'));
    assert.ok(script.includes('>v' + version + '</span>'));
    assert.ok(script.includes("'steam-friends-poster-failed'"));
    assert.equal(script.includes('\r') || script.charCodeAt(0) === 0xFEFF, false);
    assert.equal((script.match(/^\(function \(\) \{$/gm) || []).length, 1);
    assert.ok(script.endsWith('})();\n'));
});

test('普通发送共用人数、确认与入队，慢回执、当前间隔和新会话值', async t => {
    const f = await fixture(t, { cards: [A, B, C, D, E, F, G], selected: [A, B, C, D, E, F, G], sent: [C, G, H],
        failed: [[B, rate], [C, unknown], [D, denied], [F, '其他服务器拒绝']], excluded: [E] });
    assert.match(f.txt('#fp_delay_hint'), /当前待发 2 人，间隔合计 4 秒/);
    f.click('#fp_submit');
    assert.match(f.confirms.at(-1), /准备发送 2 人.*间隔合计 4 秒/);
    assert.deepEqual(f.requests.map(r => r.id), [A]);
    await f.advance(8000);
    assert.equal(f.requests.length, 1);
    f.w.g_sessionID = 'fixture-rotated';
    f.$('#fp_delay').val('2').trigger('input');
    f.requests[0].ok();
    await f.advance(1999);
    assert.equal(f.requests.length, 1);
    await f.advance(1);
    assert.equal(f.requests[1].id, B);
    assert.equal(f.requests[1].session, 'fixture-rotated');
    f.requests[1].ok();
    assert.equal(f.stats().maxInFlight, 1);
    assert.match(f.txt('#fp_status'), /成功 2/);
    assert.match(f.txt('#fp_delay_hint'), /当前待发 0 人/);
});

test('三个入口均拦截排除名单，已跳过或已成功的旧链接失效', async t => {
    const f = await fixture(t, { selected: [A], failed: [[A, rate], [B, '其他拒绝'], [C, '其他拒绝']], excluded: [A] });
    f.click('#fp_submit');
    f.click('#fp_view_failed');
    f.click(`.fp-retry-one[data-id="${A}"]`);
    f.click('.fp-retry-all-failed');
    assert.equal(f.requests.length, 0);
    f.click(`.fp-skip-one[data-id="${B}"]`);
    f.click(`.fp-retry-one[data-id="${B}"]`);
    assert.equal(f.requests.length, 0);
    f.click(`.fp-retry-one[data-id="${C}"]`);
    assert.equal(f.requests[0].id, C);
    f.requests[0].ok();
    f.click(`.fp-retry-one[data-id="${C}"]`);
    f.click(`.fp-skip-one[data-id="${C}"]`);
    assert.deepEqual(f.requests.map(r => r.id), [C]);
    assert.deepEqual(f.read('fp_sent_ids'), [B, C]);
});

test('方案 C：不同列表的勾选各自有效，明确人数、重复提示、取消和恢复默认', async t => {
    const f = await fixture(t, { selected: [D], sent: [A], failed: [[A, unknown], [B, rate], [C, unknown], [E, '其他拒绝']] });
    f.click('#fp_view_failed');
    f.click('#fp_view_failed');
    const groups = [...f.doc.querySelectorAll('.fp-retry-controls')];
    assert.equal(groups.length, 2);
    const checkbox = groups[0].querySelector('input');
    assert.equal(checkbox.checked, false);
    assert.match(groups[0].textContent, /包含可能已发送的 2 人/);
    checkbox.checked = true;
    f.click(groups[1].querySelector('a'));
    assert.match(f.confirms.at(-1), /准备重试 1 人/);
    assert.equal(f.requests[0].id, B);
    f.requests[0].ok();
    f.approve(false);
    f.click(groups[0].querySelector('a'));
    assert.match(f.confirms.at(-1), /包含可能已发送的 2 人.*重复留言/);
    assert.equal(f.requests.length, 1);
    assert.equal(checkbox.checked, false);
    f.approve(true);
    checkbox.checked = true;
    f.click(groups[0].querySelector('a'));
    assert.equal(f.requests[1].id, A);
    f.requests[1].ok();
    await f.advance(4000);
    assert.equal(f.requests[2].id, C);
    f.requests[2].ok();
    assert.deepEqual([...f.failMap().keys()], [E]);
});

test('旧版双写：显式补发再遇限频会记录最新回执，并保留先前可能已发送的警示', async t => {
    const f = await fixture(t, { selected: [A], sent: [A], failed: [[A, unknown]] });
    f.click('#fp_submit');
    f.click('#fp_view_failed');
    f.click('.fp-retry-all-failed');
    assert.equal(f.requests.length, 0);
    f.click('.fp-retry-one');
    assert.match(f.confirms.at(-1), /包含可能已发送的 1 人.*重复留言/);
    f.requests[0].fail(429, null);
    assert.deepEqual(f.read('fp_sent_ids'), [A]);
    assert.match(f.failMap().get(A), /过于频繁.*先前请求可能已发送/);
    f.click('#fp_submit');
    f.click('.fp-retry-all-failed');
    assert.equal(f.requests.length, 1);
    f.click('.fp-retry-one');
    assert.deepEqual(f.requests.map(r => r.id), [A, A]);
    f.requests[1].ok();
});

for (const kind of ['发送', '单条重试', '批量重试']) {
    test(`${kind}断线只写失败记录，更新为最新未知原因和计数`, async t => {
        const f = await fixture(t, { selected: [A], failed: kind === '发送' ? [] : [[A, rate]] });
        if (kind === '发送') f.click('#fp_submit');
        else { f.click('#fp_view_failed'); f.click(kind === '单条重试' ? '.fp-retry-one' : '.fp-retry-all-failed'); }
        const code = kind === '批量重试' ? 503 : 0;
        f.requests[0].fail(code, null, code ? 'error' : 'timeout');
        assert.deepEqual(f.read('fp_sent_ids'), []);
        assert.match(f.failMap().get(A), /可能已发送/);
        assert.ok(f.failMap().get(A).includes(`HTTP ${code}`));
        assert.match(f.txt('#fp_status'), /被拒绝 0 · 回执待核实 1/);
        f.click('#fp_submit');
        f.click('#fp_view_failed');
        f.click('.fp-retry-all-failed');
        assert.equal(f.requests.length, 1);
    });
}

test('请求在途时中止等待回执，续发按方案 C 跳过不确定项', async t => {
    const f = await fixture(t);
    f.click('#fp_submit');
    f.click('#fp_abort');
    assert.equal(f.find('#fp_submit').disabled, true);
    f.requests[0].fail(0, null, 'timeout');
    await f.advance(8000);
    assert.equal(f.requests.length, 1);
    assert.equal(f.find('#fp_submit').disabled, false);
    assert.match(f.txt('#fp_status'), /已中止.*未派发 1/);
    f.click('#fp_submit');
    assert.match(f.confirms.at(-1), /准备发送 1 人/);
    assert.equal(f.requests[1].id, B);
    f.requests[1].ok();
});

test('等待间隔时中止可立即解锁，旧定时器不会发送', async t => {
    const f = await fixture(t);
    f.click('#fp_submit');
    f.requests[0].ok();
    f.click('#fp_abort');
    await f.advance(6000);
    assert.equal(f.requests.length, 1);
    assert.equal(f.find('#fp_submit').disabled, false);
});

for (const [name, code, body] of [
    ['HTTP 429', 429, { error: 'Too many requests' }],
    ['成功 HTTP 回执中的业务限频', 200, { success: false, error: 'posting too frequently' }],
    ['HTTP 401', 401, null],
    ['原因不明的 HTTP 403', 403, { error: 'Forbidden' }]
]) {
    test(`${name} 暂停余项并保留可恢复状态`, async t => {
        const f = await fixture(t);
        f.click('#fp_submit');
        if (code === 200) f.requests[0].ok(body);
        else f.requests[0].fail(code, body);
        await f.advance(8000);
        assert.equal(f.requests.length, 1);
        assert.match(f.txt('#fp_status'), /已暂停.*未派发 1/);
        assert.deepEqual(f.read('fp_sent_ids'), []);
        assert.deepEqual(f.read('fp_selected_ids'), [A, B]);
        if (code === 429 || code === 200) assert.match(f.failMap().get(A), /过于频繁|too frequently/);
        else if (code === 403) assert.match(f.failMap().get(A), /可能已发送.*HTTP 403/);
        else assert.equal(f.failMap().has(A), false);
        f.click('#fp_submit');
        assert.match(f.confirms.at(-1), code === 403 ? /准备发送 1 人/ : /准备发送 2 人/);
        assert.equal(f.requests[1].id, code === 403 ? B : A);
        f.requests[1].ok();
        f.click('#fp_abort');
    });
}

test('403 单人拒评（JSON/文本）会跳过并继续，其他服务器拒绝不自动重试', async t => {
    const f = await fixture(t, { cards: [A, B, C], selected: [A, B, C] });
    f.click('#fp_submit');
    f.requests[0].fail(403, { error: denied });
    await f.advance(4000);
    f.requests[1].fail(403, null, 'error', 'Forbidden', JSON.stringify({ error: 'You are not allowed to post comments on this profile.' }));
    await f.advance(4000);
    f.requests[2].ok({ success: 0, error: '其他拒绝' });
    assert.match(f.failMap().get(A), /不允许添加留言/);
    assert.match(f.failMap().get(B), /not allowed/);
    f.click('#fp_view_failed');
    assert.match(f.txt('.fp-not-allowed-block'), /2 人/);
    assert.equal(f.find('.fp-not-allowed-wrap').style.display, 'none');
    f.click('#fp_submit');
    f.click('.fp-retry-all-failed');
    assert.equal(f.requests.length, 3);
});

for (const mode of ['账号变化', '会话丢失', '无账号标识且令牌变化']) {
    test(`${mode} 时在派发下一条之前暂停`, async t => {
        const f = await fixture(t, { noAccount: mode.startsWith('无') });
        if (mode.startsWith('无')) {
            assert.match(f.txt('#fp_account_notice'), /等待登录账号信息/);
            assert.equal(f.find('#fp_submit'), null);
            assert.equal(f.requests.length, 0);
            return;
        }
        f.click('#fp_submit');
        f.requests[0].ok();
        if (mode === '账号变化') f.w.g_steamID = '12345999999999998';
        else f.w.g_sessionID = mode === '会话丢失' ? '' : 'fixture-new';
        await f.advance(4000);
        assert.equal(f.requests.length, 1);
        assert.match(f.txt('#fp_status'), /登录账号或会话已变化.*未派发 1/);
        assert.equal(f.txt('#fp_status').includes('fixture-session'), false);
    });
}

test('实际派发前复核排除、已完成与最新失败状态，确认后名单只能缩小', async t => {
    const f = await fixture(t, { selected: [A, B, C, D, E], cards: [A, B, C, D, E] });
    f.click('#fp_submit');
    f.requests[0].ok();
    f.put('fp_excluded_ids', [B]);
    f.put('fp_sent_ids', [A, C]);
    f.put('fp_failed_ids', [[D, unknown], [E, denied]]);
    await f.advance(4000);
    assert.deepEqual(f.requests.map(r => r.id), [A]);
    assert.match(f.txt('#fp_status'), /资格变化跳过 4/);
});

test('发送期间所有改状态操作共用互斥，查看、导出、中止仍可用', async t => {
    const f = await fixture(t, { selected: [A], failed: [[B, rate], [C, denied]], excluded: [D], schemes: { empty: [] } });
    f.click('#fp_view_failed');
    f.click(`.fp-retry-one[data-id="${B}"]`);
    assert.equal(f.requests[0].id, B);
    const keys = ['fp_selected_ids', 'fp_sent_ids', 'fp_failed_ids', 'fp_excluded_ids', 'fp_schemes'];
    const prior = keys.map(f.read);
    for (const id of ['fp_submit', 'fp_import_failed', 'fp_purge_not_allowed', 'fp_select_all', 'fp_save_sel', 'fp_clear_sel', 'fp_scheme_save', 'fp_scheme_load', 'fp_scheme_exclude', 'fp_save_exclude', 'fp_scheme_del']) {
        assert.equal(f.find('#' + id).disabled, true, id);
        f.click('#' + id);
    }
    for (const css of ['.fp-retry-one', '.fp-retry-all-failed', '.fp-skip-one', '.fp-skip-all-failed', '.fp-purge-not-allowed', '.fp-purge-not-allowed-one', '.fp-import-failed', '#fp_restore_sel']) f.click(css);
    f.chooseScheme('empty');
    f.w.ExecFriendAction('remove');
    f.click(f.card(A));
    await f.advance(5);
    assert.deepEqual(keys.map(f.read), prior);
    assert.equal(f.stats().friendActionCalls, 0);
    assert.equal(f.stats().cardClicks, 0);
    assert.equal(f.requests.length, 1);
    f.click('#fp_view_failed');
    assert.ok(f.doc.querySelectorAll('.fp-retry-all-failed').length >= 2);
    f.click('#fp_export_failed');
    assert.equal(f.downloads.length, 1);
    const data = await new Promise((ok, fail) => {
        const reader = new f.w.FileReader();
        reader.onload = () => ok(JSON.parse(reader.result));
        reader.onerror = fail;
        reader.readAsText(f.downloads[0]);
    });
    assert.deepEqual(Object.keys(data).sort(), ['account', 'count', 'entries', 'exportedAt', 'kind', 'version']);
    assert.equal(data.account, syntheticAccount);
    assert.equal(data.kind, 'steam-friends-poster-failed');
    assert.equal(data.version, 1);
    assert.equal(data.count, 2);
    assert.deepEqual(data.entries.map(({id, reason}) => [id, reason]), [[B, rate], [C, denied]]);
    f.click('#fp_abort');
    f.requests[0].ok();
    assert.equal(f.find('#fp_submit').disabled, false);
});

test('导入已开始读取期间进入发送，回调不能覆盖在途结果，完成后可导入旧格式', async t => {
    const f = await fixture(t, { selected: [A] });
    let reader;
    f.w.FileReader = class {
        constructor() { reader = this; }
        readAsText() {}
    };
    const input = f.find('#fp_import_failed_file');
    Object.defineProperty(input, 'files', { value: [{ name: 'offline.json' }] });
    const contents = JSON.stringify({ kind: 'steam-friends-poster-failed', version: 1, entries: [{ id: B, reason: rate }] });
    f.$(input).trigger('change');
    f.click('#fp_submit');
    reader.result = contents;
    reader.onload();
    assert.equal(f.failMap().size, 0);
    f.requests[0].ok();
    f.$(input).trigger('change');
    reader.result = contents;
    reader.onload();
    assert.equal(f.failMap().get(B), rate);
    f.click('#fp_view_failed');
    f.click('.fp-retry-all-failed');
    assert.equal(f.requests[1].id, B);
    f.requests[1].ok();
});

for (const [route, nav, expected] of [
    ['/id/offline-fixture/friends/blocked', 'friends', false],
    ['/id/offline-fixture/friends/pending', 'friends', false],
    ['/id/offline-fixture/other', 'friends', false],
    [listPath, 'blocked', false],
    ['/id/offline-fixture/', 'friends', true],
    ['/profiles/76561198000000001/friends/', 'friends', true]
]) {
    test(`路由 ${route} 与激活标签 ${nav} 决定是否初始化`, async t => {
        const f = await fixture(t, { route, nav, known: [], selected: [A] });
        assert.equal(Boolean(f.find('#fp_poster_gui')), expected);
        if (!expected) {
            assert.deepEqual(f.read('fp_selected_ids'), [A]);
            assert.deepEqual(f.read('fp_known_ids'), []);
            assert.equal(f.stats().manageCalls, 0);
        }
    });
}

test('管理容器迟于全部就绪轮询才挂载，能恢复面板且等容器就绪才写存储', async t => {
    const f = await fixture(t, { noHost: true, cards: [A], selected: [A], known: [], beforeBoot: w => { w.g_rgCounts = { cFriends: 1 }; } });
    await f.advance(16000);
    assert.equal(f.find('#fp_poster_gui'), null);
    assert.deepEqual(f.read('fp_known_ids'), []);
    f.mount();
    await f.advance(1000);
    assert.ok(f.find('#fp_poster_gui'));
    assert.equal(f.card(A).querySelector('input').checked, true);
    assert.deepEqual(f.read('fp_known_ids'), [A]);
    assert.equal(f.stats().cardClicks, 0);
});

test('空列表全选等待与耗尽均保留工作选取，加载到好友后按排除名单全选', async t => {
    const f = await fixture(t, { cards: [], selected: [A, B], excluded: [B] });
    f.click('#fp_select_all');
    assert.deepEqual(f.read('fp_selected_ids'), [A, B]);
    await f.advance(20000);
    assert.deepEqual(f.read('fp_selected_ids'), [A, B]);
    assert.match(f.txt('#fp_status'), /好友列表仍为空/);
    f.find('#manage_friends').replaceWith(f.mount([A, B]));
    await f.advance(1200);
    f.click('#fp_select_all');
    assert.deepEqual(f.read('fp_selected_ids'), [A]);
    assert.equal(f.card(B).querySelector('input').checked, false);
});

for (const mode of ['载入空方案', '清空选取', '切离好友页']) {
    test(`${mode} 立即取消旧恢复回调`, async t => {
        const f = await fixture(t, { cards: [A], selected: [A, B], schemes: { empty: { ids: [], updatedAt: 1 } } });
        assert.equal(f.card(A).classList.contains('selected'), true);
        if (mode === '载入空方案') f.chooseScheme('empty');
        else if (mode === '清空选取') f.click('#fp_clear_sel');
        else {
            f.w.history.pushState({}, '', listPath + 'blocked');
            f.card(A).classList.remove('selected');
            f.card(A).querySelector('input').checked = false;
        }
        await f.advance(16000);
        assert.equal(f.card(A).classList.contains('selected'), false);
        assert.equal(f.card(A).querySelector('input').checked, false);
        assert.equal(f.stats().cardClicks, 0);
        if (mode === '切离好友页') {
            assert.equal(f.find('#fp_poster_gui'), null);
            assert.deepEqual(f.read('fp_selected_ids'), [A, B]);
        } else {
            assert.deepEqual(f.read('fp_selected_ids'), []);
            f.w.ExecFriendAction('remove');
            assert.match(f.confirms.at(-1), /0 位好友/);
        }
    });
}

test('保存空方案保留工作选取，载入后清空，切换方案随即刷新待发人数', async t => {
    const f = await fixture(t, { selected: [A, B], schemes: { one: [B] } });
    for (const c of [f.card(A), f.card(B)]) {
        c.classList.remove('selected');
        c.querySelector('input').checked = false;
    }
    await f.advance(1);
    assert.deepEqual(f.read('fp_selected_ids'), [A, B]);
    f.$('#fp_scheme_name').val('empty');
    f.click('#fp_scheme_save');
    assert.deepEqual(f.read('fp_schemes').empty.ids, []);
    assert.deepEqual(f.read('fp_selected_ids'), [A, B]);
    f.chooseScheme('empty');
    assert.match(f.txt('#fp_delay_hint'), /当前待发 0 人/);
    f.chooseScheme('one');
    assert.match(f.txt('#fp_delay_hint'), /当前待发 1 人/);
    f.click('#fp_submit');
    assert.match(f.confirms.at(-1), /准备发送 1 人/);
    assert.equal(f.requests[0].id, B);
    f.requests[0].ok();
});

test('自动开启管理、隐藏三个危险按钮、删除二次确认，手动与观察器各自维护选取', async t => {
    const f = await fixture(t, { selected: [A], excluded: [B] });
    assert.equal(f.stats().manageCalls, 1);
    assert.deepEqual([...f.doc.querySelectorAll('.manage_action')].map(el => el.dataset.action), ['remove']);
    assert.equal(f.stats().cardClicks, 0);
    f.approve(false);
    f.w.ExecFriendAction('remove');
    assert.match(f.confirms.at(-1), /1 位好友/);
    assert.equal(f.stats().friendActionCalls, 0);
    f.approve(true);
    f.w.ExecFriendAction('remove');
    assert.equal(f.stats().friendActionCalls, 1);
    f.click(f.card(B));
    await f.advance(1);
    assert.deepEqual(f.read('fp_selected_ids'), [A, B]);
    assert.deepEqual(f.read('fp_excluded_ids'), [B]);
    f.click(f.card(A));
    await f.advance(1);
    assert.deepEqual(f.read('fp_selected_ids'), [B]);
    assert.deepEqual(f.read('fp_excluded_ids'), [B]);
    f.find('#manage_friends').classList.remove('managing');
    f.card(B).classList.remove('selected');
    await f.advance(1);
    assert.deepEqual(f.read('fp_selected_ids'), [B]);
    f.card(A).classList.add('selected');
    await f.advance(1);
    assert.deepEqual(f.read('fp_selected_ids'), [B, A]);
});

test('SPA 导航不拆在途面板，任务结束再清理，返回后只启动一条请求', async t => {
    const f = await fixture(t);
    f.click('#fp_submit');
    const panel = f.find('#fp_poster_gui');
    f.w.history.pushState({}, '', listPath + 'blocked');
    await f.advance(1000);
    assert.equal(f.find('#fp_poster_gui'), panel);
    f.click('#fp_abort');
    f.requests[0].ok();
    await f.advance(1000);
    assert.equal(f.find('#fp_poster_gui'), null);
    f.w.history.pushState({}, '', listPath);
    await f.advance(1200);
    f.$('#fp_textarea').val('offline fixture');
    f.click('#fp_submit');
    assert.deepEqual(f.requests.map(r => r.id), [A, B]);
    f.requests[1].ok();
});

test('错误文本、状态文字按文本显示，篡改链接的好友 ID 无效，脚本自己的操作链接可用', async t => {
    const odd = '"<&>fixture';
    const note = '<em data-fixture-marker>note</em>';
    const f = await fixture(t, { selected: [A, B] });
    f.click('#fp_submit');
    f.requests[0].ok({ success: 0, error: '&lt;em data-fixture-marker&gt;reason&lt;/em&gt;<br>next' });
    await f.advance(4000);
    f.requests[1].fail(503, null, 'error', note);
    assert.equal(f.find('#fp_status [data-fixture-marker]'), null);
    assert.ok(f.txt('#fp_status').includes('<em data-fixture-marker>reason</em> next'));
    assert.ok(f.txt('#fp_status').includes(note));
    f.click('#fp_view_failed');
    assert.equal(f.find('#fp_status [data-fixture-marker]'), null);
    const tampered = f.find(`.fp-retry-one[data-id="${B}"]`);
    tampered.dataset.id = odd;
    f.click(tampered);
    assert.equal(f.requests.length, 2);
    assert.ok(f.find(`#fp_status a[href="https://steamcommunity.com/profiles/${A}"]`));
    f.click(`.fp-retry-one[data-id="${A}"]`);
    assert.equal(f.requests[2].id, A);
    f.requests[2].ok();
});

test('HTTP 403 只有笼统权限说明时停发，即使包含“不能留言”文字', async t => {
    const f = await fixture(t);
    f.click('#fp_submit');
    f.requests[0].fail(403, { error: 'You are currently not allowed to post comments.' });
    await f.advance(8000);
    assert.equal(f.requests.length, 1);
    assert.match(f.failMap().get(A), /可能已发送.*HTTP 403/);
    assert.match(f.txt('#fp_status'), /已暂停.*回执待核实 1.*未派发 1/);
    f.click('#fp_view_failed');
    assert.ok(f.find('.fp-include-uncertain'));
    assert.equal(f.find('.fp-not-allowed-block'), null);
});

test('HTTP 5xx 正文恰含不可留言仍待核实，补发遇目标明确拒评后只显示在折叠区', async t => {
    const f = await fixture(t, { selected: [A] });
    f.click('#fp_submit');
    f.requests[0].fail(502, { error: denied });
    f.click('#fp_view_failed');
    assert.ok(f.find('.fp-include-uncertain'));
    assert.equal(f.find('.fp-not-allowed-block'), null);
    f.click('.fp-retry-one');
    f.requests[1].fail(403, { error: 'This profile does not allow comments.' });
    assert.match(f.failMap().get(A), /HTTP 403.*可能已发送/);
    f.click('#fp_clear_log');
    f.click('#fp_view_failed');
    assert.ok(f.find('.fp-not-allowed-block'));
    assert.equal(f.find('.fp-retry-all-failed'), null);
    f.click('#fp_submit');
    assert.deepEqual(f.requests.map(r => r.id), [A, A]);
});

test('占位好友卡片无有效标识时不抹除工作选取', async t => {
    const f = await fixture(t, { cards: [''], selected: [A] });
    f.click('#fp_select_all');
    await f.advance(20000);
    assert.deepEqual(f.read('fp_selected_ids'), [A]);
    assert.match(f.txt('#fp_status'), /好友列表仍为空/);
});

test('恢复同步已选类与 checkbox，连续手动取消不会遗漏且不改排除', async t => {
    const f = await fixture(t, { selected: [A, B], excluded: [C] });
    f.card(A).querySelector('input').checked = false;
    f.click('#fp_restore_sel');
    assert.equal(f.card(A).querySelector('input').checked, true);
    f.click(f.card(A));
    f.click(f.card(B));
    await f.advance(1);
    assert.deepEqual(f.read('fp_selected_ids'), []);
    assert.deepEqual(f.read('fp_excluded_ids'), [C]);
});

test('已确认队列派发前重新读取已取消的工作选取，不加入新收件人', async t => {
    const f = await fixture(t, { cards: [A, B, C], selected: [A, B] });
    f.click('#fp_submit');
    f.put('fp_selected_ids', [A, C]);
    f.requests[0].ok();
    await f.advance(4000);
    assert.deepEqual(f.requests.map(r => r.id), [A]);
    assert.match(f.txt('#fp_status'), /资格变化跳过 1/);
});

test('不完整成功回执和 JSON 解析异常按待核实处理', async t => {
    const f = await fixture(t);
    f.click('#fp_submit');
    f.requests[0].ok({});
    await f.advance(4000);
    f.requests[1].fail(200, null, 'parsererror');
    assert.deepEqual(f.read('fp_sent_ids'), []);
    assert.match(f.failMap().get(A), /可能已发送.*HTTP 200/);
    assert.match(f.failMap().get(B), /可能已发送.*HTTP 200/);
    assert.match(f.txt('#fp_status'), /回执待核实 2/);
});

for (const [label, code, body, page] of [
    ['发件账号设置', 403, { error: 'Your account settings do not allow you to post comments.' }, ''],
    ['HTTP 403 明确要求重新登录', 403, { error: 'You must be logged in to post a comment.' }, ''],
    ['登录页重定向', 200, null, '<html><body><form id="login_form"></form></body></html>'],
    ['明确要求重新登录', 200, { success: 0, error: 'You must be logged in to post a comment.' }, '']
]) {
    test(`${label} 保留当前人与后续名单并暂停`, async t => {
        const f = await fixture(t);
        f.click('#fp_submit');
        if (code === 200 && body) f.requests[0].ok(body);
        else f.requests[0].fail(code, body, page ? 'parsererror' : 'error', '', page);
        await f.advance(6000);
        assert.equal(f.requests.length, 1);
        assert.match(f.txt('#fp_status'), /核对登录账号与权限.*未派发 1/);
        assert.equal(f.failMap().size, 0);
        assert.deepEqual(f.read('fp_sent_ids'), []);
    });
}
test('同一账号换用 32 位账号标识以及数字资料链接时可以继续，令牌逐条读取', async t => {
    const account32 = 987654;
    const account64 = String(76561197960265728n + BigInt(account32));
    const f = await fixture(t, { cards: [A, B, C], selected: [A, B, C], account: account64 });
    f.click('#fp_submit');
    f.w.g_steamID = undefined;
    f.w.g_AccountID = account32;
    f.w.g_sessionID = 'fixture-second';
    f.requests[0].ok();
    await f.advance(4000);
    assert.equal(f.requests[1].session, 'fixture-second');
    f.w.g_AccountID = undefined;
    const actions = f.doc.createElement('div');
    actions.id = 'global_actions';
    actions.innerHTML = `<a class="user_avatar" href="/profiles/${account64}/"></a>`;
    f.doc.body.append(actions);
    f.w.g_sessionID = 'fixture-third';
    f.requests[1].ok();
    await f.advance(4000);
    assert.equal(f.requests[2].session, 'fixture-third');
    f.requests[2].ok();
    assert.match(f.txt('#fp_status'), /成功 3/);
});

test('旧勾选提示与当前失败列表数量有差异时，最终确认显示实时人数', async t => {
    const f = await fixture(t, { failed: [[A, unknown], [B, rate]] });
    f.click('#fp_view_failed');
    assert.match(f.txt('.fp-retry-controls'), /包含可能已发送的 1 人/);
    f.find('.fp-include-uncertain').checked = true;
    f.put('fp_failed_ids', [[A, unknown], [B, unknown]]);
    f.approve(false);
    f.click('.fp-retry-all-failed');
    assert.match(f.confirms.at(-1), /包含可能已发送的 2 人.*重复留言/);
    assert.equal(f.requests.length, 0);
});

for (const keepPanel of [true, false]) {
    test(`审校补充：发送中更换好友容器，面板${keepPanel ? '留存' : '被移除'}时仍隐藏危险操作`, async t => {
        const f = await fixture(t);
        const original = f.find('#manage_friends');
        const panel = f.find('#fp_poster_gui');
        if (keepPanel) original.before(panel);
        f.click('#fp_submit');
        const replacement = f.mount([A, B]);
        original.remove();
        let steamRemoveCalls = 0;
        f.w.ExecFriendAction = () => { steamRemoveCalls++; };
        await f.advance(10);
        const getActions = () => [...replacement.querySelectorAll('.manage_action')].map(x => x.dataset.action);
        assert.deepEqual(getActions(), ['remove']);
        assert.ok(f.find('#fp_poster_gui'));
        if (keepPanel) assert.equal(f.find('#fp_poster_gui'), panel);
        assert.equal(f.find('#fp_submit').disabled, true);
        assert.equal(f.requests.length, 1);

        const oldBar = replacement.querySelector('.manage_friend_actions_ctn');
        const newBar = f.doc.createElement('div');
        newBar.className = 'manage_friend_actions_ctn';
        oldBar.replaceWith(newBar);
        await f.advance(1);
        const late = f.doc.createElement('a');
        late.className = 'manage_action';
        late.dataset.action = 'block';
        newBar.append(late);
        await f.advance(1);
        late.setAttribute('onclick', "ExecFriendAction('block')");
        await f.advance(1);
        assert.deepEqual(getActions(), []);
        f.w.ExecFriendAction('remove');
        assert.equal(steamRemoveCalls, 0);
        f.click('#fp_abort');
        f.requests[0].ok();
        await f.advance(8000);
        assert.equal(f.requests.length, 1);
        f.approve(false);
        f.w.ExecFriendAction('remove');
        assert.match(f.confirms.at(-1), /从好友列表中移除/);
        assert.equal(steamRemoveCalls, 0);
    });
}

for (const msg of ['您的帐户设置不允许您添加留言。', 'Your account settings do not allow you to post comments.',
    'You are not allowed to post comments.', 'This account is not allowed to post comments.']) {
    test(`审校补充：HTTP 200 权限回执「${msg}」暂停当前批次`, async t => {
        const f = await fixture(t);
        f.click('#fp_submit');
        f.requests[0].ok({ success: 0, error: msg });
        await f.advance(8000);
        assert.deepEqual(f.requests.map(r => r.id), [A]);
        assert.equal(f.failMap().size, 0);
        assert.deepEqual(f.read('fp_sent_ids'), []);
        assert.match(f.txt('#fp_status'), /核对登录账号与权限.*未派发 1/);
    });
}

for (const msg of ['This profile does not allow comments.', 'The settings on this account do not allow you to add comments.']) {
    test(`审校补充：HTTP 200 明确的资料页拒评「${msg}」仍按单人跳过`, async t => {
        const f = await fixture(t);
        f.click('#fp_submit');
        f.requests[0].ok({ success: 0, error: msg });
        await f.advance(4000);
        assert.deepEqual(f.requests.map(r => r.id), [A, B]);
        assert.equal(f.failMap().get(A), msg);
        f.requests[1].ok();
    });
}

async function importFixtureRecords(f, entries) {
    const file = f.find('#fp_import_failed_file');
    const doc = JSON.stringify({ kind: 'steam-friends-poster-failed', version: 1, entries });
    Object.defineProperty(file, 'files', { configurable: true, value: [{name: 'offline-review.json'}] });
    f.w.FileReader = class {
        readAsText() {
            this.result = doc;
            this.onload();
        }
    };
    f.$(file).trigger('change');
    await f.advance(1);
}

test('审校补充：旧导入与已完成相撞时跳过并提示，保留已完成和现有待核实', async t => {
    const f = await fixture(t, { cards: [A, B, C, D], selected: [A, B, C, D], sent: [A, C], failed: [[C, unknown], [D, unknown]] });
    await importFixtureRecords(f, [{id: A, reason: rate}, {id: B, reason: rate}, {id: C, reason: rate}, {id: D, reason: '其他拒绝'}]);
    assert.equal(f.failMap().has(A), false);
    assert.equal(f.failMap().get(B), rate);
    assert.match(f.failMap().get(C), /过于频繁.*可能已发送/);
    assert.match(f.failMap().get(D), /其他拒绝.*可能已发送/);
    assert.deepEqual(f.read('fp_sent_ids'), [A, C]);
    assert.match(f.confirms.at(-1), /已完成 1/);
    assert.match(f.txt('#fp_status'), /已完成 1/);
    f.click('#fp_submit');
    assert.deepEqual(f.requests.map(r => r.id), [B]);
    f.requests[0].ok();
    f.click('#fp_view_failed');
    assert.match(f.txt('.fp-retry-controls'), /可能已发送的 2 人/);
    f.click('.fp-retry-all-failed');
    assert.deepEqual(f.requests.map(r => r.id), [B]);
});

test('审校补充：导入已完成好友的旧网络记录，不能制造允许补发的旧版双写', async t => {
    const f = await fixture(t, { selected: [A], sent: [A] });
    await importFixtureRecords(f, [{ id: A, reason: unknown }]);
    assert.equal(f.failMap().size, 0);
    assert.deepEqual(f.read('fp_sent_ids'), [A]);
    assert.match(f.alerts.at(-1), /已完成 1/);
    f.click('#fp_view_failed');
    assert.equal(f.find('.fp-include-uncertain'), null);
    f.click('#fp_submit');
    assert.equal(f.requests.length, 0);
});

test('首条 HTTP 403 Forbidden 按待核实暂停，刷新后普通发送与默认全部重试都不重复', async t => {
    const f = await fixture(t, { cards: [A, B, C], selected: [A, B, C], sent: [C] });
    f.click('#fp_submit');
    assert.equal(f.requests[0].id, A);
    f.requests[0].fail(403, null, 'error', 'Forbidden');
    await f.advance(8000);
    assert.deepEqual(f.requests.map(r => r.id), [A]);
    assert.deepEqual(f.read('fp_sent_ids'), [C]);
    assert.match(f.failMap().get(A), /可能已发送.*HTTP 403.*未读到响应正文/);
    assert.match(f.txt('#fp_status'), /已暂停.*被拒绝 0.*回执待核实 1.*未派发 1/);
    assert.match(f.txt('#fp_status'), /累计已完成 1 人/);

    const reopened = await fixture(t, {
        cards: [A, B, C], selected: f.read('fp_selected_ids'),
        sent: f.read('fp_sent_ids'), failed: f.read('fp_failed_ids')
    });
    reopened.click('#fp_view_failed');
    reopened.click('.fp-retry-all-failed');
    assert.equal(reopened.requests.length, 0);
    reopened.click('#fp_submit');
    assert.match(reopened.confirms.at(-1), /准备发送 1 人/);
    assert.match(reopened.confirms.at(-1), /可能已发送，待核实 1 人/);
    assert.deepEqual(reopened.requests.map(r => r.id), [B]);
    reopened.requests[0].ok();

    reopened.click('#fp_view_failed');
    reopened.click(`.fp-skip-one[data-id="${A}"]`);
    assert.equal(reopened.failMap().size, 0);
    assert.deepEqual(reopened.read('fp_sent_ids'), [C, B, A]);
    assert.deepEqual(reopened.requests.map(r => r.id), [B]);
});

for (const [kind, entry] of [['单条重试', '.fp-retry-one'], ['批量重试', '.fp-retry-all-failed']]) {
    test(`${kind}遇不明 HTTP 403 后替换限频记录，默认全部重试只派发其余好友`, async t => {
        const f = await fixture(t, { failed: [[A, rate], [B, rate]] });
        f.click('#fp_view_failed');
        f.click(entry);
        assert.equal(f.requests[0].id, A);
        f.requests[0].fail(403, null, 'error', 'Forbidden');
        await f.advance(8000);
        assert.deepEqual(f.requests.map(r => r.id), [A]);
        assert.match(f.failMap().get(A), /可能已发送.*HTTP 403/);
        assert.equal(f.failMap().get(B), rate);
        assert.deepEqual(f.read('fp_sent_ids'), []);
        f.click('#fp_view_failed');
        f.click('.fp-retry-all-failed');
        assert.deepEqual(f.requests.map(r => r.id), [A, B]);
        f.requests[1].ok();
    });
}

test('请求在途中止后收到不明 HTTP 403，保留中止原因和当前人的待核实记录', async t => {
    const f = await fixture(t);
    f.click('#fp_submit');
    f.click('#fp_abort');
    f.requests[0].fail(403, null, 'error', 'Forbidden');
    await f.advance(8000);
    assert.deepEqual(f.requests.map(r => r.id), [A]);
    assert.match(f.txt('#fp_status'), /已中止.*回执待核实 1.*未派发 1/);
    assert.match(f.failMap().get(A), /可能已发送.*HTTP 403/);
    assert.deepEqual(f.read('fp_sent_ids'), []);
});

for (const [reply, json, text, expected] of [
    ['未读到响应正文', null, '', /未读到响应正文/],
    ['HTML 错误页', null, '<!doctype html><html><body>private-fixture-value</body></html>', /收到 HTML 响应/],
    ['未知 JSON 原因', { error: 'private-fixture-value' }, '', /收到 JSON 响应/],
    ['未知文本原因', null, 'private-fixture-value', /收到 文本 响应/]
]) {
    test(`HTTP 403 ${reply}按回执待核实显示，日志仅报告正文形态`, async t => {
        const f = await fixture(t);
        f.click('#fp_submit');
        f.requests[0].fail(403, json, 'error', '', text);
        await f.advance(8000);

        assert.deepEqual(f.requests.map(r => r.id), [A]);
        const reason = f.failMap().get(A);
        assert.match(reason, /回执待核实（可能已发送，HTTP 403）/);
        assert.match(reason, expected);
        assert.doesNotMatch(reason, /private-fixture-value|网络异常/);
        const log = f.txt('#fp_status');
        assert.match(log, /已暂停，请先核对当前好友的主页留言.*回执待核实 1.*未派发 1/);
        assert.doesNotMatch(log, /private-fixture-value|网络异常|登录状态/);
        assert.deepEqual(f.read('fp_sent_ids'), []);
    });
}

test('在途刷新留下待核实；旧页迟到的回执不能覆盖新页，显式补发后结案', async t => {
    const first = await fixture(t);
    first.click('#fp_submit');
    assert.equal(first.w.localStorage.getItem(pending), A);
    first.w.dispatchEvent(new first.w.Event('pagehide'));
    const next = await fixture(t, { sharedStorage: first.w.localStorage });
    assert.match(next.failMap().get(A), /可能已发送/);
    next.click('#fp_submit');
    assert.deepEqual(next.requests.map(r => r.id), [B]);
    first.requests[0].ok();
    assert.equal(next.w.localStorage.getItem(pending), B);
    assert.match(next.failMap().get(A), /可能已发送/);
    next.requests[0].ok();
    next.click('#fp_view_failed');
    next.click('.fp-retry-all-failed');
    assert.equal(next.requests.length, 1);
    next.click('.fp-retry-one');
    assert.match(next.confirms.at(-1), /重复留言/);
    next.requests[1].ok();
    assert.equal(next.failMap().size, 0);
    assert.equal(next.w.localStorage.getItem(pending), null);
});

test('第一位确认归属的账号继续使用旧键，第二个账号使用独立选取、方案与进度', async t => {
    const old = await fixture(t, { selected: [A], cards: [A], failed: [[C, rate]], excluded: [D], schemes: { old: [A] } });
    assert.equal(old.w.localStorage.getItem('fp_legacy_owner'), syntheticAccount);
    old.click('#fp_submit');
    const next = await fixture(t, { sharedStorage: old.w.localStorage, account: accountB, manual: false, cards: [B] });
    assert.equal(next.find('#fp_scheme_select').options.length, 1);
    assert.deepEqual(next.read('fp_selected_ids:' + accountB), []);
    next.click('#fp_select_all');
    next.click('#fp_submit');
    assert.deepEqual(next.requests.map(r => r.id), [B]);
    assert.equal(next.w.localStorage.getItem(pending), A);
    next.requests[0].ok();
    assert.deepEqual(next.read('fp_sent_ids:' + accountB), [B]);
    old.requests[0].ok();
    assert.deepEqual(old.read('fp_sent_ids'), [A]);
    assert.deepEqual(old.read('fp_excluded_ids'), [D]);
    assert.equal(old.failMap().get(C), rate);
});

test('拒绝归属时旧名单保持可认领，独立账号重新打开不会混入旧数据', async t => {
    const first = await fixture(t, { selected: [A], cards: [B], account: accountB, manual: false,
        beforeBoot(w) { const base = w.confirm; w.confirm = msg => !msg.includes('旧版保存') && base(msg); } });
    assert.equal(first.w.localStorage.getItem('fp_legacy_owner'), null);
    assert.deepEqual(first.read('fp_selected_ids'), [A]);
    assert.deepEqual(first.read('fp_selected_ids:' + accountB), []);
    const owner = await fixture(t, { cards: [A], sharedStorage: first.w.localStorage });
    assert.equal(owner.w.localStorage.getItem('fp_legacy_owner'), syntheticAccount);
    const again = await fixture(t, { cards: [B], account: accountB, sharedStorage: first.w.localStorage });
    assert.equal(again.confirms.length, 0);
    again.click('#fp_select_all');
    again.click('#fp_submit');
    assert.deepEqual(again.requests.map(r => r.id), [B]);
});

test('裸数 ID 在单项、旧数组和对象中均被拒绝，混合文件保留字符串 ID', async t => {
    const f = await fixture(t);
    importText(f, '[76561198000000001,[76561198000000002,"原因"],{"steamID":76561198000000003}]');
    assert.equal(f.failMap().size, 0);
    assert.match(f.alerts.at(-1), /数字型 ID 3 条.*双引号/);
    importText(f, '[{"id":76561198000000001},{"id":"76561198000000002","reason":"留言过于频繁"}]');
    assert.deepEqual([...f.failMap().keys()], ['76561198000000002']);
    assert.match(f.confirms.at(-1), /数字型 ID 1 条/);
});

test('一次不明回执继续，两次连续不明暂停并保留完全未发的第三人', async t => {
    const f = await fixture(t, { selected: [A, B, C], cards: [A, B, C] });
    f.click('#fp_submit');
    f.requests[0].fail(0, null, 'timeout');
    await f.advance(4000);
    f.requests[1].fail(503, null);
    await f.advance(9000);
    assert.deepEqual(f.requests.map(r => r.id), [A, B]);
    assert.deepEqual([...f.failMap().keys()], [A, B]);
    assert.match(f.txt('#fp_status'), /连续两条回执待核实.*未派发 1/);
    f.click('#fp_submit');
    assert.equal(f.requests[2].id, C);
    f.requests[2].ok();
});

test('中间有明确成功时中断连续异常计数', async t => {
    const f = await fixture(t, { selected: [A, B, C, D], cards: [A, B, C, D] });
    f.click('#fp_submit'); f.requests[0].fail(503, null);
    await f.advance(4000); f.requests[1].ok();
    await f.advance(4000); f.requests[2].fail(0, null, 'timeout');
    await f.advance(4000); assert.equal(f.requests[3].id, D);
    f.requests[3].ok();
});

test('请求前持久化失败零派发，成功回执写盘失败留下待核实', async t => {
    const f = await fixture(t, { selected: [A], cards: [A] });
    const proto = Object.getPrototypeOf(f.w.localStorage);
    const set = proto.setItem;
    let blockedKey = pending;
    proto.setItem = function (key, value) {
        if (key === blockedKey) throw Error('test write failure');
        return set.call(this, key, value);
    };
    f.click('#fp_submit');
    assert.equal(f.requests.length, 0);
    assert.match(f.txt('#fp_status'), /尚未派发.*未派发 1/);
    blockedKey = 'fp_sent_ids';
    f.click('#fp_submit');
    f.requests[0].ok();
    assert.equal(f.w.localStorage.getItem(pending), A);
    blockedKey = '';
    f.click('#fp_submit');
    assert.equal(f.requests.length, 1);
    assert.match(f.failMap().get(A), /可能已发送/);
});

test('局部挂载时保存排除保留缺席好友，全选覆盖稍后出现的已知好友', async t => {
    const f = await fixture(t, { cards: [A, B], selected: [A], known: [A, B, C, D], excluded: [C] });
    f.click('#fp_save_exclude');
    assert.deepEqual(new Set(f.read('fp_excluded_ids')), new Set([B, C]));
    f.click('#fp_select_all');
    f.find('.friends_content').append(card(f, C), card(f, D));
    await f.advance(500);
    assert.deepEqual(new Set(f.read('fp_selected_ids')), new Set([A, D]));
    assert.equal(f.card(C).classList.contains('selected'), false);
    assert.equal(f.card(D).querySelector('input').checked, true);
});

test('替换内层列表后新好友及晚赋值卡片均被观察，空方案保留手动模式', async t => {
    const f = await fixture(t, { cards: [A], selected: [A], manual: false, schemes: { empty: [] } });
    const list = f.doc.createElement('div'); list.className = 'friends_content';
    list.append(card(f, A)); f.find('.friends_content').replaceWith(list);
    await f.advance(700);
    const placeholder = card(f); list.append(placeholder);
    await f.advance(1);
    f.w.g_rgCounts = { cFriends: 2 };
    placeholder.dataset.steamid = B;
    await f.advance(500);
    assert.deepEqual(f.read('fp_selected_ids'), [A, B]);
    f.chooseScheme('empty');
    f.w.g_rgCounts.cFriends = 3;
    list.append(card(f, C));
    await f.advance(500);
    assert.deepEqual(f.read('fp_selected_ids'), []);
    assert.equal(f.card(C).classList.contains('selected'), false);
});

test('发送期间插入的新卡片只在任务结束补扫，不扩大发送快照', async t => {
    const f = await fixture(t, { cards: [A], selected: [A], manual: false });
    f.click('#fp_submit');
    f.w.g_rgCounts = { cFriends: 2 };
    f.find('.friends_content').append(card(f, B));
    await f.advance(100); f.requests[0].ok();
    await f.advance(5000);
    assert.deepEqual(f.requests.map(r => r.id), [A]);
    assert.deepEqual(f.read('fp_selected_ids'), [A, B]);
});

test('派发期间整块替换好友列表，结束后补扫新好友且继续观察后续插入', async t => {
    const f = await fixture(t, { cards: [A], selected: [A], manual: false });
    f.click('#fp_submit');
    const list = f.doc.createElement('div');
    list.className = 'friends_content';
    f.w.g_rgCounts = { cFriends: 2 };
    list.append(card(f, A), card(f, B)); f.find('.friends_content').replaceWith(list);
    await f.advance(100); f.requests[0].ok(); await f.advance(1000);
    assert.deepEqual(f.read('fp_selected_ids'), [A, B]);
    f.w.g_rgCounts.cFriends = 3;
    list.append(card(f, C)); await f.advance(1000);
    assert.deepEqual(f.requests.map(r => r.id), [A]);
    assert.deepEqual(new Set(f.read('fp_selected_ids')), new Set([A, B, C]));
    assert.equal(f.card(C).querySelector('input').checked, true);
});

test('局部列表保存选取和非空方案时保留未加载项，显式保存空方案不改工作选取', async t => {
    const f = await fixture(t, { cards: [A], selected: [A, B], known: [A, B] });
    f.click('#fp_save_sel');
    assert.deepEqual(new Set(f.read('fp_selected_ids')), new Set([A, B]));
    f.$('#fp_scheme_name').val('partial'); f.click('#fp_scheme_save');
    assert.deepEqual(new Set(f.read('fp_schemes').partial.ids), new Set([A, B]));
    f.card(A).classList.remove('selected'); f.card(A).querySelector('input').checked = false;
    await f.advance(1);
    f.$('#fp_scheme_name').val('empty'); f.click('#fp_scheme_save');
    assert.deepEqual(f.read('fp_schemes').empty.ids, []);
    assert.deepEqual(new Set(f.read('fp_selected_ids')), new Set([A, B]));
});

test('已明确载入空方案后，独立新标签依旧为空，手动全选可以恢复', async t => {
    const f = await fixture(t, { cards: [A], selected: [A], schemes: { empty: [] } });
    f.chooseScheme('empty');
    const g = await fixture(t, { cards: [A, B], sharedStorage: f.w.localStorage, manual: false });
    assert.deepEqual(g.read('fp_selected_ids'), []);
    assert.equal(g.doc.querySelectorAll('.friend_block_v2.selected').length, 0);
    g.click('#fp_select_all');
    assert.deepEqual(new Set(g.read('fp_selected_ids')), new Set([A, B]));
});

test('确认时名单变化只缩小本次派发，新增 C 不会进入已经确认的批次', async t => {
    const f = await fixture(t, { cards: [A, B, C], selected: [A, B] });
    f.w.confirm = () => { f.put('fp_excluded_ids', [A]); f.put('fp_selected_ids', [A, B, C]); return true; };
    f.click('#fp_submit'); assert.deepEqual(f.requests.map(r => r.id), [B]);
    f.requests[0].ok(); await f.advance(9000);
    assert.deepEqual(f.requests.map(r => r.id), [B]);
});

test('发件账号在回执前变化，本条仍归原发件人，后续不会用新账号继续派发', async t => {
    const f = await fixture(t, { cards: [A, B], selected: [A, B] });
    f.click('#fp_submit');
    f.w.g_steamID = accountB;
    f.requests[0].ok();
    await f.advance(10000);
    assert.deepEqual(f.requests.map(r => r.id), [A]);
    assert.deepEqual(f.read('fp_sent_ids'), [A]);
    assert.deepEqual(f.read('fp_sent_ids:' + accountB), []);
});

test('数据区无法读取时不派发；记录可读后可以重新开始', async t => {
    const f = await fixture(t, { cards: [A, B], selected: [A, B] });
    f.click('#fp_submit'); f.requests[0].ok();
    const proto = Object.getPrototypeOf(f.w.localStorage), get = proto.getItem;
    proto.getItem = function (key) {
        if (key === 'fp_selected_ids') throw Error('storage unavailable');
        return get.call(this, key);
    };
    await f.advance(4000);
    assert.deepEqual(f.requests.map(r => r.id), [A]);
    assert.equal(f.find('#fp_submit').disabled, false);
    assert.match(f.txt('#fp_status'), /未派发 1/);
    proto.getItem = get;
    f.click('#fp_submit'); assert.equal(f.requests[1].id, B); f.requests[1].ok();
});

test('一次插入200张新好友卡片：两份名单各写一次，Steam 只收到一次选取通知', async t => {
    const f = await fixture(t, { cards: [A], selected: [A], manual: false });
    const writes = new Map(), proto = Object.getPrototypeOf(f.w.localStorage), set = proto.setItem;
    proto.setItem = function (key, value) { writes.set(key, (writes.get(key) || 0) + 1); return set.call(this, key, value); };
    let notify = 0;
    f.w.UpdateFriendsSelection = () => { notify++; };
    const fragment = f.doc.createDocumentFragment();
    for (let i = 0; i < 200; i++) fragment.append(card(f, String(12345000000001000n + BigInt(i))));
    f.w.g_rgCounts = { cFriends: 201 };
    f.find('.friends_content').append(fragment);
    await f.advance(600);
    assert.equal(writes.get('fp_selected_ids'), 1);
    assert.equal(writes.get('fp_known_ids'), 1);
    assert.equal(notify, 1);
    assert.equal(f.read('fp_selected_ids').length, 201);
});
