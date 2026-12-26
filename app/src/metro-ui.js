// 메트로놈 screen, shared by the main window's dialog (app.js) and the desktop pop-out window (metro.html, metro-pop.js).
// Own clicks come from src/metronome.js. While the score plays in the main window the screen works with the score
// instead: alphaTab's metronome (the 메트로놈 chip) clicks, never both, and the dial shows the score's tempo and beat.
//
// host: {
//   prefs()        settings to start from (metroBpm … metroVol, metronomeVolume),
//   save(patch)    keep settings,
//   link(on)       linked run: switch the main window's 메트로놈 chip on (it remembers whether it did) / back off,
//   linkedVol(v)   the slider while linked: 설정 > 재생 > 메트로놈 볼륨,
//   keyRoot        where Space starts/stops,
// }
// ui.setScore(s) tells it what the main window's player does: { playing, tempo, num, den, tick, barStart, songTempo, userBpm }.
import { applyI18n, t } from './i18n.js';
import { beatInBar, clampBpm, createMetronome, dragBpm, ringAngle, swing, tapBpm, tempoName, turn } from './metronome.js';
import { muteButton, showPct } from './controls.js';

const minus = '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14" /></svg>';
const plus = '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>';
// Dial (viewBox 240): beat ring r 108 round the BPM; the pendulum pivots near the bottom, inside the ring.
const PIVOT = [120, 212];
const ARM = 26; // degrees either side
const MARKUP = `
<div class="mt-dial" id="mt-dial">
  <svg class="mt-ring" id="mt-ring" viewBox="0 0 240 240" aria-hidden="true">
    <g class="mt-segs" id="mt-segs"></g>
    <g class="mt-subs" id="mt-subs"></g>
    <path class="mt-scale" d="M93.7 162.6A56 56 0 0 1 146.3 162.6" />
    <g class="mt-arm" id="mt-arm"><line x1="120" y1="212" x2="120" y2="158" /><rect x="113.5" y="167" width="13" height="10" rx="2" /></g>
    <circle class="mt-pivot" cx="120" cy="212" r="5" />
  </svg>
  <div class="mt-face">
    <span class="badge mt-with" id="mt-with" data-i18n="mt.withScore" hidden></span>
    <output class="mt-bpm" id="mt-bpm-out" for="mt-bpm">120</output>
    <span class="mt-unit">BPM</span>
    <span class="mt-name" id="mt-name"></span>
  </div>
</div>
<div class="mt-tempo">
  <button class="tool" id="mt-slower" type="button" data-own data-i18n-title="mt.slower" data-i18n-aria-label="mt.slower">${minus}</button>
  <input id="mt-bpm" type="range" min="20" max="300" step="1" value="120" data-own aria-label="BPM" />
  <button class="tool" id="mt-faster" type="button" data-own data-i18n-title="mt.faster" data-i18n-aria-label="mt.faster">${plus}</button>
</div>
<div class="mt-go">
  <button class="btn-s mt-tap" id="mt-tap" type="button" data-own data-i18n="mt.tap" data-i18n-title="mt.tapTitle"></button>
  <button class="play mt-play" id="mt-play" type="button" autofocus data-i18n-title="mt.start" data-i18n-aria-label="mt.start">
    <svg class="i f on-play" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5z" /></svg>
    <svg class="i f on-pause" viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 6.5h11v11h-11z" /></svg>
  </button>
  <span></span>
</div>
<div class="rows">
  <div class="row"><span id="mt-beats-head" data-i18n="mt.beats"></span>
    <span class="mt-ctl" role="group" aria-labelledby="mt-beats-head">
      <button class="tool" id="mt-fewer" type="button" data-own data-i18n-title="mt.fewer" data-i18n-aria-label="mt.fewer">${minus}</button>
      <output class="mt-beats" id="mt-beats-out" aria-live="polite">4</output>
      <button class="tool" id="mt-more" type="button" data-own data-i18n-title="mt.more" data-i18n-aria-label="mt.more">${plus}</button>
      <button class="chip" id="mt-accent" type="button" data-own aria-pressed="true"><span data-i18n="mt.accent"></span></button>
    </span>
  </div>
  <div class="row"><span id="mt-sub-head" data-i18n="mt.sub"></span>
    <span class="mt-ctl" role="group" aria-labelledby="mt-sub-head">
      <button class="chip" type="button" data-own data-sub="0" aria-pressed="true" data-i18n="mt.none"></button>
      <button class="chip" type="button" data-own data-sub="2" aria-pressed="false" data-i18n="mt.eighths"></button>
      <button class="chip" type="button" data-own data-sub="3" aria-pressed="false" data-i18n="mt.triplets"></button>
      <button class="chip" type="button" data-own data-sub="4" aria-pressed="false" data-i18n="mt.sixteenths"></button>
    </span>
  </div>
  <div class="row"><label for="mt-vol" data-i18n="mt.volume"></label>
    <span class="vol"><button class="vol-mute" type="button" data-i18n-title="mute" data-i18n-aria-label="mute" aria-pressed="false"><svg class="i on" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" /><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" /></svg><svg class="i off" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" /><path d="M16 9.5l5 5M21 9.5l-5 5" /></svg></button> <input id="mt-vol" type="range" min="0" max="100" step="5" value="80" /> <output id="mt-vol-out">80%</output></span>
  </div>
</div>
<p class="hint" data-i18n="mt.hint"></p>`;

