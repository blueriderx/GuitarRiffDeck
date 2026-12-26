// Recently opened files and presets. Webview file inputs give no path, so recent files keep their bytes in IndexedDB.
// Presets: files in the app (src-tauri/src/presets.rs), IndexedDB in a plain browser.
// Every call may reject (no IndexedDB, private mode): callers ignore it and the app just shows no list.
import { fmtDate, t as tr } from './i18n.js';
import { SLOTS } from './media.js';

const MAX = 10;
export const MAX_BYTES = 5 * 1024 * 1024;

let conn;
function db() {
  return (conn ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('gpview', 2);
    // v1 had only 'recent'; upgrading adds 'presets' and keeps the recent list.
    req.onupgradeneeded = () => {
      const d = req.result;
      if (!d.objectStoreNames.contains('recent')) d.createObjectStore('recent', { keyPath: 'key' });
      if (!d.objectStoreNames.contains('presets')) d.createObjectStore('presets', { keyPath: 'id', autoIncrement: true });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }));
}

async function tx(mode, fn, store = 'recent') {
  const t = (await db()).transaction(store, mode);
  const req = fn(t.objectStore(store));
  return new Promise((resolve, reject) => {
    t.oncomplete = () => resolve(req?.result);
    t.onerror = t.onabort = () => reject(t.error);
  });
}

const newestFirst = (a, b) => b.openedAt - a.openedAt;

export const listRecent = async () => (await tx('readonly', (s) => s.getAll())).sort(newestFirst);

export const removeRecent = (key) => tx('readwrite', (s) => s.delete(key));
export const clearRecent = () => tx('readwrite', (s) => s.clear());

// item: { name, size, bytes, title? }. Same name+size = same file: reopening moves it to the top.
export function saveRecent(item) {
  if (item.size > MAX_BYTES) return Promise.resolve();
  return tx('readwrite', (s) => {
    s.put({ ...item, key: `${item.name}|${item.size}`, openedAt: Date.now() });
    s.getAll().onsuccess = (e) => {
      for (const old of e.target.result.sort(newestFirst).slice(MAX)) s.delete(old.key);
    };
  });
}

// Preset: { id?, title, genre, key, score: { name, path } | { name, size, bytes } | null (media only), sources: [...], selected, synthOn, linked, updatedAt, openedAt }.
// score.path: file path (desktop) or content:// URI (Android); bytes only where no path is known (browser, older presets).
const native = globalThis.__TAURI__?.core;
const idbPresets = () => tx('readonly', (s) => s.getAll(), 'presets');
let moved = null;

export async function listPresets() {
  if (!native) return (await idbPresets()).sort(newestFirst);
  const read = async () =>
    (await native.invoke('presets_list')).flatMap(([id, json]) => {
      const p = presetFromJson(json);
      return p ? [{ ...p, id }] : [];
    });
  let list = await read();
  if (await (moved ??= movePresets(list).catch(() => false))) list = await read(); // write failed: IndexedDB kept, tried next launch
  return list.sort(newestFirst);
}

// Presets of earlier versions (IndexedDB) become files once; the store is cleared only after every file is written.
async function movePresets(have) {
  const old = await idbPresets().catch(() => []);
  if (!old.length) return false;
  const ids = new Set(have.map((p) => p.id));
  for (const p of old) if (!ids.has(String(p.id))) await native.invoke('preset_save', { id: String(p.id), json: presetToJson(p) });
  await tx('readwrite', (s) => s.clear(), 'presets');
  return true;
}

// Resolves to the preset id (new ones get one: from the store, or a fresh file name).
export async function savePreset(p) {
  if (!native) return tx('readwrite', (s) => s.put(p), 'presets');
  const id = String(p.id ?? newId());
  await native.invoke('preset_save', { id, json: presetToJson(p) });
  return id;
}
export const removePreset = (id) => (native ? native.invoke('preset_remove', { id: String(id) }) : tx('readwrite', (s) => s.delete(id), 'presets'));

// File-name-safe and unique enough for one user's presets (presets.rs accepts [A-Za-z0-9_-]).
export const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

export function toB64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
export const fromB64 = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

// Preset file text: readable JSON, score bytes (if any) as base64; the id is the file name, not stored inside.
export function presetToJson({ id, ...p }) {
  const score = p.score?.bytes ? { ...p.score, bytes: toB64(p.score.bytes) } : (p.score ?? null);
  return JSON.stringify({ ...p, score }, null, 2);
}

const KINDS = ['file', 'url', 'youtube'];
const str = (v) => (typeof v === 'string' ? v : '');
const num = (v) => (Number.isFinite(v) ? v : 0);
const okSource = (x) =>
  SLOTS.includes(x?.slot) && KINDS.includes(x.kind) && typeof x.name === 'string' && (x.sync == null || (typeof x.sync === 'object' && typeof (x.sync.start ?? 0) === 'number'));

// Preset file text -> preset (score bytes back to a Uint8Array), or null when it is not a preset (imported files too).
export function presetFromJson(text) {
  let p;
  try {
    p = JSON.parse(text);
  } catch {
    return null;
  }
  const s = p?.score;
  const sources = p?.sources ?? [];
  if (!p || typeof p !== 'object' || Array.isArray(p)) return null;
  // no score (null or missing): a media-only preset, known as one by its sources list (any other JSON object is not)
  if (s == null ? !Array.isArray(p.sources) : typeof s.name !== 'string' || !(typeof s.path === 'string' || typeof s.bytes === 'string')) return null;
  if (!Array.isArray(sources) || !sources.every(okSource)) return null;
  const score = s == null ? null : { name: s.name };
  if (typeof s?.path === 'string') score.path = s.path;
  if (typeof s?.bytes === 'string') {
    try {
      score.bytes = fromB64(s.bytes);
    } catch {
      return null;
    }
    score.size = score.bytes.length;
  }
  return { ...p, title: str(p.title), genre: str(p.genre), key: str(p.key), tempo: Number.isInteger(p.tempo) && p.tempo >= 20 && p.tempo <= 400 ? p.tempo : null, score, sources, selected: str(p.selected), synthOn: !!p.synthOn, linked: p.linked !== false, updatedAt: num(p.updatedAt), openedAt: num(p.openedAt) };
}

// "방금", "3분 전", "2시간 전", "어제", "3월 5일", "2024년 3월 5일" (English: "just now", "3 min ago", ..., "Mar 5, 2024")
export function ago(t, now = Date.now()) {
  const min = Math.floor((now - t) / 60000);
  if (min < 1) return tr('ago.now');
  if (min < 60) return tr('ago.min', { n: min });
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  if (t >= today) return tr('ago.hour', { n: Math.floor(min / 60) });
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  if (t >= yesterday) return tr('ago.yesterday');
  const d = new Date(t);
  return fmtDate(d, d.getFullYear() !== today.getFullYear());
}
