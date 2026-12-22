'use strict';

/* 边界与体验优化：语言无关兜底、表情还原、清除选取保留记录、失效选取清理、新好友提示、
   重试读板、Spintax 分支判重、新一轮时间窗提示、试发 1 位、窄屏与键盘焦点、连续未识别拒绝提示。 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture, A, B, C, D, unknown, rate, denied } = require('./fixture.cjs');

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

/* ── 1. 语言无关兜底 ── */
for (const text of ['此個人檔案未公開。', 'このプロフィールは非公開です。', '이 프로필은 비공개입니다.', 'Этот профиль скрыт.', 'Este perfil es privado.']) {
    test('兜底与语言无关：render HTTP 200 success:false「' + text + '」触发主页 HTML 兜底', async t => {
        const f = await fixture(t, { selected: [A], cards: [A] });
        const { renders, pages } = board(f);
        setBoard(f, 'same');
        f.click('#fp_submit');
        assert.equal(renders.length, 1);
        renders[0].body({ success: false, error: text });
        assert.equal(pages.length, 1, '非中英文案也必须触发兜底');
        pages[0].ok(friendsOnlyProfile(A));
        assert.equal(f.requests.length, 1);
        f.requests[0].ok();
        assert.deepEqual(f.read('fp_sent_ids'), [A]);
    });
}

test('兜底与语言无关：fail 路径 HTTP 200 繁中 JSON 文本同样触发；success 缺失不触发', async t => {
    const f = await fixture(t, { selected: [A], cards: [A] });
    const { renders, pages } = board(f);
    setBoard(f, 'same');
    f.click('#fp_submit');
    renders[0].fail(200, { responseText: '{"success":false,"error":"此個人檔案未公開。"}' });
    assert.equal(pages.length, 1);
    pages[0].ok(friendsOnlyProfile(A));
    assert.equal(f.requests.length, 1);

    const g = await fixture(t, { selected: [A], cards: [A] });
    const gb = board(g);
    setBoard(g, 'same');
    g.click('#fp_submit');
    gb.renders[0].body({ error: '此個人檔案未公開。' });
    assert.equal(gb.pages.length, 0, '没有明确 success:false 不兜底');
});

test('兜底排除：HTTP 200 success:false 但为限频 / 登录失效时不多发请求', async t => {
    for (const error of ['留言过于频繁', 'You are posting comments too frequently.', '请先登录', 'Please log in to continue', '您必須先登入']) {
        const f = await fixture(t, { selected: [A], cards: [A] });
        const { renders, pages } = board(f);
        setBoard(f, 'same');
        f.click('#fp_submit');
        renders[0].body({ success: false, error });
        assert.equal(pages.length, 0, error + ' 不得触发兜底');
        assert.equal(f.requests.length, 0);
    }
    const f = await fixture(t, { selected: [A], cards: [A] });
    const { renders, pages } = board(f);
    setBoard(f, 'same');
    f.click('#fp_submit');
    renders[0].fail(200, { responseText: '{"success":false,"error":"此個人檔案未公開。"}', responseURL: 'https://steamcommunity.com/login/home/' });
    assert.equal(pages.length, 0, '跳转登录页不兜底');
});

/* ── 2. 表情 ── */
test('留言板表情还原为 alt 文本：发前同文案判重命中含 :steamhappy: 的留言', async t => {
    const f = await fixture(t, { selected: [A], cards: [A] });
    const { renders } = board(f);
    setBoard(f, 'same');
    f.$('#fp_textarea').val('冬至快乐 :steamhappy:').trigger('input');
    f.click('#fp_submit');
    renders[0].ok(comment(f.w.g_steamID, '冬至快乐 <img class="emoticon" src="x" alt=":steamhappy:">', ago(60)), 1);
    assert.equal(f.requests.length, 0, '含表情的同文案必须判为重复');
    assert.deepEqual(f.read('fp_sent_ids'), [A]);
});

