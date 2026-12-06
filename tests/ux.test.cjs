'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture, A, B, C, D, E, unknown, rate, denied, listPath } = require('./fixture.cjs');

const accountB = '12345999999999992';

function makeRichCard(f, id, { name = '', remark = '', sub = '', state = '', hidden = false } = {}) {
    const el = f.doc.createElement('div');
    el.className = 'friend_block_v2' + (state ? ' ' + state : '');
    el.dataset.steamid = id;
    if (hidden) el.style.display = 'none';
    const remarkHtml = remark ? `<span class="nickname_block">(${remark})</span>` : '';
    const subHtml = sub ? `<span class="friend_small_text">${sub}</span>` : '';
    el.innerHTML = `<input type="checkbox"><span class="friend_block_name">${name}${remarkHtml}${subHtml}</span>`;
    return el;
}

test('开启新一轮：清空已完成与常规失败，保留工作选取、排除名单、待核实与不可留言记录', async t => {
    const f = await fixture(t, {
        cards: [A, B, C, D, E],
        selected: [A, B, D, E],
        sent: [A],
        failed: [[B, rate], [C, denied], [E, unknown]],
        excluded: [D]
    });
    assert.match(f.txt('#fp_delay_hint'), /当前待发 1 人/);
    f.click('#fp_reset_round');
    assert.match(f.confirms.at(-1), /已完成记录：1 人/);
    assert.match(f.confirms.at(-1), /可重发失败记录.*1 条/);
    assert.match(f.confirms.at(-1), /保留「回执待核实（可能已发送）」防重复记录：1 条/);
    assert.match(f.confirms.at(-1), /保留「不允许添加留言」默认跳过记录：1 条/);
    assert.deepEqual(f.read('fp_sent_ids'), []);
    assert.deepEqual(f.read('fp_selected_ids'), [A, B, D, E]);
    assert.deepEqual(f.read('fp_excluded_ids'), [D]);
    assert.deepEqual([...f.failMap().entries()], [[C, denied], [E, unknown]]);
    assert.match(f.txt('#fp_delay_hint'), /当前待发 2 人/);
    // E 仍保留为待核实，开启新一轮后普通发送不会重复发给 E
    f.click('#fp_submit');
    assert.deepEqual(f.requests.map(r => r.id), [A]);
    f.requests[0].ok();
    await f.advance(4000);
    assert.deepEqual(f.requests.map(r => r.id), [A, B]);
    f.requests[1].ok();
});

test('开启新一轮：仅剩待核实或不可留言时给出提醒且不弹窗', async t => {
    const f = await fixture(t, { selected: [A, B], failed: [[A, unknown], [B, denied]] });
    const beforeConfirms = f.confirms.length;
    f.click('#fp_reset_round');
    assert.equal(f.confirms.length, beforeConfirms);
    assert.match(f.txt('#fp_status'), /仍有 1 条「待核实（可能已发送）」记录保留/);
    assert.equal(f.failMap().get(A), unknown);
    assert.equal(f.failMap().get(B), denied);
});

test('首次干净安装默认保持空选取不自动全选，开启 autoSelectOnOpen 后自动全选', async t => {
    const clean = await fixture(t, { clean: true, cards: [A, B] });
    assert.deepEqual(clean.read('fp_selected_ids'), []);
    assert.equal(clean.doc.querySelectorAll('.friend_block_v2.selected').length, 0);
    assert.equal(clean.find('#fp_auto_select_open').checked, false);

    // 即使之前点过「清除全部选取」（写入 fp_keep_empty），勾选「打开页面无选取时自动全选」后重开仍会生效
    clean.click('#fp_clear_sel');
    assert.equal(clean.w.localStorage.getItem('fp_keep_empty'), '1');
    clean.find('#fp_auto_select_open').checked = true;
    clean.$('#fp_auto_select_open').trigger('change');
    const reopened = await fixture(t, { sharedStorage: clean.w.localStorage, cards: [A, B], manual: false });
    assert.deepEqual(new Set(reopened.read('fp_selected_ids')), new Set([A, B]));
    assert.equal(reopened.doc.querySelectorAll('.friend_block_v2.selected').length, 2);
});

