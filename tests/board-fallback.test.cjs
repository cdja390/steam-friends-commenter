'use strict';

/* 「仅好友可见」主页兜底：render 返回 This profile is private. 时改读主页 HTML 的留言板。 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture, seedReceipts, A, B, C, unknown } = require('./fixture.cjs');

const ago = sec => Math.floor(Date.now() / 1000) - sec;
const PRIVATE = { success: false, error: 'This profile is private.' };

function comment(author, text, ts) {
    return '<div class="commentthread_comment responsive_body_text" id="comment_1">' +
        '<div class="commentthread_comment_avatar"><a class="commentthread_author_link" href="https://steamcommunity.com/profiles/' + author + '/"><bdi>x</bdi></a></div>' +
        '<div class="commentthread_comment_content"><div class="commentthread_comment_timestamp" data-timestamp="' + ts + '">t</div>' +
        '<div class="commentthread_comment_text">' + text + '</div></div></div>';
}

/* 以好友身份登录后看到的「仅好友可见」主页：有留言板与留言框。 */
function friendsOnlyProfile(id, comments = [], total = comments.length) {
    const list = comments.join('');
    return '<!doctype html><html><body><div class="profile_page"><div class="profile_header"><div class="profile_header_summary desktop">' +
        '<div class="persona_name">Friend</div></div></div><div class="profile_content"><div class="profile_leftcol">' +
        '<div class="commentthread_area" id="commentthread_Profile_' + id + '_area"><div class="commentthread_header">' +
        '<a class="commentthread_allcommentslink" href="#">View all <span id="commentthread_Profile_' + id + '_totalcount">' + total + '</span> comments</a></div>' +
        '<div class="commentthread_comment_container"><div class="commentthread_entry"><div class="commentthread_entry_quotebox">' +
        '<textarea class="commentthread_textarea" id="commentthread_Profile_' + id + '_textarea"></textarea></div></div>' +
        '<div class="commentthread_comments" id="commentthread_Profile_' + id + '_posts">' + list + '</div></div></div></div></div>' +
        '<script>window.__fpFallbackPwned = 1<\/script><img src=x onerror="window.__fpFallbackPwned = 2"></body></html>';
}

const trulyPrivateProfile = '<!doctype html><html><body><div class="profile_page"><div class="profile_header">' +
    '<div class="profile_header_summary desktop"><div class="profile_private_info">This profile is private.</div></div>' +
    '<div class="profile_header_summary mobile"><div class="profile_private_info">This profile is private.</div></div>' +
    '</div><div class="profile_content"></div></div></body></html>';

const noCommentsProfile = '<!doctype html><html><body><div class="profile_page"><div class="profile_header">' +
    '<div class="persona_name">Friend</div></div><div class="profile_content"></div></div></body></html>';

const loginPage = '<!doctype html><html><body><form id="login_form" action="https://steamcommunity.com/login/home/"></form></body></html>';

