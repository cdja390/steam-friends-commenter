'use strict';

/* v3.3.0 回归测试：发前读板防重（#fp_board_check）与「回执待核实」一键核验（.fp-verify-uncertain）。 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture, seedReceipts, A, B, C, D, rate, unknown } = require('./fixture.cjs');

const cjk = /[\u4e00-\u9fff]/;
const DAY = 86400;
// 可由 data-miniprofile 反推的账号（76561197960265728 + 39734273），用于验证小号 ID 反查。
const REAL_ACCOUNT = '76561198000000001';
const REAL_MINI = '39734273';

const ago = sec => Math.floor(Date.now() / 1000) - sec;
const profileHref = id => `https://steamcommunity.com/profiles/${id}/`;
const inflightKey = f => 'fp_inflight:' + f.w.g_steamID;

/* 单条留言板 HTML：作者优先用 data-miniprofile，其次 /profiles/<id> 回退。 */
function comment(spec = {}) {
    const attrs = [];
    if (spec.mp !== undefined) attrs.push(`data-miniprofile="${spec.mp}"`);
    if (spec.href !== undefined) attrs.push(`href="${spec.href}"`);
    const author = `<a class="commentthread_author_link" ${attrs.join(' ')}>${spec.name || 'Someone'}</a>`;
    const stamp = spec.ts === undefined
        ? ''
        : `<span class="commentthread_comment_timestamp" data-timestamp="${spec.ts}">time</span>`;
    return `<div class="commentthread_comment">${author}${stamp}` +
        `<div class="commentthread_comment_text">${spec.text || ''}</div></div>`;
}

const own = (id, text, ts) => comment({ href: profileHref(id), ts, text });
const html = (...items) => items.join('');

/* 在 fixture 的 POST 断言之上拦截 GET 留言板读取，POST 仍交回原始 $.ajax 以保留全部既有不变量。 */
function board(f) {
    const original = f.$.ajax;
    const calls = [];
    f.$.ajax = function (opts) {
        if (!opts || opts.type !== 'GET') return original.apply(this, arguments);
        assert.equal(opts.timeout, 25000);
        assert.equal(opts.dataType, 'json');
        assert.equal(opts.data.start, 0);
        assert.equal(opts.data.count, 6);
        const match = /^https:\/\/steamcommunity\.com\/comment\/Profile\/render\/(\d{17})\/-1\/$/.exec(String(opts.url));
        assert.ok(match, 'Unexpected GET url: ' + opts.url);
        const deferred = f.$.Deferred();
        const rec = {
            id: match[1], settled: false,
            ok(commentsHtml, total = 0) {
                assert.equal(rec.settled, false, 'GET already settled');
                rec.settled = true;
                deferred.resolve({ success: 1, comments_html: commentsHtml, total_count: total }, 'success', { status: 200 });
            },
            fail(status, extra = {}) {
                assert.equal(rec.settled, false, 'GET already settled');
                rec.settled = true;
                deferred.reject({
                    status,
                    statusText: extra.statusText || 'error',
                    responseJSON: extra.json,
                    responseText: extra.responseText || '',
                    responseURL: extra.responseURL || '',
                    getResponseHeader: name => (extra.headers && extra.headers[name]) || null
                }, extra.textStatus || 'error', extra.statusText || 'error');
            }
        };
        calls.push(rec);
        return deferred.promise();
    };
    return calls;
}

/* 可控的 Web Locks 桩：真实复现「回调返回的 Promise 未结算即继续持锁」的语义。 */
function installLocks(w) {
    const held = new Set();
    const api = {
        held,
        request(name, opts, fn) {
            if (held.has(name)) return Promise.resolve().then(() => fn(null));
            held.add(name);
            let out;
            try {
                out = fn({ name });
            } catch (err) {
                held.delete(name);
                return Promise.reject(err);
            }
            return Promise.resolve(out).then(
                value => { held.delete(name); return value; },
                err => { held.delete(name); throw err; }
            );
        }
    };
    w.navigator.locks.request = api.request;
    return api;
}

/* 让某个 localStorage 键写入直接失败（模拟配额 / 存储被禁用），返回恢复函数。 */
function breakStorageKey(w, key) {
    const proto = Object.getPrototypeOf(w.localStorage);
    const original = proto.setItem;
    proto.setItem = function (k, v) {
        if (String(k) === key) throw new Error('QuotaExceededError');
        return original.call(this, k, v);
    };
    return () => { proto.setItem = original; };
}

/* ══════════════════════════════════════════
   1. 默认 off：零 GET，偏好持久化 / 禁用 / 跨标签同步
   ══════════════════════════════════════════ */
test('默认 off：发送全程零留言板 GET，偏好持久化、发送中禁用、跨标签 storage 同步', async t => {
    const f = await fixture(t, { selected: [A, B], cards: [A, B] });
    const gets = board(f);
    assert.equal(f.find('#fp_board_check').value, 'off');
    assert.equal(f.txt('#fp_board_check option[value="off"]').trim(), '关闭发前读板防重');
    assert.equal(f.find('#fp_board_check').disabled, false);

    f.click('#fp_submit');
    assert.equal(gets.length, 0, 'off 模式不得发出留言板 GET');
    assert.equal(f.requests.length, 1);
    assert.equal(f.find('#fp_board_check').disabled, true, '发送中必须禁用读板选项');
    f.requests[0].ok();
    await f.advance(4000);
    assert.equal(gets.length, 0);
    f.requests[1].ok();
    assert.deepEqual(f.read('fp_sent_ids').sort(), [A, B].sort());
    assert.equal(f.find('#fp_board_check').disabled, false);
    assert.equal(f.find('#fp_board_check').value, 'off');
    assert.equal(f.read('fp_ui_prefs').boardCheck, undefined);

    // 偏好持久化：切换即写入 fp_ui_prefs，其它偏好写入不会覆盖它
    f.$('#fp_board_check').val('1d').trigger('change');
    assert.deepEqual(f.read('fp_ui_prefs'), { boardCheck: '1d' });
    f.click('#fp_toggle_collapse');
    assert.deepEqual(f.read('fp_ui_prefs'), { boardCheck: '1d', collapsed: true });

    // 跨标签：另一标签页改偏好后本页 <select> 原生 storage 事件同步
    f.w.localStorage.setItem('fp_ui_prefs', JSON.stringify({ boardCheck: '30d' }));
    f.w.dispatchEvent(new f.w.StorageEvent('storage', { key: 'fp_ui_prefs', storageArea: f.w.localStorage }));
    assert.equal(f.find('#fp_board_check').value, '30d');
    // 非法值回落 off，不写入脏值
    f.w.localStorage.setItem('fp_ui_prefs', JSON.stringify({ boardCheck: 'bogus' }));
    f.w.dispatchEvent(new f.w.StorageEvent('storage', { key: 'fp_ui_prefs', storageArea: f.w.localStorage }));
    assert.equal(f.find('#fp_board_check').value, 'off');

    // 新会话按持久化偏好渲染控件
    const g = await fixture(t, {
        selected: [A], cards: [A],
        beforeBoot: w => w.localStorage.setItem('fp_ui_prefs', JSON.stringify({ boardCheck: '7d' }))
    });
    assert.equal(g.find('#fp_board_check').value, '7d');
    assert.equal(g.txt('#fp_board_check option[value="7d"]').trim(), '查最新6条：7天内已留跳过');
});

