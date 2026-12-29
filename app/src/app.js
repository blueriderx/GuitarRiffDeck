import './style.css';
import { guessEncoding, isGp3To5, toBytes } from './encoding.js';
import { ago, clearRecent, fromB64, listPresets, listRecent, MAX_BYTES, presetFromJson, presetToJson, removePreset, removeRecent, savePreset, saveRecent, toB64 } from './recent.js';
import * as M from './media.js';
import { clampWidth, fontName, loadSettings, saveSettings } from './settings.js';
import { version as pkgVersion } from '../package.json';
import { findTab, neighbour } from './tabs.js';
import { applyI18n, getLang, setLang, t } from './i18n.js';
import { createMetroUI } from './metro-ui.js';
import { createTunerUI } from './tuner-ui.js';
import { muteButton, showPct } from './controls.js';

const at = window.alphaTab;
const $ = (id) => document.getElementById(id);
const runtime = new URL('./alphatab/', document.baseURI).href;
const mq = matchMedia('(max-width: 760px)');

const viewport = $('viewport');
// Settings the user changed last time (src/settings.js); every control below starts from them.
const prefs = loadSettings();
const savePrefs = (patch) => saveSettings(Object.assign(prefs, patch));
// 언어 first, before anything renders; relabel() redoes the texts when it changes.
setLang(prefs.lang);
applyI18n(document);
document.title = t('app');
// 테마: data-theme on <html> (index.html sets it before the first paint); 'system' follows the OS as it changes.
const darkMq = matchMedia('(prefers-color-scheme: dark)');
const applyTheme = () => (document.documentElement.dataset.theme = prefs.theme === 'system' ? (darkMq.matches ? 'dark' : 'light') : prefs.theme);
darkMq.addEventListener('change', applyTheme);
applyTheme();
const SONIVOX = runtime + 'soundfont/sonivox.sf2';
const api = new at.AlphaTabApi($('score'), {
  core: { fontDirectory: runtime + 'font/' },
  display: { scale: prefs.zoom ?? (mq.matches ? 0.8 : 1), layoutMode: prefs.layout, staveProfile: prefs.view, barsPerRow: prefs.barsPerRow },
  player: {
    playerMode: at.PlayerMode.EnabledSynthesizer,
    soundFont: prefs.soundFont && window.__TAURI__ ? null : SONIVOX, // a saved one loads from the app's folder (startFont)
    scrollMode: prefs.scroll,
    scrollElement: viewport,
    enableCursor: true,
    enableUserInteraction: true,
  },
});
$('zoom').value = String(api.settings.display.scale);
$('view').value = String(prefs.view);
$('layout').value = String(prefs.layout);

let fileName = '';
let opening = null; // file being loaded; goes into the recent list only once it loads
let loaded = null; // { name, size, bytes, path? } of the score on screen (kept for presets)
let pendingPreset = null; // preset whose score is loading
let shown = [0]; // indexes of rendered tracks
// Open scores as tabs over the one alphaTab api: the active tab's state lives in the globals here, a left tab's in its
// record (leaveDoc). { loaded, label, presetId, sources, ..., shown, tracks, scroll, tick, side }
const docs = [];
let active = null; // null while a score loads (or on the start screen)
let left = null; // tab left for a load: back to it if the load fails
let restoring = null; // tab whose score is loading back
let restorePos = null; // tab whose scroll/position comes back once rendered
let connectTo = null; // media-only tab whose 악보 연결 picker is open: the score picked loads into it
let synthReady = false; // alphaTab's player is ready (play/stop usable with a score)
// The active tab has no score (a media-only preset, or its score file is gone): doc.loaded null.
function noScore() {
  return !!active && !active.loaded;
}
// The score on screen (api.score still holds the last one while a media-only tab shows).
function score() {
  return active?.loaded ? api.score : null;
}
let fretTrack = -1;
let seeking = false;
// media sources (see "---- media" below); declared up here because alphaTab calls handlers on subscribe
const NO_SYNC = { start: 0, end: null };
const tauri = window.__TAURI__;
const desktopApp = !!tauri?.dialog; // the dialog plugin is registered on desktop only (lib.rs)
const macApp = desktopApp && /Mac/.test(navigator.platform || navigator.userAgent);
const androidApp = !!tauri && /Android/i.test(navigator.userAgent);
// The native menu (lib.rs) and the pop-out window follow the page's language.
const shellLang = () => desktopApp && (tauri.core.invoke('set_lang', { lang: getLang() }).catch(() => {}), tauri.event.emit('lang', getLang()));
shellLang();
let sources = {}; // slot -> { slot, kind: 'file'|'url'|'youtube', url?, id?, path?, blob?, name, sync }
let selected = ''; // slot that plays, '' = virtual instrument
let synthOn = false;
let linked = true; // 싱크: media and score play together (per preset)
let presetId = null;
let presetOpenedAt = 0;
let player = null;
let draft = null; // slot -> source while the media edit form is open
let videoWin = null; // desktop pop-out video window, while open
let mTitle = '';
let mGenre = '';
let mKey = '';
let mTempo = null; // BPM 20..400, or null
let fontLoading = null; // { name, size } of a sound font alphaTab is reading (a failure arrives as api.error)
let settle = null; // reopenTabs: called once the score being opened has loaded or failed
let reopening = false;
const follow = { playing: false, countIn: false, song: 0, len: 0, at: 0, checked: 0, mediaSeek: 0, guard: 0 }; // mediaSeek: seeks of ours still to be reported // song/len: score ms at speed 1
// guard: performance.now() until which drift checks wait, a seek still landing (the media may answer its old spot)

function toast(text) {
  const t = $('toast');
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (t.hidden = true), 4000);
}

const fmt = (ms) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

// ---- opening files
// path: where the app read it (desktop path, Android content:// URI), so a preset can point at it instead of copying it.
// A file already open in a tab (a preset: in its own tab) only switches to it; anything else opens a new tab.
async function openFile(file, path) {
  if (!file) return;
  const into = connectTo && connectTo === active && noScore() ? active : null; // 악보 연결: this tab gets the score
  connectTo = null;
  if (active) active.presetId = presetId; // the active tab's preset lives in the globals
  const open = !into && findTab(docs, { name: file.name, size: file.size, path }, pendingPreset?.id);
  if (open) {
    pendingPreset = null;
    return switchTo(open);
  }
  $('busy').hidden = false;
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    leaveDoc();
    opening = { name: file.name, size: file.size, bytes, ...(path && { path }) };
    // comes back as itself (scoreLoaded: restoring), media and all, at the top of its new score
    if (into) restoring = Object.assign(into, { connect: true, shown: [0], tracks: [], scroll: { top: 0, left: 0 }, tick: 0 });
    loadScore(opening, [0]);
    return true; // reopenTabs waits for it
  } catch (e) {
    opening = pendingPreset = null;
    $('busy').hidden = true;
    toast(t('err.read', { e: e.message }));
    if (into && !active) showBlank(into); // left already: back to it
  }
}

// src: { name, bytes } (`opening` or a tab's `loaded`); tracks: indexes to render.
function loadScore(src, tracks) {
  setNoScore(false); // alphaTab waits for a visible score area
  fileName = src.name.replace(/\.[^.]+$/, '');
  api.settings.importer.gp3To5encoding = gp3To5Encoding(src.bytes);
  api.load(src.bytes, tracks);
}

// GP3-5 text has no encoding marker: parse silently as lossless windows-1252, guess from the strings, then load for real.
function gp3To5Encoding(bytes) {
  api.settings.importer.gp3To5encoding = 'windows-1252';
  if (!isGp3To5(bytes)) return 'windows-1252';
  try {
    const s = at.importer.ScoreLoader.loadScoreFromBytes(bytes, api.settings);
    const text = [s.title, s.subTitle, s.artist, s.album, s.words, s.music, s.copyright, s.tab, s.instructions, s.notices, ...s.tracks.map((t) => t.name)];
    return guessEncoding(toBytes(text.map((x) => x || '')));
  } catch {
    return 'windows-1252'; // api.load below reports the error
  }
}

// Hooks for the native shells (desktop menu "File > Open", OS "Open with").
window.gpOpen = (name, bytes /* Uint8Array */, path) => openFile(new File([bytes], name), path);
// The apps open through their own pickers (lib.rs), which know the file's path; a browser has only the file input.
window.gpOpenDialog = () => (desktopApp ? tauri.core.invoke('open_score') : androidApp ? pickScore() : $('file').click());
$('open').addEventListener('click', window.gpOpenDialog);
$('open-big').addEventListener('click', window.gpOpenDialog);

// Android sends file bytes as base64, desktop as a number array.
const fileBytes = (f) => (typeof f.bytes === 'string' ? fromB64(f.bytes) : new Uint8Array(f.bytes));
async function pickScore() {
  try {
    const f = await tauri.core.invoke('pick_score');
    if (f?.path) openFile(new File([fileBytes(f)], f.name), f.path);
  } catch (e) {
    toast(t('err.open', { e }));
  }
}

$('file').addEventListener('change', (e) => {
  openFile(e.target.files[0]);
  e.target.value = '';
});

let dragDepth = 0;
document.addEventListener('dragenter', (e) => {
  e.preventDefault();
  dragDepth++;
  document.body.classList.add('dragging');
});
document.addEventListener('dragleave', () => {
  if (--dragDepth <= 0) document.body.classList.remove('dragging');
});
document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  document.body.classList.remove('dragging');
  openFile(e.dataTransfer.files[0]);
});
// Installed desktop app: "Open with ScoreDeck" from the file manager.
if ('launchQueue' in window) {
  window.launchQueue.setConsumer(async (params) => {
    if (params.files?.length) openFile(await params.files[0].getFile());
  });
}

// ---- recent files and presets (start screen only: #drop hides once a score loads)
const FILE_ICON = '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5M9.5 17.5V12l5-1v5.5" /><circle cx="8.5" cy="17.5" r="1" /><circle cx="13.5" cy="16.5" r="1" /></svg>';
const PRESET_ICON = '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2" /><path class="f" d="M10 9.2v5.6l4.6-2.8z" /></svg>';
const X_ICON = '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7 7 17" /></svg>';

// iPhone/iPad: scores put in the app's folder from a computer (lib.rs shared_scores), listed under the recent ones.
async function showShared() {
  if (!tauri || desktopApp || androidApp) return;
  const names = await tauri.core.invoke('shared_scores').catch(() => []);
  $('shared-list').replaceChildren(
    ...names.map((name) => {
      const li = document.createElement('li');
      const open = document.createElement('button');
      open.type = 'button';
      open.className = 'recent-open';
      open.innerHTML = FILE_ICON + '<span class="recent-text"><strong></strong></span>';
      open.querySelector('strong').textContent = name;
      open.addEventListener('click', async () => {
        try {
          openFile(new File([fileBytes(await tauri.core.invoke('shared_score', { name }))], name));
        } catch (e) {
          toast(t('err.open', { e }));
        }
      });
      li.append(open);
      return li;
    })
  );
  $('shared').hidden = !names.length;
}
showShared();
document.addEventListener('visibilitychange', () => document.hidden || showShared()); // files copied while the app was in the background

async function showRecent() {
  const [files, presets] = await Promise.all([listRecent().catch(() => []), listPresets().catch(() => [])]); // no IndexedDB: no list
  const items = [...files, ...presets.map((p) => ({ ...p, preset: true }))].sort((a, b) => b.openedAt - a.openedAt).slice(0, 10);
  $('recent-list').replaceChildren(...items.map((item) => recentRow(item, showRecent)));
  $('recent').hidden = !items.length;
}

async function showPresets() {
  const list = await listPresets().catch(() => []);
  $('preset-list').replaceChildren(...list.map((p) => recentRow({ ...p, preset: true }, showPresets)));
  $('presets-empty').hidden = !!list.length;
}

// One row of the recent list or the preset list; refresh() redraws the list it sits in.
function recentRow(item, refresh) {
  const name = item.preset ? item.title || (item.score ? M.stripExt(item.score.name) : t('untitled')) : item.title || item.name;
  const li = document.createElement('li');
  const open = document.createElement('button');
  open.type = 'button';
  open.className = 'recent-open';
  open.innerHTML = (item.preset ? PRESET_ICON : FILE_ICON) + '<span class="recent-text"><strong></strong><small></small></span>';
  open.querySelector('strong').textContent = name;
  const small = open.querySelector('small');
  if (item.preset) {
    small.textContent = [item.genre, item.key, tempoText(item.tempo), item.score?.name ?? t('noScore'), ago(item.openedAt)].filter(Boolean).join(' · ');
    const badge = document.createElement('b');
    badge.className = 'badge';
    badge.textContent = t('preset');
    small.prepend(badge);
  } else small.textContent = item.title ? `${item.name} · ${ago(item.openedAt)}` : ago(item.openedAt);
  open.addEventListener('click', () => {
    if ($('presets').open) $('presets').close();
    if (item.preset) openPreset(item);
    else openFile(new File([item.bytes], item.name), item.path);
  });
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'recent-remove';
  remove.innerHTML = X_ICON;
  remove.title = t(item.preset ? 'preset.remove' : 'recent.remove');
  remove.setAttribute('aria-label', t(item.preset ? 'preset.removeLabel' : 'recent.removeLabel', { name }));
  remove.addEventListener('click', async (e) => {
    e.stopPropagation();
    if (item.preset && !(await confirmDelete(t('preset.confirmRemove', { name })))) return remove.focus();
    const list = li.parentElement;
    const i = [...list.children].indexOf(li);
    await (item.preset ? removePreset(item.id) : removeRecent(item.key)).catch(() => {});
    await refresh();
    if (refresh !== showRecent) showRecent(); // the start screen list shows presets too
    // keep keyboard focus in the list instead of dropping it to <body>
    const rest = list.querySelectorAll('.recent-remove');
    (rest[Math.min(i, rest.length - 1)] || (list.closest('dialog')?.querySelector('[data-dismiss]') ?? $('open-big'))).focus();
  });
  li.append(open, remove);
  return li;
}
showRecent();

