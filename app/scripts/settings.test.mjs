// node scripts/settings.test.mjs
import assert from 'node:assert/strict';
import { clampWidth, DEFAULTS, fontName, isFontName, readSettings } from '../src/settings.js';

// nothing stored, or damaged: defaults
assert.deepEqual(readSettings(null), DEFAULTS);
assert.deepEqual(readSettings('{not json'), DEFAULTS);
assert.deepEqual(readSettings('[1,2]').speed, 100);
assert.deepEqual(readSettings('"x"'), DEFAULTS);
console.log('ok defaults');

// good values come back; unknown keys are dropped
const good = { view: 3, layout: 1, zoom: 1.25, speed: 75, volume: 40, mediaVolume: 0, loop: true, metronome: true, countin: false, fret: true, panelOpen: false, tab: 'media', panelWidth: 380, synth: true, junk: 1,
  lang: 'en', theme: 'dark', barsPerRow: 4, scroll: 0, metronomeVolume: 35, countInVolume: 0, soundFont: 'GeneralUser-GS.sf2', reopenTabs: true, lastTabs: { tabs: [{ path: '/a/b.gp' }, { preset: 'kx12' }, { preset: 3 }], active: 1 },
  metroBpm: 300, metroBeats: 12, metroAccent: false, metroSub: 3, metroVol: 0, tunerMode: 'bass5', tunerA4: 432 };
const { junk, ...kept } = good;
assert.deepEqual(readSettings(JSON.stringify(good)), kept);
console.log('ok round trip');

// each bad value falls back on its own, the rest stay
const bad = readSettings(JSON.stringify({ view: 1, layout: '1', zoom: 0.7, speed: 77, loop: 'yes', panelOpen: 1, tab: 'x', panelWidth: 100, metronome: true }));
assert.equal(bad.view, 0);
assert.equal(bad.layout, 0);
assert.equal(bad.zoom, null);
assert.equal(bad.speed, 100);
assert.equal(bad.loop, false);
assert.equal(bad.panelOpen, null);
assert.equal(bad.tab, null);
assert.equal(bad.panelWidth, null);
assert.equal(bad.metronome, true);
assert.equal(readSettings('{"speed":300}').speed, 100);
assert.equal(readSettings('{"speed":25}').speed, 25);
assert.equal(readSettings('{"volume":0}').volume, 0);
assert.equal(readSettings('{"volume":105}').volume, 100);
assert.equal(readSettings('{"volume":33}').volume, 100); // not a 5 % step
assert.equal(readSettings('{"mediaVolume":-5}').mediaVolume, 100);
assert.equal(readSettings('{"mediaVolume":"50"}').mediaVolume, 100);
assert.equal(readSettings('{"panelWidth":1e9}').panelWidth, null);
// settings screen values
const bad2 = readSettings(JSON.stringify({ lang: 'it', theme: 'blue', barsPerRow: 7, scroll: 3, metronomeVolume: 101, countInVolume: 12, soundFont: '../x.sf2', reopenTabs: 1 }));
for (const k of ['lang', 'theme', 'barsPerRow', 'scroll', 'metronomeVolume', 'countInVolume', 'soundFont', 'reopenTabs']) assert.equal(bad2[k], DEFAULTS[k], k);
assert.equal(readSettings('{"barsPerRow":-1}').barsPerRow, -1);
assert.equal(readSettings('{"scroll":2}').scroll, 2);
const tabsOf = (v) => readSettings(JSON.stringify({ lastTabs: v })).lastTabs;
assert.equal(tabsOf({ tabs: [{ path: 'x' }], active: 1 }), null); // active out of range
assert.equal(tabsOf({ tabs: [{ name: 'x' }], active: 0 }), null); // neither path nor preset
assert.equal(tabsOf({ tabs: [], active: 0 }), null);
assert.equal(tabsOf([{ path: 'x' }]), null);
assert.deepEqual(tabsOf({ tabs: [{ preset: 'a' }], active: 0 }), { tabs: [{ preset: 'a' }], active: 0 });
// 메트로놈 screen
const bad3 = readSettings(JSON.stringify({ metroBpm: 19, metroBeats: 0, metroAccent: 'no', metroSub: 1, metroVol: 82 }));
for (const k of ['metroBpm', 'metroBeats', 'metroAccent', 'metroSub', 'metroVol']) assert.equal(bad3[k], DEFAULTS[k], k);
assert.equal(readSettings('{"metroBpm":301}').metroBpm, 120);
assert.equal(readSettings('{"metroBpm":72.5}').metroBpm, 120);
assert.equal(readSettings('{"metroBpm":20}').metroBpm, 20);
assert.equal(readSettings('{"metroBeats":13}').metroBeats, 4);
assert.equal(readSettings('{"metroBeats":1}').metroBeats, 1);
assert.equal(readSettings('{"metroSub":4}').metroSub, 4);
assert.equal(readSettings('{"metroVol":105}').metroVol, 80);
// 튜너 screen
assert.equal(readSettings('{"tunerMode":"banjo"}').tunerMode, 'chromatic');
assert.equal(readSettings('{"tunerMode":"ukulele"}').tunerMode, 'ukulele');
for (const [v, want] of [[430, 430], [450, 450], [441, 441], [429, 440], [451, 440], [440.5, 440], ['442', 440], [null, 440]]) assert.equal(readSettings(JSON.stringify({ tunerA4: v })).tunerA4, want, String(v));
console.log('ok validation');

// sound font file names
assert.ok(isFontName('피아노.SF3'));
for (const n of ['a.sf2.part', '.sf2', 'a/b.sf2', 'a\\b.sf2', 'x.wav', 'x'.repeat(77) + '.sf2', 5]) assert.ok(!isFontName(n), n);
assert.equal(fontName('My: Bank.SF2'), 'My_ Bank.sf2');
assert.equal(fontName('..hidden.sf3'), 'hidden.sf3');
assert.equal(fontName('.sf2'), 'soundfont.sf2');
assert.equal(fontName('song.gp'), null);
assert.ok(isFontName(fontName('a'.repeat(200) + '.sf2')));
console.log('ok font names');

// sidebar width: 240 px .. 60% of the window
assert.equal(clampWidth(100, 1280), 240);
assert.equal(clampWidth(400, 1280), 400);
assert.equal(clampWidth(1000, 1280), 768);
assert.equal(clampWidth(500, 600), 360); // small window: 60% wins
console.log('ok panel width');
