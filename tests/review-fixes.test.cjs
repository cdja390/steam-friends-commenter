'use strict';

/* PR #4 审阅修复回归：待核实记录不被历史留言清除、列表未完整时禁用失效清理（含名单预览与撤销）、
   多语言 / 结构化限频与登录失效不落入主页兜底、首次分批加载不误标新好友、开启新一轮三选一。 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture, receipt, A, B, C, D, E, unknown, rate } = require('./fixture.cjs');

const ago = sec => Math.floor(Date.now() / 1000) - sec;

function comment(author, text, ts) {
    return '<div class="commentthread_comment responsive_body_text" id="comment_1">' +
        '<div class="commentthread_comment_avatar"><a class="commentthread_author_link" href="https://steamcommunity.com/profiles/' + author + '/"><bdi>x</bdi></a></div>' +
        '<div class="commentthread_comment_content"><div class="commentthread_comment_timestamp" data-timestamp="' + ts + '">t</div>' +
        '<div class="commentthread_comment_text">' + text + '</div></div></div>';
}

function friendsOnlyProfile(id, comments = []) {
    return '<!doctype html><html><body><div class="profile_page"><div class="profile_header"></div><div class="profile_content">' +
        '<div class="commentthread_area" id="commentthread_Profile_' + id + '_area">' +
        '<div class="commentthread_entry"><textarea class="commentthread_textarea"></textarea></div>' +
        '<div class="commentthread_comments" id="commentthread_Profile_' + id + '_posts">' + comments.join('') + '</div></div></div></div></body></html>';
}

function board(f) {
    const original = f.$.ajax;
    const renders = [], pages = [];
    f.$.ajax = function (opts) {
        if (!opts || opts.type !== 'GET') return original.apply(this, arguments);
        const url = String(opts.url);
        const deferred = f.$.Deferred();
        const render = /^https:\/\/steamcommunity\.com\/comment\/Profile\/render\/(\d{17})\/-1\/$/.exec(url);
        const page = /^https:\/\/steamcommunity\.com\/profiles\/(\d{17})\/$/.exec(url);
        if (render) {
            renders.push({
                id: render[1],
                ok(commentsHtml, total = 0) {
                    deferred.resolve({ success: 1, comments_html: commentsHtml, total_count: total }, 'success', { status: 200 });
                },
                body(data) { deferred.resolve(data, 'success', { status: 200 }); },
                fail(status, extra = {}) {
                    deferred.reject({
                        status, statusText: extra.statusText || 'error', responseJSON: extra.json,
                        responseText: extra.responseText || '', responseURL: extra.responseURL, getResponseHeader: () => null
                    }, extra.textStatus || 'error', extra.statusText || 'error');
                }
            });
            return deferred.promise();
        }
        assert.ok(page, 'Unexpected GET url: ' + url);
        pages.push({
            id: page[1],
            ok(html) { deferred.resolve(html, 'success', { status: 200, responseURL: url, getResponseHeader: () => null }); }
        });
        return deferred.promise();
    };
    return { renders, pages };
}

function setBoard(f, mode) {
    f.$('#fp_board_check').val(mode).trigger('change');
}

function visible(f, sel) {
    const el = f.find(sel);
    return !!el && el.style.display !== 'none';
}

const withCount = (n, extra = {}) => Object.assign({ beforeBoot: w => { w.g_rgCounts = { cFriends: n }; } }, extra);

async function addCard(f, id, total = null) {
    if (total !== null) f.w.g_rgCounts = { cFriends: total };
    const el = f.doc.createElement('div');
    el.className = 'friend_block_v2';
    el.dataset.steamid = id;
    el.innerHTML = '<input type="checkbox"><span class="friend_block_name">fixture</span>';
    f.doc.querySelector('.friends_content').append(el);
    await f.advance(50);
    return el;
}

const receiptKey = (f, id) => 'fp_receipt:' + f.w.g_steamID + ':' + id;

/* ── P1-1 历史留言不得清除待核实 ── */
async function uncertainRetryFixture(t, mode = '7d') {
    // 昨天派出「早上好」；今天的「圣诞快乐」在 10 分钟前派出后网络异常 → 待核实。
    const f = await fixture(t, { selected: [], cards: [A], failed: [[A, unknown]], draftText: false });
    f.$('#fp_textarea').val('圣诞快乐');
    f.put(receiptKey(f, A), receipt('圣诞快乐', ago(600)));
    const b = board(f);
    setBoard(f, mode);
    return { f, b };
}