/* ══════════════════════════════════════════
   2. 离屏解析安全与作者匹配
   ══════════════════════════════════════════ */
test('离屏解析：script/style/img onerror 不执行且清理干净、br 归一空格，昵称改动仍按 data-miniprofile 命中', async t => {
    const f = await fixture(t, { account: REAL_ACCOUNT, selected: [A, B, C], cards: [A, B, C] });
    const gets = board(f);
    f.$('#fp_board_check').val('same').trigger('change');
    f.$('#fp_textarea').val('hello world').trigger('input');
    f.click('#fp_submit');

    // A：data-miniprofile 命中本人（显示名与好友昵称无关），文案夹带 script/style/img onerror/br
    gets[0].ok(comment({
        mp: REAL_MINI, name: 'RenamedAccount', ts: ago(60),
        text: '<script>window.__fpPwned = 1</script>hello<br>world' +
            '<style>.fp-x{color:red}</style><img src=x onerror="window.__fpPwned = 2">'
    }));
    assert.equal(f.w.__fpPwned, undefined, '留言板 HTML 中的脚本绝不能执行');
    assert.equal(f.doc.querySelectorAll('.commentthread_comment').length, 0, '解析结果绝不挂载到 document');
    assert.equal(f.requests.length, 0, '本人同文案必须跳过');
    assert.deepEqual(f.read('fp_sent_ids'), [A]);

    await f.advance(4000);
    // B：无 data-miniprofile，靠 /profiles/<id> 回退命中本人
    gets[1].ok(own(f.w.g_steamID, 'hello   world', ago(120)));
    assert.equal(f.requests.length, 0);
    assert.deepEqual(f.read('fp_sent_ids'), [A, B]);

    await f.advance(4000);
    // C：只有其他用户发了同文案，必须照常发送
    gets[2].ok(comment({ mp: '1000', name: 'OtherGuy', ts: ago(60), text: 'hello world' }));
    assert.equal(f.requests.length, 1);
    assert.equal(f.requests[0].id, C);
    assert.equal(f.requests[0].message, 'hello world');
    assert.equal(f.w.__fpPwned, undefined);
    assert.equal(f.doc.querySelectorAll('.commentthread_comment').length, 0);
    f.requests[0].ok();
    assert.deepEqual(f.read('fp_sent_ids').sort(), [A, B, C].sort());
});

test('解析容错：非法 data-miniprofile 不抛 BigInt 且不误判，回退 /profiles 仍可命中本人', async t => {
    const f = await fixture(t, { selected: [A, B, C], cards: [A, B, C] });
    const gets = board(f);
    f.$('#fp_board_check').val('same').trigger('change');
    f.$('#fp_textarea').val('hello').trigger('input');
    f.click('#fp_submit');

    // A：14 位非法 miniprofile 且没有 /profiles 链接 → 作者未知，不得当成本人
    gets[0].ok(comment({ mp: '99999999999999', ts: ago(60), text: 'hello' }));
    assert.equal(f.requests.length, 1);
    assert.equal(f.requests[0].id, A);
    f.requests[0].ok();

    await f.advance(4000);
    // B：超出 uint32 的 miniprofile + 本人 /profiles 链接 → 回退命中
    gets[1].ok(comment({ mp: '4294967296', href: profileHref(f.w.g_steamID), ts: ago(60), text: 'hello' }));
    assert.equal(f.requests.length, 1, '回退 /profiles 命中本人时必须跳过');
    assert.deepEqual(f.read('fp_sent_ids'), [A, B]);

    await f.advance(4000);
    // C：非数字 miniprofile（"abc" / "0"）都不得抛错，回退命中本人
    gets[2].ok(html(
        comment({ mp: 'abc', href: profileHref(f.w.g_steamID), ts: ago(60), text: 'hello' }),
        comment({ mp: '0', href: profileHref(f.w.g_steamID), ts: ago(60), text: 'hello' })
    ));
    assert.equal(f.requests.length, 1);
    assert.deepEqual(f.read('fp_sent_ids'), [A, B, C]);
    assert.equal(f.find('#fp_submit').disabled, false);
});

/* ══════════════════════════════════════════
   3. same / 1d / 7d / 30d 判重
   ══════════════════════════════════════════ */
test('same：命中本人同文案（空白归一）跳过并写 SentStore/清 FailedStore，他人同文案或本人旧文案照常发送', async t => {
    const f = await fixture(t, { selected: [A, B, C], cards: [A, B, C], failed: [[A, rate]] });
    const gets = board(f);
    f.$('#fp_board_check').val('same').trigger('change');
    f.$('#fp_textarea').val('hello   world').trigger('input');
    f.click('#fp_submit');
    assert.match(f.confirms.at(-1), /发前读板防重已开启（查最新6条：同文案跳过）/);

    // A：本人留言仅空白差异 → 归一后命中，跳过且清掉原有失败记录
    gets[0].ok(own(f.w.g_steamID, 'hello\n   world', ago(60)));
    assert.equal(f.requests.length, 0, '本人同文案不得发送');
    assert.equal(f.w.localStorage.getItem(inflightKey(f)), null, '跳过时不得写 fp_inflight');
    assert.deepEqual(f.read('fp_sent_ids'), [A]);
    assert.equal(f.failMap().has(A), false, '跳过必须从 FailedStore 移除');
    assert.equal(f.card(A).getAttribute('data-fp-state'), 'sent');
    assert.match(f.txt('#fp_status'), /留言板已有相同或近期留言（查最新6条：同文案跳过），已跳过本条/);

    // B：只有其他用户发了同一句 → 不算重复
    await f.advance(4000);
    gets[1].ok(comment({ mp: '1000', ts: ago(60), text: 'hello world' }));
    assert.equal(f.requests.length, 1);
    assert.equal(f.requests[0].id, B);
    f.requests[0].ok();

    // C：本人旧文案不同 → 照常发送
    await f.advance(4000);
    gets[2].ok(own(f.w.g_steamID, 'hello old world', ago(60)));
    assert.equal(f.requests.length, 2);
    assert.equal(f.requests[1].id, C);
    f.requests[1].ok();
    assert.deepEqual(f.read('fp_sent_ids').sort(), [A, B, C].sort());
});

