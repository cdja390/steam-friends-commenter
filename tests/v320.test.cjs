'use strict';

/* v3.2.0 回归测试：折叠迷你栏、批量上限、状态筛选、Spintax 试运行预览、暂停/继续、桌面通知、繁中回执识别。 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture, A, B, C, D, E, rate } = require('./fixture.cjs');

const accountB = '12345999999999992';
// 17 位好友 ID：76561198000000000 … 76561198000000011
const batch = Array.from({ length: 12 }, (_, i) => `765611980000000${String(i).padStart(2, '0')}`);
const cjk = /[\u4e00-\u9fff]/;

function makeCard(f, id, { name = '', remark = '' } = {}) {
    const el = f.doc.createElement('div');
    el.className = 'friend_block_v2';
    el.dataset.steamid = id;
    el.innerHTML = '<input type="checkbox"><span class="friend_block_name">' + name +
        (remark ? `<span class="nickname_block">(${remark})</span>` : '') + '</span>';
    return el;
}

async function mount(f, specs) {
    const list = f.find('.friends_content');
    for (const spec of specs) list.append(makeCard(f, spec.id, spec));
    await f.advance(200);
}

/* ══════════════════════════════════════════
   1. 折叠迷你栏
   ══════════════════════════════════════════ */
test('折叠迷你栏：切换类名与 fp_ui_prefs、跨标签 storage 同步，收起发送时进度条仍可见', async t => {
    const f = await fixture(t, { selected: [A, B], cards: [A, B] });
    const gui = f.find('#fp_poster_gui');
    assert.equal(gui.classList.contains('fp-collapsed'), false);
    assert.equal(f.txt('#fp_toggle_collapse').trim(), '收起');

    f.click('#fp_toggle_collapse');
    assert.equal(gui.classList.contains('fp-collapsed'), true);
    assert.equal(f.txt('#fp_toggle_collapse').trim(), '展开');
    assert.equal(f.find('#fp_toggle_collapse').getAttribute('title'), '收起或展开面板（标题与进度条保持可见）');
    assert.deepEqual(f.read('fp_ui_prefs'), { collapsed: true });

    f.click('#fp_toggle_collapse');
    assert.equal(gui.classList.contains('fp-collapsed'), false);
    assert.deepEqual(f.read('fp_ui_prefs'), { collapsed: false });

    // 另一标签页收起/展开：原生 storage 事件即时同步
    f.w.localStorage.setItem('fp_ui_prefs', JSON.stringify({ collapsed: true }));
    f.w.dispatchEvent(new f.w.StorageEvent('storage', { key: 'fp_ui_prefs', storageArea: f.w.localStorage }));
    assert.equal(gui.classList.contains('fp-collapsed'), true);
    f.w.localStorage.setItem('fp_ui_prefs', JSON.stringify({ collapsed: false }));
    f.w.dispatchEvent(new f.w.StorageEvent('storage', { key: 'fp_ui_prefs', storageArea: f.w.localStorage }));
    assert.equal(gui.classList.contains('fp-collapsed'), false);

    // 收起状态下发送：面板主体隐藏，标题与进度条仍在
    f.click('#fp_toggle_collapse');
    assert.equal(gui.classList.contains('fp-collapsed'), true);
    f.click('#fp_submit');
    assert.equal(f.requests.length, 1);
    const wrap = f.find('#fp_progress_wrap');
    assert.notEqual(wrap.style.display, 'none');
    assert.equal(f.find('#fp_panel_body').contains(wrap), false);
    assert.match(f.txt('#fp_progress_text'), /进度 1\/2/);
    assert.equal(gui.classList.contains('fp-collapsed'), true);

    f.requests[0].ok();
    await f.advance(4000);
    f.requests[1].ok();
    assert.match(f.txt('#fp_progress_text'), /发送完毕/);
    assert.notEqual(f.find('#fp_progress_wrap').style.display, 'none');
});

test('折叠状态下点击失败 / 排除 / 待发角标会自动展开面板', async t => {
    const f = await fixture(t, {
        selected: [A, B], cards: [A, B, C], excluded: [C], failed: [[D, '其他拒绝']]
    });
    const gui = f.find('#fp_poster_gui');

    f.click('#fp_toggle_collapse');
    assert.equal(gui.classList.contains('fp-collapsed'), true);
    f.click('.fp-badge-failed');
    assert.equal(gui.classList.contains('fp-collapsed'), false);
    assert.ok(f.find('.fp-retry-all-failed'));

    f.click('#fp_toggle_collapse');
    assert.equal(gui.classList.contains('fp-collapsed'), true);
    f.click('.fp-badge-exclude');
    assert.equal(gui.classList.contains('fp-collapsed'), false);
    assert.equal(f.find('#fp_drawer_advanced').open, true);

    f.click('#fp_toggle_collapse');
    assert.equal(gui.classList.contains('fp-collapsed'), true);
    f.click('.fp-badge-pending');
    assert.equal(gui.classList.contains('fp-collapsed'), false);
    assert.equal(f.requests.length, 1);
    f.click('#fp_abort');
    f.requests[0].ok();
    assert.equal(f.find('#fp_submit').disabled, false);
});