test('留言板表情还原：经主页 HTML 兜底解析同样生效', async t => {
    const f = await fixture(t, { selected: [A], cards: [A] });
    const { renders, pages } = board(f);
    setBoard(f, 'same');
    f.$('#fp_textarea').val('hi :steamhappy:').trigger('input');
    f.click('#fp_submit');
    renders[0].body({ success: false, error: '此個人檔案未公開。' });
    pages[0].ok(friendsOnlyProfile(A, [comment(f.w.g_steamID, 'hi <img src="x" class="emoticon" alt=":steamhappy:" />', ago(30))]));
    assert.equal(f.requests.length, 0);
    assert.deepEqual(f.read('fp_sent_ids'), [A]);
});

/* ── 3. 清除选取 ── */
test('清除全部选取只取消勾选，保留已发送、失败、待核实与不可留言记录（中英）', async t => {
    const f = await fixture(t, {
        selected: [A, B, C], cards: [A, B, C, D], sent: [A],
        failed: [[B, rate], [C, denied], [D, unknown]]
    });
    f.click('#fp_clear_sel');
    const msg = f.confirms.at(-1);
    assert.match(msg, /仅取消全部勾选/);
    assert.match(msg, /开启新一轮/);
    assert.match(msg, /待核实/);
    assert.doesNotMatch(msg, /同时清除发送记录/);
    assert.deepEqual(f.read('fp_selected_ids'), []);
    assert.deepEqual(f.read('fp_sent_ids'), [A]);
    assert.deepEqual(new Map(f.read('fp_failed_ids')), new Map([[B, rate], [C, denied], [D, unknown]]));
    assert.equal(f.doc.querySelectorAll('.friend_block_v2.selected').length, 0);
    assert.equal(f.w.sessionStorage.getItem('fp_manual_sel'), '1');
    assert.match(f.txt('#fp_status'), /记录均保留/);

    f.$('#fp_lang_select').val('en').trigger('change');
    f.click('#fp_clear_sel');
    assert.match(f.confirms.at(-1), /Only unticks everyone/);
    assert.match(f.confirms.at(-1), /New Round/);
    assert.match(f.find('#fp_clear_sel').getAttribute('title'), /keeps sent/);
});

/* ── 4. 失效选取 ── */
// 页面好友总数（Steam 的 g_rgCounts.cFriends）：列表完整加载的判定依据。
const withCount = (n, extra = {}) => Object.assign({ beforeBoot: w => { w.g_rgCounts = { cFriends: n }; } }, extra);

test('已失效选取：显示「清理已失效 N」，一键只移除不在列表中的 ID', async t => {
    const f = await fixture(t, withCount(2, { selected: [A, B, C, D], cards: [A, B], sent: [C], failed: [[D, denied]] }));
    assert.equal(visible(f, '#fp_clean_stale'), true);
    assert.match(f.txt('#fp_clean_stale'), /清理已失效 2/);
    f.click('#fp_clean_stale');
    assert.match(f.confirms.at(-1), /移除以下 2 位/);
    assert.match(f.confirms.at(-1), new RegExp(C + '、' + D), '确认框列出将被移除的 ID');
    assert.deepEqual(new Set(f.read('fp_selected_ids')), new Set([A, B]));
    assert.deepEqual(f.read('fp_sent_ids'), [C]);
    assert.deepEqual(f.read('fp_failed_ids'), [[D, denied]]);
    assert.equal(visible(f, '#fp_clean_stale'), false);

    const g = await fixture(t, withCount(2, { selected: [A, B], cards: [A, B] }));
    assert.equal(visible(g, '#fp_clean_stale'), false, '没有失效 ID 时不显示');
    g.$('#fp_lang_select').val('en').trigger('change');
    g.put('fp_selected_ids', [A, B, C]);
    g.w.dispatchEvent(new g.w.StorageEvent('storage', { key: 'fp_selected_ids' }));
    await g.advance(50);
});

