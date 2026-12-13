'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture, A, B, unknown, denied, rate, receipt } = require('./fixture.cjs');

const one = { selected: [A], cards: [A] };
const receiptKey = f => 'fp_receipt:' + f.w.g_steamID + ':' + A;
const pendingKey = f => 'fp_inflight:' + f.w.g_steamID;

function interceptBoard(f) {
    const ajax = f.$.ajax, gets = [];
    f.$.ajax = function (opts) {
        if (opts.type !== 'GET') return ajax.apply(this, arguments);
        const d = f.$.Deferred();
        gets.push({
            ok: (html = '') => d.resolve({ success: 1, comments_html: html, total_count: html ? 1 : 0 }),
            denied: () => d.reject({ status: 403, responseJSON: { error: denied } }, 'error', 'Forbidden')
        });
        return d.promise();
    };
    f.$('#fp_board_check').val('same').trigger('change');
    return gets;
}

function rejectWrite(f, key) {
    const proto = Object.getPrototypeOf(f.w.localStorage);
    const original = proto.setItem;
    proto.setItem = function (k, v) {
        if (k === key) throw new f.w.DOMException('Storage write failed', 'QuotaExceededError');
        return original.call(this, k, v);
    };
    return () => { proto.setItem = original; };
}

function storage(f, key) {
    f.w.dispatchEvent(new f.w.StorageEvent('storage', { key, storageArea: f.w.localStorage }));
}

function own(f, message, timestamp) {
    return '<div class="commentthread_comment"><a class="commentthread_author_link" href="/profiles/' +
        f.w.g_steamID + '/">me</a><span class="commentthread_comment_timestamp" data-timestamp="' +
        timestamp + '"></span><div class="commentthread_comment_text">' + message + '</div></div>';
}

function verify(f) {
    f.click('#fp_view_failed');
    f.click('.fp-verify-uncertain');
}

async function importEntries(f, entries) {
    const input = f.find('#fp_import_failed_file');
    const reader = f.w.FileReader;
    Object.defineProperty(input, 'files', { configurable: true, value: [{ name: 'legacy.json' }] });
    f.w.FileReader = class {
        readAsText() {
            this.result = JSON.stringify({ kind: 'steam-friends-poster-failed', version: 1, entries });
            this.onload();
        }
    };
    f.$(input).trigger('change');
    await f.advance(1);
    f.w.FileReader = reader;
}

async function exportEntries(f) {
    f.click('#fp_export_failed');
    const text = await new Promise((resolve, reject) => {
        const reader = new f.w.FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsText(f.downloads.at(-1));
    });
    const json = JSON.parse(text);
    assert.equal(json.kind, 'steam-friends-poster-failed');
    assert.equal(json.version, 1);
    return json.entries;
}

for (const cached of [false, true]) {
    test((cached ? '历史缓存' : '旧版导入') + '姓名仅供本地日志使用，不进入称呼、正文、确认框或二次导出', async t => {
        const name = 'Player(PrivateSteamNote)';
        const f = await fixture(t, {
            cards: [B], selected: [], failed: cached ? [[A, rate]] : [],
            beforeBoot(w, ls) {
                if (cached) ls.setItem('fp_name_cache', JSON.stringify([[A, name]]));
            }
        });
        if (!cached) {
            await importEntries(f, [{ id: A, name, reason: rate }]);
            assert.equal(f.w.localStorage.getItem('fp_name_cache'), null, '旧标签页不能读到新导入的私人姓名');
            assert.deepEqual(f.read('fp_imported_names_v1'), [[A, name]]);
        }
        assert.deepEqual(await exportEntries(f), [{ id: A, reason: rate }]);
        f.$('#fp_textarea').val('Hi {name|friend} {alias|guest}').trigger('input');
        f.click('#fp_view_failed');
        assert.ok(f.txt('#fp_status').includes(name));
        f.click('.fp-retry-one');
        assert.equal(f.requests[0].message, 'Hi friend guest');
        assert.doesNotMatch(f.confirms.at(-1), /PrivateSteamNote/);
        f.requests[0].ok();
    });
}