// A preset with a score path reads the file there (it may have changed or gone); older ones carry the bytes.
// No score, or its file gone: a media-only tab (the lost score stays in the preset until 다시 연결).
async function openPreset(p) {
  if (!p.score) return openBlank(p);
  const path = p.score.path;
  if (!path) {
    pendingPreset = p;
    return openFile(new File([p.score.bytes], p.score.name));
  }
  const f = await readScore(path);
  if (!f) return openBlank(p, true);
  pendingPreset = p;
  return openFile(...f);
}

// A new media-only tab: preset p (null: a new preset, the media form open), its score lost or never there.
function openBlank(p, lost) {
  if (active) active.presetId = presetId; // the active tab's preset lives in the globals
  const open = p && docs.find((d) => !d.loaded && String(d.presetId) === String(p.id));
  if (open) return switchTo(open);
  leaveDoc();
  showBlank({ loaded: null, lost: lost ? p.score : null }, p);
  return true; // reopenTabs waits for it (settled already)
}

// Shows a media-only tab: a new one for preset p, or one coming back (its state kept by leaveDoc). No alphaTab load:
// the score area folds to one line, the media panel takes the rest and the player bar drives the media.
function showBlank(doc, p = null) {
  restoring = left = null;
  loaded = null;
  shown = [0];
  $('track-list').replaceChildren(); // the last score's tracks (leaveDoc would keep them for this tab)
  const fresh = !docs.includes(doc);
  if (fresh) docs.push(doc);
  delete doc.connect;
  active = doc;
  setNoScore(true);
  $('no-score-text').dataset.i18n = doc.lost ? 'noScore.lost' : 'noScore';
  $('score-connect').dataset.i18n = doc.lost ? 'noScore.reconnect' : 'noScore.connect';
  applyI18n($('no-score'));
  $('artist').textContent = '';
  applyMedia(fresh ? p : null, fresh ? null : doc);
  blankTitle();
  selectTab($('tab-media'));
  settle?.();
}
// A media-only tab is named by its preset title.
function blankTitle() {
  $('title').textContent = mTitle || (active.lost ? M.stripExt(active.lost.name) : t('untitled'));
  $('m-title').placeholder = $('title').textContent;
  $('m-name').textContent = $('title').textContent;
  active.label = $('title').textContent;
  document.title = t('docTitle', { title: $('title').textContent });
  renderDocs();
}
// Score-only parts hide (CSS body.no-score); the screens around the score show as with one.
function setNoScore(on) {
  const was = document.body.classList.contains('no-score');
  document.body.classList.toggle('no-score', on);
  $('no-score').hidden = !on;
  if (on) {
    for (const id of ['drop', 'brand-name']) $(id).hidden = true;
    for (const id of ['open', 'presets-toggle', 'song', 'player']) $(id).hidden = false;
    setPanel('tracks', true);
  } else if (was) {
    $('play').disabled = $('stop').disabled = !synthReady;
    $('play').classList.remove('playing'); // the media's state: the score's comes with its reports
    if (mq.matches) setPanel('tracks', false); // phone: the sheet would cover the score
  }
}
$('score-connect').addEventListener('click', () => {
  connectTo = active;
  window.gpOpenDialog();
});
// A score by its path (desktop) or content:// URI (Android): [File, path], or null (told) when it cannot be read.
async function readScore(path) {
  try {
    const f = await tauri.core.invoke('read_score', { path });
    return [new File([fileBytes(f)], f.name), f.path];
  } catch {
    toast(path.startsWith('content:') ? t('err.scoreMissing') : t('err.scoreMissingAt', { path }));
    return null;
  }
}
const openPresets = async () => {
  await showPresets();
  $('presets').showModal();
};
$('presets-open').addEventListener('click', openPresets);
$('presets-toggle').addEventListener('click', openPresets); // score view: the start screen's big button is gone

// Desktop: preset files from elsewhere join the list under new ids, so nothing here is overwritten.
$('presets-import').hidden = !desktopApp;
$('presets-new').addEventListener('click', () => {
  $('presets').close();
  openBlank(null);
});
$('presets-import').addEventListener('click', async () => {
  let files;
  try {
    files = await tauri.core.invoke('preset_import');
  } catch (e) {
    return toast(t('err.presetImport', { e }));
  }
  const bad = [];
  for (const [name, json] of files) {
    const p = presetFromJson(json);
    if (!p) bad.push(name);
    else {
      delete p.id;
      await savePreset({ ...p, openedAt: Date.now() }).catch(() => bad.push(name)); // newest: shows at the top
    }
  }
  if (bad.length) toast(t('presets.skipped', { names: bad.join(', ') }));
  await showPresets();
  showRecent();
});

// Own confirm dialog: window.confirm is async (Tauri dialog plugin) or missing in some webviews.
function confirmDelete(text) {
  const d = $('confirm');
  $('confirm-text').textContent = text;
  d.returnValue = '';
  d.showModal();
  return new Promise((resolve) => d.addEventListener('close', () => resolve(d.returnValue === 'ok'), { once: true }));
}
for (const b of document.querySelectorAll('[data-dismiss]')) b.addEventListener('click', () => b.closest('dialog').close());

api.error.on((e) => {
  if (fontLoading && !opening && !restoring) return fontFailed(); // a sound font alphaTab could not read, no score loading
  opening = pendingPreset = restoring = null;
  $('busy').hidden = true;
  toast(t('err.load', { e: e?.message || e }));
  const back = left; // the tab left for this load comes back (cleared first: no retry loop)
  left = null;
  if (!active && docs.includes(back)) switchTo(back); // reopenTabs goes on once it is back
  else settle?.();
});
api.renderStarted.on(() => ($('busy').hidden = false));
api.renderFinished.on(() => ($('busy').hidden = true));
// After alphaTab's own scroll to the cursor (postRenderFinished): a tab coming back gets its place back, once.
api.postRenderFinished.on(() => {
  const doc = restorePos;
  if (!doc) return;
  restorePos = null;
  viewport.scrollTo({ top: doc.scroll.top, left: doc.scroll.left, behavior: 'instant' });
  api.tickPosition = doc.tick;
});

// ---- score and tracks
api.scoreLoaded.on((score) => {
  const doc = restoring; // a tab coming back, else a new one
  restoring = left = null;
  setNoScore(false);
  shown = doc ? doc.shown : [0];
  $('drop').hidden = true;
  $('open').hidden = $('presets-toggle').hidden = false; // start screen has its own big open/preset buttons
  $('song').hidden = false;
  $('player').hidden = false;
  $('tracks-toggle').hidden = false;
  $('print').hidden = !!tauri && !desktopApp; // Android/iOS apps: the WebView has no printing (wry print and window.print() do nothing there)
  $('brand-name').hidden = true;
  $('title').textContent = score.title || fileName || t('untitled');
  $('artist').textContent = score.artist || '';
  document.title = t('docTitle', { title: $('title').textContent });
  if (opening && !pendingPreset) saveRecent({ ...opening, title: [score.title, score.artist].filter(Boolean).join(' — ') }).catch(() => {});
  loaded = doc?.loaded ?? opening ?? loaded;
  opening = null;
  active = doc ?? { loaded };
  active.loaded = loaded; // a media-only tab that got its score (악보 연결)
  active.label = $('title').textContent;
  if (!doc) docs.push(active);
  renderDocs();
  buildTrackList(score);
  if (doc) restoreTracks(doc.tracks);
  buildFretTrackSelect(score);
  const preset = pendingPreset;
  pendingPreset = null;
  applyMedia(preset, doc);
  if (doc?.connect) {
    delete doc.connect;
    delete doc.lost;
    savePresetSoon(); // a normal preset now, with its score
  }
  if (doc) {
    restorePos = doc;
    selectTab($('tab-' + doc.side)); // the sidebar stays as it is
    return settle?.();
  }
  // A preset always opens on its media tab with the sidebar shown.
  selectTab($(preset ? 'tab-media' : prefs.tab ? 'tab-' + prefs.tab : 'tab-tracks'));
  // Desktop: preset → open; otherwise as the user left it, else when there is a choice to make; phone: on demand.
  setPanel('tracks', !mq.matches && (!!preset || (prefs.panelOpen ?? score.tracks.length > 1)));
  settle?.();
});

function buildTrackList(score) {
  const list = $('track-list');
  list.replaceChildren();
  for (const track of score.tracks) {
    const li = document.createElement('li');
    const label = document.createElement('label');
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = shown.includes(track.index);
    box.addEventListener('change', () => {
      shown = score.tracks.filter((t) => list.children[t.index].querySelector('input').checked).map((t) => t.index);
      if (!shown.length) {
        box.checked = true;
        shown = [track.index];
      }
      api.renderTracks(shown.map((i) => score.tracks[i]));
    });
    label.append(box, document.createElement('span'));
    li.append(label, toggle('M', 'mute', (on) => api.changeTrackMute([track], on)), toggle('S', 'solo', (on) => api.changeTrackSolo([track], on)), trackVolume(track));
    labelTrack(li, track);
    list.append(li);
  }
  api.changeTrackVolume(score.tracks, 1); // the synth keeps channel volumes across scores: a new score starts at 100 %
  api.changeTrackMute(score.tracks, false); // ...and mute/solo: the buttons start off
  api.changeTrackSolo(score.tracks, false);
}

const trackName = (track) => track.name || t('track.n', { n: track.index + 1 });
// A track row's texts (again when the language changes).
function labelTrack(li, track) {
  const name = trackName(track);
  li.querySelector('label span').textContent = name;
  for (const cls of ['mute', 'solo']) {
    const b = li.querySelector('.' + cls);
    b.title = t('track.' + cls);
    b.setAttribute('aria-label', b.title);
  }
  li.querySelector('.t-vol input').setAttribute('aria-label', t('track.volume', { name }));
}

// Track volume for this session only (presets keep no track state): 100 % = the track's own mix, under the master volume.
function trackVolume(track) {
  const wrap = document.createElement('span');
  wrap.className = 't-vol';
  const r = document.createElement('input');
  r.type = 'range';
  r.min = '0';
  r.max = '100';
  r.step = '5';
  r.value = '100';
  const out = document.createElement('output');
  showPct(r, out);
  r.addEventListener('input', () => {
    showPct(r, out);
    api.changeTrackVolume([track], Number(r.value) / 100);
  });
  wrap.append(r, out);
  return wrap;
}

function toggle(text, cls, onChange) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'mini ' + cls;
  b.textContent = text;
  b.setAttribute('aria-pressed', 'false');
  b.addEventListener('click', () => {
    const on = b.getAttribute('aria-pressed') !== 'true';
    b.setAttribute('aria-pressed', String(on));
    onChange(on);
  });
  return b;
}

// ---- tabs: one per open score. Switching saves the tab's state, loads the other score and restores its own.
function leaveDoc() {
  if (!active) return;
  api.pause(); // only the active tab plays; its media player goes in applyMedia of the next one
  player?.pause(); // a media-only tab's media plays on its own
  if (saveTimer) persistPreset(); // a pending autosave belongs to this tab
  if (draft) revokeBlobs(draft, sources); // shortcut: an open media edit form is dropped like 취소
  draft = null;
  const pressed = (li, cls) => li.querySelector(cls).getAttribute('aria-pressed') === 'true';
  Object.assign(active, {
    presetId, presetOpenedAt, sources, selected, synthOn, linked, mTitle, mGenre, mKey, mTempo, shown,
    tracks: [...$('track-list').children].map((li) => ({ mute: pressed(li, '.mute'), solo: pressed(li, '.solo'), vol: li.querySelector('.t-vol input').value })),
    scroll: { top: viewport.scrollTop, left: viewport.scrollLeft },
    tick: api.tickPosition,
    side: tabs.find((t) => t.getAttribute('aria-selected') === 'true').id.slice(4),
  });
  sources = {}; // the tab keeps them (blob URLs too): applyMedia must not revoke them
  left = active;
  active = null;
}

function switchTo(doc) {
  if (doc === active) return;
  leaveDoc();
  if (!doc.loaded) return showBlank(doc);
  restoring = doc;
  loadScore(doc.loaded, doc.shown);
}

function closeDoc(doc) {
  const next = doc === active && neighbour(docs, doc);
  docs.splice(docs.indexOf(doc), 1);
  if (next) switchTo(next);
  else if (doc === active) {
    leaveDoc();
    showStart();
  }
  revokeBlobs(doc.sources ?? {}, {});
  renderDocs();
}

// The last tab closed: back to the start screen as at launch.
function showStart() {
  loaded = null;
  setNoScore(false);
  loadPlayer(); // sources are gone (leaveDoc): drops the media player and the pop-out window
  for (const id of ['song', 'player', 'tracks-toggle', 'print', 'open', 'presets-toggle']) $(id).hidden = true;
  $('drop').hidden = $('brand-name').hidden = false;
  document.title = t('app');
  setPanel('tracks', false);
  showRecent();
}

// Mute/solo/volume as the tab left them (buildTrackList starts them off and at 100 %).
function restoreTracks(list) {
  list.forEach((t, i) => {
    const li = $('track-list').children[i];
    if (t.mute) li.querySelector('.mute').click();
    if (t.solo) li.querySelector('.solo').click();
    const r = li.querySelector('.t-vol input');
    r.value = t.vol;
    r.dispatchEvent(new Event('input'));
  });
}