/* ══════════════════════════════════════════
   2. 批量上限
   ══════════════════════════════════════════ */
test('批量上限 10：写入 fp_ui_prefs、切片发送、提示与确认框说明、完成日志及第二批续发', async t => {
    const f = await fixture(t, { selected: batch, cards: batch });
    f.$('#fp_batch_limit').val('10').trigger('change');
    assert.equal(f.read('fp_ui_prefs').batchLimit, 10);
    assert.match(f.txt('#fp_delay_hint'), /单次上限 10 人，余 2 人留待下一批/);

    f.click('#fp_submit');
    assert.match(f.confirms.at(-1), /单次上限 10 人：本次只发送前 10 位，剩余 2 位仍留在选取中/);
    assert.equal(f.find('#fp_batch_limit').disabled, true);
    assert.equal(f.find('#fp_notify').disabled, true);
    for (let i = 0; i < 10; i++) {
        assert.equal(f.requests.length, i + 1, '第 ' + (i + 1) + ' 条');
        f.requests[i].ok();
        if (i < 9) await f.advance(4000);
    }

    assert.deepEqual(f.requests.map(r => r.id), batch.slice(0, 10));
    assert.equal(f.read('fp_selected_ids').length, 12);
    assert.equal(f.read('fp_sent_ids').length, 10);
    assert.match(f.txt('#fp_status'), /单次上限 10 人，剩余 2 人留在选取中待下一批/);
    assert.equal(f.find('#fp_submit').disabled, false);
    assert.equal(f.find('#fp_batch_limit').disabled, false);

    // 第二批：剩余 2 人仍在选取中，第二次点击只派发第一位
    f.click('#fp_submit');
    assert.equal(f.requests.length, 11);
    assert.equal(f.requests[10].id, batch[10]);
    f.requests[10].ok();
    await f.advance(4000);
    assert.equal(f.requests[11].id, batch[11]);
    f.requests[11].ok();
    assert.equal(f.read('fp_sent_ids').length, 12);
});

test('批量上限 20：不切片不提示；显式单条补发不被上限裁剪', async t => {
    const f = await fixture(t, {
        selected: batch, cards: batch, failed: batch.map(id => [id, rate])
    });
    f.$('#fp_batch_limit').val('20').trigger('change');
    assert.equal(f.read('fp_ui_prefs').batchLimit, 20);
    assert.equal(f.txt('#fp_delay_hint').includes('单次上限'), false);

    f.$('#fp_batch_limit').val('10').trigger('change');
    f.click('#fp_view_failed');
    f.click(`.fp-retry-one[data-id="${batch[0]}"]`);
    assert.match(f.confirms.at(-1), /准备重试 1 人/);
    assert.ok(f.confirms.at(-1).includes(batch[0]));
    assert.deepEqual(f.requests.map(r => r.id), [batch[0]]);
    f.requests[0].ok();
    assert.deepEqual(f.read('fp_sent_ids'), [batch[0]]);
});

/* ══════════════════════════════════════════
   3. 好友卡片状态筛选
   ══════════════════════════════════════════ */
test('状态筛选：只加 .fp-filter-hidden 不动内联 display，全部状态互斥且不影响选取记录', async t => {
    const f = await fixture(t, {
        cards: [], selected: [A, B], known: [A, B, C, D, E],
        sent: [C], failed: [[D, '其他拒绝']], excluded: [E]
    });
    await mount(f, [
        { id: A, name: 'Alice' }, { id: B, name: 'Bob' }, { id: C, name: 'Carol' },
        { id: D, name: 'Dave' }, { id: E, name: 'Eve' }
    ]);
    const hidden = () => [A, B, C, D, E].filter(id => f.card(id).classList.contains('fp-filter-hidden'));
    const styles = () => [A, B, C, D, E].map(id => f.card(id).getAttribute('style'));
    const before = styles();

    const pick = name => f.click(`#fp_filter_bar .fp-filter-btn[data-filter="${name}"]`);
    pick('selected');
    assert.deepEqual(hidden(), [C, D, E]);
    pick('pending');
    assert.deepEqual(hidden(), [C, D, E]);
    pick('failed');
    assert.deepEqual(hidden(), [A, B, C, E]);
    assert.equal(f.find('#fp_filter_bar .fp-filter-btn[data-filter="failed"]').classList.contains('is-active'), true);
    pick('hide_excluded');
    assert.deepEqual(hidden(), [E]);
    pick('all');
    assert.deepEqual(hidden(), []);
    assert.deepEqual(styles(), before);
    assert.deepEqual(f.read('fp_selected_ids'), [A, B]);

    // 被筛掉的卡片不参与「反选可见 / 减选可见」
    pick('failed');
    f.click('#fp_invert_sel');
    assert.deepEqual(f.read('fp_selected_ids'), [A, B, D]);
    assert.equal(f.card(A).classList.contains('selected'), true);
    f.click('#fp_select_visible');
    assert.deepEqual(f.read('fp_selected_ids'), [A, B, D]);
    f.click('#fp_unselect_visible');
    assert.deepEqual(f.read('fp_selected_ids'), [A, B]);
    assert.equal(f.card(D).classList.contains('selected'), false);

    // 切换界面语言后筛选保持
    f.$('#fp_lang_select').val('en').trigger('change');
    assert.equal(f.find('#fp_poster_gui').getAttribute('data-lang'), 'en');
    assert.equal(f.find('#fp_filter_bar .fp-filter-btn[data-filter="failed"]').classList.contains('is-active'), true);
    assert.equal(f.txt('#fp_filter_bar .fp-filter-btn[data-filter="failed"]'), 'Failed');
    assert.deepEqual(hidden(), [A, B, C, E]);

    // 切换账号后筛选归零
    f.w.g_steamID = accountB;
    f.w.history.pushState({}, '', '/id/other-account/friends/');
    await f.advance(50);
    assert.equal(f.find('#fp_filter_bar .fp-filter-btn[data-filter="all"]').classList.contains('is-active'), true);
    assert.equal(f.doc.querySelectorAll('.friend_block_v2.fp-filter-hidden').length, 0);
});

