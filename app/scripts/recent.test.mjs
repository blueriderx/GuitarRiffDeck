// node scripts/recent.test.mjs
import assert from 'node:assert/strict';
import { ago } from '../src/recent.js';

const now = new Date(2026, 10, 11, 15, 30).getTime(); // 2026-11-11 15:30 local
const at = (...a) => new Date(...a).getTime();
const cases = [
  [now, '방금'],
  [now - 59_000, '방금'],
  [now - 3 * 60_000, '3분 전'],
  [now - 59 * 60_000, '59분 전'],
  [now - 2 * 3600_000, '2시간 전'],
  [at(2026, 10, 11, 0, 5), '15시간 전'],
  [at(2026, 10, 10, 23, 50), '어제'],
  [at(2026, 10, 10, 0, 0), '어제'],
  [at(2026, 10, 9, 23, 59), '11월 9일'],
  [at(2026, 2, 5, 12), '3월 5일'],
  [at(2025, 2, 5, 12), '2025년 3월 5일'],
];
for (const [t, want] of cases) {
  assert.equal(ago(t, now), want);
  console.log('ok', want);
}

// preset files: base64 round trip, path-only scores, invalid files rejected
import { fromB64, newId, presetFromJson, presetToJson, toB64 } from '../src/recent.js';

const big = Uint8Array.from({ length: 70000 }, (_, i) => (i * 7) % 256); // more than one 0x8000 chunk
assert.deepEqual(fromB64(toB64(big)), big);
console.log('ok base64');

const p = { id: 3, title: 'T', genre: '', key: 'E♭', score: { name: 'a.gp', size: 3, bytes: new Uint8Array([1, 2, 255]) }, sources: [{ slot: 'audio1', kind: 'file', path: '/x/a.mp3', name: 'a.mp3', sync: { start: 1, end: null } }], selected: 'audio1', synthOn: false, updatedAt: 5, openedAt: 6 };
const json = presetToJson(p);
assert.ok(!('id' in JSON.parse(json)), 'id is the file name, not inside');
assert.ok(json.includes('\n  "title"'), 'pretty-printed');
const back = presetFromJson(json);
assert.deepEqual(back.score.bytes, p.score.bytes);
assert.equal(back.score.size, 3);
assert.deepEqual(back.sources, p.sources);
assert.equal(back.key, 'E♭');
assert.equal(presetFromJson(presetToJson({ ...p, key: undefined })).key, '');
assert.equal(back.tempo, null);
assert.equal(presetFromJson(presetToJson({ ...p, tempo: 120 })).tempo, 120);
for (const bad of ['abc', 0, 1000, 120.5, null]) assert.equal(presetFromJson(presetToJson({ ...p, tempo: bad })).tempo, null, String(bad));
assert.equal(back.linked, true); // older presets have no 싱크 field: on
assert.equal(presetFromJson(presetToJson({ ...p, linked: false })).linked, false);
console.log('ok preset roundtrip');

const byPath = presetFromJson(presetToJson({ ...p, score: { name: 'a.gp', path: 'content://x/1' } }));
assert.deepEqual(byPath.score, { name: 'a.gp', path: 'content://x/1' });
console.log('ok path score');

// media-only presets: score null or missing
const mediaOnly = presetFromJson(presetToJson({ ...p, score: null }));
assert.equal(mediaOnly.score, null);
assert.deepEqual(mediaOnly.sources, p.sources);
assert.equal(JSON.parse(presetToJson({ ...p, score: undefined })).score, null);
assert.equal(presetFromJson('{"title":"x","sources":[]}').score, null);
assert.equal(presetFromJson(presetToJson(mediaOnly)).score, null);
console.log('ok media-only preset');

for (const bad of ['', 'nope', '{}', '{"title":"x"}', '{"score":null}', '[]', 'null', '3', '{"score":{"name":"a"}}', '{"score":"a.gp"}', '{"score":{"name":"a","path":"/a"},"sources":[{"slot":"x","kind":"file","name":"n"}]}', '{"score":{"name":"a","bytes":"%%%"}}']) {
  assert.equal(presetFromJson(bad), null, bad);
}
console.log('ok invalid rejected');

assert.match(newId(), /^[A-Za-z0-9_-]{1,64}$/);
console.log('ok id');
