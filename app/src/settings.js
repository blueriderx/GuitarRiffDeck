// App settings kept across launches (localStorage 'gpview.settings', one JSON object).
// Pure helpers first (tested in scripts/settings.test.mjs); a stored value that is missing, damaged or out of range falls back to its default.

export const KEY = 'gpview.settings';

// null: no choice made yet (the app decides: zoom by screen size, panel by the score, width 300px).
export const DEFAULTS = {
  view: 0, // staveProfile: 0 score+tab, 3 tab, 2 score
  layout: 0, // layoutMode: 0 page, 1 one line
  zoom: null,
  speed: 100, // %
  volume: 100, // % score sound (alphaTab master volume)
  mediaVolume: 100, // % video/audio
  loop: false,
  metronome: false,
  countin: false,
  fret: false,
  panelOpen: null, // desktop sidebar
  tab: null, // 'media' | 'tracks'
  panelWidth: null, // px
  synth: false, // virtual instrument with media, for scores without a preset
  lang: 'system', // UI language: 'system' follows the OS
  theme: 'system', // 'system' | 'light' | 'dark' (data-theme on <html>)
  barsPerRow: -1, // alphaTab display.barsPerRow, -1 = auto
  scroll: 1, // alphaTab player.scrollMode: 1 Continuous, 2 OffScreen (page), 0 Off
  metronomeVolume: 100, // % while the 메트로놈 chip is on
  countInVolume: 100, // % while the 카운트인 chip is on
  soundFont: null, // file name in the app's soundfonts folder; null = bundled sonivox
  reopenTabs: false, // reopen lastTabs at launch
  lastTabs: null, // { tabs: [{ path } | { preset }], active }: the open tabs that can be reopened
  // 메트로놈 screen (src/metronome.js), apart from the score's own click above
  metroBpm: 120,
  metroBeats: 4, // per bar
  metroAccent: true, // first beat higher and louder
  metroSub: 0, // clicks per beat: 0 none, 2 eighths, 3 triplets, 4 sixteenths
  metroVol: 80, // %
  // 튜너 screen (src/tuner.js)
  tunerMode: 'chromatic', // or a key of TUNINGS
  tunerA4: 440, // Hz, 430..450
};

const CHOICES = {
  view: [0, 3, 2],
  layout: [0, 1],
  zoom: [0.6, 0.8, 1, 1.25, 1.5],
  tab: ['media', 'tracks'],
  lang: ['system', 'ko', 'en', 'es', 'ja', 'zh-Hans', 'zh-Hant', 'de', 'fr'],
  theme: ['system', 'light', 'dark'],
  barsPerRow: [-1, 2, 3, 4, 5],
  scroll: [1, 2, 0],
  metroSub: [0, 2, 3, 4],
  tunerMode: ['chromatic', 'guitar', 'dropD', 'halfDown', 'bass4', 'bass5', 'ukulele'], // TUNINGS' keys
};
export const MIN_PANEL = 240;

const valid = {
  speed: (v) => Number.isInteger(v) && v >= 25 && v <= 200 && v % 5 === 0,
  volume: (v) => Number.isInteger(v) && v >= 0 && v <= 100 && v % 5 === 0,
  mediaVolume: (v) => valid.volume(v),
  panelWidth: (v) => Number.isFinite(v) && v >= MIN_PANEL && v <= 4000,
  metronomeVolume: (v) => valid.volume(v),
  countInVolume: (v) => valid.volume(v),
  soundFont: (v) => isFontName(v),
  metroBpm: (v) => Number.isInteger(v) && v >= 20 && v <= 300,
  metroBeats: (v) => Number.isInteger(v) && v >= 1 && v <= 12,
  metroVol: (v) => valid.volume(v),
  tunerA4: (v) => Number.isInteger(v) && v >= 430 && v <= 450,
  lastTabs: (v) =>
    Array.isArray(v?.tabs) &&
    v.tabs.length <= 50 &&
    v.tabs.every((t) => typeof t?.path === 'string' || typeof t?.preset === 'string' || Number.isInteger(t?.preset)) &&
    Number.isInteger(v.active) &&
    v.active >= 0 &&
    v.active < v.tabs.length,
};

// Sound font file names (src-tauri/src/soundfonts.rs checks the same): no separators or leading dot, .sf2/.sf3.
export const isFontName = (v) => typeof v === 'string' && /^(?!\.)[^/\\:*?"<>|\x00-\x1f]{1,76}\.sf[23]$/i.test(v);
// A picked file's name made acceptable, or null when it is no .sf2/.sf3.
export function fontName(name) {
  const m = /^(.*)\.(sf[23])$/i.exec(name);
  if (!m) return null;
  const base = m[1].replace(/[/\\:*?"<>|\x00-\x1f]/g, '_').replace(/^\.+/, '').slice(0, 76) || 'soundfont';
  return `${base}.${m[2].toLowerCase()}`;
}

export function readSettings(text) {
  let raw = null;
  try {
    raw = JSON.parse(text);
  } catch {}
  const out = { ...DEFAULTS };
  if (!raw || typeof raw !== 'object') return out;
  for (const k of Object.keys(DEFAULTS)) {
    const v = raw[k];
    const ok = CHOICES[k] ? CHOICES[k].includes(v) : valid[k] ? valid[k](v) : typeof v === 'boolean';
    if (ok) out[k] = v;
  }
  return out;
}

// Sidebar width: at least MIN_PANEL, at most 60% of the window (the score keeps the rest).
export const clampWidth = (w, winW) => Math.round(Math.max(MIN_PANEL, Math.min(w, winW * 0.6)));

// ---- storage (may be unavailable: private window, blocked site data)
export function loadSettings() {
  try {
    return readSettings(localStorage.getItem(KEY));
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveSettings(s) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {}
}