/* 区分 render GET 与主页 HTML GET；POST 仍交回 fixture 原始 $.ajax。 */
function board(f) {
    const original = f.$.ajax;
    const renders = [], pages = [];
    f.$.ajax = function (opts) {
        if (!opts || opts.type !== 'GET') return original.apply(this, arguments);
        assert.equal(opts.timeout, 25000);
        const url = String(opts.url);
        const deferred = f.$.Deferred();
        const render = /^https:\/\/steamcommunity\.com\/comment\/Profile\/render\/(\d{17})\/-1\/$/.exec(url);
        const page = /^https:\/\/steamcommunity\.com\/profiles\/(\d{17})\/$/.exec(url);
        if (render) {
            assert.equal(opts.dataType, 'json');
            assert.equal(opts.data.start, 0);
            assert.equal(opts.data.count, 6);
            const rec = {
                id: render[1],
                ok(commentsHtml, total = 0) {
                    deferred.resolve({ success: 1, comments_html: commentsHtml, total_count: total }, 'success', { status: 200 });
                },
                privateJson(body = PRIVATE) {
                    deferred.resolve(body, 'success', { status: 200 });
                },
                fail(status, extra = {}) {
                    deferred.reject({
                        status, statusText: extra.statusText || 'error',
                        responseJSON: extra.json, responseText: extra.responseText || '',
                        getResponseHeader: () => null
                    }, extra.textStatus || 'error', extra.statusText || 'error');
                }
            };
            renders.push(rec);
            return deferred.promise();
        }
        assert.ok(page, 'Unexpected GET url: ' + url);
        assert.equal(opts.dataType, 'html');
        const rec = {
            id: page[1],
            ok(html, extra = {}) {
                deferred.resolve(html, 'success', { status: extra.status ?? 200, responseURL: extra.responseURL || url, getResponseHeader: () => null });
            },
            fail(status, extra = {}) {
                deferred.reject({
                    status, statusText: extra.statusText || 'error',
                    responseJSON: extra.json, responseText: extra.responseText || '',
                    getResponseHeader: () => null
                }, extra.textStatus || 'error', extra.statusText || 'error');
            }
        };
        pages.push(rec);
        return deferred.promise();
    };
    return { renders, pages };
}

async function startSend(t, options = {}) {
    const ids = options.ids ?? [A];
    const f = await fixture(t, { selected: ids, cards: ids, ...options });
    const calls = board(f);
    f.$('#fp_board_check').val('same').trigger('change');
    f.$('#fp_textarea').val('offline fixture').trigger('input');
    f.click('#fp_submit');
    return { f, ...calls };
}

test('兜底：render 私密 → 主页 HTML 可见且无重复 → 正常 POST 成功，解析不挂载不执行脚本', async t => {
    const { f, renders, pages } = await startSend(t);
    assert.equal(renders.length, 1);
    renders[0].privateJson();
    assert.equal(pages.length, 1, '私密响应必须触发主页 HTML 兜底');
    assert.equal(pages[0].id, A);
    assert.equal(f.requests.length, 0, '兜底返回前不得 POST');
    pages[0].ok(friendsOnlyProfile(A, [comment('76561198000000009', 'other text', ago(60))]));
    assert.equal(f.w.__fpFallbackPwned, undefined, '主页 HTML 中的脚本绝不能执行');
    assert.equal(f.doc.querySelectorAll('.commentthread_comment').length, 0, '解析结果绝不挂载到 document');
    assert.equal(f.requests.length, 1);
    assert.equal(f.requests[0].id, A);
    assert.equal(f.w.localStorage.getItem('fp_inflight:' + f.w.g_steamID), A);
    f.requests[0].ok();
    assert.deepEqual(f.read('fp_sent_ids'), [A]);
});

test('兜底：render 经 fail 返回 HTTP 200 私密 JSON 文本（中文）同样触发主页 HTML 兜底', async t => {
    const { f, renders, pages } = await startSend(t);
    renders[0].fail(200, { responseText: '{"success":false,"error":"此个人资料是私密的。"}' });
    assert.equal(pages.length, 1);
    pages[0].ok(friendsOnlyProfile(A));
    assert.equal(f.requests.length, 1, '空留言板（有留言框）应照常发送');
    f.requests[0].ok();
    assert.deepEqual(f.read('fp_sent_ids'), [A]);
});

test('兜底：主页 HTML 留言板已有本人同文案 → 读板判重跳过，不 POST', async t => {
    const { f, renders, pages } = await startSend(t);
    renders[0].privateJson();
    assert.equal(pages.length, 1);
    pages[0].ok(friendsOnlyProfile(A, [comment(f.w.g_steamID, 'offline   fixture', ago(120))]));
    assert.equal(f.requests.length, 0, '本人同文案不得发送');
    assert.equal(f.w.localStorage.getItem('fp_inflight:' + f.w.g_steamID), null);
    assert.deepEqual(f.read('fp_sent_ids'), [A]);
    assert.match(f.txt('#fp_status'), /留言板已有相同或近期留言（查最新6条：同文案跳过），已跳过本条/);
});

