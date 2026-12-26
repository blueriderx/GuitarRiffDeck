// Pop-out tuner window (desktop app): its own microphone, stopped when the window goes.
import { createTunerUI } from './tuner-ui.js';
import { popPage } from './pop.js';

let ui;
const { prefs, save } = popPage('tuner.title', () => ui?.relabel());
ui = createTunerUI(document.getElementById('tuner'), { prefs: () => prefs, save });
ui.open();
addEventListener('pagehide', () => ui.close());
