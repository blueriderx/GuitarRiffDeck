// node scripts/metronome.test.mjs
import assert from 'node:assert/strict';
import { beatInBar, clampBpm, dragBpm, nextTick, ringAngle, swing, tapBpm, tempoName, tickKind, tickSeconds, ticksPerBeat, turn } from '../src/metronome.js';

// BPM 20..300, whole numbers; junk: 120
assert.equal(clampBpm(10), 20);
assert.equal(clampBpm(0), 20);
assert.equal(clampBpm(999), 300);
assert.equal(clampBpm(119.6), 120);
assert.equal(clampBpm('90'), 90);
assert.equal(clampBpm(NaN), 120);
assert.equal(clampBpm(undefined), 120);
console.log('ok clampBpm');

// tap tempo: average of the last run of taps, at most 6, a gap over 2 s starts again
assert.equal(tapBpm([]), null);
assert.equal(tapBpm([1000]), null);
assert.equal(tapBpm([0, 500]), 120);
assert.equal(tapBpm([0, 500, 1000, 1500]), 120);
assert.equal(tapBpm([0, 490, 1010, 1500]), 120); // jitter averages out
assert.equal(tapBpm([0, 1000, 1500, 2000, 2500, 3000, 3500]), 120); // only the last 6: the slow first interval is gone
assert.equal(tapBpm([0, 600, 5000]), null); // gap: a new run with one tap
assert.equal(tapBpm([0, 600, 5000, 5250]), 240);
assert.equal(tapBpm([0, 10]), 300); // too fast: clamped
assert.equal(tapBpm([0, 1999]), 30); // just within the gap
console.log('ok tapBpm');

// time between clicks
assert.equal(tickSeconds(120, 0), 0.5);
assert.equal(tickSeconds(120, 2), 0.25);
assert.equal(tickSeconds(60, 3), 1 / 3);
assert.equal(tickSeconds(60, 4), 0.25);
assert.equal(ticksPerBeat(0), 1);
console.log('ok tickSeconds');

// click sequence: accent on beat 1 (if on), beats, subdivisions in between
function run(n, beats, sub, accent) {
  let pos = { beat: 0, tick: 0 };
  const out = [];
  for (let i = 0; i < n; i++) {
    out.push(`${pos.beat}${tickKind(pos, accent)[0]}`);
    pos = nextTick(pos, beats, sub);
  }
  return out.join(' ');
}
assert.equal(run(9, 4, 0, true), '0a 1b 2b 3b 0a 1b 2b 3b 0a');
assert.equal(run(5, 4, 0, false), '0b 1b 2b 3b 0b');
assert.equal(run(7, 3, 2, true), '0a 0s 1b 1s 2b 2s 0a');
assert.equal(run(7, 2, 3, true), '0a 0s 0s 1b 1s 1s 0a');
assert.equal(run(9, 2, 4, false), '0b 0s 0s 0s 1b 1s 1s 1s 0b');
assert.equal(run(3, 1, 0, true), '0a 0a 0a');
// fewer subdivisions mid-beat: the next click starts a beat
assert.deepEqual(nextTick({ beat: 1, tick: 3 }, 4, 2), { beat: 2, tick: 0 });
// fewer beats mid-bar: back to beat 1
assert.deepEqual(nextTick({ beat: 5, tick: 0 }, 4, 0), { beat: 2, tick: 0 });
assert.deepEqual(nextTick({ beat: 3, tick: 0 }, 3, 0), { beat: 1, tick: 0 });
console.log('ok sequence');

// beat of the bar from the score's MIDI tick (960 per quarter)
assert.equal(beatInBar(0, 0, 4, 4), 0);
assert.equal(beatInBar(959, 0, 4, 4), 0);
assert.equal(beatInBar(960, 0, 4, 4), 1);
assert.equal(beatInBar(3840 + 2900, 3840, 4, 4), 3);
assert.equal(beatInBar(3840 + 5000, 3840, 4, 4), 3); // ran past the bar: last beat
assert.equal(beatInBar(100, 200, 4, 4), 0);
assert.equal(beatInBar(480 * 5, 0, 6, 8), 5); // 6/8: eighths
assert.equal(beatInBar(1920, 0, 2, 2), 1); // 2/2: halves
console.log('ok beatInBar');

// Italian tempo names at their edges
for (const [bpm, name] of [[20, 'Grave'], [39, 'Grave'], [40, 'Largo'], [59, 'Largo'], [60, 'Larghetto'], [65, 'Larghetto'], [66, 'Adagio'], [75, 'Adagio'], [76, 'Andante'], [107, 'Andante'], [108, 'Moderato'], [119, 'Moderato'], [120, 'Allegro'], [167, 'Allegro'], [168, 'Vivace'], [176, 'Vivace'], [177, 'Presto'], [199, 'Presto'], [200, 'Prestissimo'], [300, 'Prestissimo']])
  assert.equal(tempoName(bpm), name, String(bpm));
console.log('ok tempoName');

// ring drag: angle clockwise from 12 o'clock, shortest turn across 0°, 3° per BPM
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} vs ${b}`);
close(ringAngle(100, 0, 100, 100), 0); // straight up
close(ringAngle(200, 100, 100, 100), 90); // right
close(ringAngle(100, 200, 100, 100), 180); // down
close(ringAngle(0, 100, 100, 100), 270); // left
assert.equal(turn(10, 30), 20);
assert.equal(turn(30, 10), -20);
assert.equal(turn(350, 10), 20); // clockwise across 12 o'clock
assert.equal(turn(10, 350), -20);
assert.equal(dragBpm(120, 30), 130);
assert.equal(dragBpm(120, -360), 20); // a full turn back: 120 − 120 = 0, clamped to 20
assert.equal(dragBpm(120, -90), 90);
assert.equal(dragBpm(290, 90), 300); // clamped
assert.equal(dragBpm(120, 1), 120); // under one BPM: rounds back
console.log('ok ring drag');

// pendulum: on each click at one side, alternating; halfway between: centre
close(swing(0), 1);
close(swing(1), -1);
close(swing(2), 1);
assert.ok(Math.abs(swing(0.5)) < 1e-9);
assert.equal(swing(0.3, false), 1);
assert.equal(swing(1.7, false), -1);
assert.equal(swing(2, false), 1);
console.log('ok swing');
