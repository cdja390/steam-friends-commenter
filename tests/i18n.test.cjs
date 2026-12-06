'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture, A, B, C, D, E, unknown, rate, denied } = require('./fixture.cjs');

const HAS_CJK = /[\u4e00-\u9fff]/;

function assertNoChineseLeak(f) {
    const root = f.find('#fp_poster_gui').cloneNode(true);
    const zhOpt = root.querySelector('#fp_lang_select option[value="zh"]');
    if (zhOpt) zhOpt.remove();
    const visibleText = root.textContent || '';
    assert.equal(HAS_CJK.test(visibleText), false, 'Unexpected Chinese text in EN UI: ' + visibleText);
    for (const el of root.querySelectorAll('*')) {
        for (const attr of ['title', 'placeholder', 'value']) {
            if (el.tagName === 'OPTION' && attr === 'value') continue;
            const val = el.getAttribute(attr);
            if (val) {
                assert.equal(HAS_CJK.test(val), false, `Unexpected Chinese in ${attr}: ${val}`);
            }
        }
    }
    for (const card of f.doc.querySelectorAll('.friend_block_v2[data-fp-badge]')) {
        const badge = card.getAttribute('data-fp-badge') || '';
        assert.equal(HAS_CJK.test(badge), false, `Unexpected Chinese in card badge: ${badge}`);
    }
}

test('<html lang="en"> 与 <html lang="de"> 自动启用英文界面且无中文文本泄漏', async t => {
    for (const lang of ['en', 'en-US', 'de']) {
        const f = await fixture(t, {
            cards: [A, B, C, D, E],
            selected: [A, B, D, E],
            sent: [A],
            failed: [[B, rate], [C, denied], [E, unknown]],
            excluded: [D],
            beforeBoot(w) {
                w.document.documentElement.lang = lang;
            }
        });
        assert.equal(f.find('#fp_poster_gui').getAttribute('data-lang'), 'en');
        assert.equal(f.find('#fp_lang_select').value, 'auto');
        assert.match(f.txt('#fp_submit'), /Send to Selected Friends/);
        assert.match(f.txt('#fp_delay_hint'), /\d+s interval · 1 pending/);
        assert.match(f.txt('#fp_disclaimer'), /friendly greetings among Steam friends only.*strictly prohibited/i);
        assertNoChineseLeak(f);
    }
});

test('无 html.lang 时依据 Steam_Language Cookie 识别语言，全缺省时仍回退简体中文', async t => {
    const fEn = await fixture(t, {
        beforeBoot(w) {
            w.document.documentElement.lang = '';
            w.document.cookie = 'Steam_Language=english; path=/';
        }
    });
    assert.equal(fEn.find('#fp_poster_gui').getAttribute('data-lang'), 'en');
    assertNoChineseLeak(fEn);

    const fJp = await fixture(t, {
        beforeBoot(w) {
            w.document.documentElement.lang = '';
            w.document.cookie = 'Steam_Language=japanese; path=/';
        }
    });
    assert.equal(fJp.find('#fp_poster_gui').getAttribute('data-lang'), 'en');

    const fZh = await fixture(t, {
        beforeBoot(w) {
            w.document.documentElement.lang = '';
            w.document.cookie = 'Steam_Language=schinese; path=/';
        }
    });
    assert.equal(fZh.find('#fp_poster_gui').getAttribute('data-lang'), 'zh');
    assert.match(fZh.txt('#fp_submit'), /向已选好友发送留言/);

    const fFallback = await fixture(t, {
        beforeBoot(w) {
            w.document.documentElement.lang = '';
        }
    });
    assert.equal(fFallback.find('#fp_poster_gui').getAttribute('data-lang'), 'zh');

    const fMalformed = await fixture(t, {
        beforeBoot(w) {
            w.document.documentElement.lang = '';
            w.document.cookie = 'Steam_Language=%ZZ%E4; path=/';
        }
    });
    assert.equal(fMalformed.find('#fp_poster_gui').getAttribute('data-lang'), 'zh');
    assert.ok(fMalformed.find('#fp_poster_gui'));
});