function renderDocs() {
  const bar = $('doc-tabs');
  const focused = bar.contains(document.activeElement); // keyboard focus stays in the bar across the redraw
  $('doc-bar').hidden = !docs.length;
  bar.replaceChildren(
    ...docs.map((doc) => {
      const wrap = document.createElement('div');
      wrap.className = 'doc-tab' + (doc === active ? ' on' : '');
      wrap.setAttribute('role', 'none');
      const tab = document.createElement('button');
      tab.type = 'button';
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-selected', String(doc === active));
      tab.textContent = tab.title = doc.label;
      tab.addEventListener('click', () => switchTo(doc));
      const close = document.createElement('button');
      close.type = 'button';
      close.className = 'tool';
      close.innerHTML = X_ICON;
      close.title = t('close');
      close.setAttribute('aria-label', t('tab.close', { name: doc.label }));
      close.addEventListener('click', () => closeDoc(doc));
      wrap.addEventListener('mousedown', (e) => e.button === 1 && e.preventDefault()); // no autoscroll (Windows)
      wrap.addEventListener('auxclick', (e) => e.button === 1 && closeDoc(doc));
      wrap.append(tab, close);
      return wrap;
    }),
  );
  const on = bar.querySelector('.on [role=tab]');
  on?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  if (focused) (on ?? $('open-big')).focus();
  saveTabs();
}
$('doc-new').addEventListener('click', () => window.gpOpenDialog());

// ---- panels: tracks = sidebar (desktop) or bottom sheet (phone, with a scrim so a tap outside closes it).
function setPanel(id, open) {
  $(id).hidden = !open;
  $(id + '-toggle').setAttribute('aria-expanded', String(open));
  $('scrim').hidden = !mq.matches || $('tracks').hidden;
}
function closeFloating() {
  if (mq.matches && !noScore()) setPanel('tracks', false); // media-only: the panel is the screen
}
// The desktop sidebar stays as the user leaves it (open or closed) across launches.
const keepPanel = (id) => id === 'tracks' && !mq.matches && savePrefs({ panelOpen: !$(id).hidden });
$('tracks-toggle').addEventListener('click', () => {
  setPanel('tracks', $('tracks').hidden);
  keepPanel('tracks');
});
for (const b of document.querySelectorAll('[data-close]'))
  b.addEventListener('click', () => {
    setPanel(b.dataset.close, false);
    keepPanel(b.dataset.close);
  });

// Sidebar width: drag its edge (double-click: back to the default). Desktop layout only (CSS hides the handle on phones).
const setPanelWidth = (w) => document.documentElement.style.setProperty('--panel-w', w ? clampWidth(w, innerWidth) + 'px' : '');
setPanelWidth(prefs.panelWidth);
$('resizer').addEventListener('pointerdown', (e) => {
  const r = $('resizer');
  const left = $('tracks').getBoundingClientRect().left;
  const move = (ev) => setPanelWidth(ev.clientX - left);
  const end = () => {
    r.classList.remove('drag');
    r.removeEventListener('pointermove', move);
    r.removeEventListener('pointerup', end);
    r.removeEventListener('pointercancel', end);
    savePrefs({ panelWidth: $('tracks').offsetWidth });
  };
  e.preventDefault();
  r.setPointerCapture(e.pointerId); // the moves keep coming here even over the score
  r.classList.add('drag');
  r.addEventListener('pointermove', move);
  r.addEventListener('pointerup', end);
  r.addEventListener('pointercancel', end);
});
$('resizer').addEventListener('dblclick', () => {
  setPanelWidth(null);
  savePrefs({ panelWidth: null });
});
$('scrim').addEventListener('click', closeFloating);
mq.addEventListener('change', closeFloating);

// ---- player
api.playerReady.on(() => {
  api.playbackSpeed = prefs.speed / 100;
  synthReady = true;
  if (!noScore()) $('play').disabled = $('stop').disabled = false;
  // Right after this event alphaTab sets the tracks' channel volumes to their own mix: the sliders apply on top again.
  setTimeout(() => {
    for (const r of $('track-list').querySelectorAll('.t-vol input')) if (r.value !== '100') r.dispatchEvent(new Event('input'));
  });
});
api.playerStateChanged.on((e) => {
  const playing = e.state === 1;
  follow.playing = playing;
  follow.mediaSeek = 0; // a lost report must not swallow a later real seek
  if (noScore()) return; // the score of a tab left behind: the bar shows the media now
  $('play').classList.toggle('playing', playing);
  $('play').setAttribute('aria-label', t(playing ? 'pause' : 'play'));
  follow.countIn = playing && api.countInVolume > 0; // media waits for the count-in bar (none at 0 %)
  follow.at = performance.now();
  syncMedia(true);
});
api.playerPositionChanged.on((e) => {
  if (noScore()) return; // the score of a tab left behind (a speed change reports as a seek)
  $('time').textContent = fmt(e.currentTime);
  $('total').textContent = fmt(e.endTime);
  const pos = $('position');
  pos.max = String(e.endTime);
  if (!seeking) pos.value = String(e.currentTime);
  // e.currentTime/endTime are wall-clock ms at the current speed; keep score time at speed 1.
  const now = performance.now();
  const song = e.currentTime * api.playbackSpeed;
  const ours = e.isSeek && follow.mediaSeek > 0; // the score following the media (syncMedia): no need to move the media
  if (ours) follow.mediaSeek--;
  else if (e.isSeek) guardSeek(USER_SEEK_MS); // score click, position slider, sync check
  const jumped = (e.isSeek && !ours) || Math.abs(song - songMs()) > 500; // seek, loop restart, stop
  if (follow.countIn && song !== follow.song) follow.countIn = false;
  Object.assign(follow, { song, len: e.endTime * api.playbackSpeed, at: now });
  if (jumped || now - follow.checked > 250) {
    follow.checked = now;
    syncMedia(jumped);
  }
});

// Media-only tab: the bar plays the media itself.
function playPause() {
  if (!noScore()) return api.playPause();
  if (!player) return;
  if (player.paused()) player.play();
  else player.pause();
  tickMedia();
}
$('play').addEventListener('click', playPause);
$('stop').addEventListener('click', () => {
  if (noScore()) {
    player?.pause();
    player?.seek(0);
    return tickMedia();
  }
  api.stop();
  drawNotes([]);
  Object.assign(follow, { song: 0, at: performance.now() });
  syncMedia(true);
});
$('position').addEventListener('input', () => (seeking = true));
$('position').addEventListener('change', (e) => {
  if (noScore()) player?.seek(Number(e.target.value) / 1000);
  else api.timePosition = Number(e.target.value);
  seeking = false;
});
$('speed').addEventListener('input', (e) => {
  setScoreSpeed(scoreSpeed(), true); // syncMedia below lines up the media
  syncMedia(true); // a player bar action: also ends the pop-out window's solo mode
  $('speed-out').textContent = e.target.value + '%';
  savePrefs({ speed: Number(e.target.value) });
});
$('speed').value = String(prefs.speed);
$('speed-out').textContent = prefs.speed + '%';
api.playbackSpeed = prefs.speed / 100;

// Volumes kept in the settings: the score's sound (updateSynth: muted with media unless 악보 소리) and the media's.
const mediaVol = () => prefs.mediaVolume / 100;
for (const [id, key, apply] of [
  ['vol', 'volume', updateSynth],
  ['m-vol', 'mediaVolume', () => (player?.volume(mediaVol()), preview?.volume(mediaVol()))],
]) {
  const s = $(id);
  s.value = String(prefs[key]);
  showPct(s, $(id + '-out'));
  s.addEventListener('input', () => {
    showPct(s, $(id + '-out'));
    savePrefs({ [key]: Number(s.value) });
    apply();
  });
}
// The speaker icon toggles mute: 0 and back to the level before (the metronome screen binds its own).
for (const btn of document.querySelectorAll('.vol-mute')) muteButton(btn);
api.masterVolume = prefs.volume / 100;

// key: the setting it is kept under (starts from it and saves it)
function chip(id, onChange, key) {
  const set = (on) => {
    $(id).setAttribute('aria-pressed', String(on));
    onChange(on);
  };
  if (key) set(prefs[key]);
  $(id).addEventListener('click', () => {
    const on = $(id).getAttribute('aria-pressed') !== 'true';
    set(on);
    if (key) savePrefs({ [key]: on });
  });
}
chip('loop', (on) => (api.isLooping = on), 'loop');
// The chips switch them; 설정 > 재생 sets how loud.
const CLICK_GAIN = 3; // alphaTab's click is quiet next to the instruments; its mix volume has no upper bound
const metronomeOn = (on) => (api.metronomeVolume = on ? (prefs.metronomeVolume / 100) * CLICK_GAIN : 0);
const countInOn = (on) => (api.countInVolume = on ? (prefs.countInVolume / 100) * CLICK_GAIN : 0);
chip('metronome', metronomeOn, 'metronome');
chip('countin', countInOn, 'countin');
chip('fret-toggle', (on) => ($('fretboard').hidden = !on || !loaded || $('fret-toggle').hidden), 'fret'); // no score yet: stays hidden
chip('synth', (on) => {
  synthOn = on;
  updateSynth();
  savePresetSoon();
  if (presetId == null) savePrefs({ synth: on }); // the default for scores without a preset
});

function setDisplay(key, value) {
  api.settings.display[key] = value;
  api.updateSettings();
  if (loaded) api.render(); // start screen: the next score loads with it
}
$('view').addEventListener('change', (e) => {
  setDisplay('staveProfile', Number(e.target.value));
  savePrefs({ view: Number(e.target.value) });
});
$('layout').addEventListener('change', (e) => {
  setDisplay('layoutMode', Number(e.target.value));
  savePrefs({ layout: Number(e.target.value) });
});
$('zoom').addEventListener('change', (e) => {
  setDisplay('scale', Number(e.target.value));
  savePrefs({ zoom: Number(e.target.value) });
});

// ---- settings dialog (toolbar gear; menu 설정… / ⌘,): one section beside its tab, or all stacked on phones.
const setTabs = [...document.querySelectorAll('.set-nav [role=tab]')];
function showSection(tab, focus) {
  for (const t of setTabs) {
    const on = t === tab;
    t.setAttribute('aria-selected', String(on));
    t.tabIndex = on ? 0 : -1;
    $(t.getAttribute('aria-controls')).hidden = !on && !mq.matches;
  }
  if (focus) tab.focus();
}
for (const t of setTabs) {
  t.addEventListener('click', () => showSection(t));
  t.addEventListener('keydown', (e) => {
    const i = setTabs.indexOf(t);
    const j = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: setTabs.length - 1 }[e.key];
    if (j == null) return;
    e.preventDefault();
    showSection(setTabs[(j + setTabs.length) % setTabs.length], true);
  });
}
showSection(setTabs[0]);
mq.addEventListener('change', () => showSection(setTabs.find((t) => t.getAttribute('aria-selected') === 'true')));

function openSettings() {
  if ($('settings').open) return;
  $('synth-default').checked = prefs.synth; // the 악보 소리 chip changes it too
  renderFonts();
  $('settings').showModal();
}
$('settings-toggle').addEventListener('click', openSettings);
tauri?.event.listen('open-settings', openSettings);

// ---- 인쇄: the live screen is never printed. A second alphaTab instance renders the shown tracks as pages into the
// off-screen #print-host (A4 width, light, every system: no lazy loading), the only thing @media print shows (style.css).
// Desktop app: window.print() does nothing in WKWebView, so lib.rs print_page opens the OS print dialog.
let printApi = null;
function endPrint() {
  printApi?.destroy();
  printApi = null;
  $('print-host').replaceChildren();
}
function printScore() {
  if ($('print').hidden || !score()) return; // no score open, or Android
  endPrint();
  const busy = $('busy');
  const done = () => {
    busy.hidden = true;
    busy.textContent = t('loading');
  };
  busy.textContent = t('print.busy');
  busy.hidden = false;
  // alphaTab draws title and artist itself; the header adds the file name for an untitled score and the preset's key/tempo
  const head = document.createElement('p');
  head.className = 'print-head';
  head.textContent = [!api.score.title && $('title').textContent, mKey && `${t('m.key')} ${mKey}`, tempoText(mTempo)].filter(Boolean).join(' · ');
  const sheet = document.createElement('div');
  $('print-host').append(head, sheet);
  const p = (printApi = new at.AlphaTabApi(sheet, {
    core: { fontDirectory: runtime + 'font/', engine: 'svg', enableLazyLoading: false },
    display: { layoutMode: at.LayoutMode.Page, staveProfile: api.settings.display.staveProfile, barsPerRow: api.settings.display.barsPerRow, scale: 0.8, stretchForce: 0.8 },
    player: { playerMode: at.PlayerMode.Disabled, enableCursor: false },
  }));
  p.error.on((e) => {
    done();
    endPrint();
    toast(t('print.failed', { e: e?.message || e }));
  });
  let started = false;
  p.postRenderFinished.on(async () => {
    if (printApi !== p || started) return;
    started = true;
    done();
    try {
      if (desktopApp) await tauri.core.invoke('print_page');
      else window.print(); // browsers: blocks until the dialog closes
    } catch (e) {
      endPrint();
      return toast(t('print.failed', { e }));
    }
    // The copy goes once printing is over: afterprint, "print-done" (macOS app, lib.rs print_page), else the next click or key.
    const end = () => printApi === p && endPrint(); // a later print's copy stays
    setTimeout(() => {
      for (const type of ['pointerdown', 'keydown']) document.addEventListener(type, end, { once: true, capture: true });
    });
  });
  p.renderScore(api.score, shown);
}
addEventListener('afterprint', endPrint);
tauri?.event.listen('print-done', endPrint);
$('print').addEventListener('click', printScore);
tauri?.event.listen('print', printScore);

