// node scripts/media.test.mjs
import assert from 'node:assert/strict';
import { bpmFromRange, clampBpm, endFromBpm, fmtSec, keyName, mediaTime, nextLead, nextTitle, parseSource, rateFactor, slotPoints, songAt, sourceLabel, sourceName, titleFrom, watchUrl, ytClock, ytRate } from '../src/media.js';

// YouTube links -> video id
for (const url of [
  'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  'https://youtube.com/watch?list=PL1&v=dQw4w9WgXcQ&t=42s',
  'https://m.youtube.com/watch?v=dQw4w9WgXcQ',
  'https://music.youtube.com/watch?v=dQw4w9WgXcQ',
  'https://youtu.be/dQw4w9WgXcQ?si=abc',
  'https://www.youtube.com/shorts/dQw4w9WgXcQ',
  '  https://youtu.be/dQw4w9WgXcQ  ',
]) {
  const s = parseSource(url);
  assert.equal(s.kind, 'youtube', url);
  assert.equal(s.id, 'dQw4w9WgXcQ', url);
  console.log('ok youtube', url.trim());
}

// direct links keep their URL; the name is the last path piece, decoded
assert.deepEqual(parseSource('https://example.com/media/My%20Song.mp3'), { kind: 'url', url: 'https://example.com/media/My%20Song.mp3', name: 'My Song.mp3' });
assert.equal(parseSource('https://example.com/').name, 'example.com');
assert.equal(parseSource('https://www.youtube.com/watch?v=short').kind, 'url'); // not an 11-char id
assert.equal(parseSource('not a url'), null);
assert.equal(parseSource('file:///Users/a/song.mp3'), null);
assert.equal(parseSource('javascript:alert(1)'), null);
console.log('ok direct links');

// preset title from a source
assert.equal(titleFrom({ kind: 'file', name: 'Back in Black.live.m4a' }), 'Back in Black.live');
assert.equal(titleFrom({ kind: 'url', name: 'My Song.mp3' }), 'My Song');
assert.equal(titleFrom({ kind: 'url', name: 'example.com' }), 'example');
assert.equal(titleFrom({ kind: 'youtube', id: 'dQw4w9WgXcQ', name: 'dQw4w9WgXcQ' }), 'dQw4w9WgXcQ');
assert.equal(titleFrom({ kind: 'file', name: '.hidden' }), '.hidden');
assert.equal(titleFrom({ kind: 'youtube', id: 'dQw4w9WgXcQ', name: 'Song (Live) 1.5' }), 'Song (Live) 1.5'); // a video title keeps its dots
console.log('ok titles');

// names on screen never show a link's address; YouTube: the title once known, else the id
assert.equal(sourceName({ kind: 'url', url: 'https://example.com/a/My%20Song.mp3', name: 'My Song.mp3' }), 'My Song.mp3');
assert.equal(sourceName({ kind: 'youtube', id: 'dQw4w9WgXcQ', name: 'dQw4w9WgXcQ' }), 'YouTube dQw4w9WgXcQ');
assert.equal(sourceName({ kind: 'youtube', id: 'dQw4w9WgXcQ', name: 'Never Gonna Give You Up' }), 'Never Gonna Give You Up');
console.log('ok source names');

// the fetched title replaces the title field only while it is empty or still the automatic one
assert.equal(nextTitle('', 'dQw4w9WgXcQ', 'Real Title'), 'Real Title');
assert.equal(nextTitle('  ', 'dQw4w9WgXcQ', 'Real Title'), 'Real Title');
assert.equal(nextTitle('dQw4w9WgXcQ', 'dQw4w9WgXcQ', 'Real Title'), 'Real Title');
assert.equal(nextTitle('My own', 'dQw4w9WgXcQ', 'Real Title'), 'My own'); // typed before it arrived
console.log('ok title priority');

assert.equal(sourceLabel({ slot: 'audio2', kind: 'file', name: 'take.m4a' }), '음원 2: take.m4a');
assert.equal(sourceLabel({ slot: 'video1', kind: 'youtube', id: 'dQw4w9WgXcQ' }), '영상 1: YouTube dQw4w9WgXcQ');
assert.equal(sourceLabel({ slot: 'video1', kind: 'youtube', id: 'dQw4w9WgXcQ', name: 'Big Buck Bunny' }), '영상 1: Big Buck Bunny');
assert.equal(sourceLabel({ slot: 'video2', kind: 'file', name: 'x'.repeat(40) }).length, '영상 2: '.length + 32);
console.log('ok labels');