for (const [mode, inside, outside] of [['1d', 3600, 2 * DAY], ['7d', 2 * DAY, 10 * DAY], ['30d', 10 * DAY, 40 * DAY]]) {
    test(`发前读板 ${mode}：窗口内本人留言跳过并写 SentStore/清 FailedStore，窗口外照常发送`, async t => {
        const f = await fixture(t, { selected: [A, B], cards: [A, B], failed: [[A, rate]] });
        const gets = board(f);
        f.$('#fp_board_check').val(mode).trigger('change');
        assert.equal(f.read('fp_ui_prefs').boardCheck, mode);
        f.$('#fp_textarea').val('hello').trigger('input');
        f.click('#fp_submit');
        assert.match(f.confirms.at(-1), new RegExp('发前读板防重已开启（' +
            f.txt(`#fp_board_check option[value="${mode}"]`).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '）'));

        gets[0].ok(own(f.w.g_steamID, 'hello', ago(inside)));
        assert.equal(f.requests.length, 0, mode + ' 窗口内本人留言必须跳过');
        assert.equal(f.w.localStorage.getItem(inflightKey(f)), null);
        assert.deepEqual(f.read('fp_sent_ids'), [A]);
        assert.equal(f.failMap().has(A), false);

        await f.advance(4000);
        gets[1].ok(own(f.w.g_steamID, 'hello', ago(outside)));
        assert.equal(f.requests.length, 1, mode + ' 窗口外必须照常发送');
        assert.equal(f.requests[0].id, B);
        f.requests[0].ok();
        assert.deepEqual(f.read('fp_sent_ids').sort(), [A, B].sort());
    });
}

/* ══════════════════════════════════════════
   4. 读板失败的保守处理
   ══════════════════════════════════════════ */
test('读板失败：500 / 超时不发 POST、不写 fp_inflight、不写 Sent/Failed，连续两条即暂停', async t => {
    const f = await fixture(t, { selected: [A, B, C], cards: [A, B, C] });
    const gets = board(f);
    f.$('#fp_board_check').val('1d').trigger('change');
    f.click('#fp_submit');

    gets[0].fail(500, { json: { success: 0, error: 'internal error' } });
    assert.equal(f.requests.length, 0);
    assert.equal(f.w.localStorage.getItem(inflightKey(f)), null);
    assert.deepEqual(f.read('fp_sent_ids'), []);
    assert.deepEqual(f.read('fp_failed_ids'), []);
    assert.match(f.txt('#fp_status'), /留言板读取失败，已跳过且未写入任何记录（连续两条会暂停）/);
    assert.equal(f.find('#fp_submit').disabled, true, '单次读板失败不暂停');

    await f.advance(4000);
    gets[1].fail(0, { textStatus: 'timeout' });
    assert.equal(gets.length, 2);
    assert.equal(f.requests.length, 0);
    assert.equal(f.w.localStorage.getItem(inflightKey(f)), null);
    assert.deepEqual(f.read('fp_sent_ids'), []);
    assert.deepEqual(f.read('fp_failed_ids'), []);
    assert.match(f.txt('#fp_status'), /连续两条留言板读取失败/);
    assert.match(f.txt('#fp_progress_text'), /连续两条留言板读取失败/);
    assert.equal(f.find('#fp_submit').disabled, false, '暂停后必须可重新开始');

    // 畸形响应（缺少 comments_html）同样保守跳过，只累计一条错误
    const g = await fixture(t, { selected: [A], cards: [A] });
    const ggets = board(g);
    g.$('#fp_board_check').val('7d').trigger('change');
    g.click('#fp_submit');
    ggets[0].ok(undefined);
    assert.equal(g.requests.length, 0);
    assert.equal(g.w.localStorage.getItem(inflightKey(g)), null);
    assert.deepEqual(g.read('fp_sent_ids'), []);
    assert.deepEqual(g.read('fp_failed_ids'), []);
    assert.match(g.txt('#fp_status'), /留言板读取失败/);
    assert.equal(g.find('#fp_submit').disabled, false);
});

/* ══════════════════════════════════════════
   5. 限频 / 登录 / 拒评
   ══════════════════════════════════════════ */
test('429：开启自动冷却 65 秒后重试同一好友，未开启首次即暂停，冷却后再次 429 暂停', async t => {
    const f = await fixture(t, { selected: [A], cards: [A] });
    const gets = board(f);
    f.find('#fp_auto_cooldown').checked = true;
    f.$('#fp_auto_cooldown').trigger('change');
    assert.equal(f.read('fp_ui_prefs').autoCooldown, true);
    f.$('#fp_board_check').val('1d').trigger('change');
    f.click('#fp_submit');

    gets[0].fail(429, { json: { success: 0, error: '留言过于频繁' } });
    assert.equal(f.requests.length, 0);
    assert.match(f.txt('#fp_status'), /触发限频，自动冷却 65 秒后重试当前好友/);
    assert.match(f.txt('#fp_progress_text'), /限频冷却中/);
    await f.advance(64000);
    assert.equal(gets.length, 1, '65 秒冷却期内不得重试');
    await f.advance(1000);
    assert.equal(gets.length, 2);
    assert.equal(gets[1].id, A);
    gets[1].ok('');
    assert.equal(f.requests.length, 1);
    assert.equal(f.requests[0].id, A);
    f.requests[0].ok();

    // 冷却后仍然 429 → 停止
    const g = await fixture(t, { selected: [A], cards: [A] });
    const ggets = board(g);
    g.find('#fp_auto_cooldown').checked = true;
    g.$('#fp_auto_cooldown').trigger('change');
    g.$('#fp_board_check').val('1d').trigger('change');
    g.click('#fp_submit');
    ggets[0].fail(429, { json: { success: 0, error: '留言过于频繁' } });
    await g.advance(65000);
    ggets[1].fail(429, { json: { success: 0, error: '留言过于频繁' } });
    assert.equal(g.requests.length, 0);
    assert.match(g.txt('#fp_status'), /冷却后仍触发限频/);
    assert.equal(g.find('#fp_submit').disabled, false);

    // 未开启自动冷却：首次 429 立即暂停
    const h = await fixture(t, { selected: [A], cards: [A] });
    const hgets = board(h);
    h.$('#fp_board_check').val('1d').trigger('change');
    h.click('#fp_submit');
    hgets[0].fail(429, { json: { success: 0, error: '留言过于频繁' } });
    assert.equal(h.requests.length, 0);
    assert.match(h.txt('#fp_status'), /已暂停，Steam 提示留言过于频繁/);
    assert.equal(h.find('#fp_submit').disabled, false);
});

test('401 / 登录页 / 登录提示：读板暂停且不写任何记录', async t => {
    const cases = [
        ['HTTP 401', { status: 401, json: { success: 0 } }],
        ['登录页表单', { status: 403, responseText: '<html><body><form id="login_form" action="/login/home/"></form></body></html>' }],
        ['登录提示', { status: 200, json: { success: 0, error: '请先登录' } }]
    ];
    for (const [label, failure] of cases) {
        const f = await fixture(t, { selected: [A], cards: [A] });
        const gets = board(f);
        f.$('#fp_board_check').val('1d').trigger('change');
        f.click('#fp_submit');
        gets[0].fail(failure.status, failure);
        assert.equal(f.requests.length, 0, label);
        assert.equal(f.w.localStorage.getItem(inflightKey(f)), null, label);
        assert.deepEqual(f.read('fp_sent_ids'), [], label);
        assert.deepEqual(f.read('fp_failed_ids'), [], label);
        assert.match(f.txt('#fp_status'), /已暂停，请核对登录账号与权限/, label);
        assert.equal(f.find('#fp_submit').disabled, false, label);
    }
});

