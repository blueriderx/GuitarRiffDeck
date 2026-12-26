// Media sources (video/audio files, direct links, YouTube) that play along with the score.
// Pure helpers first (tested in scripts/media.test.mjs), then the player wrappers (DOM only when called).
import { t } from './i18n.js';

// Key name from a key signature: sharps(+)/flats(-), -7..7, and minor or not. Circle of fifths.
const MAJOR = ['C♭', 'G♭', 'D♭', 'A♭', 'E♭', 'B♭', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'F♯', 'C♯'];
const MINOR = ['A♭', 'E♭', 'B♭', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'F♯', 'C♯', 'G♯', 'D♯', 'A♯'];
export const keyName = (sig, minor) => (minor ? MINOR[sig + 7] + 'm' : MAJOR[sig + 7]);

export const SLOTS = ['video1', 'video2', 'audio1', 'audio2'];
export const slotName = (slot) => t('slot.' + slot); // 영상 1, 음원 1, ...
export const isVideoSlot = (slot) => slot.startsWith('video');
export const VIDEO_EXTS = ['mp4', 'm4v', 'webm', 'mov', 'ogv'];
export const AUDIO_EXTS = ['mp3', 'm4a', 'aac', 'ogg', 'oga', 'opus', 'wav', 'flac', 'aiff', 'aif'];

const YT_ID = /^[\w-]{11}$/;

// Text from the URL box -> { kind: 'youtube', id, url, name } | { kind: 'url', url, name } | null (not an http(s) link)
export function parseSource(text) {
  let u;
  try {
    u = new URL(text.trim());
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  const host = u.hostname.replace(/^(www|m|music)\./, '');
  const parts = u.pathname.split('/').filter(Boolean);
  let id = null;
  if (host === 'youtu.be') id = parts[0];
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    if (parts[0] === 'watch') id = u.searchParams.get('v');
    else if (parts[0] === 'shorts' || parts[0] === 'embed') id = parts[1];
  }
  if (id && YT_ID.test(id)) return { kind: 'youtube', id, url: u.href, name: id };
  return { kind: 'url', url: u.href, name: nameFromUrl(u) };
}

function nameFromUrl(u) {
  const last = u.pathname.split('/').filter(Boolean).pop();
  if (!last) return u.hostname;
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
}

export const baseName = (path) => path.split(/[\\/]/).pop();
export const stripExt = (name) => name.replace(/\.[^.]+$/, '') || name;
// A YouTube source is named by its id until the video's title is known (youtubeTitle).
const untitled = (src) => src.kind === 'youtube' && (!src.name || src.name === src.id);
// Preset title from a source: file/URL name without extension; YouTube: the video title (id until known).
export const titleFrom = (src) => (src.kind === 'youtube' ? src.name || src.id : stripExt(src.name));
// What a source is called on screen; links never show their address.
export const sourceName = (src) => (untitled(src) ? `YouTube ${src.id}` : src.name);

// The title field after a fetched name arrives: replaced only while empty or still holding the automatic one.
export const nextTitle = (field, auto, fresh) => (!field.trim() || field === auto ? fresh : field);