test('跨标签 storage 事件实时同步选取、角标、延迟与偏好，不污染发送中状态', async t => {
    const f = await fixture(t, { selected: [A], cards: [A, B] });
    assert.equal(f.card(A).classList.contains('selected'), true);
    assert.equal(f.card(B).classList.contains('selected'), false);

    // 模拟另一个标签页修改了 fp_selected_ids 与 fp_excluded_ids
    f.put('fp_selected_ids', [B]);
    f.w.dispatchEvent(new f.w.StorageEvent('storage', { key: 'fp_selected_ids', storageArea: f.w.localStorage }));
    assert.equal(f.card(A).classList.contains('selected'), false);
    assert.equal(f.card(B).classList.contains('selected'), true);
    assert.match(f.txt('#fp_counter'), /已保存选取 1 人 \| 当前勾选 1/);

    f.put('fp_excluded_ids', [A]);
    f.w.dispatchEvent(new f.w.StorageEvent('storage', { key: 'fp_excluded_ids', storageArea: f.w.localStorage }));
    assert.equal(f.card(A).getAttribute('data-fp-state'), 'excluded');
    // 跨标签清空后，先前点击过全选（followAll=true）的页面遇到迟到卡片不会回写选取
    f.click('#fp_select_all');
    f.put('fp_selected_ids', []);
    f.w.localStorage.setItem('fp_keep_empty', '1');
    f.w.dispatchEvent(new f.w.StorageEvent('storage', { key: 'fp_selected_ids', storageArea: f.w.localStorage }));
    const lateCard = makeRichCard(f, C, { name: 'LateC' });
    f.find('.friends_content').append(lateCard);
    await f.advance(200);
    assert.deepEqual(f.read('fp_selected_ids'), []);
    assert.equal(lateCard.classList.contains('selected'), false);
});

test('非中英文 Steam 界面收到连续两条未识别服务器拒绝时自动保守暂停，中间穿插 502 不误停', async t => {
    const f = await fixture(t, { selected: [A, B, C], cards: [A, B, C] });
    f.click('#fp_submit');
    f.requests[0].ok({ success: 0, error: 'Sie müssen angemeldet sein.' });
    await f.advance(4000);
    f.requests[1].fail(502, null);
    await f.advance(4000);
    f.requests[2].ok({ success: 0, error: 'Unbekannter Fehler.' });
    await f.advance(4000);
    assert.equal(f.requests.length, 3);

    const f2 = await fixture(t, { selected: [A, B, C], cards: [A, B, C] });
    f2.click('#fp_submit');
    f2.requests[0].ok({ success: 0, error: 'Sie müssen angemeldet sein, um einen Kommentar zu posten.' });
    await f2.advance(4000);
    assert.equal(f2.requests.length, 2);
    f2.requests[1].ok({ success: 0, error: 'Unbekannter Serverfehler beim Kommentieren.' });
    await f2.advance(5000);
    assert.equal(f2.requests.length, 2);
    assert.match(f2.txt('#fp_status'), /连续两条收到未识别的服务器拒绝.*未派发 1/);
});

test('昵称提取与缓存：剥离私人备注与状态副文本，日志和导出带公开昵称且离线不丢失', async t => {
    const f = await fixture(t, { cards: [], selected: [A, B], known: [A, B] });
    const list = f.find('.friends_content');
    list.append(
        makeRichCard(f, A, { name: '公开昵称Alice', remark: '私人备注张三', sub: '正在玩 CS2' }),
        makeRichCard(f, B, { name: 'Bob玩家', sub: '在线' })
    );
    await f.advance(200);
    f.click('#fp_submit');
    assert.match(f.confirms.at(-1), /收件人预览：公开昵称Alice.*Bob玩家/);
    f.requests[0].ok();
    await f.advance(4000);
    f.requests[1].fail(429, null);

    const logText = f.txt('#fp_status');
    assert.ok(logText.includes('公开昵称Alice'));
    assert.ok(logText.includes('Bob玩家'));
    assert.equal(logText.includes('私人备注张三'), false);
    assert.equal(logText.includes('正在玩 CS2'), false);

    const f2 = await fixture(t, { sharedStorage: f.w.localStorage, cards: [] });
    f2.click('#fp_view_failed');
    assert.ok(f2.txt('#fp_status').includes('Bob玩家'));
    f2.click('#fp_export_failed');
    assert.equal(f2.downloads.length, 1);
    const exported = await new Promise((resolve, reject) => {
        const reader = new f2.w.FileReader();
        reader.onload = () => resolve(JSON.parse(reader.result));
        reader.onerror = reject;
        reader.readAsText(f2.downloads[0]);
    });
    assert.equal(exported.entries[0].name, 'Bob玩家');
});