test('403 拒评：写入 FailedStore 且不发 POST', async t => {
    const f = await fixture(t, { selected: [A], cards: [A] });
    const gets = board(f);
    f.$('#fp_board_check').val('1d').trigger('change');
    f.click('#fp_submit');
    gets[0].fail(403, { json: { success: 0, error: '此帐户的设置不允许添加留言' } });
    assert.equal(f.requests.length, 0);
    assert.equal(f.w.localStorage.getItem(inflightKey(f)), null);
    assert.deepEqual(f.read('fp_sent_ids'), []);
    assert.match(f.failMap().get(A), /^HTTP 403 此帐户的设置不允许添加留言$/);
    assert.match(f.txt('#fp_status'), /默认跳过（不可留言）/);
    assert.equal(f.card(A).getAttribute('data-fp-state'), 'denied');
    assert.equal(f.find('#fp_submit').disabled, false);
});

/* ══════════════════════════════════════════
   6. 在途 GET 的暂停与中止
   ══════════════════════════════════════════ */
test('在途 GET 暂停：index 回退、零 POST 零 fp_inflight，继续后重新读板再干净发送', async t => {
    const f = await fixture(t, { selected: [A, B], cards: [A, B] });
    const gets = board(f);
    f.$('#fp_board_check').val('1d').trigger('change');
    f.click('#fp_submit');
    assert.equal(gets.length, 1);
    assert.equal(f.txt('#fp_pause').trim(), '暂停');

    f.click('#fp_pause');
    assert.equal(f.txt('#fp_pause').trim(), '继续');
    assert.match(f.txt('#fp_status'), /已暂停，等待当前请求回执后停止派发/);

    // 读板返回且不是重复：暂停期间绝不写入在途记录，也不发 POST
    gets[0].ok('');
    assert.equal(f.requests.length, 0);
    assert.equal(f.w.localStorage.getItem(inflightKey(f)), null);
    assert.match(f.txt('#fp_progress_text'), /已暂停/);
    await f.advance(20000);
    assert.equal(gets.length, 1, '暂停期间不得继续读板');

    // 继续：重新读取同一好友并正常发送
    f.click('#fp_pause');
    assert.equal(gets.length, 2);
    assert.equal(gets[1].id, A);
    gets[1].ok('');
    assert.equal(f.requests.length, 1);
    assert.equal(f.requests[0].id, A);
    assert.equal(f.w.localStorage.getItem(inflightKey(f)), A);
    f.requests[0].ok();
    await f.advance(4000);
    assert.equal(gets[2].id, B);
    gets[2].ok('');
    f.requests[1].ok();
    assert.deepEqual(f.read('fp_sent_ids').sort(), [A, B].sort());
});

test('在途 GET 中止：GET 返回后干净收尾，零 POST 零 fp_inflight', async t => {
    const f = await fixture(t, { selected: [A, B], cards: [A, B] });
    const gets = board(f);
    f.$('#fp_board_check').val('same').trigger('change');
    f.click('#fp_submit');
    assert.equal(gets.length, 1);

    f.click('#fp_abort');
    assert.match(f.txt('#fp_status'), /已停止排队，等待当前请求的回执/);
    gets[0].ok('');
    assert.equal(f.requests.length, 0);
    assert.equal(f.w.localStorage.getItem(inflightKey(f)), null);
    assert.deepEqual(f.read('fp_sent_ids'), []);
    assert.deepEqual(f.read('fp_failed_ids'), []);
    assert.match(f.txt('#fp_progress_text'), /已中止/);
    assert.match(f.w.document.title, /已中止/);
    assert.equal(f.find('#fp_submit').disabled, false);
    assert.equal(f.find('#fp_board_check').disabled, false);

    // 中止后仍可重新开始
    f.click('#fp_submit');
    assert.equal(gets.length, 2);
    assert.equal(f.requests.length, 0);
});

/* ══════════════════════════════════════════
   7. 一键核验「回执待核实」
   ══════════════════════════════════════════ */
test('一键核验按派发记录匹配，空草稿可确认，早于派发的同文案保留待核实', async t => {
    const f = await fixture(t, { selected: [], cards: [A, B], failed: [[A, unknown], [B, unknown]] });
    seedReceipts(f, [A], 'whatever', 3600);
    seedReceipts(f, [B]);
    const gets = board(f);
    f.$('#fp_textarea').val('');
    f.click('#fp_view_failed');
    const link = f.find('.fp-verify-uncertain');
    assert.ok(link, '存在待核实记录时必须显示一键核验入口');
    assert.equal(link.textContent.trim(), '🔍 一键核验待核实 2 条');

    f.click(link);
    assert.match(f.confirms.at(-1), /将核验 2 条「回执待核实」记录/);
    assert.equal(gets.length, 1);
    assert.equal(gets[0].id, A);
    assert.equal(f.requests.length, 0, '核验只读留言板，绝不发 POST');
    assert.match(f.txt('#fp_status'), /开始核验 2 条待核实记录/);

    // A 的本人留言与派发记录一致，当前草稿为空。
    gets[0].ok(own(f.w.g_steamID, 'whatever', ago(3600)));
    assert.deepEqual(f.read('fp_sent_ids'), [A]);
    assert.deepEqual(f.read('fp_failed_ids'), [[B, unknown]]);
    assert.equal(f.txt(`.fp-fail-row[data-id="${A}"] .fp-row-resolved`).trim(), '✓ 已确认送达');
    assert.match(f.txt('#fp_status'), /留言板已确认留言，标记为已完成/);
    assert.equal(f.w.localStorage.getItem(inflightKey(f)), null);

    await f.advance(4000);
    // B 的同文案早于该次派发。
    gets[1].ok(own(f.w.g_steamID, 'offline fixture', ago(5 * DAY)));
    assert.deepEqual(f.read('fp_failed_ids'), [[B, unknown]]);
    assert.deepEqual(f.read('fp_sent_ids'), [A]);
    assert.match(f.txt('#fp_status'), /最近 6 条中未找到，保持待核实/);
    assert.match(f.txt('#fp_progress_text'), /核验完毕/);
    assert.equal(f.requests.length, 0);
    assert.equal(f.find('#fp_submit').disabled, false);

    // 几天后核验仍可根据这次派发时间确认。
    const g = await fixture(t, { selected: [], cards: [D], failed: [[D, unknown]] });
    seedReceipts(g, [D], 'offline fixture', 5 * DAY);
    const ggets = board(g);
    assert.equal(g.find('#fp_textarea').value, 'offline fixture');
    g.click('#fp_view_failed');
    g.click('.fp-verify-uncertain');
    assert.equal(ggets.length, 1);
    ggets[0].ok(own(g.w.g_steamID, 'offline fixture', ago(5 * DAY)));
    assert.deepEqual(g.read('fp_failed_ids'), []);
    assert.deepEqual(g.read('fp_sent_ids'), [D]);
    assert.equal(g.txt(`.fp-fail-row[data-id="${D}"] .fp-row-resolved`).trim(), '✓ 已确认送达');
    assert.equal(g.requests.length, 0);

    // 没有待核实记录时不显示入口
    const h = await fixture(t, { selected: [], cards: [C], failed: [[C, rate]] });
    h.click('#fp_view_failed');
    assert.ok(h.find('.fp-retry-all-failed'));
    assert.equal(h.find('.fp-verify-uncertain'), null);
});