test('P1 待核实：单条补发读板只命中昨天的历史留言时，不补发、不清除待核实、不标记已完成', async t => {
    const { f, b } = await uncertainRetryFixture(t);
    f.click('#fp_view_failed');
    f.click('.fp-retry-one');
    assert.equal(b.renders.length, 1);
    b.renders[0].ok(comment(f.w.g_steamID, '早上好', ago(86400)), 1);
    await f.advance(50);
    assert.equal(f.requests.length, 0, '命中时间窗不得补发');
    assert.deepEqual(f.read('fp_sent_ids'), [], '不得标记为已完成');
    assert.deepEqual([...f.failMap().keys()], [A], '待核实记录必须保留');
    assert.equal(f.failMap().get(A), unknown);
    assert.match(f.txt('#fp_status'), /仍保留「待核实」/);
});

test('P1 待核实：「全部重试」勾选包含待核实时同样保留只命中历史留言的记录', async t => {
    const { f, b } = await uncertainRetryFixture(t);
    f.click('#fp_view_failed');
    f.find('.fp-include-uncertain').checked = true;
    f.click('.fp-retry-all-failed');
    assert.equal(b.renders.length, 1);
    b.renders[0].ok(comment(f.w.g_steamID, '早上好', ago(3 * 86400)), 1);
    await f.advance(50);
    assert.equal(f.requests.length, 0);
    assert.deepEqual(f.read('fp_sent_ids'), []);
    assert.deepEqual([...f.failMap().keys()], [A]);
});

test('P1 待核实：同文案模式命中同文案的历史留言，也不能据此确认本次送达', async t => {
    const { f, b } = await uncertainRetryFixture(t, 'same');
    f.click('#fp_view_failed');
    f.click('.fp-retry-one');
    b.renders[0].ok(comment(f.w.g_steamID, '圣诞快乐', ago(2 * 86400)), 1);
    await f.advance(50);
    assert.equal(f.requests.length, 0);
    assert.deepEqual(f.read('fp_sent_ids'), []);
    assert.deepEqual([...f.failMap().keys()], [A]);
});

test('P1 待核实：读板按派发凭据（作者 + 派发时间 + 正文）确认本次留言已送达时，才清除待核实并标记已完成', async t => {
    const { f, b } = await uncertainRetryFixture(t);
    f.click('#fp_view_failed');
    f.click('.fp-retry-one');
    b.renders[0].ok(comment(f.w.g_steamID, '早上好', ago(86400)) + comment(f.w.g_steamID, '圣诞快乐', ago(590)), 2);
    await f.advance(50);
    assert.equal(f.requests.length, 0, '已送达不重发');
    assert.deepEqual(f.read('fp_sent_ids'), [A]);
    assert.equal(f.failMap().size, 0);
});

test('P1 待核实：非待核实的失败记录重试命中读板判重，仍按原行为记为已完成', async t => {
    const f = await fixture(t, { selected: [], cards: [A], failed: [[A, rate]] });
    const b = board(f);
    setBoard(f, '7d');
    f.click('#fp_view_failed');
    f.click('.fp-retry-one');
    b.renders[0].ok(comment(f.w.g_steamID, '早上好', ago(86400)), 1);
    await f.advance(50);
    assert.equal(f.requests.length, 0);
    assert.deepEqual(f.read('fp_sent_ids'), [A]);
});

/* ── P1-2 失效选取清理 ── */
test('P1 失效清理：好友列表只加载一部分时禁用按钮且不显示误导计数，列表补齐后才可清理', async t => {
    const f = await fixture(t, withCount(3, { selected: [A, B, C], cards: [A] }));
    const btn = f.find('#fp_clean_stale');
    assert.equal(visible(f, '#fp_clean_stale'), true);
    assert.equal(btn.disabled, true, '部分加载时必须禁用');
    assert.doesNotMatch(btn.textContent, /2/, '不得显示误导性的失效计数');
    assert.match(btn.getAttribute('title'), /尚未确认完整加载/);
    const before = f.confirms.length;
    f.click('#fp_clean_stale');
    assert.equal(f.confirms.length, before, '禁用时不弹确认');
    assert.deepEqual(new Set(f.read('fp_selected_ids')), new Set([A, B, C]));

    await addCard(f, B);
    assert.equal(f.find('#fp_clean_stale').disabled, true, '加载 2/3 仍禁用');
    await addCard(f, C);
    assert.equal(visible(f, '#fp_clean_stale'), false, '全部加载后没有失效选取');
    assert.deepEqual(new Set(f.read('fp_selected_ids')), new Set([A, B, C]));
});