// 화면 / 재생 selects: kept in the settings, applied at once
for (const [id, key, apply] of [
  ['lang', 'lang', relabel],
  ['theme', 'theme', applyTheme],
  ['bars', 'barsPerRow', () => setDisplay('barsPerRow', prefs.barsPerRow)],
  ['scroll', 'scroll', () => ((api.settings.player.scrollMode = prefs.scroll), api.updateSettings())],
]) {
  $(id).value = String(prefs[key]);
  $(id).addEventListener('change', (e) => {
    savePrefs({ [key]: typeof prefs[key] === 'number' ? Number(e.target.value) : e.target.value });
    apply();
  });
}
// 언어 changed (or the OS's, under 'system'): the marked texts, then those the code sets; the score needs nothing.
function relabel() {
  setLang(prefs.lang);
  applyI18n(document);
  supportLang();
  shellLang();
  document.title = active ? t('docTitle', { title: $('title').textContent }) : t('app');
  $('play').setAttribute('aria-label', t($('play').classList.contains('playing') ? 'pause' : 'play'));
  renderDocs();
  showRecent();
  if ($('presets').open) showPresets();
  if ($('tuner').open) tuner.relabel();
  if (score()) {
    [...$('track-list').children].forEach((li, i) => labelTrack(li, api.score.tracks[i]));
    for (const o of $('fret-track').options) o.text = trackName(api.score.tracks[o.value]);
  }
  if (active) {
    renderMedia();
    if (noScore()) blankTitle();
    if (draft) renderSlots();
    renderSyncSum();
  }
  updateTools();
  tickMedia();
  renderFonts();
}
addEventListener('languagechange', () => prefs.lang === 'system' && relabel());
for (const [id, key, chipId, on] of [
  ['metro-vol', 'metronomeVolume', 'metronome', metronomeOn],
  ['countin-vol', 'countInVolume', 'countin', countInOn],
]) {
  const r = $(id);
  r.value = String(prefs[key]);
  showPct(r, $(id + '-out'));
  r.addEventListener('input', () => {
    showPct(r, $(id + '-out'));
    savePrefs({ [key]: Number(r.value) });
    on($(chipId).getAttribute('aria-pressed') === 'true');
  });
}
$('synth-default').addEventListener('change', (e) => savePrefs({ synth: e.target.checked }));

// ---- 메트로놈 / 튜너 screens (src/metro-ui.js, src/tuner-ui.js): a dialog here or, in the desktop app, each in its own
// window (metro.html, tuner.html; "별도 창으로"). This window owns the score: it tells the metronome screen what the
// score does, and switches the 메트로놈 chip and its volume for it.
const pops = { metro: null, tuner: null }; // open pop-out windows
const POP_SIZE = {
  metro: { width: 360, height: 560, minWidth: 300, minHeight: 420 },
  tuner: { width: 380, height: 600, minWidth: 320, minHeight: 440 },
};
// Closes the dialog (its engine or microphone stops) and opens the window, or brings it to the front.
function popOut(label) {
  $(label).close();
  if (pops[label]) return pops[label].setFocus();
  // Hidden until lib.rs puts it at its saved place and size.
  const w = (pops[label] = new tauri.webviewWindow.WebviewWindow(label, { url: label + '.html', title: t(label + '.title'), ...POP_SIZE[label], resizable: true, visible: false }));
  const gone = () => {
    if (pops[label] !== w) return;
    pops[label] = null;
    if (label === 'metro') linkChip(false); // a linked run in the window ends with it
  };
  w.once('tauri://error', (e) => {
    toast(t('err.popWin', { e: e.payload }));
    gone();
  });
  w.once('tauri://destroyed', gone);
}

const chipOn = () => $('metronome').getAttribute('aria-pressed') === 'true';
let mtChip = false; // a screen switched the chip on, and switches it off again at 정지
let userBpm = false; // BPM changed this session (either screen): opening no longer takes the score's tempo
const mtPos = { tick: 0, tempo: 0, bar: null }; // last score position: the screen goes on from it between reports
function linkChip(on) {
  if (on && !chipOn()) {
    $('metronome').click(); // as the user's press: kept in the settings, and 정지 presses it back
    mtChip = true;
  } else if (!on) {
    if (mtChip && chipOn()) $('metronome').click();
    mtChip = false;
  }
}
// The slider while linked is 설정 > 재생 > 메트로놈 볼륨 (alphaTab's click).
function clickVol(v) {
  savePrefs({ metronomeVolume: v });
  metronomeOn(chipOn());
  $('metro-vol').value = String(v);
  showPct($('metro-vol'), $('metro-vol-out'));
}
const POP_KEYS = ['metroBpm', 'metroBeats', 'metroAccent', 'metroSub', 'metroVol', 'tunerMode', 'tunerA4'];
function screenSave(patch) {
  if ('metroBpm' in patch) userBpm = true;
  savePrefs(Object.fromEntries(Object.entries(patch).filter(([k]) => POP_KEYS.includes(k))));
}
const metro = createMetroUI($('metro'), { prefs: () => prefs, save: screenSave, link: linkChip, linkedVol: clickVol, keyRoot: $('metro') });
const scoreState = () => ({
  playing: follow.playing,
  tempo: mtPos.tempo,
  num: mtPos.bar?.timeSignatureNumerator ?? 0,
  den: mtPos.bar?.timeSignatureDenominator ?? 0,
  tick: mtPos.tick,
  barStart: mtPos.bar?.start ?? 0,
  songTempo: score()?.tempo ?? 0,
  userBpm,
  clickVol: prefs.metronomeVolume,
});
function tellMetro() {
  if ($('metro').open) metro.setScore(scoreState());
  if (pops.metro) tauri.event.emit('metro-score', scoreState());
}
function openMetro() {
  if (desktopApp) return popOut('metro'); // the window asks for the score's state itself (metro-hello)
  if (pops.metro) return pops.metro.setFocus();
  if ($('metro').open) return;
  metro.setScore(scoreState());
  metro.open();
  $('metro').showModal();
}
$('metro-toggle').addEventListener('click', openMetro);
$('metro').addEventListener('close', metro.close);
api.playerStateChanged.on(tellMetro);
api.playerPositionChanged.on((e) => {
  if (!$('metro').open && !pops.metro) return;
  const bar = api.tickCache?.findBeat(new Set(shown), e.currentTick)?.masterBar;
  if (bar) mtPos.bar = bar;
  mtPos.tick = e.currentTick;
  if (e.modifiedTempo > 0) mtPos.tempo = e.modifiedTempo;
  tellMetro();
});

const tuner = createTunerUI($('tuner'), { prefs: () => prefs, save: screenSave });
function openTuner() {
  if (desktopApp) return popOut('tuner');
  if (pops.tuner) return pops.tuner.setFocus();
  if ($('tuner').open) return;
  tuner.open(); // in the click: browsers start audio only from a gesture
  $('tuner').showModal();
}
$('tuner-toggle').addEventListener('click', openTuner);
$('tuner').addEventListener('close', tuner.close);

// The pop-out windows: settings they change, and the metronome's link to the score.
if (desktopApp) {
  tauri.event.listen('prefs', (e) => screenSave(e.payload));
  tauri.event.listen('metro-hello', tellMetro); // window just opened: the score's state
  tauri.event.listen('metro-link', (e) => linkChip(!!e.payload));
  tauri.event.listen('metro-vol', (e) => clickVol(Number(e.payload)));
}

// ---- sound font: bundled Sonivox, or a .sf2/.sf3 kept in the app's folder (soundfonts.rs; read through the asset
// protocol). A browser has no folder: a picked file plays for this session only.
const FONTS = [
  { file: 'GeneralUser-GS.sf2', name: 'GeneralUser GS 2.0.3', size: 32319396, license: 'GeneralUser GS License 2.0', url: 'https://raw.githubusercontent.com/mrbumpy409/GeneralUser-GS/684543d5e5efaef08d02be50dcda8d552478fa60/GeneralUser-GS.sf2' },
  { file: 'MuseScore_General.sf3', name: 'MuseScore General 0.2 (SF3)', size: 39900972, license: 'MIT', url: 'https://ftp.osuosl.org/pub/musescore/soundfont/MuseScore_General/MuseScore_General.sf3' },
];
let fontNow = null; // { name, size } loaded instead of Sonivox
let savedFonts = []; // [name, size, path] in the app's folder
let downloading = null; // { file, got, total }
const mb = (n) => (n / 1048576).toFixed(1) + ' MB';
const isSoundFont = (b) => String.fromCharCode(...b.subarray(0, 4)) === 'RIFF' && String.fromCharCode(...b.subarray(8, 12)) === 'sfbk';
let sessionUrl = ''; // browser: blob URL of the picked file

// By URL (asset protocol, blob or Sonivox) and kept in the settings: a player alphaTab makes anew (a score with
// a backing track, then one without) loads the same one.
function loadFont(url, font) {
  fontNow = fontLoading = font;
  api.settings.player.soundFont = url;
  api.loadSoundFont(url, false);
  renderFonts();
}
api.soundFontLoaded.on(() => {
  fontLoading = null;
  renderFonts();
});
function useDefault() {
  loadFont(SONIVOX, null);
  savePrefs({ soundFont: null });
}
function fontFailed() {
  toast(t('font.failed'));
  useDefault();
}
const listFonts = async () => (savedFonts = await tauri.core.invoke('soundfont_list').catch(() => []));
function useSaved(name) {
  const f = savedFonts.find(([n]) => n === name);
  if (!f) return false;
  loadFont(tauri.core.convertFileSrc(f[2]), { name, size: f[1] });
  savePrefs({ soundFont: name });
  return true;
}
// Launch: the saved choice (the api started without one); gone: back to Sonivox.
if (tauri && prefs.soundFont)
  listFonts().then(() => {
    if (!useSaved(prefs.soundFont)) {
      useDefault();
      toast(t('font.missing'));
    }
  });
else if (tauri) listFonts();

// shortcut: base64 chunks over JSON IPC (Android IPC has no raw bodies), a third bigger on the wire; fine for sound fonts.
async function saveFont(name, bytes) {
  const step = 3 << 20;
  for (let i = 0; i < bytes.length; i += step)
    await tauri.core.invoke('soundfont_write', { name, b64: toB64(bytes.subarray(i, i + step)), first: i === 0, last: i + step >= bytes.length });
}
$('font-open').addEventListener('click', () => $('font-file').click());
$('font-file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  const name = fontName(file.name);
  if (!name || file.size < 12 || !isSoundFont(new Uint8Array(await file.slice(0, 12).arrayBuffer()))) return toast(t('font.pick'));
  if (!tauri) {
    URL.revokeObjectURL(sessionUrl);
    return loadFont((sessionUrl = URL.createObjectURL(file)), { name, size: file.size });
  }
  try {
    await saveFont(name, new Uint8Array(await file.arrayBuffer()));
  } catch (err) {
    return toast(t('font.saveErr', { e: err }));
  }
  await listFonts();
  useSaved(name);
});
$('font-reset').addEventListener('click', useDefault);

async function downloadFont(f) {
  downloading = { file: f.file, got: 0, total: f.size };
  renderFonts();
  try {
    await tauri.core.invoke('soundfont_download', { url: f.url, name: f.file });
    downloading = null;
    await listFonts();
    toast(t(useSaved(f.file) ? 'font.applied' : 'font.loadErr'));
  } catch (e) {
    downloading = null;
    if (String(e) !== 'cancelled') toast(t('font.getErr', { e }));
  }
  renderFonts();
}
tauri?.event.listen('soundfont-progress', ({ payload: [got, total] }) => {
  if (!downloading) return;
  Object.assign(downloading, { got, total: total || downloading.total });
  const bar = $('font-progress');
  if (bar) bar.value = downloading.got / downloading.total;
});
async function removeFont(name) {
  if (!(await confirmDelete(t('font.confirmRemove', { name })))) return;
  if (fontNow?.name === name) useDefault();
  await tauri.core.invoke('soundfont_remove', { name }).catch((e) => toast(t('font.removeErr', { e })));
  await listFonts();
  renderFonts();
}

// One row: name, detail, buttons [label, onClick (none: disabled)].
function fontRow(name, detail, actions) {
  const li = document.createElement('li');
  li.className = 'font-row';
  const text = document.createElement('span');
  text.className = 'recent-text';
  text.append(document.createElement('strong'), document.createElement('small'));
  text.firstChild.textContent = name;
  text.lastChild.textContent = detail;
  li.append(text);
  for (const [label, onClick] of actions) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn-s';
    b.textContent = label;
    b.dataset.key = name + '|' + label; // focus comes back to it after a redraw
    b.setAttribute('aria-label', `${label}: ${name}`);
    b.disabled = !onClick;
    if (onClick) b.addEventListener('click', onClick);
    li.append(b);
  }
  return li;
}
function renderFonts() {
  const had = document.activeElement;
  const focusKey = had?.dataset?.key;
  $('font-now').textContent = fontNow ? `${fontNow.name} · ${mb(fontNow.size)}${fontLoading ? ` (${t('loading')})` : ''}` : t('font.default');
  $('font-reset').disabled = !fontNow;
  $('font-web-note').hidden = !!tauri;
  $('font-saved').hidden = !tauri || !savedFonts.length;
  $('font-downloads').hidden = !tauri;
  const use = (name) => (fontNow?.name === name ? [t('font.inUse')] : [t('font.use'), () => useSaved(name)]);
  $('font-list').replaceChildren(...savedFonts.map(([name, size]) => fontRow(name, mb(size), [use(name), [t('delete'), () => removeFont(name)]])));
  $('font-dl').replaceChildren(
    ...FONTS.map((f) => {
      const busy = downloading?.file === f.file;
      const have = savedFonts.some(([n]) => n === f.file);
      const li = fontRow(f.name, `${mb(f.size)} · ${f.license}`, busy ? [[t('cancel'), () => tauri.core.invoke('soundfont_cancel')]] : have ? [use(f.file)] : [[t('font.get'), !downloading && (() => downloadFont(f))]]);
      if (busy) {
        const bar = document.createElement('progress');
        bar.id = 'font-progress';
        bar.value = downloading.got / downloading.total;
        bar.setAttribute('aria-label', t('font.getting', { name: f.name }));
        li.append(bar);
      }
      return li;
    }),
  );
  if (focusKey && !had.isConnected) {
    const again = [...$('settings').querySelectorAll('[data-key]')].find((b) => b.dataset.key === focusKey && !b.disabled);
    (again ?? $('font-open')).focus();
  }
}