test('一键核验：最近 6 条未命中或读板失败都保持待核实，连续两条失败即暂停', async t => {
    const f = await fixture(t, { selected: [], cards: [A, B], failed: [[A, unknown], [B, unknown]] });
    seedReceipts(f, [A, B]);
    const gets = board(f);
    f.click('#fp_view_failed');
    f.click('.fp-verify-uncertain');

    // A：只有其他用户的近期留言 → 保持待核实
    gets[0].ok(comment({ mp: '1000', ts: ago(600), text: 'offline fixture' }));
    assert.deepEqual(f.read('fp_failed_ids'), [[A, unknown], [B, unknown]]);
    assert.deepEqual(f.read('fp_sent_ids'), []);
    assert.match(f.txt('#fp_status'), /最近 6 条中未找到，保持待核实/);

    await f.advance(4000);
    // B 的历史留言与派发的内容和时间均不符。
    gets[1].ok(own(f.w.g_steamID, 'older message', ago(3 * DAY)));
    assert.deepEqual(f.read('fp_failed_ids'), [[A, unknown], [B, unknown]]);
    assert.deepEqual(f.read('fp_sent_ids'), []);
    assert.equal(f.find('#fp_submit').disabled, false);

    // 读板失败：保持待核实，连续两条暂停
    const g = await fixture(t, { selected: [], cards: [A, B], failed: [[A, unknown], [B, unknown]] });
    seedReceipts(g, [A, B]);
    const ggets = board(g);
    g.click('#fp_view_failed');
    g.click('.fp-verify-uncertain');
    ggets[0].fail(500, { json: { success: 0, error: 'boom' } });
    assert.deepEqual(g.read('fp_failed_ids'), [[A, unknown], [B, unknown]]);
    assert.deepEqual(g.read('fp_sent_ids'), []);
    assert.match(g.txt('#fp_status'), /留言板读取失败，保持待核实/);
    await g.advance(4000);
    ggets[1].fail(500, { json: { success: 0, error: 'boom' } });
    assert.deepEqual(g.read('fp_failed_ids'), [[A, unknown], [B, unknown]]);
    assert.match(g.txt('#fp_status'), /连续两条留言板读取失败/);
    assert.equal(g.find('#fp_submit').disabled, false);
});

test('一键核验队列支持暂停 / 继续 / 中止', async t => {
    const f = await fixture(t, { selected: [], cards: [A, B], failed: [[A, unknown], [B, unknown]] });
    seedReceipts(f, [A, B]);
    const gets = board(f);
    f.click('#fp_view_failed');
    f.click('.fp-verify-uncertain');
    assert.equal(gets.length, 1);

    f.click('#fp_pause');
    assert.equal(f.txt('#fp_pause').trim(), '继续');
    gets[0].ok(own(f.w.g_steamID, 'offline fixture', ago(600)));
    assert.deepEqual(f.read('fp_sent_ids'), [A]);
    await f.advance(20000);
    assert.equal(gets.length, 1, '暂停期间不得继续核验');

    f.click('#fp_pause');
    assert.equal(gets.length, 2);
    assert.equal(gets[1].id, B);
    gets[1].ok(own(f.w.g_steamID, 'offline fixture', ago(600)));
    assert.deepEqual(f.read('fp_sent_ids').sort(), [A, B].sort());
    assert.deepEqual(f.read('fp_failed_ids'), []);

    // 中止：当前 GET 返回后收尾，不确认也不继续
    const g = await fixture(t, { selected: [], cards: [A, B], failed: [[A, unknown], [B, unknown]] });
    seedReceipts(g, [A, B]);
    const ggets = board(g);
    g.click('#fp_view_failed');
    g.click('.fp-verify-uncertain');
    g.click('#fp_abort');
    ggets[0].ok(own(g.w.g_steamID, 'offline fixture', ago(600)));
    assert.deepEqual(g.read('fp_failed_ids'), [[A, unknown], [B, unknown]]);
    assert.deepEqual(g.read('fp_sent_ids'), []);
    assert.equal(ggets.length, 1);
    assert.match(g.txt('#fp_progress_text'), /已中止/);
    assert.equal(g.find('#fp_submit').disabled, false);
});

/* ══════════════════════════════════════════
   8. 全英文零 CJK
   ══════════════════════════════════════════ */
test('英文界面：读板选项、确认框、跳过/失败日志与一键核验全程零 CJK', async t => {
    const f = await fixture(t, {
        selected: [A, B], cards: [A, B], failed: [[C, 'Pending verification (may already be sent)']],
        beforeBoot: w => { w.document.documentElement.lang = 'en'; }
    });
    seedReceipts(f, [C], 'hello');
    const gets = board(f);
    assert.equal(f.find('#fp_poster_gui').getAttribute('data-lang'), 'en');
    assert.equal(f.find('#fp_board_check').value, 'off');
    assert.equal(f.find('#fp_board_check').getAttribute('title'),
        'Read the latest 6 profile comments before each send and skip when the text matches or a comment was posted recently (doubles requests per friend)');
    const modes = ['off', 'same', '1d', '7d', '30d'];
    assert.deepEqual(modes.map(m => f.txt(`#fp_board_check option[value="${m}"]`).trim()), [
        'Board check: Off', 'Skip if exact same in last 6', 'Skip if commented ≤24h',
        'Skip if commented ≤7d', 'Skip if commented ≤30d'
    ]);
    assert.equal(cjk.test(f.txt('#fp_board_check')), false);

    f.$('#fp_board_check').val('1d').trigger('change');
    f.$('#fp_textarea').val('hello').trigger('input');
    f.click('#fp_submit');
    assert.match(f.confirms.at(-1), /Pre-send board check is ON \(Skip if commented ≤24h\)/);
    assert.equal(cjk.test(f.confirms.at(-1)), false, '确认框泄漏：' + (f.confirms.at(-1).match(/[\u4e00-\u9fff]+/) || [''])[0]);

    // 跳过日志
    gets[0].ok(own(f.w.g_steamID, 'hello', ago(600)));
    assert.match(f.txt('#fp_status'), /Board already holds the same or a recent comment \(Skip if commented ≤24h\); skipped/);
    assert.equal(cjk.test(f.txt('#fp_status')), false, '跳过日志泄漏：' + (f.txt('#fp_status').match(/[\u4e00-\u9fff]+/) || [''])[0]);

    // 读板失败日志
    await f.advance(4000);
    gets[1].fail(500, { json: { success: 0, error: 'boom' } });
    assert.match(f.txt('#fp_status'), /Board read failed; skipped without writing any record/);
    assert.equal(cjk.test(f.txt('#fp_status')), false, '失败日志泄漏：' + (f.txt('#fp_status').match(/[\u4e00-\u9fff]+/) || [''])[0]);

    // 一键核验：入口文案、确认框、完成日志与行内标记
    f.click('#fp_view_failed');
    const link = f.find('.fp-verify-uncertain');
    assert.ok(link);
    assert.equal(link.textContent.trim(), '🔍 Auto-verify 1 pending');
    assert.equal(cjk.test(link.textContent), false);
    f.click(link);
    assert.match(f.confirms.at(-1), /Verify 1 pending-verification record\(s\)\?/);
    assert.equal(cjk.test(f.confirms.at(-1)), false, '核验确认框泄漏：' + (f.confirms.at(-1).match(/[\u4e00-\u9fff]+/) || [''])[0]);
    gets[2].ok(own(f.w.g_steamID, 'hello', ago(600)));
    assert.match(f.txt('#fp_status'), /Comment found on the board; marked completed/);
    assert.equal(f.txt(`.fp-fail-row[data-id="${C}"] .fp-row-resolved`).trim(), '✓ Confirmed sent');
    assert.equal(cjk.test(f.txt('#fp_status')), false, '核验日志泄漏：' + (f.txt('#fp_status').match(/[\u4e00-\u9fff]+/) || [''])[0]);

    const clone = f.find('#fp_poster_gui').cloneNode(true);
    clone.querySelector('#fp_lang_select option[value="zh"]')?.remove();
    const text = clone.textContent || '';
    assert.equal(cjk.test(text), false, '面板泄漏：' + (text.match(/[\u4e00-\u9fff]+/) || [''])[0]);
    for (const el of clone.querySelectorAll('[title], [placeholder]')) {
        for (const attr of ['title', 'placeholder']) {
            const value = el.getAttribute(attr) || '';
            assert.equal(cjk.test(value), false, attr + ' 泄漏：' + value);
        }
    }
});