test('已失效选取：取消确认不改动；好友列表为空时不误判', async t => {
    const f = await fixture(t, { selected: [A, C], cards: [A] });
    f.approve(false);
    f.click('#fp_clean_stale');
    assert.deepEqual(new Set(f.read('fp_selected_ids')), new Set([A, C]));
    const empty = await fixture(t, { selected: [A, C], cards: [] });
    assert.equal(visible(empty, '#fp_clean_stale'), false);
});

/* ── 5. 新好友 ── */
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

test('手动选取模式下新好友带「新」角标并出现「勾选新好友 (N)」，一键勾选排除排除名单', async t => {
    const f = await fixture(t, withCount(2, { selected: [A], cards: [A, B], known: [A, B], excluded: [D] }));
    assert.equal(visible(f, '#fp_select_new'), false);
    const c = await addCard(f, C, 3);
    const d = await addCard(f, D, 4);
    assert.equal(c.classList.contains('selected'), false, '手动模式下新好友不自动勾选');
    assert.ok(c.querySelector('.fp-new-badge'), '新好友应有角标');
    assert.equal(c.querySelector('.fp-new-badge').textContent, '新');
    assert.equal(d.querySelector('.fp-new-badge'), null, '排除名单中的新好友不标角标');
    assert.equal(visible(f, '#fp_select_new'), true);
    assert.match(f.txt('#fp_select_new'), /勾选新好友 \(1\)/);
    assert.deepEqual(f.read('fp_new_friend_ids'), [C, D]);

    // 刷新页面后仍保留新好友提示
    const again = await fixture(t, { sharedStorage: f.w.localStorage, cards: [A, B, C, D] });
    assert.equal(visible(again, '#fp_select_new'), true);

    f.click('#fp_select_new');
    assert.deepEqual(new Set(f.read('fp_selected_ids')), new Set([A, C]));
    assert.equal(c.classList.contains('selected'), true);
    assert.equal(d.classList.contains('selected'), false);
    assert.equal(visible(f, '#fp_select_new'), false);
    assert.equal(c.querySelector('.fp-new-badge'), null);
});

test('首次建立已知名单基线时不把全部好友当作新好友；英文界面角标为 New', async t => {
    const f = await fixture(t, { clean: true, cards: [A, B] });
    assert.deepEqual(f.read('fp_new_friend_ids'), []);
    assert.equal(f.doc.querySelectorAll('.fp-new-badge').length, 0);
    assert.equal(visible(f, '#fp_select_new'), false);

    const g = await fixture(t, withCount(1, { selected: [A], cards: [A], known: [A] }));
    g.$('#fp_lang_select').val('en').trigger('change');
    const c = await addCard(g, C, 2);
    assert.equal(c.querySelector('.fp-new-badge')?.textContent, 'New');
    assert.match(g.txt('#fp_select_new'), /Select 1 new/);
});

/* ── 6. 重试读板 ── */
test('开启读板时「全部重试」与单条补发同样先读板，命中重复则不 POST', async t => {
    const f = await fixture(t, { selected: [], cards: [A, B], failed: [[A, rate], [B, rate]] });
    const { renders } = board(f);
    setBoard(f, 'same');
    f.click('#fp_view_failed');
    f.click('.fp-retry-all-failed');
    assert.equal(renders.length, 1, '重试前必须读板');
    assert.equal(f.requests.length, 0);
    renders[0].ok(comment(f.w.g_steamID, 'offline fixture', ago(60)), 1);
    assert.equal(f.requests.length, 0, '重试命中同文案不得重发');
    assert.ok(f.read('fp_sent_ids').includes(renders[0].id));

    await f.advance(8000);
    assert.equal(renders.length, 2);
    renders[1].ok('', 0);
    assert.equal(f.requests.length, 1);
    assert.equal(f.requests[0].id, renders[1].id);
    f.requests[0].ok();

    const g = await fixture(t, { selected: [], cards: [A], failed: [[A, rate]] });
    const gb = board(g);
    setBoard(g, 'same');
    g.click('#fp_view_failed');
    g.click('.fp-retry-one');
    assert.equal(gb.renders.length, 1, '单条补发前必须读板');
    gb.renders[0].ok(comment(g.w.g_steamID, 'offline fixture', ago(60)), 1);
    assert.equal(g.requests.length, 0);
});

