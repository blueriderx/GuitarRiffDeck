// 튜너 screen: pitch from the microphone (YIN), note names, instrument tunings, reference tones.
// Pure helpers first (tested in scripts/tuner.test.mjs).

export const MIN_HZ = 30; // under the 5-string bass's low B0 (30.87 Hz)
export const MAX_HZ = 1500;
export const MIN_A4 = 430;
export const MAX_A4 = 450;
export const IN_TUNE = 5; // cents either way

// String names low to high (ukulele: re-entrant G4 first, as it is strung).
export const TUNINGS = {
  chromatic: null,
  guitar: ['E2', 'A2', 'D3', 'G3', 'B3', 'E4'],
  dropD: ['D2', 'A2', 'D3', 'G3', 'B3', 'E4'],
  halfDown: ['D♯2', 'G♯2', 'C♯3', 'F♯3', 'A♯3', 'D♯4'],
  bass4: ['E1', 'A1', 'D2', 'G2'],
  bass5: ['B0', 'E1', 'A1', 'D2', 'G2'],
  ukulele: ['G4', 'C4', 'E4', 'A4'],
};

const NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
// cents of f above ref (negative: below)
export const cents = (f, ref) => 1200 * Math.log2(f / ref);

// Nearest equal-tempered note: { name, octave, cents } (cents −50..+50 from it).
export function noteFromFreq(freq, a4 = 440) {
  const midi = 69 + cents(freq, a4) / 100;
  const n = Math.round(midi);
  return { name: NAMES[((n % 12) + 12) % 12], octave: Math.floor(n / 12) - 1, cents: (midi - n) * 100 };
}

// Semitone names either side of a note name: ['D♯', 'F'] for 'E' (dimmed beside the big note).
export function neighbours(name) {
  const i = NAMES.indexOf(name);
  return [NAMES[(i + 11) % 12], NAMES[(i + 1) % 12]];
}

// 'E2', 'C♯4' (or 'C#4') → Hz; NaN for anything else.
export function freqOfNote(note, a4 = 440) {
  const m = /^([A-G])(♯|#)?(-?\d)$/.exec(note);
  if (!m) return NaN;
  const midi = (Number(m[3]) + 1) * 12 + NAMES.indexOf(m[1]) + (m[2] ? 1 : 0);
  return a4 * 2 ** ((midi - 69) / 12);
}

// Index of the string closest in pitch (by cents).
export function nearestString(freq, strings, a4 = 440) {
  let best = 0;
  strings.forEach((s, i) => {
    if (Math.abs(cents(freq, freqOfNote(s, a4))) < Math.abs(cents(freq, freqOfNote(strings[best], a4)))) best = i;
  });
  return best;
}

// String buttons laid out like a headstock, top to bottom: the lower half of the strings on the left (lowest nearest the
// nut, at the bottom), the rest on the right (highest at the bottom). Indices into the tuning's string list.
export function headstock(n) {
  const k = Math.ceil(n / 2);
  return [Array.from({ length: k }, (_, i) => k - 1 - i), Array.from({ length: n - k }, (_, i) => k + i)];
}

// Gauge needle easing: one exact step of a critically damped spring towards target (no overshoot, stable at any dt).
// x, v: position and speed; dt in s; omega: stiffness (1/s). Returns [x, v].
export function spring(x, v, target, dt, omega = 18) {
  const d = x - target;
  const c = v + omega * d;
  const e = Math.exp(-omega * dt);
  return [target + (d + c * dt) * e, (v - omega * c * dt) * e];
}

export function median(values) {
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// YIN (de Cheveigné & Kawahara 2002): the first dip of the cumulative mean normalised difference under THRESHOLD,
// refined by a parabola over many periods. Needs samples.length ≥ 2 × the longest period: 4096 samples hold 30 Hz at 48 kHz (1600 lag
// + 2496 window). { freq, clarity 0..1 } or null for silence, noise or a pitch out of range.
const THRESHOLD = 0.15;
const MIN_RMS = 0.01;
const MIN_CLARITY = 0.8;
export function detectPitch(samples, sampleRate) {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
  if (Math.sqrt(sum / samples.length) < MIN_RMS) return null;
  const tauMax = Math.min(Math.ceil(sampleRate / MIN_HZ), samples.length >> 1);
  const tauMin = Math.floor(sampleRate / MAX_HZ);
  const w = samples.length - tauMax;
  const d = new Float32Array(tauMax + 2); // difference function
  const cmnd = new Float32Array(tauMax + 2);
  cmnd[0] = 1;
  let running = 0;
  let tau = 0;
  let best = -1;
  const diff = (t) => {
    let s = 0;
    for (let i = 0; i < w; i++) {
      const x = samples[i] - samples[i + t];
      s += x * x;
    }
    return s;
  };
  // Lags are worked out one at a time: a high note stops early, only the lowest pay for the whole range.
  const lag = (t) => {
    d[t] = diff(t);
    running += d[t];
    cmnd[t] = running ? (d[t] * t) / running : 1;
  };
  for (tau = 1; tau <= tauMax; tau++) {
    lag(tau);
    if (tau > tauMin && cmnd[tau] < THRESHOLD) {
      while (tau < tauMax) {
        lag(tau + 1);
        if (cmnd[tau + 1] >= cmnd[tau]) break;
        tau++;
      }
      best = tau;
      break;
    }
  }
  if (best < 0) {
    // no dip under the threshold: the deepest one, if clear enough
    best = tauMin + 1;
    for (let t = best; t <= tauMax; t++) if (cmnd[t] < cmnd[best]) best = t;
  }
  const clarity = 1 - cmnd[best];
  if (clarity < MIN_CLARITY || best >= tauMax) return null;
  let period = vertex(best, d[best - 1], d[best], d[best + 1]);
  // The same dip k periods on, divided by k: its sub-sample error shrinks k times (a parabola fits a sharp-edged
  // wave's dip badly; one period of a high note is few samples). k doubles so each step lands within a sample.
  for (let k = 2; k * period + 3 <= tauMax; k *= 2) {
    const t0 = Math.round(k * period);
    const v = [-2, -1, 0, 1, 2].map((o) => diff(t0 + o));
    const m = v[1] <= v[2] && v[1] <= v[3] ? 1 : v[3] < v[2] ? 3 : 2;
    period = vertex(t0 + m - 2, v[m - 1], v[m], v[m + 1]) / k;
  }
  const freq = sampleRate / period;
  return freq >= MIN_HZ && freq <= MAX_HZ ? { freq, clarity } : null;
}
// x of the lowest point of the parabola through (t-1, a), (t, b), (t+1, c)
function vertex(t, a, b, c) {
  const den = a - 2 * b + c;
  return t + (den > 0 ? (0.5 * (a - c)) / den : 0);
}

// ---- audio
export const FFT_SIZE = 4096;

// Reference tone through ctx: a triangle with a short attack and a 1.5 s fade.
export function playTone(ctx, freq, vol = 0.3) {
  const t = ctx.currentTime + 0.01;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = 'triangle';
  o.frequency.value = freq;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.02);
  g.gain.setValueAtTime(vol, t + 0.3);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 1.5);
  o.connect(g).connect(ctx.destination);
  o.start(t);
  o.stop(t + 1.55);
}
