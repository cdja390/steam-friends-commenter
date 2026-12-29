'use strict';

/* 2026-12-29 审阅修复回归：嵌套 Spintax 完整展开、长默认称呼不被当成 Spintax、超长检查覆盖最长分支、
   跨账号失败记录导入先确认、退出管理模式时不误存选取、手动清空不被自动全选覆盖、空方案覆盖提示原人数、
   排除名单损坏时不自动勾选。 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture, A, B, C, rate, syntheticAccount } = require('./fixture.cjs');

const otherAccount = '12345999999999992';

function importText(f, contents, name = 'synthetic.json') {
    const input = f.find('#fp_import_failed_file');
    Object.defineProperty(input, 'files', { configurable: true, value: [{ name }] });
    f.w.FileReader = class { readAsText() { this.result = contents; this.onload(); } };
    f.$(input).trigger('change');
}

function exportedJson(f) {
    return new Promise((resolve, reject) => {
        const reader = new f.w.FileReader();
        reader.onload = () => resolve(JSON.parse(reader.result));
        reader.onerror = reject;
        reader.readAsText(f.downloads.at(-1));
    });
}

function setDraft(f, text) {
    f.$('#fp_textarea').val(text).trigger('input');
}

test('嵌套 Spintax 每个分支都会展开，发出的正文不带花括号', async t => {
    const f = await fixture(t, { selected: [A], cards: [A] });
    setDraft(f, '{Hi|Hello {there|friend}}');
    const sent = new Set();
    for (const value of [0, 0.99]) {
        for (const inner of [0, 0.99]) {
            const draws = [value, inner];
            f.w.Math.random = () => draws.length ? draws.shift() : 0;
            f.w.localStorage.setItem('fp_sent_ids', '[]');
            f.click('#fp_submit');
            const request = f.requests.at(-1);
            assert.ok(request, 'Expected a POST');
            sent.add(request.message);
            request.ok();
            await f.advance(5000);
        }
    }
    for (const message of sent) assert.doesNotMatch(message, /[{}|]/, 'Spintax leaked into: ' + message);
    assert.ok([...sent].every(message => ['Hi', 'Hello there', 'Hello friend'].includes(message)));
});

test('同文案判重：上次发出的嵌套分支，这次抽到别的分支也能认出来', async t => {
    // 用户在同文案模式下发过一轮，这次重开再发。上次发出的是 Hello friend，这次随机抽到的是 Hi。
    const f = await fixture(t, { selected: [A], cards: [A] });
    setDraft(f, '{Hi|Hello {there|friend}}');
    f.$('#fp_board_check').val('same').trigger('change');
    const original = f.$.ajax;
    const gets = [];
    f.$.ajax = function (opts) {
        if (!opts || opts.type !== 'GET') return original.apply(this, arguments);
        const deferred = f.$.Deferred();
        gets.push(deferred);
        return deferred.promise();
    };
    // 抽到外层第一个分支 Hi，这次实际要发的正文与留言板上的 Hello friend 不同。
    f.w.Math.random = () => 0;
    f.click('#fp_submit');
    assert.equal(gets.length, 1);
    const posted = Math.floor(Date.now() / 1000) - 60;
    gets[0].resolve({
        success: 1, total_count: 1,
        comments_html: '<div class="commentthread_comment"><a class="commentthread_author_link" href="https://steamcommunity.com/profiles/' +
            syntheticAccount + '/"></a><div class="commentthread_comment_timestamp" data-timestamp="' + posted +
            '"></div><div class="commentthread_comment_text">Hello friend</div></div>'
    }, 'success', { status: 200 });
    await f.advance(50);
    assert.equal(f.requests.length, 0, 'A nested branch already on the board must not be sent again');
    assert.ok(f.read('fp_sent_ids').includes(A));
});

test('嵌套分支内含 {name} 时，发出的正文与判重比对的写法一致', async t => {
    const f = await fixture(t, { selected: [A], cards: [A] });
    f.card(A).querySelector('.friend_block_name').textContent = 'PlayerOne';
    // 外层与里层都取最后一个分支：里层先展开成「啊」，外层再选中「早上好 {name}啊」。
    setDraft(f, '{嗨|早上好 {name|朋友}{呀|啊}}');
    f.w.Math.random = () => 0.99;
    f.click('#fp_submit');
    assert.equal(f.requests.length, 1);
    assert.equal(f.requests[0].message, '早上好 PlayerOne啊');
    assert.doesNotMatch(f.requests[0].message, /[{}|]|name/);
});

test('超过 30 字的默认称呼仍按昵称占位处理，不会被当成随机二选一', async t => {
    const f = await fixture(t, { selected: [A], cards: [A] });
    f.card(A).querySelector('.friend_block_name').textContent = 'PlayerOne';
    const fallback = 'my dear Steam friend and fellow gamer';
    setDraft(f, `Hi {name|${fallback}}!`);
    for (const value of [0, 0.99]) {
        f.w.Math.random = () => value;
        f.w.localStorage.setItem('fp_sent_ids', '[]');
        f.click('#fp_submit');
        const request = f.requests.at(-1);
        assert.ok(request);
        assert.notEqual(request.message, 'Hi name!');
        assert.ok(['Hi PlayerOne!', `Hi ${fallback}!`].includes(request.message), request.message);
        request.ok();
        await f.advance(5000);
    }
});

test('确认框按最长的分支加上昵称算长度，即使本次随机抽中短分支', async t => {
    // 模板原文 988 字没超限；抽中短分支时只有十来个字；但最长分支加上 28 字的昵称会超过 1000 字。
    const f = await fixture(t, { selected: [A], cards: [A] });
    f.card(A).querySelector('.friend_block_name').textContent = 'N'.repeat(28);
    const template = `{${'A'.repeat(970)}|B} {name|朋友} 新年快乐`;
    assert.ok(template.length <= 1000);
    setDraft(f, template);
    f.w.Math.random = () => 0.99;
    f.approve(false);
    f.click('#fp_submit');
    assert.match(f.confirms.at(-1), /超过 1000 字/);
    assert.equal(f.requests.length, 0);
});

test('失败记录导出带账号；跨账号导入先确认，取消不写入，确认后补发会提示不在好友列表', async t => {
    const source = await fixture(t, { selected: [], cards: [A], failed: [[B, rate]] });
    source.click('#fp_export_failed');
    const exported = await exportedJson(source);
    assert.equal(exported.account, syntheticAccount);

    const f = await fixture(t, { account: otherAccount, selected: [], cards: [A], manual: false });
    const contents = JSON.stringify({ ...exported, account: syntheticAccount });
    f.approve(false);
    importText(f, contents);
    assert.match(f.confirms.at(-1), new RegExp(`来自账号 ${syntheticAccount}.*当前登录的是 ${otherAccount}`, 's'));
    assert.equal(f.failMap().size, 0, 'Cancelling must not import anything');

    f.approve(true);
    importText(f, contents);
    assert.equal(f.failMap().get(B), rate);
    f.approve(false);
    f.click('#fp_view_failed');
    f.click('.fp-retry-all-failed');
    assert.match(f.confirms.at(-1), /1 位不在当前好友列表中/);
    assert.equal(f.requests.length, 0);
});

test('同账号或旧版无账号的失败记录导入不额外确认', async t => {
    const f = await fixture(t, { selected: [], cards: [A] });
    importText(f, JSON.stringify({ kind: 'steam-friends-poster-failed', version: 1, account: syntheticAccount, entries: [{ id: B, reason: rate }] }));
    importText(f, JSON.stringify({ kind: 'steam-friends-poster-failed', version: 1, entries: [{ id: C, reason: rate }] }));
    assert.equal(f.confirms.filter(text => /来自账号/.test(text)).length, 0);
    assert.equal(f.failMap().get(B), rate);
    assert.equal(f.failMap().get(C), rate);
});

test('退出管理模式后点保存，不会把勾过的人当成没勾而清掉', async t => {
    const f = await fixture(t, { cards: [A, B], selected: [A, B, C], known: [A, B, C] });
    assert.equal(f.card(A).classList.contains('selected'), true);
    f.find('#manage_friends').classList.remove('managing');
    for (const id of [A, B]) {
        f.card(id).classList.remove('selected');
        f.card(id).querySelector('input').checked = false;
    }
    f.click('#fp_save_sel');
    assert.deepEqual(new Set(f.read('fp_selected_ids')), new Set([A, B, C]));
    assert.match(f.txt('#fp_status'), /已切回管理模式/);
    assert.equal(f.card(A).classList.contains('selected'), true);
});

test('开启打开即全选后手动清空，刷新页面不会重新全选', async t => {
    const f = await fixture(t, { clean: true, cards: [A, B] });
    f.find('#fp_auto_select_open').checked = true;
    f.$('#fp_auto_select_open').trigger('change');
    const auto = await fixture(t, { sharedStorage: f.w.localStorage, cards: [A, B], manual: false });
    assert.deepEqual(new Set(auto.read('fp_selected_ids')), new Set([A, B]));
    auto.click('#fp_clear_sel');
    assert.deepEqual(auto.read('fp_selected_ids'), []);

    const reopened = await fixture(t, { sharedStorage: f.w.localStorage, cards: [A, B], manual: false });
    assert.deepEqual(reopened.read('fp_selected_ids'), []);
    assert.equal(reopened.doc.querySelectorAll('.friend_block_v2.selected').length, 0);
});

test('用 0 人覆盖已有方案时提示原有人数', async t => {
    const f = await fixture(t, { cards: [A, B], selected: [A, B], schemes: { 周末: { ids: [A, B, C], updatedAt: 1 } } });
    f.find('#manage_friends').classList.add('managing');
    for (const id of [A, B]) {
        f.card(id).classList.remove('selected');
        f.card(id).querySelector('input').checked = false;
    }
    f.$('#fp_scheme_name').val('周末');
    f.approve(false);
    f.click('#fp_scheme_save');
    assert.match(f.confirms.at(-1), /方案「周末」已有 3 人/);
    assert.deepEqual(f.read('fp_schemes')['周末'].ids, [A, B, C]);
});

test('排除名单损坏时，打开即全选与只选在线都不会把好友写进选取', async t => {
    const f = await fixture(t, { clean: true, cards: [A, B] });
    f.find('#fp_auto_select_open').checked = true;
    f.$('#fp_auto_select_open').trigger('change');
    f.w.localStorage.setItem('fp_excluded_ids', '[not json');
    const reopened = await fixture(t, { sharedStorage: f.w.localStorage, cards: [A, B], manual: false });
    assert.deepEqual(reopened.read('fp_selected_ids'), []);
    for (const id of [A, B]) reopened.card(id).classList.add('online');
    reopened.click('#fp_select_online');
    assert.deepEqual(reopened.read('fp_selected_ids'), []);
});
