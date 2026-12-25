'use strict';

// Release consistency: every place that shows the version must agree with package.json,
// so a release cannot ship with a stale header, panel label, badge or changelog entry.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = file => fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8');
const { version } = JSON.parse(read('package.json'));
const script = read('steam-friends-commenter.user.js');

test('package.json 版本号为合法的 x.y.z', () => {
    assert.match(version, /^\d+\.\d+\.\d+$/);
});

test('脚本头 @version 与 package.json 一致', () => {
    const header = script.match(/^\/\/ @version\s+(\S+)\s*$/m);
    assert.ok(header, '未找到 @version');
    assert.equal(header[1], version);
});

test('面板标题显示的版本与 package.json 一致', () => {
    const labels = [...script.matchAll(/>v(\d+\.\d+\.\d+)<\/span>/g)].map(m => m[1]);
    assert.ok(labels.length > 0, '未找到面板版本标签');
    assert.deepEqual([...new Set(labels)], [version]);
});

for (const readme of ['README.md', 'README.en.md']) {
    test(`${readme} 版本徽章与 Release 链接与 package.json 一致`, () => {
        const text = read(readme);
        const badge = text.match(/badge\/version-(\d+\.\d+\.\d+)-/);
        const tag = text.match(/releases\/tag\/v(\d+\.\d+\.\d+)/);
        assert.ok(badge && tag, '未找到版本徽章或 Release 链接');
        assert.equal(badge[1], version);
        assert.equal(tag[1], version);
    });
}

test('CHANGELOG 最新的版本条目与 package.json 一致', () => {
    const latest = read('CHANGELOG.md').match(/^## \[(\d+\.\d+\.\d+)\]/m);
    assert.ok(latest, '未找到版本条目');
    assert.equal(latest[1], version);
});
