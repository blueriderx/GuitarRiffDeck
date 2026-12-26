// node scripts/encoding.test.mjs
import assert from 'node:assert/strict';
import { guessEncoding, toBytes, isGp3To5 } from '../src/encoding.js';

const cases = [
  ['windows-1251', 'Дорожка 1', [0xc4, 0xee, 0xf0, 0xee, 0xe6, 0xea, 0xe0, 0x20, 0x31]],
  ['euc-kr', '기타 1', [0xb1, 0xe2, 0xc5, 0xb8, 0x20, 0x31]],
  ['utf-8', 'Гитара', [...new TextEncoder().encode('Гитара')]],
  ['windows-1252', 'Track 1', [...'Track 1'].map((c) => c.charCodeAt(0))],
  ['windows-1252', 'Café', [0x43, 0x61, 0x66, 0xe9]],
  ['shift_jis', 'ギター', [0x83, 0x4d, 0x83, 0x5e, 0x81, 0x5b]],
  ['gbk', '吉他', [0xbc, 0xaa, 0xcb, 0xfb]],
];

for (const [enc, text, raw] of cases) {
  const bytes = Uint8Array.from(raw);
  assert.equal(new TextDecoder(enc).decode(bytes), text, `fixture ${text}`);
  // the app sees the strings as windows-1252 text first; they must map back to the same bytes
  const seen = new TextDecoder('windows-1252').decode(bytes);
  assert.deepEqual(toBytes([seen]), bytes, `round trip ${text}`);
  assert.equal(guessEncoding(bytes), enc, text);
  console.log('ok', enc.padEnd(12), text);
}

// several strings joined, as the app does (title, artist, track names)
const joined = toBytes([new TextDecoder('windows-1252').decode(Uint8Array.of(0xc4, 0xee, 0xf0, 0xee, 0xe6, 0xea, 0xe0, 0x20, 0x31)), 'Liar', '']);
assert.equal(guessEncoding(joined), 'windows-1251');
console.log('ok', 'joined strings');

assert.ok(isGp3To5(Uint8Array.of(0x18, ...[...'FICHIER GUITAR PRO v3.00'].map((c) => c.charCodeAt(0)))));
assert.ok(!isGp3To5(new TextEncoder().encode('<?xml version="1.0"?>')));
console.log('ok', 'isGp3To5');