test('待核实原位快捷处置：打开留言区链接、确认已送达与单条补发可用；跳过/成功后原位标记且幂等', async t => {
    const f = await fixture(t, { selected: [A, B], cards: [A, B] });
    f.click('#fp_submit');
    f.requests[0].fail(403, { error: 'Forbidden' });
    await f.advance(500);
    const openLink = f.find(`.fp-inline-actions[data-id="${A}"] a[target="_blank"]`);
    assert.ok(openLink);
    assert.equal(openLink.getAttribute('href'), `https://steamcommunity.com/profiles/${A}/#commentthread`);

    f.click(`.fp-inline-confirm-sent[data-id="${A}"]`);
    assert.equal(f.failMap().has(A), false);
    assert.deepEqual(f.read('fp_sent_ids'), [A]);
    assert.match(f.find(`.fp-inline-actions[data-id="${A}"] .fp-row-resolved`).textContent, /已确认送达/);

    f.click(`.fp-inline-confirm-sent[data-id="${A}"]`);
    f.click(`.fp-inline-retry[data-id="${A}"]`);
    assert.equal(f.requests.length, 1);

    f.put('fp_failed_ids', [[B, rate]]);
    f.click('#fp_view_failed');
    f.click(`.fp-skip-one[data-id="${B}"]`);
    assert.match(f.find(`.fp-fail-row[data-id="${B}"] .fp-row-resolved`).textContent, /已跳过/);
    assert.ok(f.find(`.fp-retry-one[data-id="${B}"]`));
    f.click(`.fp-retry-one[data-id="${B}"]`);
    assert.equal(f.requests.length, 1);
});

test('发送进度条、按钮序号、每秒倒计时无定时器泄漏及 document.title 同步与聚焦恢复', async t => {
    const f = await fixture(t, { selected: [A, B, C], cards: [A, B, C] });
    f.w.document.title = 'Steam 好友列表';
    f.click('#fp_submit');
    assert.notEqual(f.find('#fp_progress_wrap').style.display, 'none');
    assert.match(f.txt('#fp_submit'), /发送中 \(1\/3\)/);
    assert.match(f.w.document.title, /^\[1\/3\] 好友留言中/);

    f.requests[0].ok();
    assert.match(f.txt('#fp_progress_text'), /下一条倒计时 4s/);
    await f.advance(2000);
    assert.match(f.txt('#fp_progress_text'), /下一条倒计时 2s/);
    await f.advance(2000);
    assert.equal(f.requests.length, 2);
    f.requests[1].ok();
    await f.advance(4000);
    f.requests[2].ok();

    assert.match(f.txt('#fp_progress_text'), /发送完毕/);
    assert.equal(f.find('#fp_progress_bar').style.width, '100%');
    assert.match(f.w.document.title, /^\[✅已完成 3\/3\] Steam 好友列表$/);

    f.$('#fp_textarea').trigger('focus');
    assert.equal(f.w.document.title, 'Steam 好友列表');
});

test('草稿 300ms 去抖自动持久化与失焦刷盘、按账号隔离、清空文案、字数预警及 Ctrl+Enter 发送', async t => {
    const f = await fixture(t, { selected: [A], cards: [A] });
    f.$('#fp_textarea').val('新年快乐！').trigger('input');
    // 去抖窗口内尚未写盘
    assert.equal(f.w.localStorage.getItem('fp_draft_msg'), null);
    await f.advance(300);
    assert.equal(f.w.localStorage.getItem('fp_draft_msg'), '新年快乐！');
    assert.match(f.txt('#fp_char_hint'), /字数 5 \/ 1000/);

    // 失焦立即刷盘
    f.$('#fp_textarea').val('新年快乐！立即保存').trigger('input');
    assert.equal(f.w.localStorage.getItem('fp_draft_msg'), '新年快乐！');
    f.$('#fp_textarea').trigger('blur');
    assert.equal(f.w.localStorage.getItem('fp_draft_msg'), '新年快乐！立即保存');

    const fSame = await fixture(t, { sharedStorage: f.w.localStorage, cards: [A], route: listPath + 'blocked' });
    fSame.w.history.pushState({}, '', listPath);
    await fSame.advance(600);
    assert.equal(fSame.find('#fp_textarea').value, '新年快乐！立即保存');
    const fOther = await fixture(t, { sharedStorage: f.w.localStorage, account: accountB, cards: [B], manual: false });
    assert.notEqual(fOther.w.localStorage.getItem('fp_draft_msg:' + accountB), '新年快乐！立即保存');

    const longText = 'x'.repeat(1005);
    f.$('#fp_textarea').val(longText).trigger('input');
    assert.match(f.txt('#fp_char_hint'), /超出上限/);
    f.approve(false);
    f.$('#fp_textarea').trigger(f.$.Event('keydown', { key: 'Enter', ctrlKey: true }));
    assert.match(f.confirms.at(-1), /超过 1000 字/);
    assert.equal(f.requests.length, 0);

    f.approve(true);
    f.click('#fp_clear_msg');
    assert.equal(f.find('#fp_textarea').value, '');
    assert.equal(f.w.localStorage.getItem('fp_draft_msg'), null);
    f.$('#fp_textarea').val('短文案').trigger('input');
    f.$('#fp_textarea').trigger(f.$.Event('keydown', { key: 'Enter', ctrlKey: true }));
    assert.equal(f.w.localStorage.getItem('fp_draft_msg'), '短文案');
    assert.equal(f.requests.length, 1);
    assert.equal(f.requests[0].message, '短文案');
    f.requests[0].ok();
});