const rad = (a) => (a * Math.PI) / 180;
const xy = (a, r) => [(120 + r * Math.sin(rad(a))).toFixed(2), (120 - r * Math.cos(rad(a))).toFixed(2)];
const pt = (a, r) => xy(a, r).join(' ');
const arc = (a0, a1, r) => `M${pt(a0, r)}A${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${pt(a1, r)}`;

export function createMetroUI(root, host) {
  root.querySelector('[data-body]').innerHTML = MARKUP;
  applyI18n(root);
  const $ = (id) => root.querySelector('#' + id);
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const mt = {};
  const met = createMetronome(mt);
  const score = { playing: false, tempo: 0, num: 0, den: 0, tick: 0, barStart: 0, at: 0, songTempo: 0, userBpm: false };
  let on = false; // 시작 pressed (either way of clicking)
  let bpmSet = false; // BPM changed here: the score's tempo no longer replaces it
  let shownLinked = null; // the mode the controls show (null: not shown yet)
  let raf = 0;
  let taps = [];
  let ringKey = '';
  let shown = { bpm: '', beats: '', name: '' };
  const lit = { key: '', at: 0, last: null }; // last: the newest of our clicks that has sounded

  const keepBpm = () => bpmSet || score.userBpm;
  function load() {
    const p = host.prefs();
    Object.assign(mt, { bpm: p.metroBpm, beats: p.metroBeats, accent: p.metroAccent, sub: p.metroSub, vol: p.metroVol });
  }
  load();

  function link() {
    met.stop();
    host.link(true);
  }
  function start() {
    on = true;
    if (score.playing) link();
    else met.start();
    show();
  }
  function stop() {
    on = false;
    lit.last = null;
    met.stop();
    host.link(false);
    show();
  }
  // Controls for the mode: the score's or our own tempo/beats, and which volume the slider drives.
  function show() {
    const linked = score.playing;
    const play = $('mt-play');
    play.classList.toggle('playing', on);
    play.dataset.i18nTitle = play.dataset.i18nAriaLabel = on ? 'mt.stop' : 'mt.start'; // applyI18n keeps them in the language
    play.title = t(play.dataset.i18nTitle);
    play.setAttribute('aria-label', play.title);
    for (const b of root.querySelectorAll('[data-sub]')) b.setAttribute('aria-pressed', String(Number(b.dataset.sub) === mt.sub));
    $('mt-accent').setAttribute('aria-pressed', String(mt.accent));
    $('mt-bpm').value = String(mt.bpm);
    $('mt-bpm').setAttribute('aria-valuetext', mt.bpm + ' BPM');
    if (linked === shownLinked) return;
    shownLinked = linked;
    $('mt-with').hidden = !linked;
    $('mt-dial').classList.toggle('locked', linked);
    for (const el of root.querySelectorAll('[data-own]')) el.disabled = linked;
    const vol = $('mt-vol');
    vol.value = String(linked ? host.prefs().metronomeVolume : mt.vol);
    showPct(vol, $('mt-vol-out'));
  }

  // Ring: one segment per beat from 12 o'clock, subdivision dots inside it; rebuilt when the bar's shape changes.
  function ring(beats, sub, first) {
    const key = `${beats}:${sub}:${first}`;
    if (key === ringKey) return;
    ringKey = key;
    const span = 360 / beats;
    const gap = Math.min(4, span * 0.15) / 2;
    $('mt-segs').innerHTML = Array.from({ length: beats }, (_, i) => `<path class="${i === 0 && first ? 'first' : ''}" d="${arc(i * span + gap, (i + 1) * span - gap, 108)}" />`).join('');
    const dots = [];
    for (let i = 0; i < beats && sub > 1; i++) for (let j = 1; j < sub; j++) {
        const [x, y] = xy(i * span + (j * span) / sub, 93);
        dots.push(`<circle r="2.2" cx="${x}" cy="${y}" />`);
      }
    $('mt-subs').innerHTML = dots.join('');
  }
  const put = (id, k, v) => shown[k] !== v && ($(id).textContent = shown[k] = v);

  // Every frame while open: BPM, ring and pendulum, from the audio clock or the score's position.
  function frame() {
    raf = requestAnimationFrame(frame);
    let bpm = mt.bpm;
    let beats = mt.beats;
    let den = 0;
    let cur = null; // { key, beat, kind } of the beat sounding now
    let phase = null; // beats since the first click, for the pendulum
    if (score.playing && score.num) {
      bpm = Math.round(score.tempo) || bpm;
      beats = score.num;
      den = score.den;
      if (on) {
        const tick = score.tick + ((performance.now() - score.at) / 60000) * score.tempo * 960;
        const beat = beatInBar(tick, score.barStart, beats, den);
        cur = { key: `${score.barStart}:${beat}`, beat, kind: beat ? 'beat' : 'accent' };
        const len = 3840 / den;
        phase = Math.round(score.barStart / len) + (tick - score.barStart) / len;
      }
    } else if (met.running) {
      const now = met.now();
      while (met.queue.length && met.queue[0].time <= now) {
        const q = met.queue.shift();
        lit.last = { key: String(q.time), beat: q.beat, kind: q.kind, time: q.time, n: q.n };
      }
      cur = lit.last;
      if (cur) phase = cur.n + Math.min(1, (now - cur.time) / (60 / mt.bpm));
    }
    if (cur && cur.key !== lit.key) Object.assign(lit, { key: cur.key, at: performance.now() });
    const hit = cur && performance.now() - lit.at < 100; // a short flash on each click
    put('mt-bpm-out', 'bpm', String(bpm));
    put('mt-name', 'name', tempoName(bpm));
    put('mt-beats-out', 'beats', den ? `${beats}/${den}` : String(beats));
    ring(beats, score.playing ? 1 : mt.sub, den > 0 || mt.accent);
    [...$('mt-segs').children].forEach((s, i) => {
      s.classList.toggle('on', i === cur?.beat);
      s.classList.toggle('accent', i === cur?.beat && cur.kind === 'accent');
      s.classList.toggle('hit', i === cur?.beat && hit);
    });
    const deg = phase == null ? 0 : ARM * swing(phase, !reduce.matches);
    $('mt-arm').setAttribute('transform', `rotate(${deg.toFixed(2)} ${PIVOT[0]} ${PIVOT[1]})`);
  }

  function setBpm(v, byUser) {
    mt.bpm = clampBpm(v);
    if (byUser) {
      bpmSet = true;
      host.save({ metroBpm: mt.bpm });
    }
    show();
  }

  $('mt-play').addEventListener('click', () => (on ? stop() : start()));
  // Space starts/stops, also over a focused button (keyup would press it).
  for (const type of ['keydown', 'keyup'])
    host.keyRoot.addEventListener(type, (e) => {
      if (e.code !== 'Space' || e.target.closest?.('input, select')) return;
      e.preventDefault();
      if (type === 'keydown' && !e.repeat) $('mt-play').click();
    });
  $('mt-bpm').addEventListener('input', (e) => setBpm(e.target.value, true));
  $('mt-slower').addEventListener('click', () => setBpm(mt.bpm - 1, true));
  $('mt-faster').addEventListener('click', () => setBpm(mt.bpm + 1, true));
  $('mt-tap').addEventListener('click', () => {
    taps = [...taps.slice(-5), performance.now()];
    const bpm = tapBpm(taps);
    if (bpm) setBpm(bpm, true);
  });
  // Turning round the dial: clockwise faster, DEG_PER_BPM degrees a BPM. Near the centre the angle jumps: ignored.
  const dial = $('mt-ring');
  dial.addEventListener('pointerdown', (e) => {
    if (score.playing || e.button) return;
    const r = dial.getBoundingClientRect();
    const [cx, cy] = [r.left + r.width / 2, r.top + r.height / 2];
    const angle = (ev) => ringAngle(ev.clientX, ev.clientY, cx, cy);
    const from = mt.bpm;
    let last = angle(e);
    let total = 0;
    const move = (ev) => {
      if (Math.hypot(ev.clientX - cx, ev.clientY - cy) < r.width * 0.12) return;
      const a = angle(ev);
      total += turn(last, a);
      last = a;
      const v = dragBpm(from, total);
      if (v !== mt.bpm) setBpm(v, true);
    };
    const end = () => {
      dial.classList.remove('drag');
      for (const [type, fn] of [['pointermove', move], ['pointerup', end], ['pointercancel', end]]) dial.removeEventListener(type, fn);
    };
    e.preventDefault();
    dial.setPointerCapture(e.pointerId);
    dial.classList.add('drag');
    dial.addEventListener('pointermove', move);
    dial.addEventListener('pointerup', end);
    dial.addEventListener('pointercancel', end);
  });
  for (const [id, d] of [['mt-fewer', -1], ['mt-more', 1]])
    $(id).addEventListener('click', () => {
      mt.beats = Math.min(12, Math.max(1, mt.beats + d));
      host.save({ metroBeats: mt.beats });
    });
  $('mt-accent').addEventListener('click', () => {
    mt.accent = !mt.accent;
    host.save({ metroAccent: mt.accent });
    show();
  });
  for (const b of root.querySelectorAll('[data-sub]'))
    b.addEventListener('click', () => {
      mt.sub = Number(b.dataset.sub);
      host.save({ metroSub: mt.sub });
      show();
    });
  // While the score plays the slider is 설정 > 재생 > 메트로놈 볼륨 (alphaTab's click), else the screen's own.
  $('mt-vol').addEventListener('input', (e) => {
    const v = Number(e.target.value);
    showPct(e.target, $('mt-vol-out'));
    if (shownLinked) host.linkedVol(v);
    else {
      mt.vol = v;
      host.save({ metroVol: v });
      met.volume();
    }
  });
  muteButton(root.querySelector('.vol-mute'));

  return {
    // Settings as saved now (changed in the other screen meanwhile), the score's tempo unless BPM was set.
    open() {
      load();
      if (!keepBpm() && score.songTempo) mt.bpm = clampBpm(score.songTempo);
      shownLinked = null;
      shown = {};
      show();
      raf = requestAnimationFrame(frame);
    },
    close() {
      stop();
      cancelAnimationFrame(raf);
    },
    // The score starting hands our clicks to its metronome; the score stopping ends a linked run (no switching back).
    setScore(s) {
      const [was, tempoWas] = [score.playing, score.songTempo];
      Object.assign(score, s, { at: performance.now() });
      if (!keepBpm() && !met.running && score.songTempo && score.songTempo !== tempoWas) setBpm(score.songTempo, false);
      if (score.playing === was) return;
      if (on && score.playing) link();
      else if (on && !met.running) return stop();
      show();
    },
  };
}