// ---- data
for (const el of $('settings').querySelectorAll('.app-only')) el.hidden = !desktopApp;
$('print-key').hidden = !!tauri && !desktopApp;
$('presets-dir').addEventListener('click', () => tauri.core.invoke('presets_open_dir').catch((e) => toast(t('err.presetsDir', { e }))));
$('presets-export-all').addEventListener('click', async () => {
  try {
    const n = await tauri.core.invoke('presets_export_all');
    if (n != null) toast(t('presets.exported', { n }));
  } catch (e) {
    toast(t('err.presetsExport', { e }));
  }
});
$('recent-clear').addEventListener('click', async () => {
  if (!(await confirmDelete(t('recent.confirmClear')))) return;
  await clearRecent().catch(() => {});
  showRecent();
  toast(t('recent.cleared'));
});
$('reopen-tabs').checked = prefs.reopenTabs;
$('reopen-tabs').addEventListener('change', (e) => savePrefs({ reopenTabs: e.target.checked }));

// 시작할 때 지난번 탭 다시 열기: a tab is kept by its preset or its path (a browser file's bytes are not).
function saveTabs() {
  if (reopening) return;
  const refs = docs.map((d) => {
    const id = d === active ? presetId : d.presetId;
    return id != null ? { preset: id } : d.loaded?.path ? { path: d.loaded.path } : null;
  });
  const tabs = refs.filter(Boolean);
  savePrefs({ lastTabs: tabs.length ? { tabs, active: Math.max(0, tabs.indexOf(refs[docs.indexOf(active)])) } : null });
}
// At launch, one after another (one alphaTab api loads one score at a time), then the tab that was active.
async function reopenTabs() {
  const last = prefs.lastTabs;
  if (!prefs.reopenTabs || !last) return;
  reopening = true;
  const presets = last.tabs.some((t) => t.preset != null) ? await listPresets().catch(() => []) : [];
  const opened = []; // the tab each entry became (null: not reopened)
  for (const t of last.tabs) {
    const p = t.preset != null && presets.find((x) => String(x.id) === String(t.preset));
    const done = new Promise((r) => (settle = r));
    const f = !p && t.path && (await readScore(t.path));
    const before = docs.length;
    if (await (p ? openPreset(p) : f ? openFile(...f) : false)) await done;
    opened.push(docs.length > before ? docs.at(-1) : null);
  }
  settle = null;
  reopening = false;
  const want = opened[last.active];
  if (want && docs.includes(want) && want !== active) switchTo(want);
  else saveTabs();
}

$('app-version').textContent = pkgVersion;
tauri?.app?.getVersion().then((v) => ($('app-version').textContent = v), () => {});

// 개인정보처리방침: public/privacy.html in a frame. Same origin, so the app reaches into it: its theme follows the app's,
// Esc pressed inside closes the dialog (the dialog never sees that key), outside links go to the system browser.
const privacyFrame = $('privacy-frame');
const privacyTheme = () => privacyFrame.contentDocument && (privacyFrame.contentDocument.documentElement.dataset.theme = document.documentElement.dataset.theme);
privacyFrame.addEventListener('load', () => {
  const d = privacyFrame.contentDocument;
  privacyTheme();
  d.addEventListener('keydown', (e) => e.key === 'Escape' && $('privacy').close());
  d.addEventListener('click', (e) => {
    const a = e.target.closest?.('a[href]');
    if (!a) return;
    e.preventDefault();
    if (new URL(a.href).origin === location.origin) d.location.replace(a.href); // 한국어/English
    else openOut(a.href);
  });
});
$('info-privacy').addEventListener('click', () => {
  // replace, here and above: a history entry would take Android's back button instead of gpBack
  privacyFrame.contentWindow.location.replace(new URL(`privacy.html#${getLang() === 'ko' ? 'ko' : 'en'}`, location.href));
  privacyTheme();
  $('privacy').showModal();
});
// 정보's links (contact, 후원, source): a webview navigating to them would leave the app or do nothing.
$('sp-info').addEventListener('click', (e) => {
  const a = e.target.closest('a[href]');
  if (!a) return;
  e.preventDefault();
  openOut(a.href);
});
$('support').hidden = !!tauri && !desktopApp; // Android/iOS apps: store payment rules
const supportLang = () => {
  $('support-ko').hidden = getLang() !== 'ko';
  $('support-other').hidden = getLang() === 'ko';
};
supportLang();

// Android's back button (MainActivity.kt): closes the top dialog, else the phone's side panel; false when nothing was open.
window.gpBack = () => {
  const d = $('confirm').open ? $('confirm') : [...document.querySelectorAll('dialog[open]')].at(-1); // 확인 opens over any other
  if (d) d.close();
  else if (mq.matches && !noScore() && !$('tracks').hidden) closeFloating();
  else return false;
  return true;
};

document.addEventListener('keydown', (e) => {
  // ⌘/Ctrl+P 인쇄, also over dialogs: the webview's own print would print the page, which @media print blanks out.
  // The macOS app has it as a menu accelerator (lib.rs) instead.
  if (!macApp && (e.metaKey || e.ctrlKey) && e.key === 'p') {
    e.preventDefault();
    return printScore();
  }
  if (e.target.closest('dialog')) return; // modal dialogs handle their own keys (Esc closes them)
  if (e.key === 'Escape') return closeFloating();
  // ⌘/Ctrl+, 설정 and ⌘/Ctrl+O 열기; the macOS app has them as menu accelerators (lib.rs) instead
  if (!macApp && (e.metaKey || e.ctrlKey) && (e.key === ',' || e.key === 'o')) {
    e.preventDefault();
    return e.key === ',' ? openSettings() : window.gpOpenDialog();
  }
  // Ctrl+PageDown/PageUp: next/previous tab (Ctrl+Tab belongs to the OS on macOS)
  if (e.ctrlKey && (e.key === 'PageDown' || e.key === 'PageUp') && active && docs.length > 1) {
    e.preventDefault();
    const i = docs.indexOf(active) + (e.key === 'PageDown' ? 1 : -1);
    return switchTo(docs[(i + docs.length) % docs.length]);
  }
  // Up/Down turn one screen of the score (left/right in the one-line layout); sliders keep their arrows.
  if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && $('drop').hidden && !e.target.closest('input, select, textarea')) {
    e.preventDefault();
    const dir = e.key === 'ArrowDown' ? 1 : -1;
    const across = api.settings.display.layoutMode === 1;
    viewport.scrollBy({ [across ? 'left' : 'top']: dir * 0.9 * (across ? viewport.clientWidth : viewport.clientHeight), behavior: 'smooth' });
    return;
  }
  if (e.code !== 'Space' || e.target.closest('input, select, button, textarea') || $('play').disabled || !$('drop').hidden) return; // start screen: a closed tab's score must not play
  e.preventDefault();
  playPause();
});

// ---- fretboard
const FRETS = 24;
const FW = 40; // width of one fret
const NUT = 44;
const SP = 22; // string spacing

function buildFretTrackSelect(score) {
  const sel = $('fret-track');
  sel.replaceChildren();
  const stringed = score.tracks.filter((t) => t.staves[0]?.tuning.length > 0);
  for (const tr of stringed) sel.append(new Option(trackName(tr), String(tr.index)));
  $('fret-toggle').hidden = !stringed.length;
  $('fretboard').hidden = !stringed.length || $('fret-toggle').getAttribute('aria-pressed') !== 'true';
  fretTrack = stringed.length ? stringed[0].index : -1;
  drawFretboard();
}
$('fret-track').addEventListener('change', (e) => {
  fretTrack = Number(e.target.value);
  drawFretboard();
});

function stringCount() {
  return api.score?.tracks[fretTrack]?.staves[0]?.tuning.length || 6;
}

function drawFretboard() {
  const n = stringCount();
  const w = NUT + FRETS * FW + 10;
  const h = 24 + (n - 1) * SP + 24;
  const y = (row) => 24 + row * SP;
  let out = `<rect x="${NUT}" y="${y(0) - 8}" width="${FRETS * FW}" height="${(n - 1) * SP + 16}" fill="#f6efe6" rx="3"/>`;
  for (const f of [3, 5, 7, 9, 15, 17, 19, 21]) out += `<circle cx="${NUT + (f - 0.5) * FW}" cy="${(y(0) + y(n - 1)) / 2}" r="5" fill="#d9cbb8"/>`;
  for (const f of [12, 24]) for (const d of [-1, 1]) out += `<circle cx="${NUT + (f - 0.5) * FW}" cy="${(y(0) + y(n - 1)) / 2 + d * SP}" r="5" fill="#d9cbb8"/>`;
  for (let f = 0; f <= FRETS; f++) {
    out += `<line x1="${NUT + f * FW}" x2="${NUT + f * FW}" y1="${y(0) - 8}" y2="${y(n - 1) + 8}" stroke="${f ? '#b9b2a8' : '#1e2433'}" stroke-width="${f ? 2 : 5}"/>`;
    if (f) out += `<text x="${NUT + (f - 0.5) * FW}" y="${h - 4}" font-size="10" text-anchor="middle" fill="#5b6475">${f}</text>`;
  }
  for (let s = 0; s < n; s++) out += `<line x1="${NUT}" x2="${NUT + FRETS * FW}" y1="${y(s)}" y2="${y(s)}" stroke="#8a8478" stroke-width="${1 + (s / Math.max(1, n - 1)) * 1.6}"/>`;
  out += '<g id="fret-notes"></g>';
  const svg = $('fret-svg');
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.innerHTML = out;
}

// note.string: 1 = lowest string = bottom row
function drawNotes(notes) {
  const g = document.getElementById('fret-notes');
  if (!g) return;
  const n = stringCount();
  g.innerHTML = notes
    .filter((note) => note.string >= 1 && note.string <= n && note.fret >= 0 && note.fret <= FRETS)
    .map((note) => {
      const cx = note.fret === 0 ? NUT - 16 : NUT + (note.fret - 0.5) * FW;
      const cy = 24 + (n - note.string) * SP;
      return `<circle cx="${cx}" cy="${cy}" r="9" fill="#4f93ff"/><text x="${cx}" y="${cy + 4}" font-size="11" font-weight="700" text-anchor="middle" fill="#121829">${note.fret}</text>`;
    })
    .join('');
}

api.activeBeatsChanged.on((e) => {
  if (fretTrack < 0 || $('fretboard').hidden) return;
  drawNotes(e.activeBeats.filter((b) => b.voice.bar.staff.track.index === fretTrack).flatMap((b) => b.notes));
});

// ---- media: video/audio sources that play along. alphaTab stays the clock (cursor, loop, count-in, speed);
// the selected source follows it, and the virtual instrument is muted unless switched on.

// Desktop keeps only the path (asset protocol); elsewhere a picked file lives as a blob URL for this session.
const mediaUrl = (src) => (src.kind !== 'file' ? src.url : src.path && tauri ? tauri.core.convertFileSrc(src.path) : src.blob);
const showsPicture = (slot, src) => M.isVideoSlot(slot) || src.kind === 'youtube';

function songMs() {
  const running = follow.playing && !follow.countIn;
  return follow.song + (running ? (performance.now() - follow.at) * api.playbackSpeed : 0);
}

// hard: seek even when close (play/pause/seek); otherwise only fix drift.
// The media the score drives, its sync points and whether 싱크 is on. While the sync dialog is open: its preview
// with the draft points, always together (시작 확인 / 끝 확인 play the score with it).
function synced() {
  if ($('sync').open && preview) return { pl: preview, src: { kind: sources[previewSlot]?.kind, sync: drafts[previewSlot] }, on: true };
  return { pl: player, src: sources[selected], on: linked };
}

// After a seek, drift checks wait until it has landed: the media may still answer its old spot, and the score
// would jump back to it. Ours land fast; the user's (a new spot to buffer, often far away) get longer.
const OUR_SEEK_MS = 300;
const USER_SEEK_MS = 800;
const guardSeek = (ms) => (follow.guard = Math.max(follow.guard, performance.now() + ms));
const guarding = () => performance.now() < follow.guard;

