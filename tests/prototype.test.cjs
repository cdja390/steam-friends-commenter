'use strict';

// Steam Community loads Prototype.js, which replaces Array.prototype.entries with an
// Enumerable method that returns the array elements themselves instead of [index, item]
// pairs. These tests emulate that override so the preview and send confirmation must not
// rely on Array.prototype.entries.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture, script, A, B } = require('./fixture.cjs');

function withPrototypeEntries(w, fn) {
    const proto = w.Array.prototype;
    const had = Object.prototype.hasOwnProperty.call(proto, 'entries');
    const original = proto.entries;
    proto.entries = function () { return this.slice(); };
    try {
        return fn();
    } finally {
        if (had) proto.entries = original;
        else delete proto.entries;
    }
}

function installPrototypeEntries(w) {
    w.Array.prototype.entries = function () { return this.slice(); };
}

test('脚本源码不对数组调用 .entries()（Steam 的 Prototype.js 会覆盖它）', () => {
    const calls = script.split('\n')
        .map((line, i) => [i + 1, line])
        .map(([n, line]) => [n, line.replace(/\/\/.*$/, '')])
        .filter(([, code]) => /\.entries\s*\(/.test(code) && !/Object\.entries\s*\(/.test(code));
    assert.deepEqual(calls, []);
});

test('Prototype.js 覆盖 Array.prototype.entries 后，发前预览和发送确认仍正常工作', async t => {
    const f = await fixture(t, { selected: [A, B], cards: [A, B] });

    withPrototypeEntries(f.w, () => {
        f.click('#fp_preview_btn');
        const previews = [...f.doc.querySelectorAll('#fp_preview_box .fp-outgoing-preview')].map(el => el.textContent);
        assert.deepEqual(previews, ['offline fixture', 'offline fixture']);

        f.click('#fp_submit');
    });

    assert.deepEqual(f.alerts, []);
    assert.match(f.confirms.at(-1), /准备发送 2 人/);
    assert.deepEqual(f.requests.map(r => r.id), [A]);
    f.requests[0].ok();
    await f.advance(8000);
    assert.deepEqual(f.requests.map(r => r.id), [A, B]);
});

test('Prototype.js 覆盖在脚本启动前已存在时，预览和发送确认同样正常', async t => {
    const f = await fixture(t, { selected: [A, B], cards: [A, B], beforeBoot: installPrototypeEntries });

    f.click('#fp_preview_btn');
    const previews = [...f.doc.querySelectorAll('#fp_preview_box .fp-outgoing-preview')].map(el => el.textContent);
    assert.deepEqual(previews, ['offline fixture', 'offline fixture']);

    f.click('#fp_submit');
    assert.deepEqual(f.alerts, []);
    assert.match(f.confirms.at(-1), /准备发送 2 人/);
    assert.deepEqual(f.requests.map(r => r.id), [A]);
});