/* ══════════════════════════════════════════
   4. Spintax + 试运行预览
   ══════════════════════════════════════════ */
test('Spintax：先解析 {name|朋友} 再抽分支，{name|朋友} 永不被当作 Spintax，Math.random 决定分支', async t => {
    const f = await fixture(t, { cards: [], selected: [A, B], known: [A, B] });
    await mount(f, [
        { id: A, name: 'Alice', remark: '私密备注甲' },
        { id: B, name: '' }
    ]);
    const original = f.w.Math.random;
    let calls = 0;
    f.w.Math.random = () => { calls++; return 0; };

    f.$('#fp_textarea').val('{Hi|Hello} {name|朋友}').trigger('input');
    f.click('#fp_submit');
    assert.equal(f.requests[0].message, 'Hi Alice');
    f.requests[0].ok();
    await f.advance(4000);
    assert.equal(f.requests[1].message, 'Hi 朋友');
    f.requests[1].ok();
    assert.equal(calls > 0, true);

    // {name|朋友} 单独出现时必须整体替换为昵称，而不是抽到 "name" 或 "朋友"
    f.put('fp_selected_ids', [A]);
    f.put('fp_sent_ids', []);
    f.w.Math.random = () => 0.999;
    f.$('#fp_textarea').val('{name|朋友}').trigger('input');
    f.click('#fp_submit');
    assert.equal(f.requests[2].message, 'Alice');
    f.requests[2].ok();

    f.put('fp_sent_ids', []);
    f.$('#fp_textarea').val('{Hi|Hello}').trigger('input');
    f.click('#fp_submit');
    assert.equal(f.requests[3].message, 'Hello');
    f.requests[3].ok();
    f.w.Math.random = original;
});

test('试运行预览：最多 10 位、只显示公开昵称、缺失昵称提示、批量上限说明与换一批', async t => {
    const f = await fixture(t, { cards: [], selected: batch, known: batch });
    const specs = batch.map((id, i) => ({ id, name: `Friend${i}` }));
    specs[0].remark = '私密备注甲';
    specs[4].name = '';
    await mount(f, specs);
    f.$('#fp_batch_limit').val('10').trigger('change');
    f.w.Math.random = () => 0;
    f.$('#fp_textarea').val('{Hi|Hello} {name|朋友}').trigger('input');

    f.click('#fp_preview_btn');
    const box = f.find('#fp_preview_box');
    assert.notEqual(box.style.display, 'none');
    const text = box.textContent;
    assert.match(text, /共 12 位待发（单次上限 10 人，余 2 人下一批）/);
    assert.match(text, /其中 1 位无公开昵称将使用回退称呼/);
    assert.equal(box.querySelectorAll('a[href^="https://steamcommunity.com/profiles/"]').length, 10);
    assert.ok(text.includes('Hi Friend0'));
    assert.ok(text.includes('Hi 朋友'));
    assert.ok(text.includes('[无公开昵称/回退]'));
    assert.equal(text.includes('私密备注甲'), false);
    assert.equal(text.includes('Friend10'), false);
    assert.equal(text.includes('Friend11'), false);
    assert.match(text, /每次预览都会重新抽取 Spintax 随机分支/);
    assert.ok(f.find('#fp_preview_reroll'));
    assert.equal(f.requests.length, 0);

    f.w.Math.random = () => 0.999;
    f.click('#fp_preview_reroll');
    const rerolled = f.find('#fp_preview_box').textContent;
    assert.ok(rerolled.includes('Hello Friend0'));
    assert.equal(rerolled.includes('Hi Friend0'), false);
    assert.equal(rerolled.includes('私密备注甲'), false);
    assert.equal(f.requests.length, 0);
});

/* ══════════════════════════════════════════
   5. 暂停 / 继续
   ══════════════════════════════════════════ */
