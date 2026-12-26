// Pop-out metronome window (desktop app). Its own clicks run here; the score's state comes from the main window
// ('metro-score'), which also switches its 메트로놈 chip for a linked run ('metro-link') and sets that click's volume ('metro-vol').
import { createMetroUI } from './metro-ui.js';
import { popPage } from './pop.js';

const { event, prefs, save } = popPage('metro.title');
const ui = createMetroUI(document.getElementById('metro'), {
  prefs: () => prefs,
  save,
  link: (on) => event.emit('metro-link', on),
  linkedVol: (v) => {
    prefs.metronomeVolume = v;
    event.emit('metro-vol', v);
  },
  keyRoot: document,
});
event.listen('metro-score', ({ payload: s }) => {
  prefs.metronomeVolume = s.clickVol;
  ui.setScore(s);
});
ui.open();
event.emit('metro-hello'); // the main window answers with 'metro-score'
