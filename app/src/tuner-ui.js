// 튜너 screen, shared by the main window's dialog (app.js) and the desktop pop-out window (tuner.html, tuner-pop.js).
// The microphone runs only while it is open; close() stops the tracks and the audio context.
// root: the element with class "tuner" (it gets data-state and .idle), holding a [data-body] to fill.
// host: { prefs() → settings (tunerMode, tunerA4), save(patch) }
import { applyI18n, t } from './i18n.js';
import { cents, detectPitch, FFT_SIZE, freqOfNote, headstock, IN_TUNE, MAX_A4, median, MIN_A4, nearestString, neighbours, noteFromFreq, playTone, spring, TUNINGS } from './tuner.js';

// Gauge (viewBox 300×172): −50..+50 cents over ±75° round the pivot under the note.
const P = [150, 160];
const DEG = 1.5; // degrees per cent
const xy = (c, r) => [(P[0] + r * Math.sin((c * DEG * Math.PI) / 180)).toFixed(1), (P[1] - r * Math.cos((c * DEG * Math.PI) / 180)).toFixed(1)];
const band = (c0, c1, cls) => `<path class="${cls}" d="M${xy(c0, 132).join(' ')}A132 132 0 0 1 ${xy(c1, 132).join(' ')}" />`;
const GAUGE = (() => {
  const zones = [[-50, -15, 'z-bad'], [-15, -5, 'z-near'], [-5, 5, 'z-ok'], [5, 15, 'z-near'], [15, 50, 'z-bad']].map(([a, b, c]) => band(a, b, c)).join('');
  let ticks = '';
  for (let c = -50; c <= 50; c += 5) {
    const major = c % 25 === 0;
    const [x1, y1] = xy(c, major ? 110 : 117);
    const [x2, y2] = xy(c, 125);
    ticks += `<line class="${major ? 'major' : ''}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" />`;
  }
  const labels = [-50, -25, 0, 25, 50].map((c) => {
    const [x, y] = xy(c, 99);
    return `<text x="${x}" y="${(+y + 4).toFixed(1)}">${c > 0 ? '+' + c : c < 0 ? '−' + -c : '0'}</text>`;
  });
  return `<svg class="tu-dial" viewBox="0 0 300 172" aria-hidden="true">
    <g class="tu-zones">${zones}</g><g class="tu-ticks">${ticks}</g><g class="tu-labels">${labels.join('')}</g>
    <text class="tu-end" x="12" y="146">♭</text><text class="tu-end" x="288" y="146">♯</text>
    <circle class="tu-ring" cx="150" cy="114" r="40" />
    <text class="tu-nb" id="tu-prev" x="84" y="124"></text><text class="tu-nb" id="tu-next" x="216" y="124"></text>
    <text class="tu-name" x="150" y="129"><tspan id="tu-name">–</tspan><tspan class="tu-oct" id="tu-oct" dx="1"></tspan></text>
    <g class="tu-needle" id="tu-needle"><line x1="150" y1="68" x2="150" y2="30" /></g>
  </svg>`;
})();
const MARKUP = `
<div class="tu-msg" id="tu-msg" role="alert" hidden><span id="tu-msg-text"></span> <button class="btn-s" id="tu-retry" type="button" data-i18n="tu.retry"></button></div>
<div class="tu-meter" id="tu-meter" role="meter" aria-valuemin="-50" aria-valuemax="50" aria-valuenow="0" data-i18n-aria-label="tu.meter">${GAUGE}</div>
<p class="tu-freq"><span id="tu-hz">–</span> Hz</p>
<p class="tu-status" id="tu-status" aria-live="polite"><span class="tu-icon" id="tu-icon" aria-hidden="true"></span> <span id="tu-state"></span> <span class="tu-cents" id="tu-cents"></span></p>
<svg class="tu-hist" viewBox="0 0 300 60" preserveAspectRatio="none" aria-hidden="true"><rect class="tu-hist-ok" x="0" y="27.2" width="300" height="5.6" /><line x1="0" y1="30" x2="300" y2="30" /><path id="tu-trace" /></svg>
<div class="tu-strings" id="tu-strings" role="group" data-i18n-aria-label="tu.strings" hidden></div>
<div class="rows">
  <div class="row"><label for="tu-mode" data-i18n="tu.mode"></label>
    <select id="tu-mode">
      <option value="chromatic" data-i18n="tu.chromatic"></option>
      <option value="guitar" data-i18n="tu.guitar"></option>
      <option value="dropD" data-i18n="tu.dropD"></option>
      <option value="halfDown" data-i18n="tu.halfDown"></option>
      <option value="bass4" data-i18n="tu.bass4"></option>
      <option value="bass5" data-i18n="tu.bass5"></option>
      <option value="ukulele" data-i18n="tu.ukulele"></option>
    </select>
  </div>
  <div class="row"><span id="tu-a4-head" data-i18n="tu.a4"></span>
    <span class="mt-ctl" role="group" aria-labelledby="tu-a4-head">
      <button class="tool" id="tu-a4-down" type="button" data-i18n-title="tu.lower" data-i18n-aria-label="tu.lower"><svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14" /></svg></button>
      <output class="mt-beats tu-a4" id="tu-a4-out" aria-live="polite">440 Hz</output>
      <button class="tool" id="tu-a4-up" type="button" data-i18n-title="tu.higher" data-i18n-aria-label="tu.higher"><svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg></button>
    </span>
  </div>
</div>
<p class="hint" data-i18n="tu.hint"></p>`;
const TRACE_MS = 3000; // pitch history shown
const ROW = 48; // px per headstock row