// hard: seek even when close (play/pause/seek); otherwise only fix drift.
function syncMedia(hard) {
  const { pl, src, on } = synced();
  if (!pl || !src) return;
  if (noScore()) return pl.rate(Number($('speed').value) / 100); // media only: at the user's speed, nothing to follow
  if (!on) {
    // 싱크 off: neither moves the other; each runs at the user's speed. No hard command: the pop-out keeps its own solo.
    pl.hard = false;
    pl.rate(Number($('speed').value) / 100);
    setScoreSpeed(scoreSpeed());
    return;
  }
  pl.hard = hard; // the pop-out window obeys hard commands even when its own controls took over ("solo")
  const target = M.mediaTime(songMs(), follow.len, src.sync);
  const run = follow.playing && !follow.countIn;
  const factor = M.rateFactor(follow.len, src.sync);
  // The media plays at the user's speed; the score's speed is set from the sync points so both last alike.
  // Rate only changes with speed/sync: changing it mid-play stalls WebKit for ~0.7 s.
  pl.rate(Number($('speed').value) / 100);
  setScoreSpeed(scoreSpeed(), true); // this very sync lines the media up: alphaTab's seek report must not do it again
  const drift = target - pl.time();
  const guarded = !hard && guarding();
  // Playing along, the media leads (seeking it stalls the sound/picture): the score keeps its steady speed and only
  // jumps when a gap opens anyway (the media started late, buffered).
  if (!hard && run && pl.live && !pl.paused()) {
    if (!guarded && Math.abs(drift / factor) > 0.5) {
      const song = Math.max(0, ((pl.time() - (src.sync?.start || 0)) / factor) * 1000);
      Object.assign(follow, { song, at: performance.now() });
      follow.mediaSeek++;
      api.timePosition = song / api.playbackSpeed;
      guardSeek(OUR_SEEK_MS);
    }
    return;
  }
  if (hard || (!guarded && Math.abs(drift) > (src.kind === 'youtube' ? 0.4 : 0.15))) {
    // A seek while playing lands late by the decoder start-up (~0.3 s in Chromium, ~0 in WebKit): learn it, seek that far ahead.
    pl.lead = M.nextLead(pl.lead, drift, !hard && pl.sought);
    pl.seek(target + (run ? pl.lead : 0));
    pl.sought = run;
    guardSeek(OUR_SEEK_MS);
  } else if (!guarded) pl.sought = false; // guarded: the next real check still knows a seek came before it
  // hard: always (re)send play — right after a seek the media may report buffering, not paused, and never get it
  if (run && (hard || pl.paused())) pl.play();
  else if (!run && !pl.paused()) pl.pause();
}

// The user's speed, or with media playing along: the media's real rate (YouTube: 0.25 steps) over the sync ratio
// (media seconds per score second), so the score runs as long as its synced part of the media.
function scoreSpeed() {
  const base = Number($('speed').value) / 100;
  const { pl, src, on } = synced();
  if (!pl || !src || !on) return base;
  return (src.kind === 'youtube' ? M.ytRate(base) : base) / M.rateFactor(follow.len, src.sync);
}

// ours: the score following the media; alphaTab reports the speed change as a seek, which must not move the media.
function setScoreSpeed(s, ours = false) {
  if (Math.abs(api.playbackSpeed - s) < 1e-9) return;
  Object.assign(follow, { song: songMs(), at: performance.now() }); // time so far ran at the old speed
  if (ours) follow.mediaSeek++;
  api.playbackSpeed = s;
}

function updateSynth() {
  $('synth').hidden = !player;
  $('synth').setAttribute('aria-pressed', String(synthOn));
  api.masterVolume = player && !synthOn && !$('sync').open ? 0 : prefs.volume / 100; // sync dialog: the score is heard to check it
  if (!player) setScoreSpeed(scoreSpeed()); // no media any more: back to the user's speed
}

function loadPlayer() {
  player?.destroy();
  player = null;
  const src = sources[selected];
  const stage = $('stage');
  stage.replaceChildren();
  stage.hidden = true;
  stage.classList.remove('audio', 'playing');
  $('sync-row').hidden = !src;
  setSpeedStep(src?.kind === 'youtube');
  const remote = !!(videoWin && src && mediaUrl(src) && showsPicture(selected, src));
  if (videoWin && !remote) {
    const w = videoWin; // nothing to show there any more
    videoWin = null;
    w.close();
  }
  if (src && mediaUrl(src)) {
    const p = (player = remote ? remotePlayer(src, mediaUrl(src)) : M.createPlayer(src, mediaUrl(src), M.isVideoSlot(selected)));
    p.lead = 0;
    p.volume(mediaVol());
    const picture = remote || showsPicture(selected, src);
    stage.append(picture ? p.el : audioCard(src)); // audio: a screen of its own; the <audio> stays out of the page
    stage.classList.toggle('audio', !picture);
    stage.hidden = false;
    // A source that cannot play gives the sound back to the virtual instrument instead of playing silence.
    const fail = (e) => {
      if (player !== p) return;
      toast(e.message);
      p.destroy();
      player = null;
      stage.hidden = true;
      updateSynth();
      updateTools();
    };
    p.onerror = fail;
    p.ready.then(() => {
      if (player !== p) return;
      p.live = true; // time() means something now
      p.volume(mediaVol()); // YouTube takes it only once ready
      syncMedia(true);
      if (src.kind === 'youtube') nameSource(src, p.title?.()); // oEmbed failed earlier: the player knows it
    }, fail);
  }
  updateSynth();
  updateTools();
  renderSyncSum();
}

// YouTube plays only 0.25 rate steps: the slider moves in 25% steps then, and the value snaps to one (not saved: the
// user's own speed comes back next launch).
function setSpeedStep(yt) {
  const s = $('speed');
  s.step = yt ? '25' : '5';
  if (!yt) return;
  s.value = String(M.ytRate(Number(s.value) / 100) * 100);
  $('speed-out').textContent = s.value + '%';
}

// Pop-out (desktop app) / full screen (browser, phone) for pictures; "open in browser" for links.
function updateTools() {
  const src = sources[selected];
  const pop = $('m-popout');
  pop.hidden = !player || !showsPicture(selected, src);
  const label = t(videoWin ? 'pop.front' : desktopApp ? 'pop.window' : 'pop.full');
  pop.title = label;
  pop.setAttribute('aria-label', label);
  $('m-browser').hidden = !src || src.kind === 'file';
  $('m-ctl').hidden = !player;
  $('m-ctl').classList.toggle('remote', !!player?.report); // the pop-out window has its own bar: only 싱크 stays here
  $('m-link').setAttribute('aria-pressed', String(linked));
  $('m-link').title = t(linked ? 'm.syncOn' : 'm.syncOff');
  tickMedia();
}

const tempoText = (n) => (n ? `♩=${n}` : '');
// Audio has no picture: its name on a card, with bars that move while it plays (#stage.playing).
const mSub = () => [mTitle, mGenre, mKey, tempoText(mTempo)].filter(Boolean).join(' · ');
function audioCard(src) {
  const el = document.createElement('div');
  el.className = 'audio-card';
  el.innerHTML =
    '<svg class="note" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 18V5l11-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="17" cy="16" r="3" /></svg>' +
    '<p class="ac-name"></p><p class="ac-sub"></p><span class="eq" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></span>';
  el.querySelector('.ac-name').textContent = M.sourceName(src);
  el.querySelector('.ac-sub').textContent = mSub();
  return el;
}

// ---- the media's own controls (panel, under the stage: the native YouTube view would cover anything over it).
// 싱크 on: they drive the score as well and the media follows it as usual; off: they move only the media.
let mScrub = false;
const mediaAlone = () => !linked || noScore() || $('play').disabled; // no score (player yet): nothing to move along

function tickMedia() {
  if (noScore()) tickBar();
  if ($('m-ctl').hidden || !player) return;
  const src = sources[selected];
  // a seek still landing: show where it goes, not the old spot the media may still answer
  const now = guarding() && !mediaAlone() && !$('sync').open ? M.mediaTime(songMs(), follow.len, src.sync) : player.time();
  const bpm = linked ? syncBpm(src?.sync) : null;
  $('m-fine').hidden = bpm == null;
  if (bpm != null) $('m-bpm').textContent = `♩=${round1(bpm)}`;
  const d = player.duration();
  const playing = !player.paused();
  $('m-seek').max = String(d);
  if (!mScrub) $('m-seek').value = String(now);
  $('m-cur').textContent = fmt(now * 1000);
  $('m-dur').textContent = fmt(d * 1000);
  $('m-pp').classList.toggle('playing', playing);
  const label = t(playing ? 'm.pause' : 'm.play');
  $('m-pp').title = label;
  $('m-pp').setAttribute('aria-label', label);
  $('stage').classList.toggle('playing', playing);
}
setInterval(tickMedia, 250);
// Media-only tab: the player bar shows the media's time and state.
function tickBar() {
  const now = player?.time() ?? 0;
  const d = player?.duration() ?? 0;
  const playing = !!player && !player.paused();
  $('play').disabled = $('stop').disabled = !player;
  $('time').textContent = fmt(now * 1000);
  $('total').textContent = fmt(d * 1000);
  $('position').max = String(d * 1000);
  if (!seeking) $('position').value = String(now * 1000);
  $('play').classList.toggle('playing', playing);
  $('play').setAttribute('aria-label', t(playing ? 'pause' : 'play'));
}

// Media to t s. With 싱크 the score jumps to the matching spot (within the score) and the media lines up to it.
function mediaSeek(t) {
  if (!player) return;
  t = Math.min(player.duration() || Infinity, Math.max(0, t));
  if (mediaAlone()) {
    player.seek(t);
    return tickMedia();
  }
  const song = M.songAt(t, follow.len, sources[selected].sync);
  Object.assign(follow, { song, at: performance.now() });
  follow.mediaSeek++; // syncMedia below moves the media: alphaTab's seek report must not do it again
  guardSeek(USER_SEEK_MS);
  api.timePosition = song / api.playbackSpeed;
  syncMedia(true);
  tickMedia();
}

function setLinked(on) {
  if (on !== linked) savePresetSoon();
  linked = on;
  updateTools();
  syncMedia(true); // on: the media lines up to the score; off: both back to the user's speed
}

$('m-pp').addEventListener('click', () => {
  if (!player) return;
  if (!mediaAlone()) return api.playPause(); // same as the player bar's play
  if (player.paused()) player.play();
  else player.pause();
  tickMedia();
});
$('m-back').addEventListener('click', () => player && mediaSeek(player.time() - 5));
$('m-fwd').addEventListener('click', () => player && mediaSeek(player.time() + 5));
$('m-seek').addEventListener('input', (e) => {
  mScrub = true;
  $('m-cur').textContent = fmt(e.target.value * 1000);
  if (mediaAlone()) player?.seek(Number(e.target.value)); // the picture follows the drag; with 싱크 the score waits for the drop
});
$('m-seek').addEventListener('change', (e) => {
  mScrub = false;
  mediaSeek(Number(e.target.value));
});
chip('m-link', setLinked);
// ±0.5 BPM while playing: the start stays, the end moves, the score's speed follows at once. Saved like the sync dialog.
for (const b of $('m-fine').querySelectorAll('[data-bpm]')) {
  b.addEventListener('click', () => {
    const src = sources[selected];
    const bpm = syncBpm(src?.sync);
    if (bpm == null) return;
    src.sync = { start: src.sync.start, end: bpmEnd(src.sync, M.clampBpm(bpm + Number(b.dataset.bpm))) };
    renderSyncSum();
    setScoreSpeed(scoreSpeed(), true);
    tickMedia();
    savePresetSoon();
  });
}

$('m-browser').addEventListener('click', () => {
  const src = sources[selected];
  openOut(M.watchUrl(src, M.mediaTime(songMs(), follow.len, src.sync)));
});
// Links out (http(s), the contact mailto: capabilities/default.json): the system browser or mail app.
function openOut(url) {
  if (tauri?.opener) tauri.opener.openUrl(url).catch(() => toast(t('err.browser'))); // the error repeats the address
  else window.open(url, '_blank', 'noopener');
}

$('m-popout').addEventListener('click', () => {
  if (!desktopApp) {
    const el = player?.el; // iOS Safari: <video> has only webkitEnterFullscreen
    return (el?.requestFullscreen?.() ?? el?.webkitEnterFullscreen?.())?.catch?.(() => {});
  }
  if (videoWin) return videoWin.setFocus();
  // Hidden until lib.rs puts it at its saved place and size.
  const w = (videoWin = new tauri.webviewWindow.WebviewWindow('video', { url: 'video.html', title: t('video.title'), width: 960, height: 540, minWidth: 320, minHeight: 180, visible: false }));
  const back = () => {
    if (videoWin !== w) return;
    videoWin = null;
    loadPlayer(); // back to the panel, at the current position
  };
  w.once('tauri://error', (e) => {
    toast(t('err.videoWin', { e: e.payload }));
    back();
  });
  w.once('tauri://destroyed', back);
  loadPlayer();
});

// Player whose media lives in the pop-out window. time() runs on from the last report so the sync loop
// sees no lag; reports older than the last command (seq) are dropped.
function remotePlayer(src, url) {
  const el = document.createElement('div');
  el.className = 'stage-note';
  el.innerHTML = '<p data-i18n="pop.playing"></p><button class="btn-s" type="button" data-i18n="pop.back"></button>';
  applyI18n(el);
  el.querySelector('button').addEventListener('click', () => videoWin?.close());
  let seq = 0;
  let loadSeq = 0;
  let st = { time: 0, paused: true, duration: 0, rate: 1, at: performance.now() };
  const send = (c) => tauri.event.emit('media-cmd', { ...c, hard: !!out.hard, seq: ++seq });
  const set = (patch) => (st = { ...st, time: out.time(), at: performance.now(), ...patch });
  const out = {
    el,
    load: () => {
      out.hard = true;
      send({ op: 'load', src, url });
      loadSeq = seq;
      send({ op: 'volume', v: mediaVol() }); // a window just opened starts at full volume
    },
    play: () => (set({ paused: false }), send({ op: 'play' })),
    pause: () => (set({ paused: true }), send({ op: 'pause' })),
    seek: (t) => (set({ time: t }), send({ op: 'seek', t })),
    rate: (r) => r !== st.rate && (set({ rate: r }), send({ op: 'rate', r })),
    volume: (v) => send({ op: 'volume', v }),
    time: () => st.time + (st.paused ? 0 : ((performance.now() - st.at) / 1000) * st.rate),
    duration: () => st.duration,
    paused: () => st.paused,
    destroy() {},
    report: (r) => r.seq >= seq && (st = { ...st, time: r.time, paused: r.paused, duration: r.duration, at: performance.now() }),
    loaded: (n) => n >= loadSeq && out.resolve(),
  };
  out.ready = new Promise((resolve) => (out.resolve = resolve));
  out.load();
  return out;
}
if (desktopApp) {
  tauri.event.listen('media-hello', () => player?.load?.()); // window just opened: (re)send the source
  tauri.event.listen('media-state', (e) => player?.report?.(e.payload));
  tauri.event.listen('media-ready', (e) => player?.loaded?.(e.payload));
  tauri.event.listen('media-resync', () => setLinked(true)); // "악보에 맞추기" in the pop-out window: also turns 싱크 back on
  tauri.event.listen('media-error', (e) => player?.report && player.onerror?.(new Error(e.payload)));
}