test('公开卡片昵称在好友离线后仍然可用，导入同一 ID 的姓名不会污染旧缓存和公开昵称', async t => {
    const legacy = JSON.stringify([[A, 'Legacy(Private)']]);
    const f = await fixture(t, {
        ...one, beforeBoot(w, ls) {
            ls.setItem('fp_name_cache', legacy);
            w.document.querySelector('.friend_block_name').innerHTML =
                'Public<span class="nickname_block">(Private)</span>';
        }
    });
    await importEntries(f, [{ id: A, name: 'Imported(Private)', reason: rate }]);
    assert.equal(f.w.localStorage.getItem('fp_name_cache'), legacy);
    assert.deepEqual(f.read('fp_public_names_v1'), [[A, 'Public']]);
    const g = await fixture(t, { sharedStorage: f.w.localStorage, cards: [B] });
    assert.equal((await exportEntries(g))[0].name, 'Public');
    g.$('#fp_textarea').val('Hi {name|fallback}').trigger('input');
    g.click('#fp_view_failed');
    g.click('.fp-retry-one');
    assert.equal(g.requests[0].message, 'Hi Public');
    g.requests[0].ok();
});

for (const mode of ['取消勾选', '加入排除', '标记已发', '改为待核实']) {
    test('等待读板时其他标签页' + mode + '，不写在途或派发凭据，不再发送', async t => {
        const f = await fixture(t, one);
        const other = await fixture(t, { sharedStorage: f.w.localStorage, cards: [A] });
        const gets = interceptBoard(f);
        f.click('#fp_submit');
        assert.equal(gets.length, 1);
        if (mode === '取消勾选') {
            other.click(other.card(A));
            await other.advance(1);
            assert.deepEqual(f.read('fp_selected_ids'), []);
            storage(f, 'fp_selected_ids');
        } else {
            const key = { 加入排除: 'fp_excluded_ids', 标记已发: 'fp_sent_ids', 改为待核实: 'fp_failed_ids' }[mode];
            other.put(key, mode === '改为待核实' ? [[A, unknown]] : [A]);
            storage(f, key);
        }
        gets[0].ok();
        assert.equal(f.requests.length, 0);
        assert.equal(f.w.localStorage.getItem(pendingKey(f)), null);
        assert.equal(f.w.localStorage.getItem(receiptKey(f)), null);
        assert.equal(f.find('#fp_submit').disabled, false);
        if (mode === '取消勾选') assert.equal(f.card(A).classList.contains('selected'), false);
    });
}

test('发送时另一页清空选取，任务结束后迟到的已知好友不会被自动选回', async t => {
    const f = await fixture(t, { ...one, known: [A, B] });
    const other = await fixture(t, { cards: [A], sharedStorage: f.w.localStorage });
    f.click('#fp_select_all');
    await f.advance(20);
    assert.equal(f.w.sessionStorage.getItem('fp_follow_all'), '1');
    f.click('#fp_submit');
    other.click('#fp_unselect_visible');
    await other.advance(10);
    assert.deepEqual(f.read('fp_selected_ids'), []);
    storage(f, 'fp_keep_empty');
    storage(f, 'fp_selected_ids');
    f.requests[0].ok();
    await f.advance(10);
    assert.equal(f.w.sessionStorage.getItem('fp_follow_all'), null);
    const el = f.doc.createElement('div');
    el.className = 'friend_block_v2';
    el.dataset.steamid = B;
    el.innerHTML = '<input type="checkbox"><span class="friend_block_name">Late friend</span>';
    f.find('.friends_content').appendChild(el);
    await f.advance(500);
    assert.deepEqual(f.read('fp_selected_ids'), []);
    assert.equal(f.requests.length, 1);
});