/* ══════════════════════════════════════════
   9. Codex v3.3.0 只读复核闭环：作者解析 / 时间窗 / 跨标签锁 / 存储失败 / 结构异常 / 冷却重启
   ══════════════════════════════════════════ */

/* High #1a：留言正文里的 /profiles/<本人> 链接绝不能被当成作者。 */
test('作者解析：正文里的 /profiles/<本人> 链接不算作者，缺文案的留言永不确认', async t => {
    const f = await fixture(t, { selected: [A, B], cards: [A, B] });
    const gets = board(f);
    f.$('#fp_board_check').val('same').trigger('change');
    f.$('#fp_textarea').val('hello').trigger('input');
    f.click('#fp_submit');

    // A：作者是别人（mp 1000），正文粘贴了本人主页链接且锚文本为空 → 不得当成本人同文案
    gets[0].ok(`<div class="commentthread_comment">` +
        `<a class="commentthread_author_link" data-miniprofile="1000">Other</a>` +
        `<span class="commentthread_comment_timestamp" data-timestamp="${ago(60)}">t</span>` +
        `<div class="commentthread_comment_text">hello <a href="${profileHref(f.w.g_steamID)}"></a></div></div>`);
    assert.equal(f.requests.length, 1, '他人留言不得因正文链接被误判成本人');
    assert.equal(f.requests[0].id, A);
    assert.equal(f.requests[0].message, 'hello');
    f.requests[0].ok();

    // B：完全没有 .commentthread_author_link，正文里只有本人主页链接 → 作者未知，照常发送
    await f.advance(4000);
    gets[1].ok(`<div class="commentthread_comment">` +
        `<span class="commentthread_comment_timestamp" data-timestamp="${ago(60)}">t</span>` +
        `<div class="commentthread_comment_text">hello <a href="${profileHref(f.w.g_steamID)}"></a></div></div>`);
    assert.equal(f.requests.length, 2, '缺失作者链接时不得回退到正文链接');
    assert.equal(f.requests[1].id, B);
    f.requests[1].ok();
    assert.deepEqual(f.read('fp_sent_ids').sort(), [A, B].sort());

    // 核验：缺 .commentthread_comment_text 的近期本人留言（时间戳在 2h 内）也不得确认
    const g = await fixture(t, { selected: [], cards: [C], failed: [[C, unknown]] });
    seedReceipts(g, [C]);
    const ggets = board(g);
    g.$('#fp_textarea').val('');
    g.click('#fp_view_failed');
    g.click('.fp-verify-uncertain');
    ggets[0].ok(`<div class="commentthread_comment">` +
        `<a class="commentthread_author_link" href="${profileHref(g.w.g_steamID)}">Me</a>` +
        `<span class="commentthread_comment_timestamp" data-timestamp="${ago(60)}">t</span></div>`);
    assert.deepEqual(g.read('fp_failed_ids'), [[C, unknown]], '空文案留言绝不能确认送达');
    assert.deepEqual(g.read('fp_sent_ids'), []);
    assert.match(g.txt('#fp_status'), /最近 6 条中未找到，保持待核实/);
});

test('核验以实际派发文案为准，拒绝更早的同文案，归一多行空格并要求分支整句一致', async t => {
    // A：空草稿时更早的同文案不能作为本次凭据。
    const f = await fixture(t, { selected: [], cards: [A], failed: [[A, unknown]] });
    seedReceipts(f, [A], 'yesterday greeting');
    const fgets = board(f);
    f.$('#fp_textarea').val('');
    f.click('#fp_view_failed');
    f.click('.fp-verify-uncertain');
    fgets[0].ok(own(f.w.g_steamID, 'yesterday greeting', ago(30 * 60)));
    assert.deepEqual(f.read('fp_failed_ids'), [[A, unknown]], '派发前的同文案不得清掉待核实');
    assert.deepEqual(f.read('fp_sent_ids'), []);

    // B：实际发出的多行正文与板上相同时间的内容匹配。
    const g = await fixture(t, { selected: [], cards: [B], failed: [[B, unknown]] });
    seedReceipts(g, [B], 'hello\n world', 5 * DAY);
    const ggets = board(g);
    g.$('#fp_textarea').val('hello\n world').trigger('input');
    g.click('#fp_view_failed');
    g.click('.fp-verify-uncertain');
    ggets[0].ok(own(g.w.g_steamID, 'hello world', ago(5 * DAY)));
    assert.deepEqual(g.read('fp_failed_ids'), []);
    assert.deepEqual(g.read('fp_sent_ids'), [B]);
    assert.equal(g.txt(`.fp-fail-row[data-id="${B}"] .fp-row-resolved`).trim(), '✓ 已确认送达');

    // C、D：两次都派发 hello friend，仅精确内容可匹配。
    const h = await fixture(t, { selected: [], cards: [C, D], failed: [[C, unknown], [D, unknown]] });
    seedReceipts(h, [C, D], 'hello friend', 5 * DAY);
    const hgets = board(h);
    h.$('#fp_textarea').val('{hi|hello} friend').trigger('input');
    h.click('#fp_view_failed');
    h.click('.fp-verify-uncertain');
    hgets[0].ok(own(h.w.g_steamID, 'hello friend', ago(5 * DAY)));
    assert.deepEqual(h.read('fp_sent_ids'), [C], 'Spintax 分支整句命中必须确认');
    await h.advance(4000);
    // 多了感叹号的留言不得确认。
    hgets[1].ok(own(h.w.g_steamID, 'hello friend!', ago(5 * DAY)));
    assert.deepEqual(h.read('fp_failed_ids'), [[D, unknown]], '非整句命中不得确认');
    assert.deepEqual(h.read('fp_sent_ids'), [C]);
});

