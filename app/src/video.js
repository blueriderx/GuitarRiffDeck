// Pop-out video window (desktop). Normally it only plays: the main window's sync loop sends commands
// ('media-cmd') and this page reports where the media is ('media-state').
// Its own bar (play, seek, ←/→) moves the video alone: "solo" until the main player bar acts again
// (a hard command) or "악보에 맞추기" asks the main window to line it up.
import { applyI18n, setLang, t } from './i18n.js';
import { createPlayer } from './media.js';
import { loadSettings } from './settings.js';

const { event, webviewWindow } = window.__TAURI__;
// Same language as the main window: its saved setting (same origin), then 'lang' when it changes there.
const relabel = (lang) => {
  setLang(lang);
  applyI18n(document);
  document.title = t('video.title');
};
relabel(loadSettings().lang);
event.listen('lang', ({ payload }) => relabel(payload));
const win = webviewWindow.getCurrentWebviewWindow();
const $ = (id) => document.getElementById(id);
const box = $('v');
let p = null;
let seq = 0; // last command handled: lets the main window drop reports older than its own commands
let solo = false;
let scrubbing = false;
let vol = 1; // the main window's media volume, kept across loads

const fmt = (s) => {
  s = Math.max(0, Math.floor(s || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

function report() {
  event.emit('media-state', { seq, time: p?.time() ?? 0, paused: p ? p.paused() : true, duration: p?.duration() ?? 0 });
  const t = p?.time() ?? 0;
  const d = p?.duration() ?? 0;
  $('seek').max = String(d);
  if (!scrubbing) $('seek').value = String(t);
  $('cur').textContent = fmt(t);
  $('dur').textContent = fmt(d);
  $('pp').classList.toggle('playing', !!p && !p.paused());
}

function setSolo(on) {
  solo = on;
  $('solo').hidden = !on;
}

event.listen('media-cmd', ({ payload: c }) => {
  seq = c.seq;
  if (c.op === 'volume') {
    vol = c.v;
    p?.volume(vol); // not a playback command: solo stays
    return report();
  }
  if (solo && !c.hard) return report(); // drift fixes wait until the main player bar is used again
  setSolo(false);
  if (c.op === 'load') {
    p?.destroy();
    const q = (p = createPlayer(c.src, c.url, true));
    q.volume(vol);
    q.onactivity = wake; // the native YouTube view takes the mouse: it reports moves itself
    box.replaceChildren(q.el);
    q.onerror = (e) => event.emit('media-error', e.message);
    q.ready.then(
      () => p === q && (q.volume(vol), event.emit('media-ready', c.seq)), // YouTube takes the volume only once ready
      (e) => p === q && event.emit('media-error', e.message),
    );
  } else if (p) {
    if (c.op === 'seek') p.seek(c.t);
    else if (c.op === 'rate') p.rate(c.r);
    else if (c.op === 'play' || c.op === 'pause') p[c.op]();
  }
  report();
});
setInterval(report, 250);
event.emit('media-hello'); // the main window answers with 'load'

// ---- own controls: the video alone
function alone(fn) {
  if (!p) return;
  setSolo(true);
  fn(p);
  report();
}
const togglePlay = () => alone((q) => (q.paused() ? q.play() : q.pause()));
const nudge = (s) => alone((q) => q.seek(Math.min(q.duration() || Infinity, Math.max(0, q.time() + s))));
const fullscreen = async (on) => win.setFullscreen(on ?? !(await win.isFullscreen()));

$('pp').addEventListener('click', togglePlay);
$('seek').addEventListener('input', (e) => {
  scrubbing = true;
  alone((q) => q.seek(Number(e.target.value)));
});
$('seek').addEventListener('change', () => (scrubbing = false));
$('fs').addEventListener('click', () => fullscreen());
$('resync').addEventListener('click', () => {
  setSolo(false);
  event.emit('media-resync');
});
document.addEventListener('keydown', (e) => {
  if (e.target.closest?.('button') && (e.key === ' ' || e.key === 'Enter')) return; // the button's own action
  if (e.key === ' ') togglePlay();
  else if (e.key === 'f' || e.key === 'F') fullscreen();
  else if (e.key === 'Escape') fullscreen(false);
  else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && e.target !== $('seek')) nudge(e.key === 'ArrowLeft' ? -5 : 5);
  else return;
  e.preventDefault();
});

// While playing, the bar (and the cursor) hide 2.5 s after the last mouse move, touch or key; they stay
// while paused, under the mouse, or with keyboard focus in the bar.
let lastActive = performance.now();
const wake = () => {
  lastActive = performance.now();
  idleCheck();
};
function idleCheck() {
  const busy = !p || p.paused() || $('bar').matches(':hover') || !!$('bar').querySelector(':focus-visible');
  document.body.classList.toggle('idle', !busy && performance.now() - lastActive > 2500);
}
for (const t of ['mousemove', 'pointerdown', 'keydown', 'focusin']) document.addEventListener(t, wake);
setInterval(idleCheck, 250);