function renderSyncSum() {
  const sync = sources[selected]?.sync;
  if (sync) $('sync-sum').textContent = t('sync.sum', { start: M.fmtSec(sync.start), end: sync.end == null ? t('sync.sumAuto') : M.fmtSec(sync.end) });
}

// Score loaded: show the preset's media, or start empty for a plain file; saved: a tab's own state coming back.
function applyMedia(p, saved) {
  revokeBlobs(sources, {});
  if (draft) revokeBlobs(draft, {});
  draft = null;
  if (saved) ({ presetId, presetOpenedAt, sources, selected, synthOn, linked, mTitle, mGenre, mKey, mTempo } = saved);
  else {
    presetId = p?.id ?? null;
    presetOpenedAt = p ? Date.now() : 0;
    sources = Object.fromEntries((p?.sources || []).map((s) => [s.slot, { ...s, sync: { ...NO_SYNC, ...s.sync } }]));
    Object.values(sources).forEach(nameYouTube); // saved before titles were fetched
    selected = p?.selected && sources[p.selected] ? p.selected : '';
    synthOn = p ? !!p.synthOn : prefs.synth;
    linked = p?.linked !== false;
    mTitle = p?.title || '';
    mGenre = p?.genre || '';
    mKey = p?.key || '';
    mTempo = p?.tempo ?? null;
  }
  $('m-title').placeholder = $('title').textContent;
  Object.assign(follow, { song: 0, len: 0, at: performance.now() });
  renderMedia();
  loadPlayer();
  if (p) savePresetSoon(); // records the new openedAt
}

// Blob URLs (phone/browser files) in `from` that `keep` no longer uses.
function revokeBlobs(from, keep) {
  const kept = new Set(Object.values(keep).map((s) => s.blob));
  for (const s of Object.values(from)) if (s.blob && !kept.has(s.blob)) URL.revokeObjectURL(s.blob);
}

// Media tab: view mode (title line, source picker, video) or the edit form (title, genre, 4 sources, Save/Cancel).
// With no sources yet the form is all there is.
const hasSources = (map) => M.SLOTS.some((s) => map[s]);
function renderMedia() {
  if (!draft && !hasSources(sources)) startEdit(false);
  const editing = !!draft;
  $('m-form').hidden = !editing;
  $('m-view').hidden = editing;
  $('m-cancel').hidden = !hasSources(sources); // nothing to go back to
  $('m-delete').hidden = presetId == null; // a preset not saved yet has nothing to delete
  $('m-name').textContent = mTitle || $('title').textContent;
  $('m-genre-label').textContent = mGenre;
  $('m-key-label').textContent = mKey;
  $('m-tempo-label').textContent = tempoText(mTempo);
  const sub = $('stage').querySelector('.ac-sub');
  if (sub) sub.textContent = mSub();
  const sel = $('m-source');
  sel.replaceChildren(new Option(t('m.none'), ''));
  for (const slot of M.SLOTS.filter((s) => sources[s])) {
    const ok = !!mediaUrl(sources[slot]);
    const o = new Option(ok ? M.sourceLabel(sources[slot]) : t('m.repick', { label: M.sourceLabel(sources[slot]) }), slot);
    o.disabled = !ok;
    sel.append(o);
  }
  sel.value = selected;
}

// Key select: none, major and minor in circle-of-fifths order. Empty key preselects the score's own (saved only with the form);
// a stored value outside the list stays as an extra option.
function fillKeys() {
  const sel = $('m-key');
  const group = (label, minor) => {
    const g = document.createElement('optgroup');
    g.label = t(label);
    for (const n of [0, 1, 2, 3, 4, 5, 6, 7, -1, -2, -3, -4, -5, -6, -7]) g.append(new Option(M.keyName(n, minor), M.keyName(n, minor)));
    return g;
  };
  sel.replaceChildren(new Option(t('m.keyNone'), ''), group('m.major', false), group('m.minor', true));
  const mb = score()?.masterBars[0];
  const v = mKey || (mb ? M.keyName(mb.keySignature, mb.keySignatureType === 1) : '');
  if (v && ![...sel.options].some((o) => o.value === v)) sel.append(new Option(v, v));
  sel.value = v;
}

function startEdit(focus) {
  draft = { ...sources }; // same objects: a slot left alone keeps its sync points
  $('m-title').value = mTitle;
  $('m-genre').value = mGenre;
  fillKeys();
  // Empty tempo shows the score's own (saved only with the form).
  $('m-tempo').value = mTempo ?? (Math.round(score()?.tempo) || '');
  renderSlots();
  if (focus) {
    renderMedia();
    $('m-title').focus();
  }
}

function endEdit() {
  draft = null;
  renderMedia();
  (hasSources(sources) ? $('m-edit') : $('m-title')).focus();
}

$('m-edit').addEventListener('click', () => startEdit(true));
$('m-cancel').addEventListener('click', () => {
  revokeBlobs(draft, sources);
  endEdit();
});
$('m-form').addEventListener('submit', (e) => {
  e.preventDefault();
  revokeBlobs(sources, draft);
  const before = sources[selected];
  sources = draft;
  mTitle = $('m-title').value.trim();
  mGenre = $('m-genre').value.trim();
  mKey = $('m-key').value.trim();
  const bpm = Math.round(Number($('m-tempo').value));
  mTempo = bpm >= 20 && bpm <= 400 ? bpm : null;
  if (!sources[selected]) selected = '';
  if (!selected) selected = M.SLOTS.find((s) => sources[s] && mediaUrl(sources[s])) || '';
  if (sources[selected] !== before) loadPlayer();
  endEdit();
  if (noScore()) blankTitle();
  savePresetSoon();
});

// Deleting the preset keeps the score open and returns to the virtual instrument.
$('m-delete').addEventListener('click', async () => {
  if (!(await confirmDelete(t('preset.confirmDelete')))) return $('m-delete').focus();
  clearTimeout(saveTimer);
  await saving; // a save still in flight would bring it back
  await removePreset(presetId).catch(() => {});
  revokeBlobs(sources, {});
  revokeBlobs(draft, {});
  presetId = null;
  presetOpenedAt = 0;
  sources = {};
  draft = null;
  selected = '';
  synthOn = false;
  linked = true;
  mTitle = mGenre = mKey = '';
  mTempo = null;
  loadPlayer();
  renderMedia();
  $('m-title').focus();
  showRecent();
});