test('超时后切换草稿并刷新，仅对派发时实际抽中的整句和对应时间确认', async t => {
    const f = await fixture(t, one);
    f.$('#fp_textarea').val('{Hello|Ahoy} 🐈').trigger('input');
    f.click('#fp_submit');
    const sent = f.requests[0].message;
    const other = sent === 'Hello 🐈' ? 'Ahoy 🐈' : 'Hello 🐈';
    const proof = f.read(receiptKey(f));
    assert.ok(Number.isSafeInteger(proof.at));
    assert.deepEqual(proof, receipt(sent, proof.at));
    f.requests[0].fail(0, null, 'timeout');
    const g = await fixture(t, { sharedStorage: f.w.localStorage, cards: [A] });
    g.$('#fp_textarea').val(other).trigger('input');
    const gets = interceptBoard(g);
    for (const [message, time] of [[other, proof.at], [sent, proof.at - 1], [sent, ''], [sent, proof.at + 301]]) {
        verify(g);
        gets.at(-1).ok(own(g, message, time));
        assert.ok(g.failMap().has(A));
        assert.deepEqual(g.read('fp_sent_ids'), []);
    }
    verify(g);
    gets.at(-1).ok(own(g, sent, proof.at));
    assert.equal(gets.length, 5);
    assert.equal(g.requests.length, 0);
    assert.equal(g.failMap().has(A), false);
    assert.deepEqual(g.read('fp_sent_ids'), [A]);
    assert.equal(g.w.localStorage.getItem(receiptKey(g)), null);
});

test('旧版、无效、过期或其他账号的凭据只能人工核对，不能把新草稿当作凭据', async t => {
    const f = await fixture(t, { ...one, failed: [[A, unknown]] });
    const gets = interceptBoard(f);
    const now = Math.floor(Date.now() / 1000);
    f.put('fp_receipt:' + B + ':' + A, receipt('offline fixture', now));
    for (const proof of [null, { at: now }, receipt('offline fixture', now - 31 * 86400)]) {
        if (proof) f.put(receiptKey(f), proof);
        verify(f);
        assert.equal(gets.length, 0);
        assert.match(f.txt('#fp_status'), /打开好友主页核对/);
        assert.ok(f.failMap().has(A));
    }
    f.click('.fp-fail-row .fp-inline-confirm-sent');
    assert.deepEqual(f.read('fp_sent_ids'), [A]);
    assert.equal(f.failMap().has(A), false);
    assert.equal(f.w.localStorage.getItem(receiptKey(f)), null);
    assert.ok(f.w.localStorage.getItem('fp_receipt:' + B + ':' + A));
});

test('刷新时以在途标记恢复待核实状态，并用原派发记录核验', async t => {
    const f = await fixture(t, one);
    f.click('#fp_submit');
    const proof = f.read(receiptKey(f));
    const g = await fixture(t, { sharedStorage: f.w.localStorage, cards: [A] });
    assert.match(g.failMap().get(A), /可能已发送/);
    const gets = interceptBoard(g);
    verify(g);
    gets[0].ok(own(g, f.requests[0].message, proof.at));
    assert.deepEqual(g.read('fp_sent_ids'), [A]);
    assert.equal(g.w.localStorage.getItem(pendingKey(g)), null);
    assert.equal(g.w.localStorage.getItem(receiptKey(g)), null);
    assert.equal(g.requests.length, 0);
});

for (const keyOf of [receiptKey, pendingKey]) {
    test(keyOf.name + ' 写入失败时不派发且不留下孤立记录', async t => {
        const f = await fixture(t, one);
        const restore = rejectWrite(f, keyOf(f));
        f.click('#fp_submit');
        restore();
        assert.equal(f.requests.length, 0);
        assert.equal(f.find('#fp_submit').disabled, false);
        assert.equal(f.w.localStorage.getItem(pendingKey(f)), null);
        assert.equal(f.w.localStorage.getItem(receiptKey(f)), null);
        f.click('#fp_submit');
        f.requests[0].ok();
        assert.equal(f.w.localStorage.getItem(receiptKey(f)), null);
    });
}

test('已保存送达状态后页面中断，恢复时清理残余凭据，保留已完成状态', async t => {
    const f = await fixture(t, { ...one, sent: [A], beforeBoot(w, ls) {
        ls.setItem('fp_inflight:' + w.g_steamID, A);
        ls.setItem('fp_receipt:' + w.g_steamID + ':' + A, JSON.stringify(receipt('hello', 100)));
    } });
    assert.deepEqual(f.read('fp_sent_ids'), [A]);
    assert.equal(f.failMap().size, 0);
    assert.equal(f.w.localStorage.getItem(pendingKey(f)), null);
    assert.equal(f.w.localStorage.getItem(receiptKey(f)), null);
});