test('暂停：等待间隔中暂停保留发送锁、可改间隔，继续后按新间隔派发', async t => {
    const f = await fixture(t, { selected: [A, B, C], cards: [A, B, C] });
    f.w.document.title = 'Steam 好友列表';
    f.click('#fp_submit');
    f.requests[0].ok();
    assert.match(f.txt('#fp_progress_text'), /下一条倒计时 4s/);

    f.click('#fp_pause');
    assert.match(f.txt('#fp_progress_text'), /⏸️ 已暂停/);
    assert.equal(f.txt('#fp_pause').trim(), '继续');
    assert.match(f.w.document.title, /^\[⏸️已暂停\] Steam 好友列表$/);
    assert.equal(f.find('#fp_submit').disabled, true);
    assert.match(f.txt('#fp_status'), /已暂停发送，进度与跨标签锁保留/);
    await f.advance(10000);
    assert.equal(f.requests.length, 1);

    f.$('#fp_delay').val('8').trigger('input');
    assert.equal(f.w.localStorage.getItem('fp_delay_sec'), '8');
    assert.match(f.txt('#fp_delay_hint'), /每条间隔 8 秒/);

    f.click('#fp_pause');
    assert.equal(f.requests.length, 2);
    assert.match(f.txt('#fp_status'), /已继续发送/);
    f.requests[1].ok();
    await f.advance(7999);
    assert.equal(f.requests.length, 2);
    await f.advance(1);
    assert.equal(f.requests.length, 3);
    f.requests[2].ok();
    assert.equal(f.find('#fp_submit').disabled, false);
    assert.equal(f.txt('#fp_pause').trim(), '暂停');
});

test('暂停：在途回执完成后停止派发；暂停中中止立即收尾且不丢进度', async t => {
    const f = await fixture(t, { selected: [A, B], cards: [A, B] });
    f.click('#fp_submit');
    f.click('#fp_pause');
    assert.match(f.txt('#fp_status'), /已暂停，等待当前请求回执后停止派发/);
    f.requests[0].ok();
    await f.advance(20000);
    assert.equal(f.requests.length, 1);
    assert.match(f.txt('#fp_progress_text'), /⏸️ 已暂停/);
    assert.equal(f.find('#fp_submit').disabled, true);
    assert.deepEqual(f.read('fp_sent_ids'), [A]);
    f.click('#fp_pause');
    assert.equal(f.requests.length, 2);
    f.requests[1].ok();

    // 等待间隔中暂停后中止
    const g = await fixture(t, { selected: [A, B, C], cards: [A, B, C] });
    g.click('#fp_submit');
    g.requests[0].ok();
    g.click('#fp_pause');
    g.click('#fp_abort');
    assert.equal(g.find('#fp_submit').disabled, false);
    assert.match(g.txt('#fp_progress_text'), /已中止/);
    await g.advance(20000);
    assert.equal(g.requests.length, 1);
    assert.deepEqual(g.read('fp_sent_ids'), [A]);

    // 在途请求暂停后中止：等回执落地再收尾
    const h = await fixture(t, { selected: [A, B], cards: [A, B] });
    h.click('#fp_submit');
    h.click('#fp_pause');
    h.click('#fp_abort');
    assert.equal(h.find('#fp_submit').disabled, true);
    assert.match(h.txt('#fp_status'), /已停止排队，等待当前请求的回执/);
    h.requests[0].ok();
    assert.equal(h.find('#fp_submit').disabled, false);
    assert.match(h.txt('#fp_progress_text'), /已中止/);
    assert.match(h.w.document.title, /^\[⚠️已中止\]/);
});

test('暂停：限频冷却中暂停保留剩余冷却，继续后按剩余时间重试同一好友', async t => {
    const f = await fixture(t, { selected: [A, B], cards: [A, B] });
    f.find('#fp_auto_cooldown').checked = true;
    f.$('#fp_auto_cooldown').trigger('change');
    f.click('#fp_submit');
    f.requests[0].fail(429, { error: 'Too many requests' });
    assert.match(f.txt('#fp_progress_text'), /限频冷却中，65s 后重试/);

    f.click('#fp_pause');
    assert.match(f.txt('#fp_progress_text'), /⏸️ 已暂停/);
    await f.advance(70000);
    assert.equal(f.requests.length, 1);

    f.click('#fp_pause');
    assert.match(f.txt('#fp_progress_text'), /限频冷却中/);
    await f.advance(64000);
    assert.equal(f.requests.length, 1);
    await f.advance(1000);
    assert.equal(f.requests.length, 2);
    assert.equal(f.requests[1].id, A);
    f.requests[1].ok();
    await f.advance(4000);
    assert.equal(f.requests[2].id, B);
    f.requests[2].ok();
});

/* ══════════════════════════════════════════
   5b. 桌面通知
   ══════════════════════════════════════════ */
