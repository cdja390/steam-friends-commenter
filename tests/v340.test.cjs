'use strict';

/* v3.4.0 回归测试：好友私密资料、标签模板、逐人话术、筛选与备份。 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture, seedReceipts, A, B, C, D, unknown } = require('./fixture.cjs');

const PROFILES = 'fp_friend_profiles';
const RULES = 'fp_tag_rules';
const TEMPLATES = 'fp_msg_templates';
const BACKUP_KIND = 'steam-friends-commenter-profiles';
const OTHER_ACCOUNT = '12345999999999998';
const PRIVATE = 'PRIVATE_DO_NOT_SEND';
const profileFields = {
    note: '#fp_pm_note',
    alias: '#fp_pm_alias',
    tags: '#fp_pm_tags',
    customMsg: '#fp_pm_custom_msg'
};

function input(f, selector, value) {
    f.$(selector).val(value).trigger('input');
}

function change(f, selector, value) {
    f.$(selector).val(value).trigger('change');
}

function openProfile(f, id) {
    f.click(f.card(id).querySelector('.fp-card-edit-btn'));
    assert.equal(f.find('#fp_profile_modal')?.dataset.fpId, id);
}

function saveProfile(f, id, data) {
    openProfile(f, id);
    for (const [field, value] of Object.entries(data)) {
        input(f, profileFields[field], Array.isArray(value) ? value.join(', ') : value);
    }
    f.click('#fp_pm_save');
    assert.equal(f.find('#fp_profile_modal'), null);
}

function saveTemplate(f, name, text) {
    input(f, '#fp_textarea', text);
    f.$('#fp_tpl_name').val(name);
    f.click('#fp_tpl_save');
    assert.equal(f.read(TEMPLATES)[name]?.text, text);
}

function bindRule(f, tag, name, key = RULES) {
    change(f, '#fp_rule_tag', tag);
    change(f, '#fp_rule_tpl', name);
    f.click('#fp_rule_bind');
    assert.equal(f.read(key).bindings[tag]?.template, name);
}

function previewRows(f) {
    const rows = [...f.doc.querySelectorAll('#fp_preview_box .fp-source-pill')];
    return Object.fromEntries(rows.map(pill => {
        const row = pill.parentElement;
        const id = row.querySelector('a').pathname.split('/').at(-1);
        const source = [...pill.classList].find(name => name.startsWith('fp-source-') && name !== 'fp-source-pill');
        return [id, { source: source.slice('fp-source-'.length), message: row.querySelector('.fp-outgoing-preview')?.textContent }];
    }));
}

function updateFromTab(f, key, value) {
    const storage = f.w.localStorage;
    const oldValue = storage.getItem(key);
    const newValue = JSON.stringify(value);
    storage.setItem(key, newValue);
    f.w.dispatchEvent(new f.w.StorageEvent('storage', { key, oldValue, newValue, storageArea: storage }));
}

function fixtureInEnglish(t, options = {}) {
    const { beforeBoot, ...rest } = options;
    return fixture(t, {
        ...rest,
        beforeBoot(w, ls, $) {
            w.document.documentElement.lang = 'en';
            beforeBoot?.(w, ls, $);
        }
    });
}

function requests(f) {
    return f.requests.map(({ id, message }) => [id, message]);
}

function storedFields({ updatedAt, ...fields }) {
    assert.ok(Number.isFinite(updatedAt) && updatedAt > 0);
    return fields;
}

function interceptBoard(f) {
    const post = f.$.ajax;
    const gets = [];
    f.$.ajax = function (options) {
        if (options.type !== 'GET') return post.apply(this, arguments);
        const match = /^https:\/\/steamcommunity\.com\/comment\/Profile\/render\/(\d{17})\/-1\/$/.exec(options.url);
        assert.ok(match, options.url);
        assert.equal(options.data.count, 6);
        const reply = f.$.Deferred();
        gets.push({
            id: match[1],
            own(text, age) {
                const timestamp = Math.floor(Date.now() / 1000) - age;
                const escaped = f.doc.createElement('div');
                escaped.textContent = text;
                reply.resolve({
                    success: 1,
                    total_count: 1,
                    comments_html: '<div class="commentthread_comment">' +
                        `<a class="commentthread_author_link" href="/profiles/${f.w.g_steamID}/">Account</a>` +
                        `<span class="commentthread_comment_timestamp" data-timestamp="${timestamp}"></span>` +
                        `<div class="commentthread_comment_text">${escaped.innerHTML}</div></div>`
                });
            }
        });
        return reply.promise();
    };
    return gets;
}

function backup(f, overrides = {}) {
    return {
        kind: BACKUP_KIND,
        version: 1,
        account: f.w.g_steamID,
        profiles: { [B]: { note: 'Imported note', tags: ['Crew'] } },
        tagRules: { order: ['Crew'], bindings: { Crew: { template: 'Crew greeting' } } },
        templates: { 'Crew greeting': { text: 'Hello {alias}', updatedAt: 1 } },
        ...overrides
    };
}

function chooseBackupFile(f, contents) {
    const control = f.find('#fp_import_profiles_file');
    const file = new f.w.File([contents], 'profiles.json', { type: 'application/json' });
    Object.defineProperty(control, 'files', { configurable: true, value: [file] });
    control.dispatchEvent(new f.w.Event('change', { bubbles: true }));
}

function controlFileRead(f) {
    const reads = [];
    f.w.FileReader = class {
        readAsText(file, encoding) {
            assert.equal(file.name, 'profiles.json');
            assert.equal(encoding, 'UTF-8');
            reads.push(this);
        }
    };
    return reads;
}

function completeRead(reader, contents) {
    assert.ok(reader, 'Expected a profile backup FileReader');
    reader.result = contents;
    reader.onload();
}

function importBackup(f, data) {
    const contents = JSON.stringify(data);
    const reads = controlFileRead(f);
    chooseBackupFile(f, contents);
    completeRead(reads[0], contents);
}

function readBlob(f, blob) {
    return new Promise((resolve, reject) => {
        const reader = new f.w.FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsText(blob);
    });
}

test('好友资料四字段持久化，清空字段保存后自动移除记录', async t => {
    const f = await fixture(t);
    const saved = { note: 'Raid schedule', alias: 'Captain', tags: ['Crew', 'Raid'], customMsg: 'Ahoy {alias}' };
    saveProfile(f, A, saved);
    assert.deepEqual(storedFields(f.read(PROFILES)[A]), saved);
    saveProfile(f, B, { note: 'Keep this record' });

    const reopened = await fixture(t, { sharedStorage: f.w.localStorage });
    openProfile(reopened, A);
    assert.equal(reopened.find('#fp_pm_note').value, saved.note);
    assert.equal(reopened.find('#fp_pm_alias').value, saved.alias);
    assert.equal(reopened.find('#fp_pm_tags').value, 'Crew, Raid');
    assert.equal(reopened.find('#fp_pm_custom_msg').value, saved.customMsg);
    for (const selector of Object.values(profileFields)) input(reopened, selector, '   ');
    reopened.click('#fp_pm_save');
    assert.equal(Object.hasOwn(reopened.read(PROFILES), A), false);
    assert.equal(reopened.read(PROFILES)[B].note, 'Keep this record');
    assert.equal(reopened.card(A).querySelector('.fp-card-meta'), null);
});

test('切换 Steam 账号后同一好友的资料和标签规则独立保存', async t => {
    const first = await fixture(t);
    saveProfile(first, A, { note: 'First account', tags: ['Crew'] });
    saveTemplate(first, 'Greeting', 'Hello');
    bindRule(first, 'Crew', 'Greeting');
    const before = first.w.localStorage.getItem(PROFILES);
    const firstRules = first.w.localStorage.getItem(RULES);

    const second = await fixture(t, { account: OTHER_ACCOUNT, sharedStorage: first.w.localStorage });
    assert.equal(second.card(A).querySelector('.fp-card-meta'), null);
    assert.equal(second.find('#fp_tag_filter option[value="Crew"]'), null);
    assert.equal(second.find('.fp-rule-pill'), null);
    openProfile(second, A);
    for (const selector of Object.values(profileFields)) assert.equal(second.find(selector).value, '');
    second.click('#fp_pm_cancel');
    saveProfile(second, A, { note: 'Second account', tags: ['Team'] });
    bindRule(second, 'Team', 'Greeting', RULES + ':' + OTHER_ACCOUNT);
    assert.equal(second.read(PROFILES + ':' + OTHER_ACCOUNT)[A].note, 'Second account');
    assert.deepEqual(second.read(RULES + ':' + OTHER_ACCOUNT).order, ['Team']);
    assert.equal(first.w.localStorage.getItem(PROFILES), before);
    assert.equal(first.w.localStorage.getItem(RULES), firstRules);
});

test('私密备注不会进入 name、alias 及其 fallback 的预览、确认或 POST', async t => {
    const f = await fixtureInEnglish(t, {
        selected: [A, B],
        beforeBoot(w) {
            const names = w.document.querySelectorAll('.friend_block_name');
            names[0].textContent = 'PublicName';
            names[1].textContent = '';
        }
    });
    const message = '[{name}][{name|NameFallback}][{alias}][{alias|AliasFallback}]';
    saveProfile(f, A, { note: PRIVATE, alias: 'PublicAlias', customMsg: message });
    saveProfile(f, B, { note: PRIVATE + '_B', customMsg: message });
    const expectedA = '[PublicName][PublicName][PublicAlias][PublicAlias]';
    const expectedB = '[][NameFallback][][AliasFallback]';
    f.click('#fp_preview_btn');
    assert.deepEqual(previewRows(f), {
        [A]: { source: 'custom', message: expectedA },
        [B]: { source: 'custom', message: expectedB }
    });
    f.click('#fp_submit');
    assert.match(f.confirms.at(-1), /PublicAlias/);
    assert.equal(f.confirms.at(-1).includes(PRIVATE), false);
    assert.deepEqual(requests(f), [[A, expectedA]]);
    f.requests[0].ok();
    await f.advance(4000);
    assert.deepEqual(requests(f), [[A, expectedA], [B, expectedB]]);
    f.requests[1].ok();
    assert.equal(f.txt('#fp_status').includes(PRIVATE), false);
});

test('公开昵称提取忽略昵称容器内的卡片标签、编辑按钮和 Steam 备注', async t => {
    const f = await fixture(t, {
        selected: [A], cards: [A],
        beforeBoot(w) {
            w.document.querySelector('.friend_block_name').innerHTML = 'PublicName' +
                '<span class="nickname_block">STEAM_PRIVATE</span>';
        }
    });
    saveProfile(f, A, { note: PRIVATE });
    f.card(A).querySelector('.friend_block_name').insertAdjacentHTML('beforeend',
        '<span class="fp-card-meta">INJECTED_NOTE</span>' +
        '<button class="fp-card-edit-btn" type="button">INJECTED_EDIT</button>');
    input(f, '#fp_textarea', 'Hi {name|friend} / {alias|friend}');
    f.click('#fp_submit');
    assert.deepEqual(requests(f), [[A, 'Hi PublicName / PublicName']]);
    f.requests[0].ok();
    assert.doesNotMatch(f.txt('#fp_status'), /INJECTED_|STEAM_PRIVATE|PRIVATE_DO_NOT_SEND/);
});

test('alias 依次使用称呼、公开昵称或 fallback，名字中的字面 Spintax 原样发送', async t => {
    const f = await fixture(t, {
        selected: [A, B, C], cards: [A, B, C],
        beforeBoot(w) {
            const names = w.document.querySelectorAll('.friend_block_name');
            names[0].textContent = 'Ann';
            names[1].textContent = '{NickA|NickB}';
            names[2].textContent = '';
        }
    });
    saveProfile(f, A, { alias: '{AliasA|AliasB}' });
    input(f, '#fp_textarea', '{Hi|Hello} {alias|Friend} / {name|NameFallback}');
    f.w.Math.random = () => 0.99;
    const expected = [
        [A, 'Hello {AliasA|AliasB} / Ann'],
        [B, 'Hello {NickA|NickB} / {NickA|NickB}'],
        [C, 'Hello Friend / NameFallback']
    ];
    f.click('#fp_submit');
    for (let index = 0; index < expected.length; index++) {
        assert.deepEqual(requests(f).at(-1), expected[index]);
        f.requests[index].ok();
        await f.advance(4000);
    }
    assert.deepEqual(requests(f), expected);
});

test('插入 alias 按钮在光标处插入本地化占位符并保留两边文本', async t => {
    const f = await fixtureInEnglish(t);
    const textarea = f.find('#fp_textarea');
    input(f, '#fp_textarea', 'Hello  again');
    textarea.setSelectionRange(6, 6);
    f.click('#fp_insert_alias');
    assert.equal(textarea.value, 'Hello {alias|friend} again');
    assert.equal(textarea.selectionStart, 'Hello {alias|friend}'.length);
    assert.equal(textarea.selectionEnd, textarea.selectionStart);
});

test('三级优先顺序为单人专属、按标签优先级匹配、全局草稿，规则上下移改变结果', async t => {
    const f = await fixture(t, { selected: [A, B, C], cards: [A, B, C] });
    saveProfile(f, A, { tags: ['Crew'], customMsg: 'Custom A' });
    saveProfile(f, B, { tags: ['Raid', 'Crew'] });
    saveTemplate(f, 'Crew greeting', 'Crew message');
    saveTemplate(f, 'Raid greeting', 'Raid message');
    bindRule(f, 'Crew', 'Crew greeting');
    bindRule(f, 'Raid', 'Raid greeting');
    input(f, '#fp_textarea', 'Global draft');
    f.click('#fp_preview_btn');
    assert.deepEqual(previewRows(f), {
        [A]: { source: 'custom', message: 'Custom A' },
        [B]: { source: 'tag', message: 'Crew message' },
        [C]: { source: 'global', message: 'Global draft' }
    });

    f.click('.fp-rule-pill[data-fp-tag="Raid"] .fp-rule-move[data-delta="-1"]');
    assert.deepEqual(f.read(RULES).order, ['Raid', 'Crew']);
    assert.equal(previewRows(f)[B].message, 'Raid message');
    f.click('.fp-rule-pill[data-fp-tag="Raid"] .fp-rule-move[data-delta="1"]');
    assert.deepEqual(f.read(RULES).order, ['Crew', 'Raid']);
    assert.equal(previewRows(f)[B].message, 'Crew message');
});

test('删除绑定模板后规则标记缺失，逐级回退到其他标签及全局草稿', async t => {
    const f = await fixtureInEnglish(t, { selected: [A], cards: [A] });
    saveProfile(f, A, { tags: ['Crew', 'Raid'] });
    saveTemplate(f, 'Crew greeting', 'Crew message');
    saveTemplate(f, 'Raid greeting', 'Raid message');
    bindRule(f, 'Crew', 'Crew greeting');
    bindRule(f, 'Raid', 'Raid greeting');
    change(f, '#fp_tpl_select', 'Crew greeting');
    f.click('#fp_tpl_del');
    assert.equal(Object.hasOwn(f.read(TEMPLATES), 'Crew greeting'), false);
    assert.match(f.txt('.fp-rule-pill[data-fp-tag="Crew"] .fp-rule-warning'), /Template missing/);
    input(f, '#fp_textarea', 'Global {alias}');
    f.click('#fp_preview_btn');
    assert.deepEqual(previewRows(f)[A], { source: 'tag', message: 'Raid message' });

    change(f, '#fp_tpl_select', 'Raid greeting');
    f.click('#fp_tpl_del');
    assert.match(f.txt('.fp-rule-pill[data-fp-tag="Raid"] .fp-rule-warning'), /Template missing/);
    input(f, '#fp_textarea', 'Global {alias}');
    assert.deepEqual(previewRows(f)[A], { source: 'global', message: 'Global fixture' });
    f.click('#fp_submit');
    assert.deepEqual(requests(f), [[A, 'Global fixture']]);
    f.requests[0].ok();
});

test('全体有可用个人话术时允许空草稿混发，确认框统计来源且逐人发送精确内容', async t => {
    const f = await fixtureInEnglish(t);
    saveProfile(f, A, { note: PRIVATE, alias: 'Captain', tags: ['Crew'], customMsg: 'Custom for {alias}' });
    saveProfile(f, B, { alias: 'Mate', tags: ['Crew'] });
    saveTemplate(f, 'Crew greeting', 'Tag message for {alias}');
    bindRule(f, 'Crew', 'Crew greeting');
    input(f, '#fp_textarea', '');
    f.click('#fp_submit');
    assert.deepEqual(f.alerts, []);
    assert.match(f.confirms.at(-1), /Message sources: 1 custom, 1 tag template, 0 global/);
    assert.deepEqual(requests(f), [[A, 'Custom for Captain']]);
    f.requests[0].ok();
    await f.advance(4000);
    assert.deepEqual(requests(f), [[A, 'Custom for Captain'], [B, 'Tag message for Mate']]);
    f.requests[1].ok();
    assert.deepEqual(f.read('fp_sent_ids'), [A, B]);
});

test('空草稿且部分收件人缺少有效话术时整批拦截，提示人数且不申请发送确认', async t => {
    const f = await fixtureInEnglish(t);
    saveProfile(f, A, { customMsg: 'Custom for A' });
    input(f, '#fp_textarea', '');
    const confirmCount = f.confirms.length;
    f.click('#fp_submit');
    assert.match(f.alerts.at(-1), /1 recipient\(s\) have no usable message/);
    assert.equal(f.confirms.length, confirmCount);
    assert.deepEqual(requests(f), []);
    assert.deepEqual(f.read('fp_sent_ids'), []);
});

for (const source of ['custom', 'tag']) {
    test(`${source} 话术含空白 Spintax 分支时，即使抽中非空分支也拦截整批`, async t => {
        const f = await fixtureInEnglish(t);
        const message = '{Non-empty|   }';
        if (source === 'custom') saveProfile(f, B, { customMsg: message });
        else {
            saveProfile(f, B, { tags: ['Crew'] });
            saveTemplate(f, 'Blank branch', message);
            bindRule(f, 'Crew', 'Blank branch');
        }
        input(f, '#fp_textarea', 'Valid global draft');
        f.w.Math.random = () => 0;
        const confirmCount = f.confirms.length;
        f.click('#fp_submit');
        assert.match(f.alerts.at(-1), /enter a comment message first/);
        assert.equal(f.confirms.length, confirmCount);
        assert.deepEqual(requests(f), []);
    });

    test(`${source} 话术渲染超过 1000 字时以实际长度警告，取消后不派发`, async t => {
        const f = await fixtureInEnglish(t);
        const alias = 'x'.repeat(32);
        const template = '{alias}'.repeat(32);
        if (source === 'custom') saveProfile(f, B, { alias, customMsg: template });
        else {
            saveProfile(f, B, { alias, tags: ['Crew'] });
            saveTemplate(f, 'Long greeting', template);
            bindRule(f, 'Crew', 'Long greeting');
        }
        input(f, '#fp_textarea', 'Short global draft');
        f.approve(false);
        f.click('#fp_submit');
        assert.match(f.confirms.at(-1), /1024 chars \(over 1000 common limit\)/);
        assert.deepEqual(requests(f), []);
    });
}

test('发前 same 按每人的实际话术查重，命中单人专属时跳过，碰到全局旧文案仍发送标签话术', async t => {
    const f = await fixture(t);
    saveProfile(f, A, { alias: 'Captain', customMsg: 'Custom {alias}' });
    saveProfile(f, B, { alias: 'Mate', tags: ['Crew'] });
    saveTemplate(f, 'Crew greeting', 'Tag {alias}');
    bindRule(f, 'Crew', 'Crew greeting');
    change(f, '#fp_board_check', 'same');
    input(f, '#fp_textarea', 'Old global draft');
    const gets = interceptBoard(f);
    f.click('#fp_submit');
    assert.equal(gets[0].id, A);
    gets[0].own('Custom Captain', 60);
    assert.deepEqual(requests(f), []);
    assert.deepEqual(f.read('fp_sent_ids'), [A]);
    assert.equal(f.w.localStorage.getItem('fp_inflight:' + f.w.g_steamID), null);
    await f.advance(4000);
    assert.equal(gets[1].id, B);
    gets[1].own('Old global draft', 60);
    assert.deepEqual(requests(f), [[B, 'Tag Mate']]);
    f.requests[0].ok();
    assert.deepEqual(f.read('fp_sent_ids'), [A, B]);
});

test('发前 same 检测标签模板渲染结果与既有留言相同并跳过 POST', async t => {
    const f = await fixture(t, { selected: [A], cards: [A] });
    saveProfile(f, A, { alias: 'Captain', tags: ['Crew'] });
    saveTemplate(f, 'Crew greeting', '{Hello|Hi} {alias}');
    bindRule(f, 'Crew', 'Crew greeting');
    change(f, '#fp_board_check', 'same');
    input(f, '#fp_textarea', '');
    f.w.Math.random = () => 0.99;
    const gets = interceptBoard(f);
    f.click('#fp_submit');
    assert.equal(gets[0].id, A);
    gets[0].own('Hi Captain', 60);
    assert.deepEqual(requests(f), []);
    assert.deepEqual(f.read('fp_sent_ids'), [A]);
});

test('一键核验以实际派发的 alias 和 Spintax 分支核对单人及标签留言，忽略当前草稿', async t => {
    const f = await fixture(t, { selected: [], cards: [A, B, C], failed: [[A, unknown], [B, unknown], [C, unknown]] });
    saveProfile(f, A, { alias: '{CapA|CapB}', customMsg: '{Hi|Hello} {alias}' });
    saveProfile(f, B, { alias: 'Mate', tags: ['Crew'] });
    saveProfile(f, C, { alias: 'Other', tags: ['Crew'] });
    saveTemplate(f, 'Crew greeting', '{Welcome|Ahoy} {alias}');
    bindRule(f, 'Crew', 'Crew greeting');
    f.w.Math.random = () => 0;
    input(f, '#fp_textarea', '');
    seedReceipts(f, [A], 'Hello {CapA|CapB}', 86400);
    seedReceipts(f, [B], 'Ahoy Mate', 86400);
    seedReceipts(f, [C], 'Ahoy Other', 86400);
    const gets = interceptBoard(f);
    f.click('#fp_view_failed');
    f.click('.fp-verify-uncertain');
    const day = 86400;
    for (const [index, [id, text]] of [[A, 'Hello {CapA|CapB}'], [B, 'Ahoy Mate'], [C, 'Ahoy Mate']].entries()) {
        assert.equal(gets[index].id, id);
        gets[index].own(text, day);
        await f.advance(4000);
    }
    assert.deepEqual(requests(f), []);
    assert.deepEqual(f.read('fp_sent_ids'), [A, B]);
    assert.deepEqual(f.read('fp_failed_ids'), [[C, unknown]]);
});

test('一键核验拒绝无关留言和同模板中未实际派发的长分支', async t => {
    const cards = [A, B, C, D];
    const failed = cards.map(id => [id, unknown]);
    const f = await fixture(t, { selected: [], cards, failed });
    const message = 'Happy birthday {name}';
    const tail = 'a'.repeat(600);
    saveProfile(f, A, { customMsg: message });
    saveProfile(f, B, { tags: ['Crew'] });
    saveProfile(f, D, { customMsg: `{Hi|Hello} ${tail}` });
    saveTemplate(f, 'Birthday', message);
    bindRule(f, 'Crew', 'Birthday');
    input(f, '#fp_textarea', message);
    seedReceipts(f, [A, B, C], 'Happy birthday fixture', 1800);
    seedReceipts(f, [D], 'Hello ' + tail, 1800);
    const gets = interceptBoard(f);
    f.click('#fp_view_failed');
    f.click('.fp-verify-uncertain');
    for (const [index, id] of cards.entries()) {
        assert.equal(gets[index].id, id);
        gets[index].own(id === D ? `Hi ${tail}` : 'thanks', 30 * 60);
        await f.advance(4000);
    }
    assert.deepEqual(requests(f), []);
    assert.deepEqual(f.read('fp_sent_ids'), []);
    assert.deepEqual(f.read('fp_failed_ids'), failed);
});

test('卡片资料按钮和信息胶囊隔离 Steam 点击，弹窗实时预览、保存并显式清空', async t => {
    const f = await fixture(t, { cards: [A, B], selected: [A] });
    const stats = f.stats();
    const selected = f.read('fp_selected_ids');
    openProfile(f, B);
    input(f, '#fp_pm_note', PRIVATE);
    input(f, '#fp_pm_alias', 'First alias');
    input(f, '#fp_pm_custom_msg', 'Hi {alias}');
    assert.equal(f.txt('#fp_pm_preview .fp-outgoing-preview'), 'Hi First alias');
    input(f, '#fp_pm_alias', 'New alias');
    assert.equal(f.txt('#fp_pm_preview .fp-outgoing-preview'), 'Hi New alias');
    f.click('#fp_pm_save');
    const meta = f.card(B).querySelector('.fp-card-meta');
    assert.match(meta.textContent, /PRIVATE_DO_NOT_SEND/);
    f.click(meta.querySelector('.fp-meta-note'));
    assert.equal(f.find('#fp_profile_modal'), null);
    assert.equal(f.card(B).classList.contains('selected'), false);
    assert.equal(f.card(A).classList.contains('selected'), true);
    assert.deepEqual(f.read('fp_selected_ids'), selected);
    assert.deepEqual(f.stats(), stats);

    openProfile(f, B);
    f.click('#fp_pm_clear');
    assert.equal(f.find('#fp_profile_modal'), null);
    assert.equal(f.card(B).querySelector('.fp-card-meta'), null);
    assert.deepEqual(f.read(PROFILES), {});
});

test('Escape 与取消均放弃未保存编辑，并将焦点返回卡片按钮', async t => {
    const f = await fixture(t);
    saveProfile(f, A, { note: 'Saved note' });
    const raw = f.w.localStorage.getItem(PROFILES);
    const edit = f.card(A).querySelector('.fp-card-edit-btn');
    openProfile(f, A);
    input(f, '#fp_pm_note', 'Escape change');
    f.find('#fp_pm_note').dispatchEvent(new f.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    assert.equal(f.find('#fp_profile_modal'), null);
    assert.equal(f.doc.activeElement, edit);
    openProfile(f, A);
    assert.equal(f.find('#fp_pm_note').value, 'Saved note');
    input(f, '#fp_pm_note', 'Cancel change');
    f.click('#fp_pm_cancel');
    assert.equal(f.find('#fp_profile_modal'), null);
    assert.equal(f.doc.activeElement, edit);
    assert.equal(f.w.localStorage.getItem(PROFILES), raw);
});

test('资料和模板中的 HTML 在卡片、弹窗、过滤选项、规则、发送预览及日志中均无 DOM 注入', async t => {
    const nickname = '<img src=x onerror=pwn()>';
    const f = await fixtureInEnglish(t, {
        beforeBoot(w) {
            w.pwn = () => { w.injected = true; };
            w.document.querySelector('.friend_block_name').textContent = nickname;
        }
    });
    const note = '<script>pwn()</script>';
    const alias = '<svg onload=pwn()>';
    const tag = '<img onerror=pwn()>';
    const custom = '<b data-payload>raw</b> {alias}';
    const templateName = '<img src=x onload=pwn()>';
    saveProfile(f, A, { note, alias, tags: [tag], customMsg: custom });
    saveProfile(f, B, { tags: [tag] });
    saveTemplate(f, templateName, 'Tag message');
    bindRule(f, tag, templateName);
    input(f, '#fp_textarea', '');
    openProfile(f, A);
    assert.equal(f.find('#fp_pm_note').value, note);
    assert.equal(f.find('#fp_pm_alias').value, alias);
    assert.equal(f.find('#fp_pm_tags').value, tag);
    assert.equal(f.find('#fp_pm_custom_msg').value, custom);
    assert.equal(f.txt('#fp_pm_preview .fp-outgoing-preview'), '<b data-payload>raw</b> ' + alias);
    assert.equal(f.find('#fp_pm_tag_chips button').dataset.tag, tag);
    assert.ok([...f.find('#fp_pm_copy_tpl').options].some(option => option.text === templateName));
    assert.equal(f.card(A).querySelector('.fp-meta-note').title, note);
    assert.equal(f.card(A).querySelector('.fp-meta-tag').textContent, tag);
    assert.ok([...f.find('#fp_tag_filter').options].some(option => option.value === tag && option.text.includes(tag)));
    assert.ok(f.txt('#fp_rule_list').includes(templateName));
    assert.ok(f.txt('#fp_rule_list').includes(tag));
    f.click('#fp_preview_btn');
    assert.equal(previewRows(f)[A].message, '<b data-payload>raw</b> ' + alias);
    assert.ok(f.txt('#fp_preview_box .fp-source-tag').includes(templateName));
    assert.equal(f.txt('#fp_preview_box .fp-outgoing-preview').includes(note), false);
    const forbidden = 'script, svg, img, [onload], [onerror], [data-payload]';
    for (const surface of [f.find('#fp_profile_modal'), f.card(A), f.find('#fp_tag_filter'), f.find('#fp_rule_list'), f.find('#fp_preview_box')]) {
        assert.equal(surface.querySelector(forbidden), null, surface.id || surface.className);
    }
    f.click('#fp_pm_cancel');
    f.click('#fp_submit');
    assert.equal(f.requests[0].message, '<b data-payload>raw</b> ' + alias);
    f.requests[0].ok();
    await f.advance(4000);
    f.requests[1].ok();
    assert.ok(f.txt('#fp_status').includes(nickname));
    assert.equal(f.find('#fp_status').querySelector(forbidden), null);
    assert.equal(f.w.injected, undefined);
});

test('状态、标签、关键词筛选相交，匹配全部五种字段且不改变选取或内联样式', async t => {
    const f = await fixture(t, {
        selected: [A, B, D], cards: [A, B, C, D], failed: [[A, unknown], [C, unknown]],
        beforeBoot(w) { w.document.querySelector('.friend_block_name').textContent = 'PublicAlpha'; }
    });
    saveProfile(f, A, { note: 'SecretAlpha', alias: 'AliasAlpha', tags: ['Crew'], customMsg: 'Custom A' });
    saveProfile(f, B, { note: 'SecretBeta', tags: ['Crew'] });
    saveProfile(f, D, { alias: 'Untagged Alias', customMsg: 'Custom D' });
    const cards = [A, B, C, D];
    const visible = () => cards.filter(id => !f.card(id).classList.contains('fp-filter-hidden'));
    const style = cards.map(id => f.card(id).getAttribute('style'));
    const selected = f.read('fp_selected_ids');
    for (const [tag, ids] of [
        ['__has_profile__', [A, B, D]], ['__custom_msg__', [A, D]], ['__untagged__', [C, D]], ['Crew', [A, B]]
    ]) {
        change(f, '#fp_tag_filter', tag);
        assert.deepEqual(visible(), ids, tag);
    }
    f.click('#fp_filter_bar .fp-filter-btn[data-filter="failed"]');
    assert.deepEqual(visible(), [A]);
    for (const query of ['  PUBLICALPHA ', A, 'secretalpha', 'aliasalpha', 'crew']) {
        input(f, '#fp_search_input', query);
        await f.advance(120);
        assert.deepEqual(visible(), [A], query);
    }
    input(f, '#fp_search_input', 'secretbeta');
    await f.advance(120);
    assert.deepEqual(visible(), []);
    assert.deepEqual(f.read('fp_selected_ids'), selected);
    assert.deepEqual(cards.filter(id => f.card(id).classList.contains('selected')), selected);
    assert.deepEqual(cards.filter(id => f.card(id).querySelector('input').checked), selected);
    assert.deepEqual(cards.map(id => f.card(id).getAttribute('style')), style);
});

test('Steam 重绘好友列表后恢复状态、标签、搜索筛选与原有勾选', async t => {
    const f = await fixture(t, { cards: [A, B, C], selected: [A, B] });
    saveProfile(f, A, { tags: ['Crew'], note: 'Match' });
    saveProfile(f, B, { tags: ['Crew'], note: 'Else' });
    saveProfile(f, C, { tags: ['Crew'], note: 'Match' });
    f.click('#fp_filter_bar .fp-filter-btn[data-filter="selected"]');
    change(f, '#fp_tag_filter', 'Crew');
    input(f, '#fp_search_input', 'match');
    await f.advance(120);
    const oldCards = [A, B, C].map(f.card);
    f.find('#manage_friends').remove();
    f.mount([A, B, C]);
    await f.advance(1000);
    assert.equal(f.find('#fp_tag_filter').value, 'Crew');
    assert.equal(f.find('#fp_search_input').value, 'match');
    for (const [index, id] of [A, B, C].entries()) {
        const card = f.card(id);
        assert.notEqual(card, oldCards[index]);
        assert.equal(card.classList.contains('fp-filter-hidden'), id !== A);
        assert.equal(card.classList.contains('selected'), id !== C);
        assert.equal(card.getAttribute('style'), null);
    }
    assert.deepEqual(f.read('fp_selected_ids'), [A, B]);
});

test('增强预览在空草稿显示 custom、tag、missing，补草稿显示 global 并支持专属 Spintax 重抽', async t => {
    const f = await fixtureInEnglish(t, { selected: [A, B, C], cards: [A, B, C] });
    saveProfile(f, A, { note: PRIVATE, alias: 'Captain', customMsg: '{Hi|Hello} {alias}' });
    saveProfile(f, B, { alias: 'Mate', tags: ['Crew'] });
    saveTemplate(f, 'Crew greeting', 'Welcome {alias}');
    bindRule(f, 'Crew', 'Crew greeting');
    input(f, '#fp_textarea', '');
    f.w.Math.random = () => 0;
    f.click('#fp_preview_btn');
    assert.deepEqual(previewRows(f), {
        [A]: { source: 'custom', message: 'Hi Captain' },
        [B]: { source: 'tag', message: 'Welcome Mate' },
        [C]: { source: 'missing', message: undefined }
    });
    f.w.Math.random = () => 0.99;
    f.click('#fp_preview_reroll');
    assert.equal(previewRows(f)[A].message, 'Hello Captain');
    input(f, '#fp_textarea', 'Global draft');
    assert.deepEqual(previewRows(f)[C], { source: 'global', message: 'Global draft' });
});

test('增强预览把弱化显示的私密备注提示与实际发出的内容分开', async t => {
    const f = await fixtureInEnglish(t, { selected: [A], cards: [A] });
    const snippet = '<b>Private</b>'.padEnd(59, 'x') + '😀';
    saveProfile(f, A, { note: snippet + ' Hidden tail', customMsg: 'Only outgoing text' });
    input(f, '#fp_textarea', '');
    f.click('#fp_preview_btn');
    assert.equal(previewRows(f)[A].message, 'Only outgoing text');
    const box = f.find('#fp_preview_box');
    const hint = box.querySelector('.fp-preview-note');
    assert.ok(hint);
    assert.equal(hint.closest('.fp-outgoing-preview'), null);
    assert.equal(hint.children.length, 0);
    assert.equal(hint.textContent, `Private note: ${snippet}…`);
    assert.notEqual(f.w.getComputedStyle(hint).color, f.w.getComputedStyle(box.querySelector('.fp-outgoing-preview')).color,
        'Expected the private-note hint to use a different text color from the outgoing comment');
});

test('发送中编辑全局草稿时保持预览稳定，结束后刷新剩余好友的文案', async t => {
    const f = await fixture(t, { selected: [A, B], cards: [A, B] });
    f.click('#fp_preview_btn');
    const box = f.find('#fp_preview_box');
    const previews = () => [...box.querySelectorAll('.fp-outgoing-preview')].map(el => el.textContent);
    assert.deepEqual(previews(), ['offline fixture', 'offline fixture']);
    f.click('#fp_submit');
    assert.deepEqual(requests(f), [[A, 'offline fixture']]);
    input(f, '#fp_textarea', 'Next batch');
    assert.deepEqual(previews(), ['offline fixture', 'offline fixture']);
    f.click('#fp_abort');
    f.requests[0].ok();
    assert.deepEqual(requests(f), [[A, 'offline fixture']]);
    assert.deepEqual(previews(), ['Next batch']);
});

test('导出资料备份的 JSON 包含种类、版本、账号、时间戳、资料、规则和模板', async t => {
    const f = await fixture(t);
    saveProfile(f, A, { note: PRIVATE, alias: 'Captain', tags: ['Crew'], customMsg: 'Hello {alias}' });
    saveTemplate(f, 'Crew greeting', '{Hi|Hello} {alias}');
    bindRule(f, 'Crew', 'Crew greeting');
    f.click('#fp_export_profiles');
    assert.equal(f.downloads.length, 1);
    const data = JSON.parse(await readBlob(f, f.downloads[0]));
    assert.equal(data.kind, BACKUP_KIND);
    assert.equal(data.version, 1);
    assert.equal(data.account, f.w.g_steamID);
    assert.equal(new Date(data.exportedAt).toISOString(), data.exportedAt);
    assert.deepEqual(data.profiles, f.read(PROFILES));
    assert.deepEqual(data.tagRules, f.read(RULES));
    assert.deepEqual(data.templates, f.read(TEMPLATES));
    assert.equal(data.profiles[A].note, PRIVATE);
});

test('导入拒绝损坏 JSON、错误 kind 及不支持的版本，原始配置不受影响', async t => {
    const f = await fixtureInEnglish(t);
    saveProfile(f, A, { note: 'Keep me' });
    const original = f.w.localStorage.getItem(PROFILES);
    const confirmCount = f.confirms.length;
    const reads = controlFileRead(f);
    for (const contents of ['{incomplete', JSON.stringify(backup(f, { kind: 'steam-friends-poster-failed' })),
        JSON.stringify(backup(f, { version: 2 }))]) {
        chooseBackupFile(f, contents);
        completeRead(reads.at(-1), contents);
        assert.match(f.alerts.at(-1), /not a valid friend profile backup/);
    }
    assert.equal(reads.length, 3);
    assert.equal(f.confirms.length, confirmCount);
    assert.equal(f.w.localStorage.getItem(PROFILES), original);
    assert.equal(f.w.localStorage.getItem(RULES), null);
    assert.equal(f.w.localStorage.getItem(TEMPLATES), null);
});

test('跨账号备份先警告，可取消且不会写入任一账号', async t => {
    const f = await fixtureInEnglish(t);
    const contents = JSON.stringify(backup(f, { account: OTHER_ACCOUNT }));
    const reads = controlFileRead(f);
    const confirmCount = f.confirms.length;
    f.approve(false);
    chooseBackupFile(f, contents);
    completeRead(reads[0], contents);
    assert.equal(f.confirms.length, confirmCount + 1);
    assert.ok(f.confirms.at(-1).includes(OTHER_ACCOUNT));
    assert.ok(f.confirms.at(-1).includes(f.w.g_steamID));
    assert.match(f.confirms.at(-1), /current account/);
    assert.equal(f.w.localStorage.getItem(PROFILES), null);
    assert.equal(f.w.localStorage.getItem(PROFILES + ':' + OTHER_ACCOUNT), null);
});

test('备份合并新增资料和规则、覆盖同 ID 资料、恢复缺失模板并保留同名模板', async t => {
    const f = await fixtureInEnglish(t);
    saveProfile(f, A, { note: 'Keep me', tags: ['Lead'] });
    saveProfile(f, B, { note: 'Replace me' });
    saveTemplate(f, 'Existing', 'Local content');
    bindRule(f, 'Lead', 'Existing');
    const template = f.read(TEMPLATES).Existing;
    const data = backup(f);
    data.templates.Existing = { text: 'Backup content', updatedAt: 2 };
    importBackup(f, data);
    assert.match(f.confirms.at(-1), /Merge 1 friend profiles and 1 tag rules/);
    assert.match(f.confirms.at(-1), /Restore 1 missing templates/);
    assert.equal(f.read(PROFILES)[A].note, 'Keep me');
    assert.equal(f.read(PROFILES)[B].note, 'Imported note');
    assert.deepEqual(f.read(RULES).order, ['Lead', 'Crew']);
    assert.deepEqual(f.read(TEMPLATES).Existing, template);
    assert.equal(f.read(TEMPLATES)['Crew greeting'].text, 'Hello {alias}');
    assert.match(f.txt('#fp_status'), /Imported 1 profiles, 1 rules, and 1 templates/);
    assert.match(f.card(B).querySelector('.fp-card-meta').textContent, /Imported note/);
});

test('导入采用备份内的标签优先级，同时保留仅在本地的规则', async t => {
    const f = await fixture(t, { selected: [A], cards: [A] });
    saveProfile(f, A, { tags: ['Raid', 'Crew', 'Lead'] });
    saveTemplate(f, 'Raid greeting', 'Raid message');
    saveTemplate(f, 'Lead greeting', 'Lead message');
    saveTemplate(f, 'Crew greeting', 'Crew message');
    bindRule(f, 'Raid', 'Raid greeting');
    bindRule(f, 'Lead', 'Lead greeting');
    bindRule(f, 'Crew', 'Crew greeting');
    f.click('#fp_preview_btn');
    assert.equal(previewRows(f)[A].message, 'Raid message');
    importBackup(f, backup(f, {
        profiles: {},
        tagRules: {
            order: ['Crew', 'Raid'],
            bindings: { Crew: { template: 'Crew greeting' }, Raid: { template: 'Raid greeting' } }
        }
    }));
    assert.deepEqual(f.read(RULES).order, ['Crew', 'Lead', 'Raid']);
    assert.equal(f.read(RULES).bindings.Lead.template, 'Lead greeting');
    assert.equal(previewRows(f)[A].message, 'Crew message');
});

test('超过 5 MB 的备份在读取前拒绝，恰好 5 MB 可以读取', async t => {
    const f = await fixtureInEnglish(t);
    const reads = controlFileRead(f);
    const confirmCount = f.confirms.length;
    const limit = 5 * 1024 * 1024;
    const contents = JSON.stringify(backup(f)).padEnd(limit);
    chooseBackupFile(f, contents + ' ');
    assert.equal(reads.length, 0);
    assert.equal(f.alerts.at(-1), 'Friend profile backups must be 5 MB or smaller.');
    assert.equal(f.confirms.length, confirmCount);
    assert.equal(f.w.localStorage.getItem(PROFILES), null);
    chooseBackupFile(f, contents);
    assert.equal(reads.length, 1);
});

test('导入限制超长模板且保留限额内的完整 Spintax', async t => {
    const f = await fixture(t);
    const spintax = '{Hi|Hello} {alias}';
    const exact = 'a'.repeat(5000 - spintax.length) + spintax;
    const overlong = spintax.padEnd(4999, 'b') + '😀tail';
    importBackup(f, backup(f, { templates: { Exact: { text: exact }, Long: overlong } }));
    assert.equal(f.read(TEMPLATES).Exact.text, exact);
    assert.equal(f.read(TEMPLATES).Long.text, overlong.slice(0, 4999));
    assert.ok(f.read(TEMPLATES).Long.text.startsWith(spintax));
});

test('本地已满 2500 条时，导入的旧时间戳或零时间戳资料优先保留', async t => {
    const local = Object.fromEntries(Array.from({ length: 2500 }, (_, i) => [
        `1234600000000${String(i).padStart(4, '0')}`,
        { note: 'Local', updatedAt: Date.now() + 60000 + i }
    ]));
    const f = await fixtureInEnglish(t, {
        beforeBoot(w, ls) { ls.setItem(PROFILES, JSON.stringify(local)); }
    });
    importBackup(f, backup(f, {
        profiles: {
            [A]: { note: 'Old backup', updatedAt: 1000 },
            [B]: { note: 'Zero timestamp backup', updatedAt: 0 }
        }
    }));
    const stored = f.read(PROFILES);
    assert.equal(Object.keys(stored).length, 2500);
    assert.equal(stored[A].note, 'Old backup');
    assert.equal(stored[B].note, 'Zero timestamp backup');
    assert.ok(stored[A].updatedAt > 1000 && stored[B].updatedAt > 1000);
    assert.equal(stored[Object.keys(local)[0]], undefined);
    assert.equal(stored[Object.keys(local)[1]], undefined);
    assert.match(f.confirms.at(-1), /Merge 2 friend profiles/);
    assert.match(f.txt('#fp_status'), /Imported 2 profiles/);
});

test('导入超过 2500 条时，确认框和结果仅统计实际保留的资料', async t => {
    const f = await fixtureInEnglish(t);
    const profiles = Object.fromEntries(Array.from({ length: 2501 }, (_, i) => [
        `1234600000000${String(i).padStart(4, '0')}`, { note: 'Imported' }
    ]));
    importBackup(f, backup(f, { profiles }));
    assert.equal(Object.keys(f.read(PROFILES)).length, 2500);
    assert.match(f.confirms.at(-1), /Merge 2500 friend profiles/);
    assert.match(f.txt('#fp_status'), /Imported 2500 profiles.*Skipped 1 invalid or excess records/);
});

test('发送期间阻止新导入，发送前开始的 FileReader 回调也不能写入', async t => {
    const f = await fixtureInEnglish(t, { selected: [A], cards: [A, B] });
    const contents = JSON.stringify(backup(f));
    const reads = controlFileRead(f);
    chooseBackupFile(f, contents);
    assert.equal(reads.length, 1);
    f.click('#fp_submit');
    const confirmCount = f.confirms.length;
    assert.equal(f.requests.length, 1);
    assert.equal(f.find('#fp_import_profiles').disabled, true);
    chooseBackupFile(f, contents);
    assert.equal(reads.length, 1);
    completeRead(reads[0], contents);
    assert.match(f.alerts.at(-1), /Task or account changed/);
    assert.equal(f.confirms.length, confirmCount);
    assert.equal(f.w.localStorage.getItem(PROFILES), null);
    assert.equal(f.w.localStorage.getItem(RULES), null);
    assert.equal(f.w.localStorage.getItem(TEMPLATES), null);
    f.requests[0].ok();
    assert.equal(f.find('#fp_import_profiles').disabled, false);
});

test('备份写入模板时发生配额错误，已写资料和规则逐字回滚，界面仍显示原数据', async t => {
    const f = await fixtureInEnglish(t);
    saveProfile(f, A, { note: 'Keep me', tags: ['Lead'] });
    saveTemplate(f, 'Existing', 'Local content');
    bindRule(f, 'Lead', 'Existing');
    const data = backup(f);
    data.profiles[A] = { note: 'Overwritten without rollback' };
    const contents = JSON.stringify(data);
    const keys = [PROFILES, RULES, TEMPLATES];
    const snapshot = () => keys.map(key => f.w.localStorage.getItem(key));
    const before = snapshot();
    const prototype = Object.getPrototypeOf(f.w.localStorage);
    const setItem = prototype.setItem;
    let writeFailed = false;
    prototype.setItem = function (key, value) {
        if (key === TEMPLATES) {
            writeFailed = true;
            throw new f.w.DOMException('Test quota exceeded', 'QuotaExceededError');
        }
        return setItem.call(this, key, value);
    };
    t.after(() => { prototype.setItem = setItem; });
    const reads = controlFileRead(f);
    chooseBackupFile(f, contents);
    completeRead(reads[0], contents);
    await f.advance(0);
    assert.equal(writeFailed, true);
    assert.match(f.alerts.at(-1), /Unable to save all settings/);
    assert.deepEqual(snapshot(), before);
    openProfile(f, A);
    assert.equal(f.find('#fp_pm_note').value, 'Keep me');
    assert.equal(f.card(B).querySelector('.fp-card-meta'), null);
    assert.equal(f.find('.fp-rule-pill[data-fp-tag="Crew"]'), null);
});

test('发送锁关闭资料弹窗并禁用写入控件，跨标签修改不影响已确认队列且结束后同步', async t => {
    const f = await fixtureInEnglish(t, { selected: [A, B, C], cards: [A, B, C] });
    saveProfile(f, A, { alias: 'A-before', customMsg: 'A custom {alias}' });
    saveProfile(f, B, { note: 'B-before', alias: 'B-before', customMsg: 'B custom {alias}' });
    saveProfile(f, C, { alias: 'C-before', tags: ['Crew'] });
    saveTemplate(f, 'Crew greeting', 'Old tag {alias}');
    bindRule(f, 'Crew', 'Crew greeting');
    input(f, '#fp_textarea', '');
    openProfile(f, B);
    input(f, '#fp_pm_note', 'Unsaved edit');
    f.click('#fp_submit');
    const controls = [
        '#fp_rule_bind', '#fp_rule_unbind', '#fp_rule_tag', '#fp_rule_tpl', '.fp-rule-del',
        '#fp_import_profiles', '#fp_tpl_save', '.fp-card-edit-btn'
    ];
    assert.equal(f.find('#fp_profile_modal'), null);
    for (const selector of controls) assert.equal(f.find(selector).disabled, true, selector);
    assert.deepEqual(requests(f), [[A, 'A custom A-before']]);

    const profiles = f.read(PROFILES);
    profiles[B] = { note: 'B-remote', alias: 'B-remote', customMsg: 'Remote custom {alias}', tags: ['Remote'] };
    updateFromTab(f, PROFILES, profiles);
    updateFromTab(f, RULES, { order: ['Crew'], bindings: { Crew: { template: 'Remote greeting' } } });
    updateFromTab(f, TEMPLATES, { 'Remote greeting': { text: 'Remote tag {alias}' } });
    assert.match(f.card(B).querySelector('.fp-card-meta').textContent, /B-before/);
    assert.equal(f.find('#fp_tag_filter option[value="Remote"]'), null);
    assert.equal(f.find('#fp_tpl_select option[value="Remote greeting"]'), null);
    f.requests[0].ok();
    await f.advance(4000);
    assert.deepEqual(requests(f).at(-1), [B, 'B custom B-before']);
    f.requests[1].ok();
    await f.advance(4000);
    assert.deepEqual(requests(f).at(-1), [C, 'Old tag C-before']);
    f.requests[2].ok();

    for (const selector of controls) assert.equal(f.find(selector).disabled, false, selector);
    assert.match(f.card(B).querySelector('.fp-card-meta').textContent, /B-remote/);
    assert.ok(f.find('#fp_tag_filter option[value="Remote"]'));
    assert.ok(f.find('#fp_tpl_select option[value="Remote greeting"]'));
    assert.match(f.txt('#fp_rule_list'), /Remote greeting/);
    openProfile(f, B);
    assert.equal(f.find('#fp_pm_note').value, 'B-remote');
});

test('英文资料弹窗、卡片、标签筛选、规则、预览和日志没有中文残留', async t => {
    const f = await fixtureInEnglish(t);
    saveProfile(f, A, { note: 'Private note', alias: 'Captain', tags: ['Crew'], customMsg: 'Custom {alias}' });
    saveProfile(f, B, { tags: ['Crew'] });
    saveTemplate(f, 'Crew greeting', 'Welcome {alias}');
    bindRule(f, 'Crew', 'Crew greeting');
    input(f, '#fp_textarea', '');
    f.find('#fp_drawer_advanced').open = true;
    f.click('#fp_preview_btn');
    openProfile(f, A);
    assert.equal(f.find('#fp_poster_gui').dataset.lang, 'en');
    assert.equal(f.find('#fp_preview_box').style.display, '');
    assert.match(f.txt('#fp_pm_preview'), /Custom Captain/);
    assert.match(f.txt('#fp_status'), /Friend profile saved/);
    assert.match(f.txt('#fp_preview_box .fp-source-tag'), /Crew greeting/);
    const roots = [f.find('#fp_poster_gui'), f.find('#fp_profile_modal'), f.card(A), f.card(B)];
    for (const root of roots) {
        const clone = root.cloneNode(true);
        const lang = clone.querySelector('#fp_lang_select option[value="zh"]');
        if (lang?.textContent === '简体中文') lang.remove();
        assert.doesNotMatch(clone.textContent, /\p{Script=Han}/u, root.id || root.className);
        for (const el of [clone, ...clone.querySelectorAll('[title], [placeholder], [aria-label], [data-fp-badge]')]) {
            for (const name of ['title', 'placeholder', 'aria-label', 'data-fp-badge']) {
                assert.doesNotMatch(el.getAttribute(name) ?? '', /\p{Script=Han}/u, name);
            }
        }
    }
});