// Desktop: the preset as saved (the form is saved first, like 저장) into a file of the user's choosing.
$('m-export').hidden = !desktopApp;
$('m-export').addEventListener('click', async () => {
  $('m-form').requestSubmit();
  if (!active) return;
  const name = (mTitle || (loaded ? M.stripExt(loaded.name) : t('untitled'))).replace(/[\\/:*?"<>|]/g, '_') + '.json';
  try {
    if (await tauri.core.invoke('preset_export', { name, json: presetToJson(presetNow()) })) toast(t('preset.saved'));
  } catch (e) {
    toast(t('err.presetSave', { e }));
  }
});

// Edit form only: changes go to the draft until Save.
function setSource(slot, src) {
  if (src) draft[slot] = src;
  else delete draft[slot];
  if (src && !$('m-title').value.trim()) $('m-title').value = M.titleFrom(src);
  renderSlots();
  if (src) nameYouTube(src);
}

// A YouTube source is named by its id until the video's title arrives; the preset keeps the title after that.
function nameYouTube(src) {
  if (src.kind === 'youtube' && src.name === src.id) M.youtubeTitle(src.id).then((t) => nameSource(src, t));
}
function nameSource(src, t) {
  if (!t || src.name !== src.id) return;
  src.name = t;
  if (draft) {
    $('m-title').value = M.nextTitle($('m-title').value, src.id, t); // a title typed meanwhile stays
    renderSlots();
  }
  if (Object.values(sources).includes(src)) {
    if (mTitle === src.id) mTitle = t;
    savePresetSoon();
  }
  renderMedia();
}

const FOLDER_ICON = '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7.5A2.5 2.5 0 0 1 5.5 5H9l2 2h7.5A2.5 2.5 0 0 1 21 9.5v7a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 16.5z" /></svg>';

function renderSlots() {
  $('slots').replaceChildren(...M.SLOTS.map(slotRow));
}

// A chosen source shows its name only (a link's address never shows); to change it, clear it first.
const KIND_ICON = {
  youtube: '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5.5" width="18" height="13" rx="3.5" /><path class="f" d="M10 9.2v5.6l4.8-2.8z" /></svg>',
  url: '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1" /></svg>',
  file: '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5" /></svg>',
};

function slotRow(slot) {
  const src = draft[slot];
  const row = document.createElement('div');
  row.className = 'slot';
  const label = document.createElement('label');
  label.textContent = M.slotName(slot);
  row.append(label);
  if (src) {
    const set = document.createElement('span');
    set.className = 'slot-set';
    set.innerHTML = KIND_ICON[src.kind];
    const name = document.createElement('span');
    name.textContent = M.sourceName(src);
    set.append(name);
    const clear = document.createElement('button');
    clear.type = 'button';
    clear.className = 'tool';
    clear.id = 'clr-' + slot;
    clear.innerHTML = X_ICON;
    clear.title = t('slot.clear');
    clear.setAttribute('aria-label', t('slot.clearLabel', { slot: M.slotName(slot) }));
    clear.addEventListener('click', () => {
      setSource(slot, null);
      $('src-' + slot).focus();
    });
    row.append(set, clear);
    if (!mediaUrl(src)) {
      const warn = document.createElement('small');
      warn.className = 'slot-warn';
      warn.textContent = t('slot.repick');
      row.append(warn);
    }
    return row;
  }
  const input = document.createElement('input');
  input.id = label.htmlFor = 'src-' + slot;
  input.type = 'url';
  input.placeholder = 'URL';
  input.autocomplete = 'off';
  input.spellcheck = false;
  // Pasting takes the link at once; typing takes it on Enter or leaving the box.
  const take = () => {
    const text = input.value.trim();
    if (!text || draft[slot]) return;
    const parsed = M.parseSource(text);
    if (!parsed) {
      toast(t('slot.badUrl'));
      input.value = '';
      return;
    }
    setSource(slot, { slot, ...parsed, sync: { ...NO_SYNC } });
    $('clr-' + slot).focus();
  };
  input.addEventListener('change', take);
  input.addEventListener('paste', () => setTimeout(take));
  const pick = document.createElement('button');
  pick.type = 'button';
  pick.className = 'tool';
  pick.innerHTML = FOLDER_ICON;
  pick.title = t('slot.pick');
  pick.setAttribute('aria-label', t('slot.pickLabel', { slot: M.slotName(slot) }));
  pick.addEventListener('click', () => pickFile(slot));
  row.append(input, pick);
  return row;
}

// Same file name again (e.g. re-picked on a phone) keeps its sync points.
const keepSync = (slot, name) => (draft[slot]?.name === name ? draft[slot].sync : { ...NO_SYNC });

async function pickFile(slot) {
  const exts = M.isVideoSlot(slot) ? M.VIDEO_EXTS : [...M.AUDIO_EXTS, ...M.VIDEO_EXTS];
  if (tauri?.dialog) {
    const path = await tauri.dialog.open({ filters: [{ name: M.slotName(slot), extensions: exts }] }).catch((e) => toast(String(e)));
    if (typeof path === 'string') setSource(slot, { slot, kind: 'file', path, name: M.baseName(path), sync: keepSync(slot, M.baseName(path)) });
    return;
  }
  const input = $('media-file');
  input.accept = exts.map((x) => '.' + x).join(',');
  input.dataset.slot = slot;
  input.click();
}
$('media-file').addEventListener('change', (e) => {
  const file = e.target.files[0];
  const slot = e.target.dataset.slot;
  e.target.value = '';
  if (file) setSource(slot, { slot, kind: 'file', name: file.name, blob: URL.createObjectURL(file), sync: keepSync(slot, file.name) });
});

$('m-source').addEventListener('change', (e) => {
  selected = e.target.value;
  loadPlayer();
  savePresetSoon();
});
// ---- presets: saved on Save in the edit form, and when the source, sync or virtual instrument changes
let saveTimer = 0;
let saving = Promise.resolve();
let warnedBig = false;
function savePresetSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(persistPreset, 400);
}
// The preset as it stands. The score by its path when the app knows it, else its bytes.
function presetNow() {
  const now = Date.now();
  const preset = {
    title: mTitle,
    genre: mGenre,
    key: mKey,
    tempo: mTempo,
    // media-only: none, or the lost one (kept for 다시 연결)
    score: !loaded ? (active?.lost ?? null) : loaded.path ? { name: loaded.name, path: loaded.path } : { name: loaded.name, size: loaded.size, bytes: loaded.bytes },
    sources: M.SLOTS.filter((s) => sources[s]).map((s) => {
      const { blob, ...keep } = sources[s]; // blob URLs die with the session
      return keep;
    }),
    selected,
    synthOn,
    linked,
    updatedAt: now,
    openedAt: (presetOpenedAt ||= now),
  };
  if (presetId != null) preset.id = presetId;
  return preset;
}
// Taken now, written in turn: the tab may be left before the write. The id is read at write time (a first save
// still in flight gives it) and goes back to the tab it belongs to.
function persistPreset() {
  clearTimeout(saveTimer);
  saveTimer = 0;
  if (!active || (presetId == null && !M.SLOTS.some((s) => sources[s]))) return;
  if (loaded && !loaded.path && loaded.size > MAX_BYTES) {
    if (!warnedBig) toast(t('preset.tooBig'));
    warnedBig = true;
    return;
  }
  const doc = active;
  const preset = presetNow();
  saving = saving.then(async () => {
    const id = doc === active ? presetId : doc.presetId;
    if (id == null) delete preset.id;
    else preset.id = id;
    try {
      const saved = await savePreset(preset);
      if (doc !== active) doc.presetId = saved;
      else {
        presetId = saved;
        $('m-delete').hidden = false;
      }
      saveTabs(); // the tab now reopens as its preset
    } catch {} // no IndexedDB: media still works for this session
  });
}

// ---- panel tabs [음원 | 트랙]
const tabs = [$('tab-media'), $('tab-tracks')];
function selectTab(tab, focus, keep) {
  if (keep) savePrefs({ tab: tab.id.slice(4) }); // 'tab-media' -> 'media'
  for (const t of tabs) {
    const on = t === tab;
    t.setAttribute('aria-selected', String(on));
    t.tabIndex = on ? 0 : -1;
    $(t.getAttribute('aria-controls')).hidden = !on;
  }
  if (focus) tab.focus();
}
for (const t of tabs) {
  t.addEventListener('click', () => selectTab(t, false, true));
  t.addEventListener('keydown', (e) => {
    const i = tabs.indexOf(t);
    const j = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
    if (j === undefined) return;
    e.preventDefault();
    selectTab(tabs[(j + tabs.length) % tabs.length], true, true);
  });
}

// ---- sync dialog: per source, "score start = media X s" and "score end = media Y s"
let preview = null;
let previewSlot = '';
let drafts = {}; // slot -> { start, end } edited but not saved yet
let scrubbing = false;
const syncMsg = (text) => ($('sync-msg').textContent = text);

// BPM block: the score as a block of fixed length on the media. Its length (s at speed 1) and own tempo; null until known.
function scoreBase() {
  return follow.len > 0 && api.score?.tempo > 0 ? { len: follow.len / 1000, tempo: api.score.tempo } : null;
}
function round1(x) {
  return Math.round(x * 10) / 10;
}
function round2(x) {
  return Math.round(x * 100) / 100;
}
// The BPM a sync range plays the score at; null with no end (the score's own pace) or no score yet.
function syncBpm(sync) {
  const b = scoreBase();
  return b && sync?.end != null && sync.end > sync.start ? M.bpmFromRange(sync.start, sync.end, b.len, b.tempo) : null;
}
// The end for bpm with the start kept.
function bpmEnd(sync, bpm) {
  const b = scoreBase();
  return round2(M.endFromBpm(sync.start, b.len, b.tempo, bpm));
}
// A dialog draft from saved points. No end yet: the block starts at the preset's tempo (the song's) when it differs.
function firstDraft(sync) {
  const b = scoreBase();
  if (sync.end != null || !b || !(mTempo >= 20) || Math.abs(mTempo - b.tempo) < 0.05) return { ...sync };
  return { start: sync.start, end: bpmEnd(sync, mTempo) };
}
// BPM field from the draft: its range's BPM, or with no end the score's own tempo.
function showBpm(d) {
  const b = scoreBase();
  $('sync-bpm').disabled = !b;
  for (const el of $('sync').querySelectorAll('[data-bpm]')) el.disabled = !b;
  $('sync-bpm').value = b ? String(round1(syncBpm(d) ?? b.tempo)) : '';
}

$('sync-open').addEventListener('click', () => {
  const sel = $('sync-source');
  sel.replaceChildren(...M.SLOTS.filter((s) => sources[s] && mediaUrl(sources[s])).map((s) => new Option(M.sourceLabel(sources[s]), s)));
  if (!sel.options.length) return toast(t('sync.none'));
  api.pause();
  player?.pause(); // the preview plays now, and the sync loop drives it while the dialog is open
  sel.value = sources[selected] ? selected : sel.options[0].value;
  drafts = {};
  follow.guard = 0; // a seek of the panel's media: nothing to do with the preview
  $('sync').showModal();
  loadPreview();
  updateSynth(); // the score is heard along with the preview
  requestAnimationFrame(tickPreview);
});

// Field values -> { start, end } or an error message.
function readSync() {
  const start = $('sync-start').value === '' ? 0 : Number($('sync-start').value);
  const end = $('sync-end').value === '' ? null : Number($('sync-end').value);
  if (!(start >= 0) || (end != null && !(end >= 0))) return t('sync.errSec');
  if (end != null && end <= start) return t('sync.errOrder');
  return { start: Math.round(start * 100) / 100, end: end == null ? null : Math.round(end * 100) / 100 };
}

function loadPreview() {
  preview?.destroy();
  previewSlot = $('sync-source').value;
  const src = sources[previewSlot];
  const d = (drafts[previewSlot] ??= firstDraft(src.sync));
  $('sync-start').value = d.start.toFixed(2);
  $('sync-end').value = d.end == null ? '' : d.end.toFixed(2);
  showBpm(d);
  const stage = $('sync-stage');
  stage.replaceChildren();
  stage.hidden = !showsPicture(previewSlot, src);
  const p = (preview = M.createPlayer(src, mediaUrl(src), M.isVideoSlot(previewSlot)));
  p.lead = 0; // the sync loop's seek lead (syncMedia)
  p.volume(mediaVol());
  if (!stage.hidden) stage.append(p.el);
  syncMsg('');
  p.onerror = (e) => syncMsg(e.message);
  p.ready.then(
    () => preview === p && ((p.live = true), p.volume(mediaVol()), p.seek(d.start)),
    (e) => preview === p && syncMsg(e.message),
  );
}

$('sync-source').addEventListener('change', (e) => {
  api.pause(); // a check playing stops with its media
  const d = readSync();
  if (typeof d === 'string') {
    e.target.value = previewSlot;
    return syncMsg(d);
  }
  drafts[previewSlot] = d;
  loadPreview();
});

function tickPreview() {
  if (!$('sync').open || !preview) return;
  const d = drafts[previewSlot];
  // a check's seek still landing: show where it goes, not the old spot the media may still answer
  const now = guarding() ? M.mediaTime(songMs(), follow.len, d) : preview.time();
  const dur = preview.duration();
  const pos = $('sync-pos');
  pos.max = String(dur || 0);
  if (!scrubbing) pos.value = String(now);
  $('sync-time').textContent = M.fmtSec(now);
  const playing = !preview.paused();
  $('sync-play').classList.toggle('playing', playing);
  $('sync-play').setAttribute('aria-label', t(playing ? 'pause' : 'sync.preview'));
  for (const [id, field] of [['mark-start', 'sync-start'], ['mark-end', 'sync-end']]) {
    const v = $(field).value;
    $(id).hidden = !dur || v === '' || !(Number(v) <= dur);
    $(id).style.left = `${(Number(v) / dur) * 100}%`;
  }
  // the block: [start, end], or with no end the score's own length
  const b = scoreBase();
  const end = d.end ?? (b && d.start + b.len);
  $('sync-strip').hidden = !dur || end == null;
  if (dur && end != null) {
    const blk = $('sync-block');
    blk.style.left = `${(d.start / dur) * 100}%`;
    blk.style.width = `${((end - d.start) / dur) * 100}%`;
    blk.setAttribute('aria-valuemax', dur.toFixed(2));
    blk.setAttribute('aria-valuenow', d.start.toFixed(2));
    blk.setAttribute('aria-valuetext', t('sync.sum', { start: M.fmtSec(d.start), end: M.fmtSec(end) }));
    $('sync-now').style.left = `${(Math.min(now, dur) / dur) * 100}%`;
  }
  requestAnimationFrame(tickPreview);
}

$('sync-play').addEventListener('click', () => {
  if (follow.playing) return api.pause(); // a check: both stop (syncMedia pauses the preview)
  if (preview?.paused()) preview.play();
  else preview?.pause();
});
$('sync-pos').addEventListener('input', (e) => {
  scrubbing = true;
  preview?.seek(Number(e.target.value));
});
$('sync-pos').addEventListener('change', () => (scrubbing = false));
for (const b of document.querySelectorAll('[data-here]')) {
  b.addEventListener('click', () => {
    if (!preview) return;
    $(b.dataset.here).value = preview.time().toFixed(2);
    $(b.dataset.here).dispatchEvent(new Event('input'));
  });
}
// Field edits go to the draft at once (the sync loop and the block use it): a new start moves the whole block.
$('sync-start').addEventListener('input', (e) => {
  const d = drafts[previewSlot];
  const v = Number(e.target.value);
  if (e.target.value === '' || !(v >= 0)) return;
  if (d.end != null) {
    d.end = round2(d.end + v - d.start);
    $('sync-end').value = d.end.toFixed(2);
  }
  d.start = round2(v);
});
// A new end: the BPM follows.
$('sync-end').addEventListener('input', (e) => {
  const d = drafts[previewSlot];
  const v = Number(e.target.value);
  if (e.target.value === '') d.end = null;
  else if (v > d.start) d.end = round2(v);
  else return;
  showBpm(d);
});
// A new BPM: the start stays, the end moves. Clamped to 20..400 when the field is left.
function setDraftBpm(bpm) {
  const d = drafts[previewSlot];
  d.end = bpmEnd(d, bpm);
  $('sync-end').value = d.end.toFixed(2);
}
$('sync-bpm').addEventListener('input', (e) => {
  const v = Number(e.target.value);
  if (scoreBase() && e.target.value !== '' && v >= 20 && v <= 400) setDraftBpm(v);
});
$('sync-bpm').addEventListener('change', (e) => {
  const v = Number(e.target.value);
  if (scoreBase() && e.target.value !== '' && Number.isFinite(v)) setDraftBpm(M.clampBpm(v));
  showBpm(drafts[previewSlot]);
});
for (const b of $('sync').querySelectorAll('[data-bpm]')) {
  b.addEventListener('click', () => {
    const d = drafts[previewSlot];
    const bpm = syncBpm(d) ?? scoreBase()?.tempo;
    if (bpm == null) return;
    setDraftBpm(M.clampBpm(bpm + Number(b.dataset.bpm)));
    showBpm(d);
    setScoreSpeed(scoreSpeed(), true); // a check playing: at the new speed at once
  });
}

// The block: dragging it (or arrow keys, Shift ×10) moves the start, the end keeps its distance.
function setBlockStart(v) {
  $('sync-start').value = round2(Math.min(preview?.duration() || Infinity, Math.max(0, v))).toFixed(2);
  $('sync-start').dispatchEvent(new Event('input'));
}
let blockDrag = null;
$('sync-block').addEventListener('pointerdown', (e) => {
  const dur = preview?.duration();
  if (!dur || e.button > 0) return;
  blockDrag = { x: e.clientX, start: drafts[previewSlot].start, perPx: dur / $('sync-strip').clientWidth };
  e.currentTarget.setPointerCapture(e.pointerId);
});
$('sync-block').addEventListener('pointermove', (e) => blockDrag && setBlockStart(blockDrag.start + (e.clientX - blockDrag.x) * blockDrag.perPx));
for (const ev of ['pointerup', 'pointercancel']) $('sync-block').addEventListener(ev, () => (blockDrag = null));
$('sync-block').addEventListener('keydown', (e) => {
  const dir = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[e.key];
  if (!dir) return;
  e.preventDefault();
  setBlockStart(drafts[previewSlot].start + dir * (e.shiftKey ? 1 : 0.1));
});

// 시작 확인 / 끝 확인: the score from bar 1 / from its last 4 bars, the preview along with it at the draft's points.
function checkFrom(tick) {
  const d = readSync();
  if (typeof d === 'string') return syncMsg(d);
  syncMsg('');
  drafts[previewSlot] = d;
  api.tickPosition = tick; // reported as a seek: syncMedia lines the preview up
  api.play();
}
$('sync-check-start').addEventListener('click', () => checkFrom(0));
$('sync-check-end').addEventListener('click', () => {
  const bars = api.tickCache?.masterBars || [];
  checkFrom(bars.length ? bars[Math.max(0, bars.length - 4)].start : 0);
});

$('sync-reset').addEventListener('click', () => {
  $('sync-start').value = '0.00';
  $('sync-end').value = '';
  drafts[previewSlot] = { ...NO_SYNC };
  showBpm(drafts[previewSlot]);
  syncMsg('');
});
$('sync-form').addEventListener('submit', (e) => {
  const d = readSync();
  if (typeof d === 'string') {
    e.preventDefault();
    return syncMsg(d);
  }
  drafts[previewSlot] = d;
  for (const [slot, sync] of Object.entries(drafts)) if (sources[slot]) sources[slot].sync = sync;
  renderSyncSum();
  savePresetSoon(); // the close below lines the panel's media up
});
$('sync').addEventListener('close', () => {
  preview?.destroy();
  preview = null;
  scrubbing = false;
  blockDrag = null;
  if (follow.playing) {
    api.pause(); // a check stops here; its report comes later
    Object.assign(follow, { song: songMs(), at: performance.now(), playing: false });
  }
  updateSynth();
  syncMedia(true); // back to the panel's media, at the score's spot
});

reopenTabs(); // last: every handler above is in place