test('桌面通知：偏好持久化、开启时安全申请权限、完成与停止各通知一次，缺失或抛错都不影响发送', async t => {
    const f = await fixture(t, { selected: [A], cards: [A] });
    const fired = [];
    let asked = 0;
    class FakeNotification {
        constructor(title, options) { fired.push({ title, body: (options && options.body) || '' }); }
    }
    FakeNotification.permission = 'default';
    FakeNotification.requestPermission = () => { asked++; return Promise.resolve('granted'); };
    f.w.Notification = FakeNotification;

    f.find('#fp_notify').checked = true;
    f.$('#fp_notify').trigger('change');
    assert.equal(f.read('fp_ui_prefs').desktopNotify, true);
    assert.equal(asked, 1);

    FakeNotification.permission = 'granted';
    f.click('#fp_submit');
    f.requests[0].ok();
    assert.equal(fired.length, 1);
    assert.equal(fired[0].title, '好友留言已发送完毕');
    assert.match(fired[0].body, /发送完毕/);

    // 任务停止（中止）时换用停止标题
    f.put('fp_selected_ids', [B]);
    f.put('fp_sent_ids', []);
    f.click('#fp_submit');
    f.click('#fp_abort');
    f.requests[1].ok();
    assert.equal(fired.length, 2);
    assert.equal(fired[1].title, '好友留言任务已停止');

    // 浏览器没有 Notification：开关与发送都不抛错，也不通知
    delete f.w.Notification;
    assert.equal(typeof f.w.Notification, 'undefined');
    f.find('#fp_notify').checked = true;
    f.$('#fp_notify').trigger('change');
    f.put('fp_sent_ids', []);
    f.click('#fp_submit');
    f.requests[2].ok();
    assert.equal(fired.length, 2);
    assert.match(f.txt('#fp_progress_text'), /发送完毕/);

    // Notification 构造函数抛错：发送结果照常记录
    f.w.Notification = class {
        constructor() { throw new Error('blocked by browser'); }
        static get permission() { return 'granted'; }
    };
    f.find('#fp_notify').checked = true;
    f.$('#fp_notify').trigger('change');
    f.put('fp_sent_ids', []);
    f.click('#fp_submit');
    f.requests[3].ok();
    assert.equal(fired.length, 2);
    assert.match(f.txt('#fp_progress_text'), /发送完毕/);
    assert.deepEqual(f.read('fp_sent_ids'), [B]);
});

/* ══════════════════════════════════════════
   6. 繁中回执 / 限频 / 登录 + 全英文零 CJK
   ══════════════════════════════════════════ */
async function classifyPhrase(t, phrase) {
    const f = await fixture(t, { cards: [], selected: [A], known: [A] });
    f.find('.friends_content').append(makeCard(f, A, { name: 'Alice' }));
    await f.advance(200);
    f.click('#fp_submit');
    f.requests[0].ok({ success: 0, error: phrase });
    await f.advance(10);
    const failed = f.failMap();
    const state = f.card(A).getAttribute('data-fp-state');
    const verdict = state === 'denied' ? 'denied' : (failed.has(A) ? 'rate' : 'auth');
    return { verdict, log: f.txt('#fp_status'), reason: failed.get(A) || '', idle: f.find('#fp_submit').disabled === false };
}

/* HTTP 403 才会走 requireProfile 分支：拒评正则 + 对方设置正则必须同时命中才算 denied。 */
async function classify403(t, phrase) {
    const f = await fixture(t, { cards: [], selected: [A], known: [A] });
    f.find('.friends_content').append(makeCard(f, A, { name: 'Alice' }));
    await f.advance(200);
    f.click('#fp_submit');
    f.requests[0].fail(403, { success: 0, error: phrase });
    await f.advance(10);
    return {
        state: f.card(A).getAttribute('data-fp-state'),
        log: f.txt('#fp_status'),
        reason: f.failMap().get(A) || ''
    };
}

test('繁中回执与限频提示：与简体完全同判定（拒评 / 限频 / 登录）', async t => {
    const pairs = [
        ['此帳戶的設定不允許新增留言', '此帐户的设置不允许添加留言', 'denied'],
        ['個人設定不可留言', '个人设置不可留言', 'denied'],
        ['留言過於頻繁（HTTP 429）', '留言过于频繁（HTTP 429）', 'rate'],
        ['請先登入', '请先登录', 'auth'],
        ['您的帳戶設定不允許新增留言', '您的帐户设置不允许添加留言', 'auth']
    ];
    const markers = {
        denied: '默认跳过（不可留言）',
        rate: 'Steam 提示留言过于频繁',
        auth: '已暂停，请核对登录账号与权限'
    };
    for (const [traditional, simplified, expected] of pairs) {
        const tw = await classifyPhrase(t, traditional);
        const cn = await classifyPhrase(t, simplified);
        assert.equal(tw.verdict, expected, traditional);
        assert.equal(cn.verdict, expected, simplified);
        assert.equal(tw.verdict, cn.verdict, `${traditional} / ${simplified}`);
        assert.ok(tw.log.includes(markers[expected]), traditional + ' → ' + markers[expected]);
        assert.ok(cn.log.includes(markers[expected]), simplified + ' → ' + markers[expected]);
        assert.equal(tw.idle, true);
        assert.equal(cn.idle, true);
        if (expected === 'denied') assert.equal(tw.reason, traditional);
        if (expected === 'rate') assert.ok(tw.reason.includes(traditional));
        if (expected === 'auth') assert.equal(tw.reason, '');
    }
});