/* High #2：跨标签锁必须覆盖整个核验任务，直到 finishJob 才释放。 */
test('跨标签锁：一键核验从点击到 finishJob 全程持有 fp:posting 锁', async t => {
    let locks = null;
    const f = await fixture(t, {
        selected: [], cards: [A, B], failed: [[A, unknown], [B, unknown]],
        beforeBoot: w => { locks = installLocks(w); }
    });
    seedReceipts(f, [A, B]);
    const gets = board(f);
    const lockName = 'fp:posting:' + f.w.g_steamID;
    assert.equal(locks.held.has(lockName), false);

    f.click('#fp_view_failed');
    f.click('.fp-verify-uncertain');
    assert.equal(gets.length, 1);
    assert.equal(locks.held.has(lockName), true, '核验开始后必须持有跨标签锁');

    // 竞争标签页：ifAvailable 必须拿到 null
    let competing = null;
    await f.w.navigator.locks.request(lockName, { ifAvailable: true }, lock => { competing = !!lock; });
    assert.equal(competing, false, '核验进行中另一标签页不得拿到锁');

    // 同页重复点击被 _posting 拦截，不会多发 GET
    f.click('.fp-verify-uncertain');
    assert.equal(gets.length, 1);
    assert.match(f.txt('#fp_status'), /请在当前任务结束或中止后操作/);

    // 第一条 GET 回执后进入间隔等待，锁仍不得释放
    gets[0].ok(own(f.w.g_steamID, 'offline fixture', ago(600)));
    assert.equal(locks.held.has(lockName), true, '队列未收尾前锁不得提前释放');
    await f.advance(4000);
    assert.equal(gets.length, 2);
    assert.equal(gets[1].id, B);
    assert.equal(locks.held.has(lockName), true);

    gets[1].ok(own(f.w.g_steamID, 'offline fixture', ago(600)));
    await f.advance(4000);
    assert.equal(locks.held.has(lockName), false, 'finishJob 之后必须释放锁');
    assert.deepEqual(f.read('fp_failed_ids'), []);

    let again = null;
    await f.w.navigator.locks.request(lockName, { ifAvailable: true }, lock => { again = !!lock; });
    assert.equal(again, true, '收尾后其它标签页必须能重新拿到锁');
});

/* High #3：SentStore 写入失败必须停止且保留 FailedStore，job.inFlight 干净收尾。 */
test('存储写入失败：读板判重与核验确认都先写 SentStore，失败即停止且不动 FailedStore', async t => {
    // A：读板判重跳过时 SentStore 写入失败
    const f = await fixture(t, { selected: [A], cards: [A], failed: [[A, rate]] });
    const gets = board(f);
    f.$('#fp_board_check').val('same').trigger('change');
    f.$('#fp_textarea').val('hello').trigger('input');
    f.click('#fp_submit');
    const restore = breakStorageKey(f.w, 'fp_sent_ids');
    gets[0].ok(own(f.w.g_steamID, 'hello', ago(60)));
    assert.deepEqual(f.read('fp_failed_ids'), [[A, rate]], '写入失败时绝不抹掉失败记录');
    assert.deepEqual(f.read('fp_sent_ids'), []);
    assert.equal(f.find('#fp_submit').disabled, false, '任务必须干净收尾，不得遗留 Abort 卡死');
    assert.equal(f.find('#fp_abort').disabled, true);
    assert.match(f.txt('#fp_status'), /回执记录失败/);
    assert.equal(f.w.localStorage.getItem(inflightKey(f)), null);

    // 恢复存储后可立即开始新任务，并且仍能正常跳过
    restore();
    f.click('#fp_submit');
    assert.equal(gets.length, 2);
    gets[1].ok(own(f.w.g_steamID, 'hello', ago(60)));
    assert.deepEqual(f.read('fp_sent_ids'), [A]);
    assert.deepEqual(f.read('fp_failed_ids'), []);

    // B：核验确认时 SentStore 写入失败
    const g = await fixture(t, { selected: [], cards: [B], failed: [[B, unknown]] });
    seedReceipts(g, [B]);
    const ggets = board(g);
    g.click('#fp_view_failed');
    g.click('.fp-verify-uncertain');
    const restoreG = breakStorageKey(g.w, 'fp_sent_ids');
    ggets[0].ok(own(g.w.g_steamID, 'offline fixture', ago(600)));
    assert.deepEqual(g.read('fp_failed_ids'), [[B, unknown]], '核验写入失败时绝不抹掉待核实');
    assert.deepEqual(g.read('fp_sent_ids'), []);
    assert.equal(g.find('#fp_submit').disabled, false);
    assert.equal(g.find('#fp_abort').disabled, true);
    assert.match(g.txt('#fp_status'), /回执记录失败/);

    restoreG();
    g.click('.fp-verify-uncertain');
    assert.equal(ggets.length, 2, '存储恢复后必须能重新核验');
    ggets[1].ok(own(g.w.g_steamID, 'offline fixture', ago(600)));
    assert.deepEqual(g.read('fp_failed_ids'), []);
    assert.deepEqual(g.read('fp_sent_ids'), [B]);
});