export function createTunerUI(root, host) {
  root.querySelector('[data-body]').innerHTML = MARKUP;
  applyI18n(root);
  const $ = (id) => root.querySelector('#' + id);
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const tu = {};
  let ctx = null;
  let stream = null;
  let an = null;
  let buf = null;
  let run = 0; // bumped at every open/close: a microphone that answers late for an old run is stopped
  let raf = 0;
  let at = 0; // last detection (ms)
  let heard = 0; // last pitch found (ms)
  let state = '';
  let needle = { x: 0, v: 0, to: 0, t: 0 }; // gauge needle (cents), eased towards to
  const hist = []; // last readings (Hz): their median is shown
  const trace = []; // { t, c } for the history graph

  function msg(key) {
    $('tu-msg').hidden = !key;
    $('tu-msg-text').textContent = key ? t(key) : '';
  }
  function status(s, centsText = '') {
    $('tu-cents').textContent = centsText;
    if (s === state) return; // the live region speaks only when the state changes
    state = s;
    root.dataset.state = s;
    $('tu-icon').textContent = { ok: '✓', flat: '↑', sharp: '↓' }[s] ?? '';
    $('tu-state').textContent = s === 'off' ? '' : t({ ok: 'tu.inTune', flat: 'tu.flat', sharp: 'tu.sharp', wait: 'tu.starting' }[s] ?? 'tu.listen');
  }
  async function mic() {
    const r = run;
    msg(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      status('off');
      return msg(window.isSecureContext ? 'tu.failed' : 'tu.insecure');
    }
    status('wait');
    try {
      // raw signal: the voice processing would filter and level the very tone being measured
      const s = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
      if (r !== run) return s.getTracks().forEach((tr) => tr.stop());
      stream = s;
      an = ctx.createAnalyser();
      an.fftSize = FFT_SIZE;
      buf = new Float32Array(FFT_SIZE);
      const mute = ctx.createGain();
      mute.gain.value = 0;
      ctx.createMediaStreamSource(s).connect(an).connect(mute).connect(ctx.destination); // WebKit analyses only nodes that reach the output
      ctx.resume();
      status('');
    } catch (e) {
      if (r !== run) return;
      status('off');
      msg(e.name === 'NotAllowedError' || e.name === 'SecurityError' ? 'tu.denied' : e.name === 'NotFoundError' || e.name === 'OverconstrainedError' ? 'tu.noMic' : 'tu.failed');
    }
  }
  // freq: the smoothed pitch, or null when nothing is heard (the last note stays, dimmed).
  function showPitch(freq, now) {
    root.classList.toggle('idle', freq == null);
    if (freq == null) return status('');
    const strings = TUNINGS[tu.mode];
    let name, octave, c;
    const near = strings ? nearestString(freq, strings, tu.a4) : -1;
    if (strings) {
      const s = strings[near];
      [name, octave, c] = [s.slice(0, -1), s.slice(-1), cents(freq, freqOfNote(s, tu.a4))];
    } else ({ name, octave, cents: c } = noteFromFreq(freq, tu.a4));
    const r = Math.round(c);
    const shown = Math.max(-50, Math.min(50, c));
    const text = (r > 0 ? '+' : r < 0 ? '−' : '±') + Math.abs(r) + ' cents';
    const [prev, next] = neighbours(name);
    $('tu-name').textContent = name;
    $('tu-oct').textContent = String(octave);
    $('tu-prev').textContent = prev;
    $('tu-next').textContent = next;
    $('tu-hz').textContent = freq.toFixed(1);
    needle.to = shown;
    trace.push({ t: now, c: shown });
    $('tu-meter').setAttribute('aria-valuenow', String(Math.max(-50, Math.min(50, r))));
    $('tu-meter').setAttribute('aria-valuetext', `${name}${octave} ${text}`);
    for (const el of $('tu-strings').querySelectorAll('[data-i]')) el.classList.toggle('near', Number(el.dataset.i) === near);
    status(Math.abs(r) <= IN_TUNE ? 'ok' : r < 0 ? 'flat' : 'sharp', text);
  }
  // Last TRACE_MS of readings, newest at the right; a gap in hearing breaks the line.
  function drawTrace(now) {
    while (trace.length && now - trace[0].t > TRACE_MS) trace.shift();
    let d = '';
    let last = -Infinity;
    for (const p of trace) {
      d += `${p.t - last > 200 ? 'M' : 'L'}${(300 - ((now - p.t) / TRACE_MS) * 300).toFixed(1)} ${(30 - p.c * 0.56).toFixed(1)}`;
      last = p.t;
    }
    $('tu-trace').setAttribute('d', d);
  }
  // Every frame: the needle eases (critically damped); about 20 readings a second (a low note takes a few ms to find),
  // the median of the last 5 steadies it.
  function frame(now) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.1, (now - (needle.t || now)) / 1000);
    needle.t = now;
    if (reduce.matches) needle.x = needle.to;
    else [needle.x, needle.v] = spring(needle.x, needle.v, needle.to, dt);
    $('tu-needle').setAttribute('transform', `rotate(${(needle.x * DEG).toFixed(2)} ${P[0]} ${P[1]})`);
    if (!an || now - at < 50) return;
    at = now;
    an.getFloatTimeDomainData(buf);
    const p = detectPitch(buf, ctx.sampleRate);
    if (p) {
      if (now - heard > 300) hist.length = 0; // a new note: not mixed with the last one
      heard = now;
      hist.push(p.freq);
      if (hist.length > 5) hist.shift();
      showPitch(median(hist), now);
    } else if (now - heard > 600 && !root.classList.contains('idle')) showPitch(null, now);
    drawTrace(now);
  }
  // String buttons beside a drawn headstock: pegs in rows, strings running down to the nut.
  function strings() {
    const list = TUNINGS[tu.mode] ?? [];
    const box = $('tu-strings');
    box.hidden = !list.length;
    if (!list.length) return box.replaceChildren();
    const [left, right] = headstock(list.length);
    const rows = left.length;
    const h = rows * ROW;
    const nutX = (i) => (list.length > 1 ? 22 + (20 * i) / (list.length - 1) : 32);
    let svg = `<rect class="tu-head" x="8" y="2" width="48" height="${h - 4}" rx="14" />`;
    for (const [side, x] of [[left, 14], [right, 50]])
      side.forEach((i, row) => {
        const y = row * ROW + ROW / 2;
        svg += `<line data-i="${i}" x1="${x}" y1="${y}" x2="${nutX(i)}" y2="${h - 2}" /><circle data-i="${i}" cx="${x}" cy="${y}" r="5" />`;
      });
    const head = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    head.setAttribute('class', 'tu-headstock');
    head.setAttribute('viewBox', `0 0 64 ${h}`);
    head.setAttribute('aria-hidden', 'true');
    head.style.gridRow = `1 / span ${rows}`;
    head.innerHTML = svg;
    const buttons = [[left, 1], [right, 3]].flatMap(([side, col]) =>
      side.map((i, row) => {
        const s = list[i];
        const b = document.createElement('button');
        Object.assign(b, { type: 'button', className: 'chip tu-string', textContent: s, title: t('tu.playRef', { note: s }) });
        b.dataset.i = String(i);
        b.style.gridArea = `${row + 1} / ${col}`;
        b.style.justifySelf = col === 1 ? 'end' : 'start'; // next to its peg
        b.addEventListener('click', () => {
          ctx.resume();
          playTone(ctx, freqOfNote(s, tu.a4));
        });
        return b;
      }),
    );
    box.style.gridTemplateRows = `repeat(${rows}, ${ROW}px)`;
    box.replaceChildren(head, ...buttons);
  }
  function a4() {
    $('tu-a4-out').textContent = tu.a4 + ' Hz';
    $('tu-a4-down').disabled = tu.a4 <= MIN_A4;
    $('tu-a4-up').disabled = tu.a4 >= MAX_A4;
  }

  $('tu-retry').addEventListener('click', mic);
  $('tu-mode').addEventListener('change', (e) => {
    tu.mode = e.target.value;
    host.save({ tunerMode: tu.mode });
    strings();
  });
  for (const [id, d] of [['tu-a4-down', -1], ['tu-a4-up', 1]])
    $(id).addEventListener('click', () => {
      tu.a4 = Math.min(MAX_A4, Math.max(MIN_A4, tu.a4 + d));
      host.save({ tunerA4: tu.a4 });
      a4();
    });
  // An audio context made without a click may start suspended: the first press anywhere wakes it.
  root.ownerDocument.addEventListener('pointerdown', () => ctx?.state === 'suspended' && ctx.resume());

  return {
    // Call from the user's click where there is one: browsers start audio only from a gesture.
    open() {
      run++;
      const p = host.prefs();
      Object.assign(tu, { mode: p.tunerMode, a4: p.tunerA4 });
      ctx = new AudioContext();
      $('tu-mode').value = tu.mode;
      strings();
      a4();
      state = null;
      $('tu-name').textContent = $('tu-hz').textContent = '–';
      $('tu-oct').textContent = $('tu-prev').textContent = $('tu-next').textContent = '';
      needle = { x: 0, v: 0, to: 0, t: 0 };
      trace.length = 0;
      drawTrace(0);
      root.classList.add('idle');
      status('');
      mic();
      raf = requestAnimationFrame(frame);
    },
    close() {
      run++;
      cancelAnimationFrame(raf);
      stream?.getTracks().forEach((tr) => tr.stop());
      ctx?.close();
      stream = an = ctx = null;
      hist.length = 0;
    },
    // Language changed: the texts set from code.
    relabel() {
      const s = state;
      state = null;
      status(s, $('tu-cents').textContent);
      strings();
    },
  };
}