// Video title from YouTube's oEmbed (CORS allowed); '' when it cannot be had (offline, private video).
export async function youtubeTitle(id) {
  try {
    const r = await fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}&format=json`);
    return r.ok ? String((await r.json()).title || '').trim() : '';
  } catch {
    return '';
  }
}

// Combobox label: "영상 1: song.mp4" (long names cut in the middle of nothing: just the end)
export function sourceLabel(src) {
  const name = sourceName(src);
  return `${slotName(src.slot)}: ${name.length > 32 ? name.slice(0, 31) + '…' : name}`;
}

// Score time -> media time. songMs/songLenMs: score position/length at speed 1 (ms).
// sync.start: media seconds where the score starts; sync.end (optional): media seconds where it ends.
// Without an end the media runs at the score's own pace (1 s score = 1 s media).
export function rateFactor(songLenMs, sync) {
  if (sync?.end == null || !(songLenMs > 0) || !(sync.end > (sync.start || 0))) return 1;
  return (sync.end - (sync.start || 0)) / (songLenMs / 1000);
}
export const mediaTime = (songMs, songLenMs, sync) => (sync?.start || 0) + (songMs / 1000) * rateFactor(songLenMs, sync);
// The other way: score ms at media second t, kept within the score (length 0 = not known yet: no upper bound).
export function songAt(t, songLenMs, sync) {
  const ms = Math.max(0, ((t - (sync?.start || 0)) / rateFactor(songLenMs, sync)) * 1000);
  return songLenMs > 0 ? Math.min(songLenMs, ms) : ms;
}

// BPM block: the score (lenSec long at its own tempo) played at bpm fills lenSec × tempo / bpm media seconds.
// bpm kept within 20..400 and the block at least 1 s long.
export const clampBpm = (bpm) => Math.min(400, Math.max(20, bpm));
export const endFromBpm = (start, lenSec, tempo, bpm) => start + Math.max(1, (lenSec * tempo) / clampBpm(bpm));
// The other way: the bpm a [start, end] range plays the score at.
export const bpmFromRange = (start, end, lenSec, tempo) => (tempo * lenSec) / (end - start);

// Seconds to seek ahead of the target while playing. afterSeek: the last check also had to seek, so the
// drift left now is what that seek's start-up cost; add it. Kept within 0..1 s.
export const nextLead = (lead, drift, afterSeek) => (afterSeek ? Math.min(1, Math.max(0, lead + drift)) : lead);

// "브라우저로 보기": YouTube opens at the media time the score is at; other links open as they are.
export const watchUrl = (src, sec) => (src.kind === 'youtube' ? `https://www.youtube.com/watch?v=${src.id}&t=${Math.max(0, Math.floor(sec))}s` : src.url);

// YouTube only plays these rates; pick the nearest (drift correction covers the rest).
export const ytRate = (r) => Math.min(2, Math.max(0.25, Math.round(r * 4) / 4));

// 63.2 -> "1:03.20"
export function fmtSec(s) {
  if (!Number.isFinite(s) || s < 0) s = 0;
  const m = Math.floor(s / 60);
  return `${m}:${(s - m * 60).toFixed(2).padStart(5, '0')}`;
}

// ---- players: one interface for <video>/<audio> and the YouTube iframe.
// { el, ready: Promise, play(), pause(), seek(sec), time(), duration(), paused(), rate(r), volume(v 0..1), destroy(), onerror; YouTube also title() }
// ready rejects on a load error; errors after that (YouTube refuses at play time) go to onerror.

export function createPlayer(src, url, video) {
  return src.kind === 'youtube' ? youtubePlayer(src.id) : htmlPlayer(url, video);
}

function htmlPlayer(url, video) {
  const el = document.createElement(video ? 'video' : 'audio');
  el.preload = 'auto';
  el.playsInline = true;
  el.src = url;
  const out = {};
  const ready = new Promise((resolve, reject) => {
    el.addEventListener('loadedmetadata', resolve, { once: true });
    el.addEventListener('error', () => {
      const err = new Error(t('err.media'));
      reject(err);
      out.onerror?.(err);
    });
  });
  return Object.assign(out, {
    el,
    ready,
    play: () => el.play().catch(() => {}),
    pause: () => el.pause(),
    seek: (s) => (el.currentTime = Math.max(0, s)),
    time: () => el.currentTime,
    duration: () => el.duration || 0,
    paused: () => el.paused,
    rate: (r) => {
      try {
        if (el.playbackRate !== r) el.playbackRate = r;
      } catch {} // outside the browser's range (about 0.06-16): keep the last rate, drift seeks cover it
    },
    volume: (v) => (el.volume = v),
    destroy: () => {
      out.onerror = null;
      el.pause();
      el.removeAttribute('src');
      el.load();
      el.remove();
    },
  });
}

let ytApi = null;
function loadYouTubeApi() {
  return (ytApi ??= new Promise((resolve, reject) => {
    window.onYouTubeIframeAPIReady = () => resolve(window.YT);
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.onerror = () => {
      ytApi = null;
      s.remove();
      reject(new Error(t('yt.net')));
    };
    document.head.append(s);
  }));
}

// YouTube player error code -> message
const YT_ERRORS = { 2: 'yt.badUrl', 5: 'yt.cannotPlay', 100: 'yt.notFound', 101: 'yt.blocked', 150: 'yt.blocked' };
const ytError = (code) => new Error(YT_ERRORS[code] ? t(YT_ERRORS[code]) : t('yt.error', { code }));

// A player that never loads (same interface, so callers need no special case).
const deadPlayer = (err) => ({ el: document.createElement('div'), ready: Promise.reject(err), play() {}, pause() {}, seek() {}, time: () => 0, duration: () => 0, paused: () => true, rate() {}, volume() {}, destroy() {} });

function youtubePlayer(id) {
  // Desktop app pages live on tauri://localhost (macOS/Linux): WebKit sends YouTube no Referer and it refuses with error 153.
  // There the player is a native view over the page, with its own https origin (src-tauri/src/yt.rs).
  if (!/^https?:$/.test(location.protocol)) {
    return window.__TAURI__?.webview ? nativeYouTube(id) : deadPlayer(new Error(t('yt.desktop153')));
  }
  // The iframe is built here (not by the API) so its referrer policy is ours: YouTube refuses embeds without a referrer (error 153).
  const el = document.createElement('iframe');
  const origin = location.origin.startsWith('http') ? `&origin=${encodeURIComponent(location.origin)}` : '';
  el.src = `https://www.youtube.com/embed/${id}?enablejsapi=1&autoplay=0&playsinline=1&rel=0&controls=0&disablekb=1${origin}`;
  el.allow = 'autoplay; encrypted-media; picture-in-picture';
  el.referrerPolicy = 'strict-origin-when-cross-origin';
  el.title = t('yt.frame');
  let yt = null;
  let wanted = false; // plays only after play(): seekTo on an unstarted video starts it on its own
  const out = {};
  const ready = loadYouTubeApi().then(
    (YT) =>
      new Promise((resolve, reject) => {
        const p = new YT.Player(el, {
          events: {
            onReady: () => resolve((yt = p)),
            onStateChange: (e) => e.data === 1 && !wanted && p.pauseVideo(),
            onError: (e) => {
              const err = ytError(e.data);
              reject(err);
              out.onerror?.(err);
            },
          },
        });
      }),
  );
  const state = () => yt?.getPlayerState?.();
  return Object.assign(out, {
    el,
    ready,
    play: () => ((wanted = true), yt?.playVideo()),
    pause: () => ((wanted = false), yt?.pauseVideo()),
    seek: (s) => {
      // seekTo on a video not started yet (unstarted -1, cued 5) starts it: cue it there instead
      if (state() === -1 || state() === 5) yt?.cueVideoById({ videoId: id, startSeconds: Math.max(0, s) });
      else yt?.seekTo(Math.max(0, s), true);
    },
    time: () => yt?.getCurrentTime?.() || 0,
    duration: () => yt?.getDuration?.() || 0,
    paused: () => state() !== 1 && state() !== 3, // 1 playing, 3 buffering
    title: () => yt?.getVideoData?.().title || '',
    rate: (r) => yt && yt.getPlaybackRate() !== ytRate(r) && yt.setPlaybackRate(ytRate(r)),
    volume: (v) => yt?.setVolume(Math.round(v * 100)), // before ready: the caller sends it again then
    destroy: () => {
      out.onerror = null;
      yt?.destroy?.();
      el.remove();
    },
  });
}

// ---- native YouTube player (desktop app): a child webview laid over a placeholder (el). It knows nothing of
// the page, so el's rect goes to it every frame it changes; it hides wherever anything of the page (dialog, popover,
// scrim, toast, scrolled-out part) covers el, since a native view would sit on top of that.

// Media time from the last state the player reported: it runs on while playing (state 1).
export const ytClock = (st, now) => st.time + (st.state === 1 ? ((now - st.at) / 1000) * st.rate : 0);

// Points that must all hit el for the player to show: a 6x6 grid over the rect, 1 px inside its edges.
export function slotPoints(r, n = 5) {
  const pts = [];
  for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) pts.push([r.left + 1 + ((r.width - 2) * i) / n, r.top + 1 + ((r.height - 2) * j) / n]);
  return pts;
}