test('读板拒评写入异常会立即收尾，同页恢复后可正常发送', async t => {
    const f = await fixture(t, one);
    const gets = interceptBoard(f);
    f.click('#fp_submit');
    const restore = rejectWrite(f, 'fp_failed_ids');
    gets[0].denied();
    restore();
    assert.equal(f.find('#fp_submit').disabled, false);
    assert.equal(f.requests.length, 0);
    assert.match(f.txt('#fp_status'), /回执记录失败/);
    f.click('#fp_submit');
    gets[1].ok();
    assert.equal(f.find('#fp_submit').disabled, true);
    f.requests[0].ok();
    assert.equal(f.find('#fp_submit').disabled, false);
});

for (const key of ['fp_sent_ids', 'fp_failed_ids']) {
    for (const action of ['.fp-inline-confirm-sent', '.fp-skip-one']) {
        test(action + ' 写入 ' + key + ' 失败，保留待核实与凭据并阻止普通重发', async t => {
            const f = await fixture(t, one);
            f.click('#fp_submit');
            f.requests[0].fail(0, null, 'timeout');
            const proof = f.read(receiptKey(f));
            f.click('#fp_view_failed');
            const restore = rejectWrite(f, key);
            f.click(action);
            await f.advance(1);
            restore();
            assert.ok(f.alerts.length);
            assert.deepEqual(f.read('fp_sent_ids'), key === 'fp_sent_ids' ? [] : [A]);
            assert.ok(f.failMap().has(A));
            assert.deepEqual(f.read(receiptKey(f)), proof);
            f.click('#fp_submit');
            assert.equal(f.requests.length, 1);
            f.click(action);
            assert.equal(f.failMap().has(A), false);
            assert.deepEqual(f.read('fp_sent_ids'), [A]);
            assert.equal(f.w.localStorage.getItem(receiptKey(f)), null);
        });
    }
}

for (const lang of ['zh', 'en']) {
    test(lang + ' 长 429 保留首次超时凭据，失败记录往返、重复 ID 与 500 字截断均保留待核实状态', async t => {
        const f = await fixture(t, one);
        f.$('#fp_lang_select').val(lang).trigger('change');
        f.$('#fp_textarea').val('first').trigger('input');
        f.click('#fp_submit');
        f.requests[0].fail(0, null, 'timeout');
        const original = f.read(receiptKey(f));
        f.$('#fp_textarea').val('second').trigger('input');
        f.click('.fp-inline-retry');
        assert.equal(f.requests[1].message, 'second');
        f.requests[1].fail(429, { error: 'x'.repeat(500) });
        assert.deepEqual(f.read(receiptKey(f)), original);
        const entries = await exportEntries(f);
        assert.ok(entries[0].reason.length > 500);
        assert.match(entries[0].reason, lang === 'zh' ? /可能已发送/ : /may already be sent/);
        const g = await fixture(t, one);
        await importEntries(g, [{ id: A, reason: rate }, ...entries, { id: A, reason: rate }]);
        const after = g.failMap().get(A);
        assert.ok(after.length <= 500);
        assert.match(after, /可能已发送|may already be sent/);
        await importEntries(g, [{ id: A, reason: rate + 'x'.repeat(550) }]);
        assert.ok(g.failMap().get(A).length <= 500);
        assert.match(g.failMap().get(A), /可能已发送|may already be sent/);
        g.click('#fp_submit');
        assert.equal(g.requests.length, 0);
        assert.equal(g.w.localStorage.getItem(receiptKey(g)), null);
    });
}

test('改选后，已打开的预览切换为新好友及其专属文案', async t => {
    const f = await fixture(t, {
        selected: [A], cards: [A, B],
        beforeBoot(w, ls) {
            ls.setItem('fp_friend_profiles', JSON.stringify({
                [A]: { customMsg: 'hello to A' }, [B]: { customMsg: 'hello to B' }
            }));
        }
    });
    f.click('#fp_preview_btn');
    assert.equal(f.txt('.fp-outgoing-preview'), 'hello to A');
    f.click(f.card(A));
    f.click(f.card(B));
    await f.advance(600);
    assert.deepEqual(f.read('fp_selected_ids'), [B]);
    assert.equal(f.txt('.fp-outgoing-preview'), 'hello to B');
    assert.ok(f.txt('#fp_preview_box').includes(B));
    assert.ok(!f.txt('#fp_preview_box').includes(A));
    f.click('#fp_submit');
    assert.equal(f.requests[0].id, B);
    assert.equal(f.requests[0].message, 'hello to B');
    f.requests[0].ok();
});