test('英文界面：预览展开、批量上限与通知等新控件可见时，面板内除「简体中文」选项外零 CJK', async t => {
    const f = await fixture(t, {
        cards: [], selected: batch, known: batch,
        beforeBoot: w => { w.document.documentElement.lang = 'en'; }
    });
    await mount(f, batch.map((id, i) => ({ id, name: `Friend${i}` })));
    assert.equal(f.find('#fp_poster_gui').getAttribute('data-lang'), 'en');

    f.$('#fp_batch_limit').val('10').trigger('change');
    f.find('#fp_notify').checked = true;
    f.$('#fp_notify').trigger('change');
    f.find('#fp_drawer_advanced').open = true;
    f.find('#fp_drawer_help').open = true;
    f.$('#fp_textarea').val('{Hi|Hello} {name|friend}').trigger('input');
    f.click('#fp_preview_btn');
    assert.notEqual(f.find('#fp_preview_box').style.display, 'none');
    assert.match(f.txt('#fp_preview_box'), /12 pending recipient\(s\) \(batch cap 10, 2 for next batch\)/);
    assert.equal(f.txt('#fp_pause').trim(), 'Pause');
    assert.equal(f.txt('#fp_batch_limit option[value="10"]').trim(), '10');

    const clone = f.find('#fp_poster_gui').cloneNode(true);
    clone.querySelector('#fp_lang_select option[value="zh"]').remove();
    const text = clone.textContent || '';
    assert.equal(cjk.test(text), false, '泄漏：' + (text.match(/[\u4e00-\u9fff]+/) || [''])[0]);
    for (const el of clone.querySelectorAll('[title], [placeholder]')) {
        for (const attr of ['title', 'placeholder']) {
            const value = el.getAttribute(attr) || '';
            assert.equal(cjk.test(value), false, attr + ' 泄漏：' + value);
        }
    }
});

/* ══════════════════════════════════════════
   7. Codex 复核：6 项边界情况修复
   ══════════════════════════════════════════ */

test('空白 Spintax 分支：确认前拦截，绝不用空白留言占用 fp_inflight 或发请求', async t => {
    const f = await fixture(t, { cards: [], selected: [A, B], known: [A, B] });
    await mount(f, [{ id: A, name: 'Alice' }, { id: B, name: 'Bob' }]);

    const confirmsBefore = f.confirms.length;
    for (const template of ['{Hi|   }', '{Hi| }', '{ |Hi}']) {
        f.$('#fp_textarea').val(template).trigger('input');
        f.click('#fp_submit');
        assert.equal(f.alerts.at(-1), '请先填写留言内容', template);
        assert.equal(f.confirms.length, confirmsBefore, template);
        assert.equal(f.requests.length, 0, template);
        assert.equal(f.w.localStorage.getItem('fp_inflight:' + f.w.g_steamID), null, template);
    }

    // 非空白分支照常发送
    f.$('#fp_textarea').val('{Hi|Hello}').trigger('input');
    f.click('#fp_submit');
    assert.equal(f.requests.length, 1);
    assert.match(f.requests[0].message, /^(?:Hi|Hello)$/);
    f.requests[0].ok();
    await f.advance(4000);
    f.requests[1].ok();
    assert.deepEqual(f.read('fp_sent_ids').sort(), [A, B].sort());
});

test('派发前渲染为空：直接跳过该好友，不写 fp_inflight、不发 $.ajax、不产生失败记录', async t => {
    const f = await fixture(t, { cards: [], selected: [A, B], known: [A, B] });
    await mount(f, [{ id: A, name: 'Alice' }, { id: B, name: 'Bob' }]);
    const inflightKey = 'fp_inflight:' + f.w.g_steamID;
    f.$('#fp_textarea').val('{name}').trigger('input');
    f.click('#fp_submit');
    assert.match(f.confirms.at(-1), /首条渲染预览：Alice/);
    assert.equal(f.requests.length, 1);
    assert.equal(f.requests[0].message, 'Alice');

    // 模拟发送途中 Steam 重绘列表 + 昵称缓存条目失效：B 在派发时已读不到昵称
    f.requests[0].ok();
    f.card(B).remove();
    const mapProto = f.w.Map.prototype;
    const realGet = mapProto.get;
    mapProto.get = function (key) {
        return key === B ? undefined : realGet.call(this, key);
    };
    try {
        await f.advance(4000);
    } finally {
        mapProto.get = realGet;
    }

    assert.equal(f.requests.length, 1, '空白留言不得发出请求');
    assert.ok(f.requests.every(r => r.message.trim()), '每条请求都必须带非空正文');
    assert.equal(f.w.localStorage.getItem(inflightKey), null, '跳过时不得残留 fp_inflight');
    assert.equal(f.failMap().has(B), false, '跳过不等于失败，不得写入失败记录');
    assert.match(f.txt('#fp_status'), /渲染后留言为空/);
    assert.equal(f.find('#fp_submit').disabled, false);
    assert.deepEqual(f.read('fp_sent_ids'), [A]);
});