test('#fp_lang_select 实时切换语言并持久化，无损保留未保存草稿、日志与卡片角标', async t => {
    const f = await fixture(t, {
        cards: [A, B, C, D],
        selected: [A, B, D],
        sent: [A],
        failed: [[B, rate], [C, denied]],
        excluded: [D]
    });
    assert.equal(f.find('#fp_poster_gui').getAttribute('data-lang'), 'zh');
    assert.equal(f.card(A).getAttribute('data-fp-badge'), '✓ 已发');
    assert.match(f.txt('#fp_disclaimer'), /仅用于 Steam 好友之间相互留言问候.*严禁用于.*非法用途/);

    f.click('#fp_select_visible');
    assert.match(f.txt('#fp_status'), /已将当前可见/);
    const prevLog = f.find('#fp_status').innerHTML;
    f.$('#fp_textarea').val('Unsaved bilingual draft').trigger('input');

    f.$('#fp_lang_select').val('en').trigger('change');
    assert.equal(f.find('#fp_poster_gui').getAttribute('data-lang'), 'en');
    assert.equal(JSON.parse(f.w.localStorage.getItem('fp_ui_prefs')).lang, 'en');
    assert.equal(f.find('#fp_textarea').value, 'Unsaved bilingual draft');
    assert.equal(f.find('#fp_status').innerHTML, prevLog);
    assert.equal(f.find('#fp_status').style.display !== 'none', true);
    assert.equal(f.card(A).getAttribute('data-fp-badge'), '✓ Sent');
    assert.equal(f.card(D).getAttribute('data-fp-badge'), '🚫 Excluded');
    assert.match(f.find('.manage_action[data-action="remove"]').getAttribute('title'), /confirmation dialog/i);
    assert.match(f.txt('#fp_disclaimer'), /friendly greetings among Steam friends only.*illegal use are strictly prohibited/i);
    f.click('#fp_clear_log');
    assertNoChineseLeak(f);

    f.$('#fp_lang_select').val('zh').trigger('change');
    assert.equal(f.find('#fp_poster_gui').getAttribute('data-lang'), 'zh');
    assert.equal(JSON.parse(f.w.localStorage.getItem('fp_ui_prefs')).lang, 'zh');
    assert.equal(f.find('#fp_textarea').value, 'Unsaved bilingual draft');
    assert.equal(f.card(A).getAttribute('data-fp-badge'), '✓ 已发');
});

test('跨标签 storage 事件同步 fp_ui_prefs.lang 并保留草稿与日志', async t => {
    const f = await fixture(t, { selected: [A], cards: [A] });
    f.click('#fp_view_failed');
    f.$('#fp_textarea').val('Cross-tab draft').trigger('input');

    f.w.localStorage.setItem('fp_ui_prefs', JSON.stringify({ lang: 'en', jitter: true }));
    f.w.dispatchEvent(new f.w.StorageEvent('storage', { key: 'fp_ui_prefs' }));

    assert.equal(f.find('#fp_poster_gui').getAttribute('data-lang'), 'en');
    assert.equal(f.find('#fp_lang_select').value, 'en');
    assert.equal(f.find('#fp_jitter').checked, true);
    assert.equal(f.find('#fp_textarea').value, 'Cross-tab draft');
    assert.match(f.txt('#fp_submit'), /Send to Selected Friends/);
    assert.equal(f.find('#fp_status').style.display !== 'none', true);
});