test('面板状态胶囊点击联动、折叠抽屉偏好记忆，且发送期间全部新按钮保持禁用互斥', async t => {
    const f = await fixture(t, { selected: [A], cards: [A], failed: [[B, rate]], excluded: [C] });
    assert.match(f.txt('#fp_badges'), /已选 1/);
    assert.match(f.txt('#fp_badges'), /待发 1/);
    assert.match(f.txt('#fp_badges'), /排除 1/);
    assert.match(f.txt('#fp_badges'), /待处理 1/);

    const helpDrawer = f.find('#fp_drawer_help');
    assert.equal(helpDrawer.open, false);
    helpDrawer.open = true;
    f.$(helpDrawer).trigger('toggle');
    const reopened = await fixture(t, { sharedStorage: f.w.localStorage, cards: [A] });
    assert.equal(reopened.find('#fp_drawer_help').open, true);

    reopened.click('.fp-badge-failed');
    assert.ok(reopened.find('.fp-retry-all-failed'));

    reopened.click('#fp_submit');
    for (const id of [
        'fp_reset_round', 'fp_invert_sel', 'fp_select_online', 'fp_select_visible', 'fp_unselect_visible',
        'fp_tpl_select', 'fp_tpl_name', 'fp_tpl_save', 'fp_tpl_del', 'fp_insert_name', 'fp_clear_msg',
        'fp_jitter', 'fp_auto_cooldown', 'fp_auto_select_open'
    ]) {
        assert.equal(reopened.find('#' + id).disabled, true, id);
        reopened.click('#' + id);
    }
    assert.equal(reopened.requests.length, 1);
    reopened.requests[0].ok();
    assert.equal(reopened.find('#fp_reset_round').disabled, false);
});

test('快捷勾选：反选当前可见、加选/减选当前可见（保留隐藏与未加载好友），禁止调用卡片 click', async t => {
    const f = await fixture(t, { cards: [], selected: [A, D], known: [A, B, C, D] });
    const list = f.find('.friends_content');
    list.append(
        makeRichCard(f, A, { name: 'A' }),
        makeRichCard(f, B, { name: 'B' }),
        makeRichCard(f, C, { name: 'C', hidden: true })
    );
    await f.advance(200);
    f.click('#fp_invert_sel');
    assert.deepEqual(new Set(f.read('fp_selected_ids')), new Set([B, D]));
    assert.equal(f.card(A).classList.contains('selected'), false);
    assert.equal(f.card(B).classList.contains('selected'), true);
    assert.equal(f.card(C).classList.contains('selected'), false);

    f.click('#fp_select_visible');
    assert.deepEqual(new Set(f.read('fp_selected_ids')), new Set([A, B, D]));

    f.click('#fp_unselect_visible');
    assert.deepEqual(new Set(f.read('fp_selected_ids')), new Set([D]));
    assert.equal(f.stats().cardClicks, 0);
});