for (const key of ['fp_sent_ids', 'fp_failed_ids', 'fp_excluded_ids']) {
    test(key + ' 的 JSON、结构或 ID 损坏时不派发，原值保留且恢复后可继续', async t => {
        const f = await fixture(t, one);
        for (const raw of ['[', '{}', 'null', '["bad-id"]', '[[123,"error"]]']) {
            f.w.localStorage.setItem(key, raw);
            storage(f, key);
            assert.ok(f.txt('#fp_counter').includes(key));
            f.click('#fp_submit');
            await f.advance(1);
            assert.ok(f.alerts.at(-1).includes(key));
            assert.equal(f.requests.length, 0);
            assert.equal(f.w.localStorage.getItem(key), raw);
        }
        f.put(key, []);
        storage(f, key);
        assert.doesNotMatch(f.txt('#fp_counter'), /损坏/);
        f.click('#fp_submit');
        assert.equal(f.requests[0].id, A);
        f.requests[0].ok();
    });
}

test('初始化时损坏的失败名单不进入 DOM，清空或覆盖操作不能销毁原始数据', async t => {
    const bad = JSON.stringify([['<i data-invalid-id>bad</i>', unknown]]);
    const f = await fixture(t, {
        ...one, beforeBoot(w, ls) { ls.setItem('fp_failed_ids', bad); }
    });
    f.click('#fp_view_failed');
    assert.equal(f.find('[data-invalid-id]'), null);
    assert.equal(f.find('.fp-retry-one'), null);
    f.click('#fp_clear_sel');
    await f.advance(1);
    assert.match(f.alerts.at(-1), /fp_failed_ids/);
    assert.deepEqual(f.read('fp_selected_ids'), [A]);
    assert.equal(f.w.localStorage.getItem('fp_failed_ids'), bad);
    f.w.localStorage.setItem('fp_excluded_ids', '[');
    f.click('#fp_save_exclude');
    assert.match(f.alerts.at(-1), /fp_excluded_ids/);
    assert.equal(f.w.localStorage.getItem('fp_excluded_ids'), '[');
});

test('读板期间进度损坏，即使没有 storage 事件也必须拦截本次 POST', async t => {
    const f = await fixture(t, one);
    const gets = interceptBoard(f);
    f.click('#fp_submit');
    f.w.localStorage.setItem('fp_sent_ids', '[');
    gets[0].ok();
    assert.equal(f.requests.length, 0);
    assert.equal(f.find('#fp_submit').disabled, false);
    assert.equal(f.w.localStorage.getItem('fp_sent_ids'), '[');
    assert.match(f.txt('#fp_counter'), /fp_sent_ids/);
});

test('模板保存或删除失败会报告存储故障，实际写入成功才更新列表', async t => {
    const f = await fixture(t, one);
    f.$('#fp_tpl_name').val('Greeting');
    const key = 'fp_msg_templates';
    const restore = rejectWrite(f, key);
    f.click('#fp_tpl_save');
    await f.advance(1);
    restore();
    assert.match(f.alerts.at(-1), /存储/);
    assert.doesNotMatch(f.txt('#fp_status'), /已保存文案模板/);
    assert.equal(f.w.localStorage.getItem(key), null);
    assert.equal(f.find('#fp_tpl_select').options.length, 1);
    f.click('#fp_tpl_save');
    assert.match(f.txt('#fp_status'), /已保存文案模板/);
    assert.equal(f.read(key).Greeting.text, 'offline fixture');
    const restoreDelete = rejectWrite(f, key);
    f.click('#fp_tpl_del');
    await f.advance(1);
    restoreDelete();
    assert.equal(f.alerts.length, 2);
    assert.equal(f.find('#fp_tpl_select').value, 'Greeting');
    assert.equal(f.read(key).Greeting.text, 'offline fixture');
    f.click('#fp_tpl_del');
    assert.deepEqual(f.read(key), {});
});