test('P1 失效清理：读不到好友总数时视为无法确认完整，禁用清理', async t => {
    const f = await fixture(t, { selected: [A, C], cards: [A] });
    assert.equal(visible(f, '#fp_clean_stale'), true);
    assert.equal(f.find('#fp_clean_stale').disabled, true);
    f.click('#fp_clean_stale');
    assert.deepEqual(new Set(f.read('fp_selected_ids')), new Set([A, C]));
});

test('P1 失效清理：确认框列出将移除的好友，清理后可撤销恢复选取', async t => {
    const f = await fixture(t, withCount(2, { selected: [A, B, C, D], cards: [A, B] }));
    assert.equal(f.find('#fp_clean_stale').disabled, false);
    assert.match(f.txt('#fp_clean_stale'), /清理已失效 2/);
    f.click('#fp_clean_stale');
    const msg = f.confirms.at(-1);
    assert.ok(msg.includes(C) && msg.includes(D), '确认框列出具体 ID');
    assert.deepEqual(new Set(f.read('fp_selected_ids')), new Set([A, B]));
    const undo = f.find('.fp-undo-stale');
    assert.ok(undo, '日志提供撤销');
    f.click(undo);
    await f.advance(50);
    assert.deepEqual(new Set(f.read('fp_selected_ids')), new Set([A, B, C, D]));
    assert.equal(f.find('.fp-undo-stale'), null);
    assert.match(f.txt('#fp_status'), /已撤销清理/);
});

test('P1 失效清理：取消确认不改动选取，也不出现撤销', async t => {
    const f = await fixture(t, withCount(1, { selected: [A, C], cards: [A] }));
    f.approve(false);
    f.click('#fp_clean_stale');
    assert.deepEqual(new Set(f.read('fp_selected_ids')), new Set([A, C]));
    assert.equal(f.find('.fp-undo-stale'), null);
});

/* ── P2 多语言兜底 ── */
for (const error of ['Too Many Requests', 'Please sign in to continue', 'ログインしてください。', 'しばらく時間をおいてから再度お試しください。',
    'Your session has expired', '로그인이 필요합니다', '请求过多，请稍后再试']) {
    test('P2 兜底排除：HTTP 200 success:false「' + error + '」不触发主页兜底、不继续发送', async t => {
        const f = await fixture(t, { selected: [A, B], cards: [A, B] });
        const { renders, pages } = board(f);
        setBoard(f, 'same');
        f.click('#fp_submit');
        renders[0].body({ success: false, error });
        await f.advance(20000);
        assert.equal(pages.length, 0, '不得请求主页 HTML');
        assert.equal(f.requests.length, 0, '不得继续派发');
        assert.equal(renders.length, 1, '不得继续读下一位');
    });
}

test('P2 兜底排除：错误写在 message 字段或结构化状态码 429 / 401 时同样不兜底', async t => {
    for (const body of [{ success: false, message: 'Too Many Requests' }, { success: false, error: 'x', status: 429 },
        { success: false, error: 'x', eresult: 21 }, { success: false, logged_in: false }]) {
        const f = await fixture(t, { selected: [A], cards: [A] });
        const { renders, pages } = board(f);
        setBoard(f, 'same');
        f.click('#fp_submit');
        renders[0].body(body);
        await f.advance(20000);
        assert.equal(pages.length, 0, JSON.stringify(body));
        assert.equal(f.requests.length, 0, JSON.stringify(body));
    }
});

test('P2 兜底排除：限频类 success:false 按限频暂停并提示', async t => {
    const f = await fixture(t, { selected: [A, B], cards: [A, B] });
    const { renders } = board(f);
    setBoard(f, 'same');
    f.click('#fp_submit');
    renders[0].body({ success: false, error: 'Too Many Requests' });
    await f.advance(20000);
    assert.match(f.txt('#fp_progress_wrap') + f.txt('#fp_status'), /限频|频繁/);
});

