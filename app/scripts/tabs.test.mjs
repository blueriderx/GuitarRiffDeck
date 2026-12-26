// node scripts/tabs.test.mjs
import assert from 'node:assert/strict';
import { findTab, neighbour, sameFile } from '../src/tabs.js';

// path wins when both have one; otherwise name + size
assert.ok(sameFile({ name: 'a.gp', size: 1, path: '/x/a.gp' }, { name: 'a.gp', size: 1, path: '/x/a.gp' }));
assert.ok(!sameFile({ name: 'a.gp', size: 1, path: '/x/a.gp' }, { name: 'a.gp', size: 1, path: '/y/a.gp' }));
assert.ok(sameFile({ name: 'a.gp', size: 1, path: '/x/a.gp' }, { name: 'a.gp', size: 1 }));
assert.ok(!sameFile({ name: 'a.gp', size: 1 }, { name: 'a.gp', size: 2 }));
console.log('ok sameFile');

const plain = { loaded: { name: 'a.gp', size: 1 }, presetId: null };
const withPreset = { loaded: { name: 'a.gp', size: 1 }, presetId: 7 };
const other = { loaded: { name: 'b.gp', size: 1 }, presetId: null };
const tabs = [plain, withPreset, other];
assert.equal(findTab(tabs, { name: 'a.gp', size: 1 }), plain);
assert.equal(findTab(tabs, { name: 'a.gp', size: 1 }, 7), withPreset);
assert.equal(findTab(tabs, { name: 'a.gp', size: 1 }, 8), undefined); // another preset of the same score: new tab
assert.equal(findTab(tabs, { name: 'c.gp', size: 1 }), undefined);
assert.equal(findTab([{ loaded: null, presetId: 7 }, plain], { name: 'a.gp', size: 1 }), plain); // a media-only tab: skipped
console.log('ok findTab');

assert.equal(neighbour(tabs, plain), withPreset);
assert.equal(neighbour(tabs, withPreset), other);
assert.equal(neighbour(tabs, other), withPreset); // last: the one to its left
assert.equal(neighbour([plain], plain), null);
console.log('ok neighbour');
