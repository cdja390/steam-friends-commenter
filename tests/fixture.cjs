'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

function resolveDep(pkgPath) {
    const rootNodeModules = path.resolve(__dirname, '../node_modules', pkgPath);
    if (fs.existsSync(rootNodeModules)) return require(rootNodeModules);
    return require(path.resolve(__dirname, '../.agents/workspaces/codex--a41b4c07/scratch/test-deps/node_modules', pkgPath));
}

const { JSDOM, VirtualConsole } = resolveDep('jsdom');
const jquery = resolveDep('jquery');

const root = path.resolve(__dirname, '..');
const scriptPath = path.join(root, 'steam-friends-commenter.user.js');
const script = fs.readFileSync(scriptPath, 'utf8');
const [A, B, C, D, E, F, G, H] = Array.from({ length: 8 }, (_, i) => String(12345000000000001n + BigInt(i)));
const unknown = '网络异常: timeout (可能已发送)';
const rate = '留言过于频繁';
const denied = '此帐户的设置不允许添加留言';
const listPath = '/id/offline-fixture/friends/';
const syntheticAccount = '12345999999999999';

// Synthetic local proof of the actual branch and dispatch time. Legacy imports have none.
function receipt(text, at) {
    let hash = 0xcbf29ce484222325n;
    for (const byte of Buffer.from(text.replace(/\s+/g, ' ').trim(), 'utf16le')) {
        hash = ((hash ^ BigInt(byte)) * 0x100000001b3n) & 0xffffffffffffffffn;
    }
    return { at, hash: hash.toString(16).padStart(16, '0') };
}

function seedReceipts(f, ids, text = 'offline fixture', age = 600) {
    for (const id of ids) {
        const at = Math.floor(Date.now() / 1000) - age - 1;
        f.put('fp_receipt:' + f.w.g_steamID + ':' + id, receipt(text, at));
    }
}

async function flushDOM() {
    await Promise.resolve();
    await Promise.resolve();
}

