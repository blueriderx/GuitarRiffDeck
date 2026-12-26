// Guitar Pro 3-5 store text in the author's ANSI code page with no marker in the file, so it has to be guessed.

const W1252 = new TextDecoder('windows-1252');
// WHATWG windows-1252 maps every byte to a distinct char (undefined bytes -> C1 controls), so decoding is reversible.
const BACK = new Map(Array.from({ length: 256 }, (_, b) => [W1252.decode(Uint8Array.of(b)), b]));

export const isGp3To5 = (bytes) => String.fromCharCode(...bytes.subarray(1, 20)) === 'FICHIER GUITAR PRO ';

// Strings that were decoded as windows-1252 -> their original bytes, one string per line.
export const toBytes = (strings) => Uint8Array.from(strings.join('\n'), (c) => BACK.get(c) ?? 0x3f);

// The 2350 common KS X 1001 syllables; CP949-only syllables are what Shift_JIS/GBK bytes turn into when misread.
const pairs = [];
for (let l = 0xb0; l <= 0xc8; l++) for (let t = 0xa1; t <= 0xfe; t++) pairs.push(l, t);
const KSX = new Set(new TextDecoder('euc-kr').decode(Uint8Array.from(pairs)));

const LATIN = /[A-Za-z]/;
// Order breaks ties: first wins.
const CANDIDATES = [
  // shortcut: an accented letter must touch an ASCII letter ("Café"); misread Cyrillic etc. comes out as runs of accents.
  ['windows-1252', (c, prev, next) => /[À-ÖØ-öø-ÿŠšŽžŒœŸ]/.test(c) && (LATIN.test(prev) || LATIN.test(next))],
  ['euc-kr', (c) => KSX.has(c)],
  // Russian/Ukrainian letters only: 0x80-0x9F (Serbian Ђ Ѓ ѓ ...) is where Shift_JIS/GBK lead bytes land.
  ['windows-1251', (c) => /[А-яЁёІіЇїЄєҐґЎў]/.test(c)],
  ['shift_jis', (c) => /[぀-ヿ一-鿿]/.test(c)],
  ['gbk', (c) => /[一-鿿]/.test(c)],
];

// Share of non-ASCII chars that belong to the script the encoding is for.
function score(text, expected) {
  const chars = Array.from(text);
  let total = 0;
  let hits = 0;
  chars.forEach((c, i) => {
    if (c < '\x80') return;
    total++;
    if (expected(c, chars[i - 1] ?? '', chars[i + 1] ?? '')) hits++;
  });
  return total ? hits / total : 0;
}

export function guessEncoding(bytes) {
  if (bytes.every((b) => b < 0x80)) return 'windows-1252';
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return 'utf-8';
  } catch {}
  let best = 'windows-1252';
  let top = 0.5; // below this nothing is convincing: keep the default
  for (const [enc, expected] of CANDIDATES) {
    const s = score(new TextDecoder(enc).decode(bytes), expected);
    if (s > top) [best, top] = [enc, s];
  }
  return best;
}
