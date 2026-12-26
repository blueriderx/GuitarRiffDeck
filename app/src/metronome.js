// 메트로놈 screen's engine: Web Audio clicks scheduled a little ahead on the audio clock, so UI jank cannot shift them.
// Pure helpers first (tested in scripts/metronome.test.mjs).

export const MIN_BPM = 20;
export const MAX_BPM = 300;
export const clampBpm = (v) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(MAX_BPM, Math.max(MIN_BPM, n)) : 120;
};

// Tap tempo: times in ms, oldest first. Uses the last run of taps (a gap over 2 s starts a new one), at most 6; null below 2.
const TAP_GAP = 2000;
const TAP_MAX = 6;
export function tapBpm(times) {
  const run = [];
  for (let i = times.length - 1; i >= 0 && run.length < TAP_MAX; i--) {
    if (run.length && run[0] - times[i] > TAP_GAP) break;
    run.unshift(times[i]);
  }
  if (run.length < 2) return null;
  return clampBpm((60000 * (run.length - 1)) / (run.at(-1) - run[0]));
}

// sub: clicks per beat (settings.metroSub, 0 = none = 1)
export const ticksPerBeat = (sub) => sub || 1;
export const tickSeconds = (bpm, sub) => 60 / bpm / ticksPerBeat(sub);

// pos: { beat, tick } of the click to play. Counted step by step (not from a running index) so beats/sub can change while it runs.
export const tickKind = (pos, accent) => (pos.tick ? 'sub' : pos.beat === 0 && accent ? 'accent' : 'beat');
export function nextTick(pos, beats, sub) {
  const tick = pos.tick + 1 < ticksPerBeat(sub) ? pos.tick + 1 : 0;
  return { beat: tick ? pos.beat % beats : (pos.beat + 1) % beats, tick };
}

// While the score plays: which beat of the bar a MIDI tick is on (960 ticks per quarter; a beat is one 1/den note).
export const beatInBar = (tick, barStart, num, den) => Math.min(num - 1, Math.max(0, Math.floor((tick - barStart) / (3840 / den))));

// Italian tempo marking under the dial's BPM.
const TEMPOS = [[40, 'Grave'], [60, 'Largo'], [66, 'Larghetto'], [76, 'Adagio'], [108, 'Andante'], [120, 'Moderato'], [168, 'Allegro'], [177, 'Vivace'], [200, 'Presto']];
export const tempoName = (bpm) => TEMPOS.find(([below]) => bpm < below)?.[1] ?? 'Prestissimo';

// Dial drag: a turn around the ring changes BPM, DEG_PER_BPM degrees per BPM (a full turn = 120 BPM).
export const DEG_PER_BPM = 3;
// Degrees clockwise from 12 o'clock of (x, y) around (cx, cy), 0..360 (screen y grows downward).
export const ringAngle = (x, y, cx, cy) => ((Math.atan2(x - cx, cy - y) * 180) / Math.PI + 360) % 360;
// Shortest turn from angle a to b, −180..180 (crossing 12 o'clock is no jump).
export const turn = (a, b) => ((((b - a) % 360) + 540) % 360) - 180;
export const dragBpm = (startBpm, deg) => clampBpm(startBpm + deg / DEG_PER_BPM);

// Pendulum position −1..1 at phase (beats counted from the first click): ±1 exactly on each click, alternating sides.
// smooth false (reduced motion): it jumps side to side on the clicks instead of swinging.
export const swing = (phase, smooth = true) => (smooth ? Math.cos(Math.PI * phase) : Math.floor(phase) % 2 ? -1 : 1);

// ---- audio
const LOOKAHEAD = 0.1; // s scheduled ahead
const INTERVAL = 25; // ms between scheduler runs
const SOUND = { accent: [1500, 1], beat: [1000, 0.6], sub: [800, 0.3] }; // Hz, gain

// cfg: { bpm, beats, accent, sub, vol } read at every click, so changes apply from the next one.
export function createMetronome(cfg) {
  let ctx = null;
  let out = null;
  let timer = 0;
  let next = 0;
  let pos = null;
  const queue = []; // { time, beat, kind, n } of scheduled beats (no subdivisions): the dial catches up with them; n counts them
  let n = 0;

  function click(time, kind) {
    const [hz, level] = SOUND[kind];
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.value = hz;
    g.gain.setValueAtTime(0.0001, time);
    g.gain.exponentialRampToValueAtTime(level, time + 0.002); // no click from a hard edge
    g.gain.exponentialRampToValueAtTime(0.0001, time + 0.03);
    o.connect(g).connect(out);
    o.start(time);
    o.stop(time + 0.035);
  }
  function schedule() {
    while (next < ctx.currentTime + LOOKAHEAD) {
      pos.beat %= cfg.beats; // fewer beats per bar since the last click
      const kind = tickKind(pos, cfg.accent);
      click(next, kind);
      if (kind !== 'sub') queue.push({ time: next, beat: pos.beat, kind, n: n++ });
      next += tickSeconds(cfg.bpm, cfg.sub);
      pos = nextTick(pos, cfg.beats, cfg.sub);
    }
  }
  return {
    queue,
    get running() {
      return !!timer;
    },
    now: () => ctx?.currentTime ?? 0,
    // Call from the user's click: browsers start audio only from a gesture.
    start() {
      if (timer) return;
      ctx ??= new AudioContext();
      ctx.resume();
      out = ctx.createGain(); // a fresh one per run: stop() cuts the clicks already scheduled by disconnecting it
      out.gain.value = cfg.vol / 100;
      out.connect(ctx.destination);
      pos = { beat: 0, tick: 0 };
      n = 0;
      next = ctx.currentTime + 0.05;
      schedule();
      timer = setInterval(schedule, INTERVAL);
    },
    stop() {
      if (!timer) return;
      clearInterval(timer);
      timer = 0;
      out.disconnect();
      queue.length = 0;
      ctx.suspend(); // idle: let the audio device sleep
    },
    volume() {
      if (out) out.gain.value = cfg.vol / 100;
    },
  };
}