test('读板关闭时重试保持原行为直接 POST', async t => {
    const f = await fixture(t, { selected: [], cards: [A], failed: [[A, rate]] });
    const { renders } = board(f);
    f.click('#fp_view_failed');
    f.click('.fp-retry-one');
    assert.equal(renders.length, 0);
    assert.equal(f.requests.length, 1);
});

/* ── 7. Spintax 分支 ── */
test('同文案读板：Spintax 其它分支已发过也判为重复（含 {name} 占位）', async t => {
    const f = await fixture(t, { selected: [A, B], cards: [A, B] });
    const { renders } = board(f);
    setBoard(f, 'same');
    f.$('#fp_textarea').val('{早安|午安|晚安} {name|朋友}').trigger('input');
    f.click('#fp_submit');
    renders[0].ok(comment(f.w.g_steamID, '晚安 fixture', ago(60)), 1);
    assert.equal(f.requests.length, 0, '其它分支的旧留言应判为重复');
    assert.deepEqual(f.read('fp_sent_ids'), [A]);
    await f.advance(8000);
    renders[1].ok(comment(f.w.g_steamID, '晚安 someone else', ago(60)), 1);
    assert.equal(f.requests.length, 1, '不同分支集合之外的文案不算重复');
});

test('同文案读板：非 Spintax 模板仍只比对渲染文案', async t => {
    const f = await fixture(t, { selected: [A], cards: [A] });
    const { renders } = board(f);
    setBoard(f, 'same');
    f.click('#fp_submit');
    renders[0].ok(comment(f.w.g_steamID, 'offline fixture 2', ago(60)), 1);
    assert.equal(f.requests.length, 1);
});

/* ── 8. 新一轮 + 时间窗 ── */
test('开启新一轮且读板为时间窗：弹出三选一对话框，选择切换为同文案跳过', async t => {
    const f = await fixture(t, { selected: [A, B], cards: [A, B], sent: [A] });
    setBoard(f, '7d');
    const before = f.confirms.length;
    f.click('#fp_reset_round');
    assert.equal(f.confirms.length, before, '时间窗模式下不再使用二选一 confirm');
    const modal = f.find('#fp_reset_modal');
    assert.ok(modal, '应弹出三选一对话框');
    assert.match(modal.textContent, /7天内已留跳过/);
    assert.match(modal.textContent, /仍会被读板跳过/);
    assert.equal(modal.querySelectorAll('button').length, 3);
    assert.equal(f.doc.activeElement.id, 'fp_reset_keep', '默认焦点在保留原设置');
    f.click('#fp_reset_switch');
    await f.advance(50);
    assert.equal(f.find('#fp_reset_modal'), null);
    assert.equal(f.find('#fp_board_check').value, 'same');
    assert.equal(JSON.parse(f.w.localStorage.getItem('fp_ui_prefs')).boardCheck, 'same');
    assert.deepEqual(f.read('fp_sent_ids'), []);
    assert.match(f.txt('#fp_status'), /已将发前读板切换为/);
});

