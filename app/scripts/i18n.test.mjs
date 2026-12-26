// node scripts/i18n.test.mjs
import assert from 'node:assert/strict';
import { DICT, LANGS, resolveLang, setLang, t } from '../src/i18n.js';
import { ago } from '../src/recent.js';

// every dictionary: the keys of ko, same {placeholders} and markup, nothing empty
const ko = Object.keys(DICT.ko).sort();
const holes = (s) => (s.match(/\{\w+\}/g) || []).sort();
const tags = (s) => (s.match(/<\/?\w+>/g) || []).sort();
assert.deepEqual(LANGS, ['ko', 'en', 'es', 'ja', 'zh-Hans', 'zh-Hant', 'de', 'fr']);
for (const l of LANGS) {
  assert.deepEqual(Object.keys(DICT[l]).sort(), ko, l);
  for (const k of ko) {
    assert.ok(typeof DICT[l][k] === 'string' && DICT[l][k].trim(), `${l} ${k}`);
    assert.deepEqual(holes(DICT[l][k]), holes(DICT.ko[k]), `${l} ${k}`);
    assert.deepEqual(tags(DICT[l][k]), tags(DICT.ko[k]), `${l} ${k}`);
  }
}
console.log(`ok ${ko.length} keys × ${LANGS.length} languages`);

// 'system' follows the OS languages: the first one we have, else English
for (const [os, want] of [
  ['ko-KR', 'ko'], ['ko', 'ko'], ['KO_kr', 'ko'], ['en-US', 'en'], ['kok', 'en'], ['', 'en'], [undefined, 'en'],
  ['ja-JP', 'ja'], ['ja', 'ja'], ['es-419', 'es'], ['de-AT', 'de'], ['fr-CA', 'fr'], ['fr_FR', 'fr'],
  ['zh-TW', 'zh-Hant'], ['zh-HK', 'zh-Hant'], ['zh-MO', 'zh-Hant'], ['zh-Hant', 'zh-Hant'], ['zh-Hant-TW', 'zh-Hant'], ['zh_TW', 'zh-Hant'],
  ['zh', 'zh-Hans'], ['zh-CN', 'zh-Hans'], ['zh-SG', 'zh-Hans'], ['zh-Hans-HK', 'zh-Hans'],
  [['it-IT', 'fr-FR', 'en'], 'fr'], [['pt-BR', 'it'], 'en'], [[], 'en'],
]) assert.equal(resolveLang('system', os), want, String(os));
assert.equal(resolveLang('ko', 'en-US'), 'ko');
assert.equal(resolveLang('en', 'ko-KR'), 'en');
assert.equal(resolveLang('zh-Hant', 'ko-KR'), 'zh-Hant');
assert.equal(resolveLang('it', 'ko-KR'), 'ko'); // unknown choice: as 'system'
console.log('ok resolveLang');

// t: placeholders filled, unknown keys come back as they are (Rust errors that are no key)
assert.equal(setLang('ko'), 'ko');
assert.equal(t('track.volume', { name: '기타' }), '기타 볼륨');
assert.equal(t('not a sound font (.sf2/.sf3)'), 'not a sound font (.sf2/.sf3)');
setLang('en');
assert.equal(t('track.volume', { name: 'Guitar' }), 'Guitar volume');
assert.equal(t('presets.exported', { n: 3 }), 'Presets exported: 3');
console.log('ok t');

// English relative times (Korean ones: scripts/recent.test.mjs)
const now = new Date(2026, 10, 11, 15, 30).getTime();
const at = (...a) => new Date(...a).getTime();
for (const [time, want] of [
  [now, 'just now'],
  [now - 3 * 60_000, '3 min ago'],
  [now - 2 * 3600_000, '2 h ago'],
  [at(2026, 10, 10, 23, 50), 'yesterday'],
  [at(2026, 2, 5, 12), 'Mar 5'],
  [at(2025, 2, 5, 12), 'Mar 5, 2025'],
]) assert.equal(ago(time, now), want);
setLang('ko');
assert.equal(ago(at(2025, 2, 5, 12), now), '2025년 3월 5일');
console.log('ok ago en');