test('昵称注入在 Spintax 之后：昵称里的 {Alpha|Beta} 按字面渲染，不被二次抽分支', async t => {
    const f = await fixture(t, { cards: [], selected: [A], known: [A] });
    await mount(f, [{ id: A, name: 'User {Alpha|Beta}' }]);
    const original = f.w.Math.random;
    f.w.Math.random = () => 0;
    try {
        f.$('#fp_textarea').val('{Hi|Hello} {name}').trigger('input');
        f.click('#fp_submit');
        assert.equal(f.requests[0].message, 'Hi User {Alpha|Beta}');
        assert.match(f.confirms.at(-1), /首条渲染预览：Hi User \{Alpha\|Beta\}/);
        f.requests[0].ok();
    } finally {
        f.w.Math.random = original;
    }
    assert.deepEqual(f.read('fp_sent_ids'), [A]);
});

test('跨标签偏好：发送/暂停期间改动 fp_ui_prefs，收尾时按持久化值重刷面板且保留进度', async t => {
    const f = await fixture(t, { selected: [A, B], cards: [A, B] });
    f.click('#fp_submit');
    assert.equal(f.requests.length, 1);
    f.click('#fp_pause');
    assert.equal(f.txt('#fp_pause').trim(), '继续');

    // 另一个标签页改偏好：发送中的 storage 事件被忽略，收尾必须补齐
    f.w.localStorage.setItem('fp_ui_prefs', JSON.stringify({
        collapsed: true, batchLimit: 10, desktopNotify: true, jitter: true, autoCooldown: true, lang: 'zh'
    }));
    f.w.dispatchEvent(new f.w.StorageEvent('storage', { key: 'fp_ui_prefs', storageArea: f.w.localStorage }));
    assert.equal(f.find('#fp_poster_gui').classList.contains('fp-collapsed'), false);
    assert.equal(f.find('#fp_notify').checked, false);
    assert.equal(f.find('#fp_batch_limit').value, '0');

    f.click('#fp_abort');
    f.requests[0].ok();
    await f.advance(10);

    assert.equal(f.find('#fp_poster_gui').classList.contains('fp-collapsed'), true);
    assert.equal(f.txt('#fp_toggle_collapse').trim(), '展开');
    assert.equal(f.find('#fp_batch_limit').value, '10');
    assert.equal(f.find('#fp_batch_limit').disabled, false);
    assert.equal(f.find('#fp_notify').checked, true);
    assert.equal(f.find('#fp_jitter').checked, true);
    assert.equal(f.find('#fp_auto_cooldown').checked, true);
    assert.equal(f.find('#fp_lang_select').value, 'zh');
    // 进度条与日志不被偏好同步冲掉
    assert.notEqual(f.find('#fp_progress_wrap').style.display, 'none');
    assert.match(f.txt('#fp_progress_text'), /已中止/);
    assert.match(f.txt('#fp_status'), /已中止|已停止/);
});

test('状态筛选抗重绘：Steam 覆盖 class 后重新应用筛选；发送中插入的卡片只同步显示', async t => {
    const f = await fixture(t, { cards: [], selected: [A], known: [A, B, C] });
    await mount(f, [{ id: A, name: 'Alice' }, { id: B, name: 'Bob' }, { id: C, name: 'Carol' }]);
    const hidden = () => [A, B, C].filter(id => f.card(id).classList.contains('fp-filter-hidden'));

    f.click('#fp_filter_bar .fp-filter-btn[data-filter="selected"]');
    assert.deepEqual(hidden(), [B, C]);

    // Steam 重绘：整串覆盖 className，.fp-filter-hidden 被抹掉
    f.card(C).className = 'friend_block_v2';
    assert.deepEqual(hidden(), [B]);
    await f.advance(50);
    assert.deepEqual(hidden(), [B, C], '重绘后应重新应用筛选');
    assert.deepEqual(f.read('fp_selected_ids'), [A], '重绘不得改写选取');

    // 发送中插入新卡片：只加筛选标记，不写 Store / KnownStore
    f.click('#fp_submit');
    assert.equal(f.requests.length, 1);
    f.find('.friends_content').append(makeCard(f, D, { name: 'Dave' }));
    await f.advance(50);
    assert.equal(f.card(D).classList.contains('fp-filter-hidden'), true);
    assert.equal(f.read('fp_known_ids').includes(D), false);
    assert.deepEqual(f.read('fp_selected_ids'), [A]);
    f.requests[0].ok();
    await f.advance(10);
    assert.equal(f.card(D).classList.contains('fp-filter-hidden'), true);
});