test('英文模式完整流程：{name|friend} 预览、进度与标题、403 原位操作、新一轮防重发', async t => {
    const f = await fixture(t, {
        cards: [A, B, C],
        selected: [A, B, C],
        beforeBoot(w) {
            w.document.documentElement.lang = 'en';
            w.document.title = 'Steam Friends';
        }
    });
    const cardB = f.find(`.friend_block_v2[data-steamid="${B}"] .friend_block_name`);
    cardB.innerHTML = 'Alice<span class="nickname_block">(SecretNote)</span><span class="friend_small_text">Online</span>';

    f.click('#fp_insert_name');
    assert.equal(f.find('#fp_textarea').value, 'offline fixture{name|friend}');
    f.$('#fp_textarea').val('Hi {name|friend}!').trigger('input');

    f.click('#fp_submit');
    assert.match(f.confirms.at(-1), /Ready to send for 3 friend\(s\)/);
    assert.match(f.confirms.at(-1), /First rendered preview:/);
    assert.doesNotMatch(f.confirms.at(-1), /SecretNote/);
    assert.equal(f.requests.length, 1);
    assert.match(f.txt('#fp_progress_text'), /Progress 1\/3 .* Requesting/);
    assert.match(f.doc.title, /\[1\/3\] Commenting - Steam Friends/);

    f.requests[0].ok();
    assert.match(f.txt('#fp_progress_text'), /Next in 4s .* ETA/);
    await f.advance(4000);
    assert.equal(f.requests.length, 2);
    assert.equal(f.requests[1].message, 'Hi Alice!');

    f.requests[1].fail(403, undefined, 'error', 'Forbidden', '<html>forbidden</html>');
    assert.match(f.txt('#fp_progress_text'), /Paused — please check this friend's profile comments first/);
    assert.match(f.doc.title, /\[⚠️Paused\] Steam Friends/);
    assert.equal(f.find('#fp_status .fp-inline-actions[data-id="' + B + '"] .fp-inline-confirm-sent').textContent, '[Confirm Sent]');
    assert.equal(f.find('#fp_status .fp-inline-actions[data-id="' + B + '"] .fp-inline-retry').textContent, '[Retry This]');
    assertNoChineseLeak(f);

    f.click('#fp_reset_round');
    assert.match(f.confirms.at(-1), /Reset this round's progress/);
    assert.match(f.confirms.at(-1), /Keep pending-verification anti-duplicate records: 1/);
    assert.deepEqual(f.read('fp_sent_ids'), []);
    assert.equal(f.failMap().has(B), true);
    assert.match(f.txt('#fp_delay_hint'), /2 pending/);
});

test('英文模式危险删除二次确认、发信拦截与 429 自动冷却倒计时', async t => {
    const f = await fixture(t, {
        selected: [A, B],
        cards: [A, B],
        beforeBoot(w, ls) {
            w.document.documentElement.lang = 'en';
            ls.setItem('fp_ui_prefs', JSON.stringify({ autoCooldown: true }));
        }
    });
    f.w.ExecFriendAction('remove');
    assert.match(f.confirms.at(-1), /Remove the 2 selected friend\(s\) from your Steam friends list\?/);
    assert.equal(f.stats().friendActionCalls, 1);

    f.click('#fp_submit');
    assert.equal(f.requests.length, 1);

    f.w.ExecFriendAction('remove');
    assert.match(f.alerts.at(-1), /Cannot remove friends while posting; please abort first/);
    assert.equal(f.stats().friendActionCalls, 1);
    assert.equal(f.find('#fp_lang_select').disabled, true);
    f.$('#fp_lang_select').val('zh').trigger('change');
    assert.equal(f.find('#fp_poster_gui').getAttribute('data-lang'), 'en');

    f.requests[0].fail(429, { error: 'Too Many Requests' }, 'error', 'Too Many Requests');
    assert.match(f.txt('#fp_status'), /Rate limited; cooling down 65s before retrying/);
    assert.match(f.txt('#fp_progress_text'), /Rate-limit cooldown: retrying in 65s/);
    await f.advance(65000);
    assert.equal(f.requests.length, 2);
    f.requests[1].ok();
    await f.advance(4000);
    assert.equal(f.requests.length, 3);
    f.requests[2].ok();
    assert.equal(f.find('#fp_lang_select').disabled, false);
    assertNoChineseLeak(f);
});

test('双向跨语言 FailedStore 兼容：EN<->ZH 切换不破坏待核实、限频与不可留言判定', async t => {
    const fZhToEn = await fixture(t, {
        cards: [A, B, C, D],
        selected: [A, B, C, D],
        failed: [[A, unknown], [B, rate], [C, denied], [D, '自定义普通失败']]
    });
    fZhToEn.$('#fp_lang_select').val('en').trigger('change');
    assert.equal(fZhToEn.card(A).getAttribute('data-fp-badge'), '⚠️ Verify');
    assert.equal(fZhToEn.card(B).getAttribute('data-fp-badge'), '❌ Failed');
    assert.equal(fZhToEn.card(C).getAttribute('data-fp-badge'), '🔒 Denied');
    assert.match(fZhToEn.txt('#fp_delay_hint'), /1 pending/);
    fZhToEn.click('#fp_reset_round');
    assert.equal(fZhToEn.failMap().has(A), true);
    assert.equal(fZhToEn.failMap().has(C), true);
    assert.equal(fZhToEn.failMap().has(B), false);
    assert.equal(fZhToEn.failMap().has(D), false);

    const enUncertain403 = 'Pending verification (may already be sent, HTTP 403). Received HTML response without a recognized reason';
    const enUncertainNet = 'Network error (may already be sent, HTTP 500, error) Internal Server Error';
    const enRate = 'Rate limited (HTTP 429) Too Many Requests';
    const enDenied = 'HTTP 403 This user\'s profile settings do not allow comments.';
    const fEnToZh = await fixture(t, {
        cards: [A, B, C, D, E],
        selected: [A, B, C, D, E],
        failed: [[A, enUncertain403], [B, enUncertainNet], [C, enRate], [D, enDenied]],
        beforeBoot(w) {
            w.document.documentElement.lang = 'en';
        }
    });
    assert.equal(fEnToZh.card(A).getAttribute('data-fp-badge'), '⚠️ Verify');
    assert.equal(fEnToZh.card(B).getAttribute('data-fp-badge'), '⚠️ Verify');
    assert.equal(fEnToZh.card(D).getAttribute('data-fp-badge'), '🔒 Denied');

    fEnToZh.$('#fp_lang_select').val('zh').trigger('change');
    assert.equal(fEnToZh.card(A).getAttribute('data-fp-badge'), '⚠️ 待核实');
    assert.equal(fEnToZh.card(B).getAttribute('data-fp-badge'), '⚠️ 待核实');
    assert.equal(fEnToZh.card(C).getAttribute('data-fp-badge'), '❌ 失败');
    assert.equal(fEnToZh.card(D).getAttribute('data-fp-badge'), '🔒 拒评');

    fEnToZh.click('#fp_view_failed');
    assert.match(fEnToZh.txt('#fp_status'), /包含可能已发送的 2 人/);
    assert.match(fEnToZh.txt('#fp_status'), /不允许添加留言（默认跳过）1 人/);

    fEnToZh.click('#fp_reset_round');
    assert.deepEqual([...fEnToZh.failMap().keys()].sort(), [A, B, D]);
});

test('English failed list view & purge denied records with zero CJK leak', async t => {
    const f = await fixture(t, {
        cards: [A, B, C],
        selected: [A, B, C],
        failed: [[A, 'Pending verification (may already be sent, HTTP 403). Empty response body'], [B, 'HTTP 403 The settings on this account do not allow you to add comments.']],
        beforeBoot(w) {
            w.document.documentElement.lang = 'en';
        }
    });
    f.click('#fp_view_failed');
    assert.match(f.txt('#fp_status'), /Failed \/ Pending \(2\)/);
    assert.match(f.txt('#fp_status'), /Comment-denied \(auto-skipped\): 1 hidden/);
    f.click('#fp_purge_not_allowed');
    assert.match(f.confirms.at(-1), /Remove 1 comment-denied record\(s\)/);
    assert.equal(f.failMap().has(B), false);
    assert.equal(f.failMap().has(A), true);
    assert.deepEqual(f.read('fp_sent_ids'), [B]);
    assertNoChineseLeak(f);
});

test('暂停/完成后切换语言：保留并重译进度摘要与 document.title', async t => {
    const f = await fixture(t, {
        cards: [A, B],
        selected: [A, B],
        beforeBoot(w) {
            w.document.documentElement.lang = 'en';
            w.document.title = 'Steam Friends';
        }
    });
    f.click('#fp_submit');
    f.requests[0].fail(403, undefined, 'error', 'Forbidden', '<html>forbidden</html>');
    assert.match(f.doc.title, /\[⚠️Paused\] Steam Friends/);
    assert.match(f.txt('#fp_progress_text'), /Paused — please check this friend's profile comments first/);

    f.$('#fp_lang_select').val('zh').trigger('change');
    assert.equal(f.find('#fp_progress_wrap').style.display !== 'none', true);
    assert.match(f.doc.title, /\[⚠️已暂停\] Steam Friends/);
    assert.match(f.txt('#fp_progress_text'), /已暂停，请先核对当前好友的主页留言/);

    f.$('#fp_lang_select').val('en').trigger('change');
    assert.equal(f.find('#fp_progress_wrap').style.display !== 'none', true);
    assert.match(f.doc.title, /\[⚠️Paused\] Steam Friends/);
    assert.match(f.txt('#fp_progress_text'), /Paused — please check this friend's profile comments first/);
});

test('发送期间远端 storage 切换语言：队列冻结原语言不混排，结束后自动同步新语言', async t => {
    const f = await fixture(t, {
        cards: [A],
        selected: [A],
        beforeBoot(w) {
            w.document.title = 'Steam Friends';
        }
    });
    f.click('#fp_submit');
    assert.equal(f.requests.length, 1);

    // 另一标签在发送期间切换到英文
    f.w.localStorage.setItem('fp_ui_prefs', JSON.stringify({ lang: 'en' }));
    f.w.dispatchEvent(new f.w.StorageEvent('storage', { key: 'fp_ui_prefs' }));
    assert.equal(f.find('#fp_poster_gui').getAttribute('data-lang'), 'zh');
    assert.match(f.txt('#fp_submit'), /发送中/);

    // 回执完成时先以原语言记完收尾日志，随即同步重绘为英文面板、按钮、进度与标题
    f.requests[0].ok();
    assert.match(f.txt('#fp_status'), /发送完毕/);
    assert.equal(f.find('#fp_poster_gui').getAttribute('data-lang'), 'en');
    assert.equal(f.find('#fp_lang_select').value, 'en');
    assert.match(f.txt('#fp_submit'), /Send to Selected Friends/);
    assert.match(f.txt('#fp_progress_text'), /Finished/);
    assert.match(f.doc.title, /\[✅Done 1\/1\] Steam Friends/);
});

test('P1 防回归：清除不可留言不删除含「可能已发送」先验警告的记录，重置后仍防重发', async t => {
    for (const startLang of ['zh', 'en']) {
        const f = await fixture(t, {
            cards: [A, B],
            selected: [A, B],
            beforeBoot(w) {
                w.document.documentElement.lang = startLang;
            }
        });
        f.click('#fp_submit');
        // A 先超时待核实；B 正常成功，随后切换语种并单条补发 A 遇到明确拒评
        f.requests[0].fail(502, { error: 'Bad Gateway' });
        await f.advance(4000);
        f.requests[1].ok();
        f.click('#fp_clear_log');
        f.click('#fp_view_failed');
        f.click('.fp-retry-one');
        f.requests[2].fail(403, { error: 'This user\'s profile settings do not allow comments.' });
        assert.match(f.failMap().get(A), startLang === 'zh' ? /先前请求可能已发送/ : /prior request may already be sent/i);

        // 切换界面语言后分别测试单条移除与批量清除不可留言
        f.$('#fp_lang_select').val(startLang === 'zh' ? 'en' : 'zh').trigger('change');
        f.click('#fp_clear_log');
        f.click('#fp_view_failed');
        f.click('.fp-purge-not-allowed-one');
        assert.equal(f.failMap().has(A), true);
        assert.ok(f.find('.fp-not-allowed-block .fp-na-item'));

        f.click('#fp_purge_not_allowed');
        assert.equal(f.failMap().has(A), true);
        f.click('#fp_reset_round');
        assert.equal(f.failMap().has(A), true);
        f.click('#fp_submit');
        assert.deepEqual(f.requests.map(r => r.id), [A, B, A, B]);
    }
});
