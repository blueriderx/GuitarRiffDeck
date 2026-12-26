// Pop-out metronome/tuner windows (desktop app): language and theme follow the main window, which keeps the settings.
import './style.css';
import { applyI18n, setLang, t } from './i18n.js';
import { applyTheme } from './controls.js';
import { loadSettings } from './settings.js';

// onLang: texts the page sets from code, after a language change.
export function popPage(titleKey, onLang) {
  const { event } = window.__TAURI__;
  const prefs = loadSettings(); // same origin as the main window: its saved settings
  const relabel = (lang) => {
    setLang(lang);
    applyI18n(document);
    document.title = t(titleKey);
    onLang?.();
  };
  relabel(prefs.lang);
  event.listen('lang', ({ payload }) => relabel(payload));
  // The saved theme (read again when the window comes to the front: 설정 is in the main window), else the OS.
  const theme = () => applyTheme(loadSettings().theme);
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', theme);
  addEventListener('focus', theme);
  // Saved by the main window: writing them here too would race its own saves of the whole settings object.
  const save = (patch) => {
    Object.assign(prefs, patch);
    event.emit('prefs', patch);
  };
  return { event, prefs, save };
}