test('SPA 重建：暂停中面板被替换后重新注入，仍显示「继续」/「Resume」并保留进度', async t => {
    const f = await fixture(t, { selected: [A, B], cards: [A, B] });
    f.click('#fp_submit');
    f.click('#fp_pause');
    assert.equal(f.txt('#fp_pause').trim(), '继续');

    f.find('#fp_poster_gui').remove();
    await f.advance(500);
    assert.ok(f.find('#fp_poster_gui'), '面板应被重新注入');
    assert.equal(f.txt('#fp_pause').trim(), '继续');
    assert.equal(f.find('#fp_pause').disabled, false);
    assert.match(f.txt('#fp_progress_text'), /已暂停/);
    assert.notEqual(f.find('#fp_progress_wrap').style.display, 'none');

    const g = await fixture(t, {
        selected: [A, B], cards: [A, B],
        beforeBoot: w => { w.document.documentElement.lang = 'en'; }
    });
    g.click('#fp_submit');
    g.click('#fp_pause');
    assert.equal(g.txt('#fp_pause').trim(), 'Resume');
    g.find('#fp_poster_gui').remove();
    await g.advance(500);
    assert.equal(g.txt('#fp_pause').trim(), 'Resume');
    assert.match(g.txt('#fp_progress_text'), /Paused/);
});

test('繁中新增变体：您必須先登入 判登录失效；該使用者的個人資料不允許新增留言 同时命中拒评与对方设置', async t => {
    const login = await classifyPhrase(t, '您必須先登入');
    assert.equal(login.verdict, 'auth');
    assert.match(login.log, /已暂停，请核对登录账号与权限/);
    assert.equal(login.reason, '');
    assert.equal(login.idle, true);

    const mustLogin = await classifyPhrase(t, '必須先登入');
    assert.equal(mustLogin.verdict, 'auth');
    assert.equal(mustLogin.reason, '');

    // 200 回执路径：拒评正则命中
    const denied = await classifyPhrase(t, '該使用者的個人資料不允許新增留言');
    assert.equal(denied.verdict, 'denied');
    assert.equal(denied.reason, '該使用者的個人資料不允許新增留言');
    assert.match(denied.log, /默认跳过（不可留言）/);

    // 403 路径：requireProfile 分支也必须命中，否则会被误判为 auth
    const forbidden = await classify403(t, '該使用者的個人資料不允許新增留言');
    assert.equal(forbidden.state, 'denied');
    assert.match(forbidden.reason, /該使用者的個人資料不允許新增留言/);

    // 本人帐号设置仍归 auth，不能被对方设置分支吞掉
    const own = await classify403(t, '您的帳戶設定不允許新增留言');
    assert.notEqual(own.state, 'denied');
});

test('单次上限：等待合计按本批派发人数计算，与确认框一致；预览箱打开后随草稿实时刷新', async t => {
    const ids = Array.from({ length: 13 }, (_, i) => `765611980000000${String(i).padStart(2, '0')}`);
    const f = await fixture(t, { cards: [], selected: ids, known: ids });
    await mount(f, ids.map((id, i) => ({ id, name: `Friend${i}` })));

    f.$('#fp_batch_limit').val('10').trigger('change');
    const hint = f.txt('#fp_delay_hint');
    assert.match(hint, /当前待发 13 人/);
    assert.match(hint, /间隔合计 36 秒/);
    assert.match(hint, /单次上限 10 人，余 3 人留待下一批/);

    // 预览箱打开后：改文案 / 改上限都即时重绘，无需手动点「换一批示例」
    f.click('#fp_preview_btn');
    assert.notEqual(f.find('#fp_preview_box').style.display, 'none');
    assert.ok(f.txt('#fp_preview_box').includes('offline fixture'));
    f.$('#fp_textarea').val('实时刷新文案 {name|朋友}').trigger('input');
    assert.ok(f.txt('#fp_preview_box').includes('实时刷新文案 Friend0'));
    f.$('#fp_batch_limit').val('0').trigger('change');
    assert.match(f.txt('#fp_preview_box'), /共 13 位待发/);
    assert.match(f.txt('#fp_delay_hint'), /当前待发 13 人/);
    assert.equal(f.txt('#fp_delay_hint').includes('单次上限'), false);

    f.$('#fp_batch_limit').val('10').trigger('change');
    assert.match(f.txt('#fp_preview_box'), /共 13 位待发（单次上限 10 人，余 3 人下一批）/);
    f.click('#fp_clear_msg');
    assert.ok(f.txt('#fp_preview_box').includes('请先填写留言内容'));

    f.$('#fp_textarea').val('{Hi|Hello}').trigger('input');
    f.click('#fp_submit');
    assert.match(f.confirms.at(-1), /准备发送 10 人/);
    assert.match(f.confirms.at(-1), /间隔合计 36 秒/);
    f.click('#fp_abort');
    f.requests[0].ok();
    await f.advance(10);
});

test('单次上限为 0 时等待合计文案与 v3.1.0 完全一致', async t => {
    const f = await fixture(t, { selected: [A, B, C], cards: [A, B, C] });
    assert.equal(f.txt('#fp_delay_hint'), '每条间隔 4 秒 · 当前待发 3 人，间隔合计 8 秒（另计请求耗时）');
    assert.equal(f.find('#fp_batch_limit').value, '0');
    f.$('#fp_delay').val('6').trigger('input');
    assert.equal(f.txt('#fp_delay_hint'), '每条间隔 6 秒 · 当前待发 3 人，间隔合计 12 秒（另计请求耗时）');
});