test('快捷勾选：仅选在线/游戏中好友，自动避开排除名单且兼容 #state_online 分组', async t => {
    const f = await fixture(t, { cards: [], selected: [D], excluded: [C], known: [A, B, C, D] });
    const list = f.find('.friends_content');
    const onlineGroup = f.doc.createElement('div');
    onlineGroup.id = 'state_online';
    onlineGroup.append(makeRichCard(f, B, { name: 'B' }));
    list.append(
        makeRichCard(f, A, { name: 'A', state: 'in-game' }),
        onlineGroup,
        makeRichCard(f, C, { name: 'C', state: 'online' }),
        makeRichCard(f, D, { name: 'D' })
    );
    await f.advance(200);
    f.click('#fp_select_online');
    assert.deepEqual(new Set(f.read('fp_selected_ids')), new Set([A, B]));
    assert.equal(f.card(A).classList.contains('selected'), true);
    assert.equal(f.card(B).classList.contains('selected'), true);
    assert.equal(f.card(C).classList.contains('selected'), false);
    assert.equal(f.card(D).classList.contains('selected'), false);
});

test('好友卡片角标：五态 data-fp-badge 实时刷新且无额外子节点注入', async t => {
    const f = await fixture(t, {
        cards: [A, B, C, D, E],
        selected: [A],
        sent: [A],
        excluded: [B],
        failed: [[C, unknown], [D, denied], [E, '其他拒绝']]
    });
    assert.equal(f.card(A).getAttribute('data-fp-state'), 'sent');
    assert.equal(f.card(A).getAttribute('data-fp-badge'), '✓ 已发');
    assert.equal(f.card(B).getAttribute('data-fp-state'), 'excluded');
    assert.equal(f.card(C).getAttribute('data-fp-state'), 'uncertain');
    assert.equal(f.card(D).getAttribute('data-fp-state'), 'denied');
    assert.equal(f.card(E).getAttribute('data-fp-state'), 'failed');
    assert.equal(f.card(A).children.length, 2);

    f.click('#fp_clear_exclude');
    assert.equal(f.card(B).hasAttribute('data-fp-badge'), false);
});

test('随机间隔微抖动：开启后在设定秒数 ±20%（最低 1 秒）范围内波动并写入提示', async t => {
    const f = await fixture(t, { selected: [A, B, C], cards: [A, B, C] });
    f.$('#fp_delay').val('10').trigger('input');
    f.find('#fp_jitter').checked = true;
    f.$('#fp_jitter').trigger('change');
    assert.match(f.txt('#fp_delay_hint'), /±20% 随机浮动/);

    const origRand = f.w.Math.random;
    f.w.Math.random = () => 0;
    f.click('#fp_submit');
    f.requests[0].ok();
    await f.advance(7999);
    assert.equal(f.requests.length, 1);
    await f.advance(1);
    assert.equal(f.requests.length, 2);

    f.w.Math.random = () => 0.999;
    f.requests[1].ok();
    await f.advance(11900);
    assert.equal(f.requests.length, 2);
    await f.advance(200);
    assert.equal(f.requests.length, 3);
    f.requests[2].ok();
    f.w.Math.random = origRand;
});

test('限频自动冷却续发：开启后首次 429 冷却 65 秒并自动重试同一好友成功', async t => {
    const f = await fixture(t, { selected: [A, B], cards: [A, B] });
    f.find('#fp_auto_cooldown').checked = true;
    f.$('#fp_auto_cooldown').trigger('change');
    f.click('#fp_submit');
    f.requests[0].fail(429, { error: 'Too many requests' });

    assert.match(f.txt('#fp_status'), /自动冷却 65 秒后重试当前好友/);
    assert.match(f.txt('#fp_progress_text'), /限频冷却中，65s 后重试/);
    await f.advance(64000);
    assert.equal(f.requests.length, 1);
    await f.advance(1000);
    assert.equal(f.requests.length, 2);
    assert.equal(f.requests[1].id, A);

    f.requests[1].ok();
    await f.advance(4000);
    assert.equal(f.requests[2].id, B);
    f.requests[2].ok();
    assert.equal(f.failMap().size, 0);
    assert.deepEqual(f.read('fp_sent_ids'), [A, B]);
});

test('限频自动冷却续发：连续两次 429 后暂停并提示冷却后仍限频，冷却中可随时中止', async t => {
    const f = await fixture(t, { selected: [A, B], cards: [A, B] });
    f.find('#fp_auto_cooldown').checked = true;
    f.$('#fp_auto_cooldown').trigger('change');
    f.click('#fp_submit');
    f.requests[0].fail(429, { error: 'Too many' });
    await f.advance(65000);
    assert.equal(f.requests[1].id, A);
    f.requests[1].fail(429, { error: 'Still limited' });
    await f.advance(5000);
    assert.equal(f.requests.length, 2);
    assert.match(f.txt('#fp_status'), /冷却后仍触发限频/);

    const f2 = await fixture(t, { selected: [A, B], cards: [A, B] });
    f2.find('#fp_auto_cooldown').checked = true;
    f2.$('#fp_auto_cooldown').trigger('change');
    f2.click('#fp_submit');
    f2.requests[0].fail(429, { error: 'Too many' });
    f2.click('#fp_abort');
    await f2.advance(70000);
    assert.equal(f2.requests.length, 1);
    assert.equal(f2.find('#fp_submit').disabled, false);
});

