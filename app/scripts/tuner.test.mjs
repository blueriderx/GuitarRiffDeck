// node scripts/tuner.test.mjs
import assert from 'node:assert/strict';
import { cents, detectPitch, FFT_SIZE, freqOfNote, headstock, median, nearestString, neighbours, noteFromFreq, spring, TUNINGS } from '../src/tuner.js';
import { readSettings } from '../src/settings.js';

const near = (got, want, tol, msg) => assert.ok(Math.abs(got - want) <= tol, `${msg}: ${got} vs ${want}`);

// note names: ♯ only, octave changes at C
for (const [f, name, octave] of [[440, 'A', 4], [82.41, 'E', 2], [30.87, 'B', 0], [41.2, 'E', 1], [277.18, 'C♯', 4], [466.16, 'A♯', 4], [261.63, 'C', 4], [246.94, 'B', 3], [1318.5, 'E', 6]]) {
  const n = noteFromFreq(f);
  assert.deepEqual([n.name, n.octave], [name, octave], String(f));
  near(n.cents, 0, 0.2, String(f));
}
near(noteFromFreq(445).cents, 19.56, 0.01, '445');
near(noteFromFreq(435).cents, -19.78, 0.01, '435');
assert.equal(noteFromFreq(453).name, 'A♯'); // over +50: the next note, below it
near(noteFromFreq(453).cents, -49.6, 0.1, '453');
assert.deepEqual([noteFromFreq(432, 432).name, noteFromFreq(432, 432).cents], ['A', 0]);
console.log('ok noteFromFreq');

near(freqOfNote('A4'), 440, 1e-9, 'A4');
near(freqOfNote('E2'), 82.4069, 1e-3, 'E2');
near(freqOfNote('B0'), 30.8677, 1e-3, 'B0');
near(freqOfNote('C♯3'), 138.5913, 1e-3, 'C♯3');
near(freqOfNote('C#3'), 138.5913, 1e-3, 'C#3');
near(freqOfNote('A4', 432), 432, 1e-9, 'A4@432');
near(freqOfNote('E4', 450), 337.12, 0.01, 'E4@450');
assert.ok(Number.isNaN(freqOfNote('H2')));
assert.ok(Number.isNaN(freqOfNote('E')));
for (const strings of Object.values(TUNINGS)) for (const s of strings ?? []) assert.ok(freqOfNote(s) > 30 && freqOfNote(s) < 500, s);
console.log('ok freqOfNote');

const std = TUNINGS.guitar;
assert.equal(nearestString(82, std), 0);
assert.equal(nearestString(73.4, std), 0); // D2 tuned down: still the low E string
assert.equal(nearestString(108, std), 1);
assert.equal(nearestString(196, std), 3);
assert.equal(nearestString(250, std), 4);
assert.equal(nearestString(340, std), 5);
assert.equal(nearestString(392, TUNINGS.ukulele), 0); // G4
assert.equal(nearestString(262, TUNINGS.ukulele), 1); // C4
assert.equal(nearestString(31, TUNINGS.bass5), 0);
assert.equal(nearestString(41, TUNINGS.bass5), 1);
near(cents(freqOfNote('D2'), freqOfNote('E2')), -200, 1e-9, 'cents');
console.log('ok nearestString');

assert.equal(median([3, 1, 2]), 2);
assert.equal(median([4, 1, 3, 2]), 2.5);
assert.equal(median([5]), 5);
console.log('ok median');

// detectPitch on FFT_SIZE samples, as the analyser gives them
const wave = (kind, f, sr, amp = 0.5, phase = 0.3) =>
  Float32Array.from({ length: FFT_SIZE }, (_, i) => {
    const p = (f * i) / sr + phase;
    return amp * (kind === 'sine' ? Math.sin(2 * Math.PI * p) : 2 * (p - Math.floor(p + 0.5)));
  });
let worst = 0;
for (const sr of [44100, 48000])
  for (const kind of ['sine', 'saw'])
    for (const f of [30.87, 41.2, 82.41, 110, 196, 329.63, 440, 880, 1318.5]) {
      const r = detectPitch(wave(kind, f, sr), sr);
      assert.ok(r, `${kind} ${f} @${sr}: nothing`);
      const c = Math.abs(cents(r.freq, f));
      worst = Math.max(worst, c);
      assert.ok(c < 1, `${kind} ${f} @${sr}: ${r.freq.toFixed(3)} Hz (${c.toFixed(2)} cents)`);
      assert.ok(r.clarity > 0.9, `${kind} ${f} @${sr}: clarity ${r.clarity}`);
    }
console.log(`ok detectPitch: worst ${worst.toFixed(3)} cents`);

// quiet, noise, out of range: nothing
assert.equal(detectPitch(new Float32Array(FFT_SIZE), 48000), null);
assert.equal(detectPitch(wave('sine', 440, 48000, 0.005), 48000), null);
let seed = 1;
const noise = Float32Array.from({ length: FFT_SIZE }, () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.6);
assert.equal(detectPitch(noise, 48000), null);
assert.equal(detectPitch(wave('sine', 20, 48000), 48000), null);
// (over MAX_HZ a pure tone reads an octave down, its period twice over: no instrument here plays that high)
// a quiet note with a little noise still reads
const noisy = wave('saw', 110, 48000, 0.2).map((x, i) => x + noise[i] * 0.05);
near(cents(detectPitch(noisy, 48000).freq, 110), 0, 3, 'noisy');
console.log('ok detectPitch rejects');

// every tuning can be kept in the settings (src/settings.js lists the keys)
for (const k of Object.keys(TUNINGS)) assert.equal(readSettings(JSON.stringify({ tunerMode: k })).tunerMode, k);
console.log('ok settings');

// neighbouring note names, wrapping round the octave
assert.deepEqual(neighbours('E'), ['D♯', 'F']);
assert.deepEqual(neighbours('C'), ['B', 'C♯']);
assert.deepEqual(neighbours('B'), ['A♯', 'C']);
console.log('ok neighbours');

// headstock: low half on the left (lowest at the bottom), the rest on the right
assert.deepEqual(headstock(6), [[2, 1, 0], [3, 4, 5]]);
assert.deepEqual(headstock(4), [[1, 0], [2, 3]]);
assert.deepEqual(headstock(5), [[2, 1, 0], [3, 4]]);
for (const k of Object.keys(TUNINGS)) {
  const n = TUNINGS[k]?.length ?? 0;
  assert.deepEqual(headstock(n).flat().sort((a, b) => a - b), [...Array(n).keys()], k); // every string once
}
console.log('ok headstock');

// needle spring: settles on the target without overshoot, any frame rate; dt 0 changes nothing
let x = 0;
let v = 0;
for (let i = 0; i < 60; i++) {
  [x, v] = spring(x, v, 30, 1 / 60);
  assert.ok(x <= 30 + 1e-9, 'no overshoot');
}
assert.ok(Math.abs(x - 30) < 0.01, `settled ${x}`);
const [big] = spring(0, 0, 30, 1); // one long frame (a background tab): lands near, not past
assert.ok(big > 29 && big <= 30, String(big));
assert.deepEqual(spring(5, 2, 30, 0), [5, 2]);
console.log('ok spring');