async function fixture(t, options = {}) {
    const selected = options.selected ?? [A, B];
    const cards = options.cards ?? [A, B];
    const errors = [];
    const virtualConsole = new VirtualConsole();
    virtualConsole.on('jsdomError', e => errors.push(e.message));
    const dom = new JSDOM('<!doctype html><body><main class="pagecontent"><div class="friends_nav"><a data-navid="friends" class="active"></a><a data-navid="blocked"></a></div></main></body>', {
        url: 'https://steamcommunity.com' + (options.route || listPath), runScripts: 'outside-only', virtualConsole
    });
    const w = dom.window, doc = w.document, $ = jquery(w);
    t.after(() => {
        dom.window.close();
        assert.deepEqual(errors, []);
    });
    w.$J = $;
    Object.defineProperty(w.navigator, 'locks', { value: { request(name, opts, fn) {
        try { return Promise.resolve(fn({ name })); } catch (err) { return Promise.reject(err); }
    } } });
    w.g_steamID = options.noAccount ? undefined : (options.account || syntheticAccount);
    w.g_sessionID = 'fixture-session';
    w.fetch = w.XMLHttpRequest = () => { throw Error('Real network is disabled'); };
    const nav = doc.querySelector('.friends_nav');
    if (options.nav) {
        nav.querySelector('.active').classList.remove('active');
        nav.querySelector(`[data-navid="${options.nav}"]`).classList.add('active');
    }
    if (options.sharedStorage) Object.defineProperty(w, 'localStorage', { configurable: true, value: options.sharedStorage });
    const ls = w.localStorage;
    const put = (key, data) => ls.setItem(key, JSON.stringify(data));
    const read = key => JSON.parse(ls.getItem(key) ?? '[]');
    if (!options.sharedStorage && !options.clean) {
        put('fp_selected_ids', selected);
        put('fp_sent_ids', options.sent ?? []);
        put('fp_failed_ids', options.failed ?? []);
        put('fp_excluded_ids', options.excluded ?? []);
        put('fp_known_ids', options.known ?? cards);
        put('fp_schemes', options.schemes ?? {});
        ls.setItem('fp_delay_sec', '4');
    }
    if (!options.clean && options.manual !== false) w.sessionStorage.setItem('fp_manual_sel', '1');

    let manageCalls = 0, friendActionCalls = 0, cardClicks = 0;
    w.ToggleManageFriends = () => { manageCalls++; doc.querySelector('#manage_friends')?.classList.add('managing'); };
    w.ExecFriendAction = () => { friendActionCalls++; };
    function mount(ids = cards) {
        const div = doc.createElement('div');
        div.id = 'manage_friends';
        div.innerHTML = '<div class="row"></div><div class="manage_friend_actions_ctn"></div><div class="friends_content"></div>';
        const actions = div.querySelector('.manage_friend_actions_ctn');
        for (const action of ['remove', 'block', 'unblock', 'add_broadcast_moderator']) {
            const el = doc.createElement('a');
            el.className = 'manage_action';
            el.dataset.action = action;
            el.setAttribute('onclick', `ExecFriendAction('${action}')`);
            actions.append(el);
        }
        for (const id of ids) {
            const el = doc.createElement('div');
            el.className = 'friend_block_v2';
            el.dataset.steamid = id;
            el.innerHTML = '<input type="checkbox"><span class="friend_block_name">fixture</span>';
            el.addEventListener('click', () => {
                cardClicks++;
                el.classList.toggle('selected');
                el.querySelector('input').checked = el.classList.contains('selected');
            });
            div.querySelector('.friends_content').append(el);
        }
        doc.querySelector('.pagecontent').append(div);
        return div;
    }
    if (!options.noHost) mount();
    const confirms = [], alerts = [], requests = [], downloads = [];
    let approve = true, maxInFlight = 0, inFlight = 0;
    w.confirm = message => { confirms.push(message); return approve; };
    w.alert = message => { alerts.push(message); };
    w.URL.createObjectURL = blob => { downloads.push(blob); return 'blob:offline'; };
    w.URL.revokeObjectURL = () => {};
    w.HTMLAnchorElement.prototype.click = function () {
        if (!this.download) throw Error('Unexpected navigation');
    };
    $.post = () => { throw Error('Direct $.post is outside the serial transport'); };
    $.ajax = opts => {
        assert.equal(opts.type, 'POST');
        assert.equal(opts.timeout, 25000);
        assert.equal(opts.dataType, 'json');
        const match = /^https:\/\/steamcommunity\.com\/comment\/Profile\/post\/(\d{17})\/-1\/$/.exec(opts.url);
        assert.ok(match);
        const deferred = $.Deferred();
        let finished = false;
        maxInFlight = Math.max(maxInFlight, ++inFlight);
        function settle(fn, args) {
            assert.equal(finished, false);
            finished = true;
            inFlight--;
            fn(...args);
        }
        requests.push({
            id: match[1], session: opts.data.sessionid, message: opts.data.comment,
            ok: (data = { success: 1 }) => settle(deferred.resolve, [data, 'success', { status: 200 }]),
            fail: (status, json, textStatus = 'error', statusText = '', responseText = '') =>
                settle(deferred.reject, [{ status, statusText, responseJSON: json, responseText }, textStatus, statusText])
        });
        return deferred.promise();
    };
    let now = 0, timerId = 0;
    const timers = new Map();
    w.setTimeout = (fn, ms = 0) => {
        timers.set(++timerId, { due: now + Number(ms), fn });
        return timerId;
    };
    w.clearTimeout = id => timers.delete(id);
    async function advance(ms) {
        const end = now + ms;
        await flushDOM();
        let steps = 0;
        while (true) {
            const due = [...timers].filter(([, timer]) => timer.due <= end).sort((a, b) => a[1].due - b[1].due || a[0] - b[0])[0];
            if (!due) break;
            if (++steps > 1000) throw Error('Runaway simulated timer');
            const [id, timer] = due;
            now = timer.due;
            timers.delete(id);
            timer.fn();
            await flushDOM();
        }
        now = end;
        await flushDOM();
    }
    function click(target) {
        const el = typeof target === 'string' ? doc.querySelector(target) : target;
        assert.ok(el, 'Missing control: ' + target);
        el.dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true }));
    }
    const find = selector => doc.querySelector(selector);
    const txt = selector => find(selector)?.textContent || '';
    const card = id => find(`.friend_block_v2[data-steamid="${id}"]`);
    const chooseScheme = name => { $('#fp_scheme_select').val(name); click('#fp_scheme_load'); };
    const failMap = () => new Map(read('fp_failed_ids'));
    if (options.beforeBoot) options.beforeBoot(w, ls, $);
    w.eval(script);
    await advance(options.startMs ?? 1900);
    if (find('#fp_textarea') && options.draftText !== false) $('#fp_textarea').val('offline fixture');
    return {
        w, doc, $, find, txt, click, card, put, read, failMap, chooseScheme, advance, mount,
        confirms, alerts, requests, downloads, approve: x => { approve = x; },
        stats: () => ({ maxInFlight, manageCalls, friendActionCalls, cardClicks })
    };
}

module.exports = {
    fixture, receipt, seedReceipts, script, scriptPath, root, resolveDep,
    A, B, C, D, E, F, G, H, unknown, rate, denied, listPath, syntheticAccount, crypto
};