test('开启新一轮时间窗：保留原判重设置也能开启；取消 / Esc 则不重置也不切换；同文案 / 关闭模式不提示', async t => {
    const f = await fixture(t, { selected: [A], cards: [A], sent: [A] });
    setBoard(f, '1d');
    f.click('#fp_reset_round');
    f.click('#fp_reset_keep');
    await f.advance(50);
    assert.deepEqual(f.read('fp_sent_ids'), []);
    assert.equal(f.find('#fp_board_check').value, '1d');

    const h = await fixture(t, { selected: [A], cards: [A], sent: [A] });
    setBoard(h, '1d');
    h.click('#fp_reset_round');
    h.click('#fp_reset_cancel');
    await h.advance(50);
    assert.deepEqual(h.read('fp_sent_ids'), [A]);
    assert.equal(h.find('#fp_board_check').value, '1d');

    const k = await fixture(t, { selected: [A], cards: [A], sent: [A] });
    setBoard(k, '30d');
    k.click('#fp_reset_round');
    k.find('#fp_reset_modal').dispatchEvent(new k.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await k.advance(50);
    assert.equal(k.find('#fp_reset_modal'), null);
    assert.deepEqual(k.read('fp_sent_ids'), [A]);
    assert.equal(k.find('#fp_board_check').value, '30d');
    assert.equal(k.doc.activeElement.id, 'fp_reset_round', '关闭后焦点回到触发按钮');

    const g = await fixture(t, { selected: [A], cards: [A], sent: [A] });
    setBoard(g, 'same');
    g.click('#fp_reset_round');
    assert.equal(g.find('#fp_reset_modal'), null);
    assert.doesNotMatch(g.confirms.at(-1), /仍会被读板跳过/);
    assert.deepEqual(g.read('fp_sent_ids'), []);
    assert.equal(g.find('#fp_board_check').value, 'same');
});

/* ── 9. 试发 1 位与读板关闭提示 ── */
test('单次上限包含 1，可安全试发 1 位', async t => {
    const f = await fixture(t, { selected: [A, B], cards: [A, B] });
    const values = [...f.doc.querySelectorAll('#fp_batch_limit option')].map(o => o.value);
    assert.deepEqual(values, ['0', '1', '10', '20', '30', '50', '100']);
    f.$('#fp_batch_limit').val('1').trigger('change');
    assert.equal(JSON.parse(f.w.localStorage.getItem('fp_ui_prefs')).batchLimit, 1);
    f.click('#fp_submit');
    assert.match(f.confirms.at(-1), /准备发送 1 人/);
    assert.deepEqual(f.requests.map(r => r.id), [A]);
    f.requests[0].ok();
    await f.advance(20000);
    assert.equal(f.requests.length, 1);
});

test('发送确认：读板关闭时给出开启防重提示，读板开启时不显示', async t => {
    const f = await fixture(t, { selected: [A], cards: [A] });
    f.click('#fp_submit');
    assert.match(f.confirms.at(-1), /发前读板防重当前为关闭/);
    const g = await fixture(t, { selected: [A], cards: [A] });
    board(g);
    setBoard(g, 'same');
    g.click('#fp_submit');
    assert.doesNotMatch(g.confirms.at(-1), /发前读板防重当前为关闭/);
    assert.match(g.confirms.at(-1), /发前读板防重已开启/);
});

/* ── 10. 窄屏 / 焦点 / 连续未识别拒绝 ── */
test('样式：窄屏媒体查询存在，summary 去掉 outline:none 并提供 focus-visible 焦点框', async t => {
    const f = await fixture(t, {});
    const css = f.find('#fp_poster_style').textContent;
    assert.match(css, /@media \(max-width: 640px\)/);
    assert.doesNotMatch(css, /outline:\s*none/);
    assert.match(css, /summary:focus-visible/);
});

test('连续两条未识别拒绝暂停时提示受限账号或界面语言', async t => {
    const f = await fixture(t, { selected: [A, B, C], cards: [A, B, C] });
    f.click('#fp_submit');
    f.requests[0].ok({ success: false, error: 'mysterious refusal' });
    await f.advance(8000);
    f.requests[1].ok({ success: false, error: 'mysterious refusal' });
    await f.advance(8000);
    assert.equal(f.requests.length, 2);
    assert.match(f.txt('#fp_progress_wrap') + f.txt('#fp_status') + f.doc.title, /未满 5 美元的受限账号/);
});