/* Other #4：读板返回可疑结构或登录页时绝不当作「空留言板」。 */
test('读板结构异常：无法识别标记 / total_count>0 但解析为空都保守跳过，登录页与登录跳转按 auth 暂停', async t => {
    // A：非空但无法识别的结构
    const f = await fixture(t, { selected: [A, B], cards: [A, B] });
    const gets = board(f);
    f.$('#fp_board_check').val('1d').trigger('change');
    f.click('#fp_submit');
    gets[0].ok('<section>unexpected markup</section>', 0);
    assert.equal(f.requests.length, 0, '结构异常不得当作空留言板直接发送');
    assert.deepEqual(f.read('fp_sent_ids'), []);
    assert.deepEqual(f.read('fp_failed_ids'), []);
    assert.match(f.txt('#fp_status'), /无法识别的页面内容/);
    assert.equal(f.find('#fp_submit').disabled, true, '单次结构异常不暂停');
    await f.advance(4000);
    assert.equal(gets.length, 2, '单次结构异常后必须继续处理下一位');
    assert.equal(gets[1].id, B);

    // B：total_count > 0 但解析不到任何留言
    const g = await fixture(t, { selected: [A], cards: [A] });
    const ggets = board(g);
    g.$('#fp_board_check').val('1d').trigger('change');
    g.click('#fp_submit');
    ggets[0].ok('', 3);
    assert.equal(g.requests.length, 0);
    assert.deepEqual(g.read('fp_sent_ids'), []);
    assert.deepEqual(g.read('fp_failed_ids'), []);
    assert.match(g.txt('#fp_status'), /无法识别的页面内容/);

    // C：真正的空留言板（total_count 0 且无标记）仍然照常发送
    const e = await fixture(t, { selected: [A], cards: [A] });
    const egets = board(e);
    e.$('#fp_board_check').val('1d').trigger('change');
    e.click('#fp_submit');
    egets[0].ok('', 0);
    assert.equal(e.requests.length, 1, '空留言板必须照常发送');

    // D：comments_html 里出现登录提示 → auth 暂停
    const h = await fixture(t, { selected: [A], cards: [A] });
    const hgets = board(h);
    h.$('#fp_board_check').val('1d').trigger('change');
    h.click('#fp_submit');
    hgets[0].ok('<div class="commentthread_none">Please log in to view this profile.</div>', 0);
    assert.equal(h.requests.length, 0);
    assert.match(h.txt('#fp_status'), /已暂停，请核对登录账号与权限/);
    assert.equal(h.find('#fp_submit').disabled, false);

    // E：失败分支的 X-Final-URL 指向 /login → auth 暂停
    const i = await fixture(t, { selected: [A], cards: [A] });
    const igets = board(i);
    i.$('#fp_board_check').val('1d').trigger('change');
    i.click('#fp_submit');
    igets[0].fail(200, { json: { success: 0 }, headers: { 'X-Final-URL': 'https://steamcommunity.com/login/home/' } });
    assert.equal(i.requests.length, 0);
    assert.match(i.txt('#fp_status'), /已暂停，请核对登录账号与权限/);

    // F：失败分支的错误文案为英文登录提示 → auth 暂停
    const j = await fixture(t, { selected: [A], cards: [A] });
    const jgets = board(j);
    j.$('#fp_board_check').val('1d').trigger('change');
    j.click('#fp_submit');
    jgets[0].fail(200, { json: { success: 0, error: 'Please log in to view this profile.' } });
    assert.equal(j.requests.length, 0);
    assert.match(j.txt('#fp_status'), /已暂停，请核对登录账号与权限/);
});

/* Other #5b + Other #7：429 → 命中 → 429 重新冷却；核验专属完成标题与通知。 */
test('核验冷却：429 → 命中 → 下一位 429 重新冷却而不是中止，完成时用核验专属标题与通知', async t => {
    const f = await fixture(t, { selected: [], cards: [A, B], failed: [[A, unknown], [B, unknown]] });
    seedReceipts(f, [A, B]);
    const gets = board(f);
    f.find('#fp_auto_cooldown').checked = true;
    f.$('#fp_auto_cooldown').trigger('change');
    f.click('#fp_view_failed');
    f.click('.fp-verify-uncertain');

    gets[0].fail(429, { json: { success: 0, error: '留言过于频繁' } });
    assert.match(f.txt('#fp_status'), /自动冷却 65 秒后重试当前好友/);
    await f.advance(65000);
    assert.equal(gets.length, 2);
    assert.equal(gets[1].id, A);
    // 命中即视为限频解除：consecutiveRate 归零
    gets[1].ok(own(f.w.g_steamID, 'offline fixture', ago(600)));
    assert.deepEqual(f.read('fp_sent_ids'), [A]);

    await f.advance(4000);
    assert.equal(gets.length, 3);
    assert.equal(gets[2].id, B);
    gets[2].fail(429, { json: { success: 0, error: '留言过于频繁' } });
    assert.equal(f.find('#fp_submit').disabled, true, '第二位 429 必须重新冷却而不是中止');
    assert.match(f.txt('#fp_status'), /自动冷却 65 秒后重试当前好友/);
    await f.advance(65000);
    assert.equal(gets.length, 4);
    assert.equal(gets[3].id, B);
    gets[3].ok(own(f.w.g_steamID, 'offline fixture', ago(600)));
    assert.deepEqual(f.read('fp_failed_ids'), []);
    assert.deepEqual(f.read('fp_sent_ids').sort(), [A, B].sort());
    assert.match(f.txt('#fp_progress_text'), /核验完毕/);

    // 核验专属完成通知与标题（中文）
    const notes = [];
    const g = await fixture(t, {
        selected: [], cards: [C], failed: [[C, unknown]],
        beforeBoot: w => {
            w.localStorage.setItem('fp_ui_prefs', JSON.stringify({ desktopNotify: true }));
            w.Notification = function (title, opts) { notes.push({ title, body: (opts && opts.body) || '' }); };
            w.Notification.permission = 'granted';
        }
    });
    seedReceipts(g, [C]);
    const ggets = board(g);
    g.click('#fp_view_failed');
    g.click('.fp-verify-uncertain');
    ggets[0].ok(own(g.w.g_steamID, 'offline fixture', ago(600)));
    assert.equal(notes.length, 1, '核验收尾必须发桌面通知');
    assert.equal(notes[0].title, '✅ 好友留言核验完毕');
    assert.match(notes[0].body, /成功 1/);
    assert.match(g.w.document.title, /^\[✅核验完毕 1\/1\]/);

    // 英文模式同样使用核验专属文案且零 CJK
    const enNotes = [];
    const h = await fixture(t, {
        selected: [], cards: [D], failed: [[D, unknown]],
        beforeBoot: w => {
            w.document.documentElement.lang = 'en';
            w.localStorage.setItem('fp_ui_prefs', JSON.stringify({ desktopNotify: true }));
            w.Notification = function (title, opts) { enNotes.push({ title, body: (opts && opts.body) || '' }); };
            w.Notification.permission = 'granted';
        }
    });
    seedReceipts(h, [D]);
    const hgets = board(h);
    h.click('#fp_view_failed');
    h.click('.fp-verify-uncertain');
    hgets[0].ok(own(h.w.g_steamID, 'offline fixture', ago(600)));
    assert.equal(enNotes.length, 1);
    assert.equal(enNotes[0].title, '✅ Friend verification finished');
    assert.match(h.w.document.title, /^\[✅Verified 1\/1\]/);
    assert.equal(cjk.test(enNotes[0].title + enNotes[0].body + h.w.document.title), false);

    // 任务期间另一标签页切到英文：收尾重刷面板时标题仍用核验专属文案
    const k = await fixture(t, { selected: [], cards: [A], failed: [[A, unknown]] });
    seedReceipts(k, [A]);
    const kgets = board(k);
    k.click('#fp_view_failed');
    k.click('.fp-verify-uncertain');
    k.w.localStorage.setItem('fp_ui_prefs', JSON.stringify({ lang: 'en' }));
    k.w.dispatchEvent(new k.w.StorageEvent('storage', { key: 'fp_ui_prefs', storageArea: k.w.localStorage }));
    kgets[0].ok(own(k.w.g_steamID, 'offline fixture', ago(600)));
    await k.advance(10);
    assert.equal(k.find('#fp_poster_gui').getAttribute('data-lang'), 'en');
    assert.match(k.w.document.title, /^\[✅Verified 1\/1\]/, '收尾重刷面板后标题必须仍是核验专属文案');
    assert.match(k.txt('#fp_progress_text'), /Verification finished/);
});