test('兜底：真正私密主页（.profile_private_info）→ 不 POST、不写记录，连续两位也不触发连续读板失败暂停', async t => {
    const { f, renders, pages } = await startSend(t, { ids: [A, B, C] });
    renders[0].privateJson();
    pages[0].ok(trulyPrivateProfile);
    assert.equal(f.requests.length, 0);
    assert.deepEqual(f.read('fp_sent_ids'), []);
    assert.deepEqual(f.read('fp_failed_ids'), [], '私密主页不得写入不可留言记录');
    assert.match(f.txt('#fp_status'), /主页为私密，无法读取留言板，已跳过且未写入任何记录/);
    await f.advance(4000);
    assert.equal(renders.length, 2);
    renders[1].privateJson();
    assert.equal(pages.length, 2);
    pages[1].ok(trulyPrivateProfile);
    assert.equal(f.requests.length, 0);
    assert.doesNotMatch(f.txt('#fp_status'), /连续两条留言板读取失败/);
    await f.advance(4000);
    assert.equal(renders.length, 3, '连续两位私密主页后仍继续处理下一位');
    renders[2].ok('');
    assert.equal(f.requests.length, 1);
    assert.equal(f.requests[0].id, C);
    f.requests[0].ok();
    assert.deepEqual(f.read('fp_sent_ids'), [C]);
    assert.deepEqual(f.read('fp_failed_ids'), []);
    assert.equal(pages.length, 2, '正常 render 不得额外请求主页');
});

test('兜底：主页可见但没有留言板 → 跳过且不写记录；无法识别的 HTML → 按读板失败处理', async t => {
    const { f, renders, pages } = await startSend(t, { ids: [A, B] });
    renders[0].privateJson();
    pages[0].ok(noCommentsProfile);
    assert.equal(f.requests.length, 0);
    assert.deepEqual(f.read('fp_failed_ids'), []);
    assert.match(f.txt('#fp_status'), /主页上没有留言板（可能已关闭留言），已跳过且未写入任何记录/);
    await f.advance(4000);
    renders[1].privateJson();
    pages[1].ok('<html><body>gateway</body></html>');
    assert.equal(f.requests.length, 0);
    assert.match(f.txt('#fp_status'), /留言板返回了无法识别的页面内容/);
    assert.deepEqual(f.read('fp_failed_ids'), []);
});

test('兜底：主页 HTML 为登录页 / 跳转登录 → 按登录失效暂停', async t => {
    for (const kind of ['markup', 'redirect']) {
        const { f, renders, pages } = await startSend(t);
        renders[0].privateJson();
        assert.equal(pages.length, 1, kind);
        if (kind === 'markup') pages[0].ok(loginPage);
        else pages[0].ok(friendsOnlyProfile(A), { responseURL: 'https://steamcommunity.com/login/home/?goto=' });
        assert.equal(f.requests.length, 0, kind);
        assert.deepEqual(f.read('fp_sent_ids'), [], kind);
        assert.deepEqual(f.read('fp_failed_ids'), [], kind);
        assert.match(f.txt('#fp_status'), /已暂停，请核对登录账号与权限/, kind);
    }
});

test('兜底请求失败：429 按限频暂停，401 按登录暂停，超时按读板失败跳过', async t => {
    const cases = [
        [429, {}, /已暂停，Steam 提示留言过于频繁/],
        [401, {}, /已暂停，请核对登录账号与权限/],
        [0, { textStatus: 'timeout' }, /留言板读取失败，已跳过且未写入任何记录/]
    ];
    for (const [status, extra, expected] of cases) {
        const { f, renders, pages } = await startSend(t);
        renders[0].privateJson();
        assert.equal(pages.length, 1);
        pages[0].fail(status, extra);
        assert.equal(f.requests.length, 0);
        assert.deepEqual(f.read('fp_failed_ids'), []);
        assert.match(f.txt('#fp_status'), expected, String(status));
    }
});