test('P2 兜底：非中英文的私密资料报错仍触发主页兜底（语言无关行为保留）', async t => {
    const f = await fixture(t, { selected: [A], cards: [A] });
    const { renders, pages } = board(f);
    setBoard(f, 'same');
    f.click('#fp_submit');
    renders[0].body({ success: false, error: 'このプロフィールは非公開です。' });
    assert.equal(pages.length, 1);
    pages[0].ok(friendsOnlyProfile(A));
    assert.equal(f.requests.length, 1);
});

test('P2 兜底：主页 HTML 显示 g_steamID = false（会话失效）时按登录失效暂停，不发送', async t => {
    const f = await fixture(t, { selected: [A, B], cards: [A, B] });
    const { renders, pages } = board(f);
    setBoard(f, 'same');
    f.click('#fp_submit');
    renders[0].body({ success: false, error: '此個人檔案未公開。' });
    assert.equal(pages.length, 1);
    pages[0].ok('<html><head><script>var g_steamID = false;</script></head><body>' + friendsOnlyProfile(A) + '</body></html>');
    await f.advance(20000);
    assert.equal(f.requests.length, 0);
    assert.equal(renders.length, 1);
});

/* ── P2 首次分批加载 ── */
test('P2 新好友：首次使用时好友列表分批加载，第二批已有好友不会被标成新好友', async t => {
    const f = await fixture(t, withCount(3, { clean: true, cards: [A] }));
    assert.equal(f.w.localStorage.getItem('fp_known_baseline'), '0', '列表未完整前不建立基线');
    await addCard(f, B);
    await addCard(f, C);
    assert.equal(f.doc.querySelectorAll('.fp-new-badge').length, 0);
    assert.deepEqual(f.read('fp_new_friend_ids'), []);
    assert.equal(visible(f, '#fp_select_new'), false);
    assert.deepEqual(new Set(f.read('fp_known_ids')), new Set([A, B, C]));
    assert.equal(f.w.localStorage.getItem('fp_known_baseline'), '1');

    // 基线建立后真正新增的好友仍会被标记
    const d = await addCard(f, D, 4);
    assert.ok(d.querySelector('.fp-new-badge'), '基线之后的新好友应有角标');
});

test('P2 新好友：基线已建立但列表只加载一部分时出现的好友先待定，补齐后仍在列表且此前未知才标新', async t => {
    const f = await fixture(t, withCount(4, { selected: [A], cards: [A], known: [A, B, C, E] }));
    // 刷新后列表暂时只加载 A：B、C、E 尚未出现
    const b = await addCard(f, B);
    assert.equal(b.querySelector('.fp-new-badge'), null);
    const d = await addCard(f, D);
    assert.equal(d.querySelector('.fp-new-badge'), null, '未完整时不立即标新');
    await addCard(f, C);
    await addCard(f, E);
    assert.equal(b.querySelector('.fp-new-badge'), null, '已知好友 B 不标新');
    assert.ok(d.querySelector('.fp-new-badge'), '列表完整后，此前未知的 D 标为新好友');
    assert.deepEqual(f.read('fp_new_friend_ids'), [D]);
});

/* ── P3 开启新一轮三选一（对话框行为的主体断言在 edge-cases 中，这里补英文与键盘循环） ── */
test('P3 开启新一轮：英文界面三选一文案，Tab 在按钮间循环', async t => {
    const f = await fixture(t, { selected: [A], cards: [A], sent: [A] });
    f.$('#fp_lang_select').val('en').trigger('change');
    setBoard(f, '7d');
    f.click('#fp_reset_round');
    const modal = f.find('#fp_reset_modal');
    assert.ok(modal);
    assert.match(f.txt('#fp_reset_keep'), /keep current board check/);
    assert.match(f.txt('#fp_reset_switch'), /switch to/);
    assert.match(f.txt('#fp_reset_cancel'), /Cancel/);
    f.find('#fp_reset_cancel').focus();
    modal.dispatchEvent(new f.w.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    assert.equal(f.doc.activeElement.id, 'fp_reset_keep');
    f.click('#fp_reset_keep');
    await f.advance(50);
    assert.equal(f.find('#fp_board_check').value, '7d');
    assert.deepEqual(f.read('fp_sent_ids'), []);
});