test('文案模板增删改查、下拉回填同步草稿，及在光标处插入 {name|朋友}', async t => {
    const f = await fixture(t, { selected: [A], cards: [A] });
    const ta = f.find('#fp_textarea');
    ta.value = '你好，节日快乐！';
    ta.selectionStart = 3;
    ta.selectionEnd = 3;
    f.click('#fp_insert_name');
    assert.equal(ta.value, '你好，{name|朋友}节日快乐！');
    assert.equal(f.w.localStorage.getItem('fp_draft_msg'), '你好，{name|朋友}节日快乐！');

    f.$('#fp_tpl_name').val('中秋模板');
    f.click('#fp_tpl_save');
    assert.equal(f.find('#fp_tpl_select').value, '中秋模板');

    f.click('#fp_clear_msg');
    assert.equal(ta.value, '');
    f.$('#fp_tpl_select').val('中秋模板').trigger('change');
    assert.equal(ta.value, '你好，{name|朋友}节日快乐！');

    f.click('#fp_tpl_del');
    assert.equal(f.find('#fp_tpl_select').options.length, 1);
});

test('占位符渲染：{name} 使用公开昵称（不含私人备注），缺失昵称使用默认称呼，全空替换拦截发送', async t => {
    const f = await fixture(t, { cards: [], selected: [A, B], known: [A, B] });
    const list = f.find('.friends_content');
    list.append(
        makeRichCard(f, A, { name: '公开小明', remark: '备注小张', sub: '在线' }),
        makeRichCard(f, B, { name: '' })
    );
    // 额外验证 <br> 后纯文本备注也不会泄露到 {name}
    const brCard = f.doc.createElement('div');
    brCard.className = 'friend_block_v2';
    brCard.dataset.steamid = C;
    brCard.innerHTML = '<input type="checkbox"><span class="friend_block_name">纯文本昵称<br>私人纯文本备注</span>';
    list.append(brCard);
    await f.advance(200);

    // 验证 C 卡片的 {name} 剥离了 <br> 后的纯文本备注
    f.put('fp_selected_ids', [C]);
    f.$('#fp_textarea').val('嗨 {name|朋友}').trigger('input');
    f.click('#fp_submit');
    assert.equal(f.requests[0].message, '嗨 纯文本昵称');
    f.requests[0].ok();

    f.put('fp_selected_ids', [A, B]);
    f.put('fp_sent_ids', []);
    f.$('#fp_textarea').val('{name}').trigger('input');
    f.click('#fp_submit');
    assert.match(f.alerts.at(-1), /替换 \{name\} 后留言为空/);
    assert.equal(f.requests.length, 1);

    f.$('#fp_textarea').val('祝 {name|朋友} 开心！').trigger('input');
    f.click('#fp_submit');
    assert.match(f.confirms.at(-1), /首条渲染预览：祝 公开小明 开心！/);
    assert.match(f.confirms.at(-1), /请确认预览中的昵称不含私人备注/);
    assert.match(f.confirms.at(-1), /1 位好友暂未读取到昵称/);
    assert.equal(f.requests[1].message, '祝 公开小明 开心！');
    f.requests[1].ok();
    await f.advance(4000);
    assert.equal(f.requests[2].message, '祝 朋友 开心！');
    f.requests[2].ok();
});

test('导入带 name 的失败 JSON 后，离线好友在日志中也能显示昵称', async t => {
    const f = await fixture(t, { cards: [], selected: [] });
    const file = f.find('#fp_import_failed_file');
    const payload = JSON.stringify({
        kind: 'steam-friends-poster-failed',
        version: 1,
        entries: [{ id: A, name: '导入离线好友', reason: rate }]
    });
    Object.defineProperty(file, 'files', { configurable: true, value: [{ name: 'failed-with-name.json' }] });
    f.w.FileReader = class { readAsText() { this.result = payload; this.onload(); } };
    f.$(file).trigger('change');
    await f.advance(10);
    f.click('#fp_view_failed');
    assert.ok(f.txt('#fp_status').includes('导入离线好友'));
});