function shownRect(el) {
  if (!el.isConnected || document.hidden) return null;
  const r = el.getBoundingClientRect();
  if (r.width < 8 || r.height < 8) return null;
  return slotPoints(r).every(([x, y]) => document.elementFromPoint(x, y) === el) ? r : null;
}

let ytCount = 0;
function nativeYouTube(id) {
  const { core, webview } = window.__TAURI__;
  const label = `${webview.getCurrentWebview().label}-yt-${++ytCount}`;
  const el = document.createElement('div');
  el.className = 'yt-slot';
  const out = {};
  let st = { time: 0, state: -1, duration: 0, rate: 1, at: performance.now() };
  let alive = true;
  let opened = false;
  let placed = null;
  let sent = 0;
  let lastCmd = 0;
  let rate = null;
  let done = false; // ready or failed
  let failed = false;
  let resolve, reject;
  const ready = new Promise((a, b) => ((resolve = a), (reject = b)));
  const fail = (err) => {
    if (!alive || failed) return;
    failed = true;
    if (!done) reject(err);
    done = true;
    out.onerror?.(err);
  };
  // Every command answers the player's state. A poll sent before the last command answers a stale one: dropped.
  const call = (c) => {
    const n = ++sent;
    const at = performance.now();
    if (c.op !== 'poll') lastCmd = n;
    core.invoke('yt_cmd', { label, cmd: c }).then(
      (s) => {
        if (!alive || !s || n < lastCmd) return;
        // Right after seekTo YouTube still answers the old time: keep the target until the next poll.
        st = c.op === 'seek' ? { ...s, time: Math.max(0, c.t), at } : { ...s, at: performance.now() };
        if (s.clicked) core.invoke('yt_focus').catch(() => {});
        if (s.moved) out.onactivity?.();
        if (s.error != null) fail(ytError(s.error));
        else if (s.ready && !done) {
          done = true;
          resolve();
        }
      },
      () => {},
    );
  };
  const open = core.invoke('yt_open', { label, id });
  open.then(
    () => (opened = true),
    (e) => fail(new Error(t(String(e)))), // yt.rs answers with a dictionary key
  );
  const poll = setInterval(() => opened && call({ op: 'poll' }), 250);
  const late = setTimeout(() => done || fail(new Error(t('yt.timeout'))), 20000);
  const place = () => {
    if (!alive) return;
    requestAnimationFrame(place);
    if (!opened) return;
    const r = shownRect(el);
    const rect = r && [r.left, r.top, r.width, r.height];
    const key = String(rect && rect.map(Math.round));
    if (key === placed) return;
    placed = key;
    core.invoke('yt_place', { label, rect }).catch(() => {});
  };
  requestAnimationFrame(place);
  return Object.assign(out, {
    el,
    ready,
    play: () => call({ op: 'play' }),
    pause: () => {
      st = { ...st, time: out.time(), state: 2, at: performance.now() };
      call({ op: 'pause' });
    },
    seek: (t) => {
      st = { ...st, time: Math.max(0, t), at: performance.now() };
      call({ op: 'seek', t });
    },
    time: () => ytClock(st, performance.now()),
    duration: () => st.duration,
    paused: () => st.state !== 1 && st.state !== 3, // 1 playing, 3 buffering
    title: () => st.title || '',
    rate: (r) => {
      if (ytRate(r) === rate) return;
      rate = ytRate(r);
      call({ op: 'rate', r: rate });
    },
    volume: (v) => call({ op: 'volume', v }), // lost before the player page is up: the caller sends it again on ready
    destroy: () => {
      out.onerror = null;
      alive = false;
      clearInterval(poll);
      clearTimeout(late);
      open.then(() => core.invoke('yt_close', { label })).catch(() => {}); // after it exists
      el.remove();
    },
  });
}