// time mapping: score 0..60 s
const len = 60_000;
assert.equal(mediaTime(0, len, { start: 3.5 }), 3.5);
assert.equal(mediaTime(10_000, len, { start: 3.5 }), 13.5); // no end: 1 s score = 1 s media
assert.equal(mediaTime(10_000, len, undefined), 10);
assert.equal(mediaTime(0, len, { start: 2, end: 122 }), 2);
assert.equal(mediaTime(len, len, { start: 2, end: 122 }), 122); // score end lands on media end
assert.equal(mediaTime(30_000, len, { start: 2, end: 122 }), 62); // media is 2x longer: half way = 60 s in
assert.equal(rateFactor(len, { start: 2, end: 122 }), 2);
assert.equal(rateFactor(len, { start: 5, end: 5 }), 1); // end not after start: ignored
assert.equal(rateFactor(len, { start: 5, end: null }), 1);
assert.equal(rateFactor(0, { start: 0, end: 10 }), 1); // length unknown yet
assert.equal(songAt(62, len, { start: 2, end: 122 }), 30_000); // inverse of mediaTime
assert.equal(songAt(13.5, len, { start: 3.5 }), 10_000);
assert.equal(songAt(1, len, { start: 3.5 }), 0); // before the score starts
assert.equal(songAt(500, len, { start: 2, end: 122 }), len); // past its end
assert.equal(songAt(500, 0, undefined), 500_000); // length unknown yet: no upper bound
console.log('ok time mapping');

assert.equal(nextLead(0, 0.3, true), 0.3); // seek landed 0.3 s late: lead that much next time
assert.equal(nextLead(0.3, 0.05, true), 0.35);
assert.equal(nextLead(0.3, -0.5, true), 0); // never negative
assert.equal(nextLead(0.9, 0.5, true), 1); // capped
assert.equal(nextLead(0.3, 0.6, false), 0.3); // drift from something else (stall, user seek): keep
console.log('ok seek lead');

assert.equal(watchUrl({ kind: 'youtube', id: 'dQw4w9WgXcQ', url: 'https://youtu.be/dQw4w9WgXcQ' }, 83.7), 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=83s');
assert.equal(watchUrl({ kind: 'youtube', id: 'dQw4w9WgXcQ' }, -2), 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=0s');
assert.equal(watchUrl({ kind: 'url', url: 'https://example.com/a.mp4' }, 10), 'https://example.com/a.mp4');
console.log('ok watch urls');

assert.equal(ytRate(1), 1);
assert.equal(ytRate(0.9), 1);
assert.equal(ytRate(0.85), 0.75);
assert.equal(ytRate(0.1), 0.25);
assert.equal(ytRate(3), 2);
console.log('ok youtube rates');

assert.equal(fmtSec(0), '0:00.00');
assert.equal(fmtSec(3.456), '0:03.46');
assert.equal(fmtSec(63.2), '1:03.20');
assert.equal(fmtSec(NaN), '0:00.00');
console.log('ok fmtSec');

// native YouTube player (desktop app): time runs on from the last report only while playing
assert.equal(ytClock({ time: 10, state: 1, rate: 1, at: 1000 }, 1500), 10.5);
assert.equal(ytClock({ time: 10, state: 1, rate: 0.75, at: 1000 }, 3000), 11.5);
assert.equal(ytClock({ time: 10, state: 2, rate: 1, at: 1000 }, 5000), 10); // paused
assert.equal(ytClock({ time: 10, state: 3, rate: 1, at: 1000 }, 5000), 10); // buffering
console.log('ok youtube clock');

// the player shows only if all these points hit its placeholder: corners (1 px in) and a grid between
const pts = slotPoints({ left: 10, top: 20, width: 102, height: 52 });
assert.equal(pts.length, 36);
assert.deepEqual(pts[0], [11, 21]);
assert.deepEqual(pts[pts.length - 1], [111, 71]);
assert.ok(pts.every(([x, y]) => x >= 11 && x <= 111 && y >= 21 && y <= 71));
assert.ok(pts.some(([x, y]) => x === 51 && y === 41)); // inside too, not only the edges
console.log('ok youtube slot points');

assert.deepEqual([-7, -3, 0, 3, 6, 7].map((n) => keyName(n, false)), ['C♭', 'E♭', 'C', 'A', 'F♯', 'C♯']);
assert.deepEqual([-7, -3, 0, 3, 6, 7].map((n) => keyName(n, true)), ['A♭m', 'Cm', 'Am', 'F♯m', 'D♯m', 'A♯m']);
assert.equal(keyName(-6, false), 'G♭');
console.log('ok keyName');

// BPM block: score 100 s at ♩=120; played at 100 BPM it lasts 120 s
assert.equal(endFromBpm(10, 100, 120, 120), 110);
assert.equal(endFromBpm(10, 100, 120, 100), 130);
assert.equal(bpmFromRange(10, 130, 100, 120), 100);
assert.equal(bpmFromRange(5, 5 + 100, 100, 87.5), 87.5);
for (const bpm of [60, 99.5, 133, 240]) assert.ok(Math.abs(bpmFromRange(3, endFromBpm(3, 180, 96, bpm), 180, 96) - bpm) < 1e-9, String(bpm)); // round trip
assert.equal(clampBpm(10), 20);
assert.equal(clampBpm(500), 400);
assert.equal(clampBpm(121.5), 121.5);
assert.equal(endFromBpm(0, 100, 120, 1000), 30); // bpm clamped to 400
assert.equal(endFromBpm(2, 0.5, 120, 120), 3); // at least 1 s
// the block's rate matches rateFactor: media seconds per score second = tempo / bpm
assert.equal(rateFactor(100_000, { start: 10, end: endFromBpm(10, 100, 120, 100) }), 1.2);
console.log('ok bpm block');