test('render 正常成功或非私密失败（429 / 401 / 500 / 超时）→ 不请求主页 HTML', async t => {
    const ok = await startSend(t);
    ok.renders[0].ok('');
    assert.equal(ok.pages.length, 0, 'render 成功不得额外请求主页');
    assert.equal(ok.f.requests.length, 1);

    for (const [status, extra] of [[429, { json: { success: 0, error: '留言过于频繁' } }], [401, {}],
        [500, { json: { success: false, error: 'This profile is private.' } }], [0, { textStatus: 'timeout' }]]) {
        const { f, renders, pages } = await startSend(t);
        renders[0].fail(status, extra);
        assert.equal(pages.length, 0, 'HTTP ' + status + ' 不得触发兜底');
        assert.equal(f.requests.length, 0);
    }
    // 语言无关兜底：HTTP 200 的 success:false 只要不是限频 / 登录失效，一律改读一次主页 HTML。
    const other = await startSend(t);
    other.renders[0].privateJson({ success: false, error: 'Something else' });
    assert.equal(other.pages.length, 1, 'HTTP 200 的 success:false 触发主页 HTML 兜底');
    other.pages[0].ok(friendsOnlyProfile(A));
    assert.equal(other.f.requests.length, 1);
});

test('兜底期间暂停：主页 HTML 返回后不 POST，继续后重新读板', async t => {
    const { f, renders, pages } = await startSend(t, { ids: [A, B] });
    renders[0].privateJson();
    assert.equal(pages.length, 1);
    f.click('#fp_pause');
    pages[0].ok(friendsOnlyProfile(A));
    assert.equal(f.requests.length, 0);
    assert.equal(f.w.localStorage.getItem('fp_inflight:' + f.w.g_steamID), null);
    await f.advance(20000);
    assert.equal(renders.length, 1);
    f.click('#fp_pause');
    assert.equal(renders.length, 2);
    assert.equal(renders[1].id, A);
    renders[1].privateJson();
    assert.equal(pages.length, 2);
    pages[1].ok(friendsOnlyProfile(A));
    assert.equal(f.requests.length, 1);
    f.requests[0].ok();
});

test('一键核验：render 私密 → 主页 HTML 兜底读到本人凭据留言 → 确认送达', async t => {
    const f = await fixture(t, { selected: [], cards: [A, B], failed: [[A, unknown], [B, unknown]] });
    seedReceipts(f, [A, B]);
    const { renders, pages } = board(f);
    f.$('#fp_textarea').val('');
    f.click('#fp_view_failed');
    f.click('.fp-verify-uncertain');
    assert.equal(renders.length, 1);
    renders[0].privateJson();
    assert.equal(pages.length, 1);
    assert.equal(pages[0].id, A);
    pages[0].ok(friendsOnlyProfile(A, [comment(f.w.g_steamID, 'offline fixture', ago(600))]));
    assert.deepEqual(f.read('fp_sent_ids'), [A]);
    assert.equal(f.failMap().has(A), false);
    assert.match(f.txt('#fp_status'), /留言板已确认留言，标记为已完成/);

    await f.advance(4000);
    assert.equal(renders.length, 2);
    renders[1].privateJson();
    assert.equal(pages.length, 2);
    pages[1].ok(trulyPrivateProfile);
    assert.deepEqual(f.read('fp_failed_ids'), [[B, unknown]], '私密主页核验必须保持待核实');
    assert.match(f.txt('#fp_status'), /无法读取留言板，保持待核实：主页为私密/);
    assert.doesNotMatch(f.txt('#fp_status'), /连续两条留言板读取失败/);
    assert.equal(f.requests.length, 0, '核验绝不发送 POST');
});
