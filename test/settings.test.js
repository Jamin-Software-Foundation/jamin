import test from 'node:test';
import assert from 'node:assert/strict';
import './node-browser-globals.js';
import { loadSettings, settings, routeProgramChange, applyChordSettings } from '../docs/settings.js';
import { guitarChords } from '../docs/guitar-voicing.js';
import { QwertyController } from '../docs/qwerty-controller.js';
import { CRKDStrummerEngine } from '../docs/crkd-strummer-engine.js';
import { keyboardKeyLabel } from '../docs/settings-ui.js';
import { keyboardCodes, bandRoomConfig, validKeyboardCode, bandTextError } from '../docs/settings.js';
import { listSoundFonts } from '../docs/soundfont-paths.js';

test('keyboard labels describe the default action and key for every assignment', () => {
  for (const code of keyboardCodes) {
    const label = keyboardKeyLabel(code);
    assert.doesNotMatch(label, /undefined/);
    assert.match(label, /.+ \(.+\)$/);
  }
  assert.equal(keyboardKeyLabel('KeyQ'), 'F major chord (Q)');
  assert.equal(keyboardKeyLabel('KeyX'), 'D bass: fifth (X)');
  assert.equal(keyboardKeyLabel('Comma'), 'G# bass: fifth (,)');
  assert.equal(keyboardKeyLabel('Backspace'), 'Fill (Backspace)');
  assert.match(keyboardKeyLabel('Digit1'), /A bass: third.*Shift: Strum sequence.*Ctrl: Mute drums.*Alt: registration 1; Ctrl\+Shift: registration 11.*\(1\)$/);
  assert.match(keyboardKeyLabel('Minus'), /Shift: Tap tempo.*\(-\)$/);
  assert.match(keyboardKeyLabel('Equal'), /Shift: Break.*\(=\)$/);
});

test('settings restore valid values and reject malformed or ambiguous mappings', () => {
  const saved = structuredClone(settings);
  saved.tempo = 145;
  saved.chords[4] = ['Min7', 3, 10];
  saved.programs[8] = 45;
  saved.keys.KeyQ = 'F1';
  saved.keys.F1 = 'KeyQ';
  const restored = loadSettings({ getItem: () => JSON.stringify(saved) });
  assert.equal(restored.tempo, 145);
  assert.deepEqual(restored.chords[4], ['Min7', 3, 10]);
  assert.equal(restored.programs[8], 45);
  assert.equal(restored.keys.KeyQ, 'F1');

  saved.tempo = 0;
  saved.chords[4] = ['bad', -1, 100];
  saved.programs[8] = saved.programs[0];
  saved.keys.KeyQ = saved.keys.KeyW;
  const invalid = loadSettings({ getItem: () => JSON.stringify(saved) });
  assert.equal(invalid.tempo, 120);
  assert.deepEqual(invalid.chords[4], ['Maj', 0, 0]);
  assert.equal(invalid.programs[8], 8);
  assert.equal(invalid.keys.KeyQ, 'KeyQ');
  saved.keys = { ...settings.keys, KeyQ: 'MetaLeft' };
  assert.equal(loadSettings({ getItem: () => JSON.stringify(saved) }).keys.KeyQ, 'KeyQ');
  assert.equal(validKeyboardCode('MetaRight'), false);
  assert.equal(validKeyboardCode('IntlHash'), true);
});

test('import settings default to OGG quality 4 and validate restored choices', () => {
  const load = value => loadSettings({ getItem: () => JSON.stringify(value) });
  assert.equal(load({}).importFormat, 'ogg');
  assert.equal(load({}).importOggQuality, 4);
  for (const format of ['wav', 'flac', 'ogg']) {
    assert.equal(load({ importFormat: format }).importFormat, format);
  }
  for (const quality of [-1, 0, 10]) {
    assert.equal(load({ importOggQuality: quality }).importOggQuality, quality);
  }
  for (const quality of [-2, 11, 4.5, '4']) {
    assert.equal(load({ importOggQuality: quality }).importOggQuality, 4);
  }
  assert.equal(load({ importFormat: 'mp3' }).importFormat, 'ogg');
});

test('legacy keyboard mappings retain assignments when adding the fill shortcut', () => {
  const keys = { ...settings.keys, KeyQ: 'F1', F1: 'KeyQ' };
  delete keys.Backspace;
  const restore = () => loadSettings({ getItem: () => JSON.stringify({ keys }) }).keys;
  assert.equal(restore().KeyQ, 'F1');
  assert.equal(restore().Backspace, 'Backspace');

  keys.KeyQ = 'Backspace';
  const migrated = restore();
  assert.equal(migrated.KeyQ, 'Backspace');
  assert.equal(migrated.Backspace, 'KeyQ');
  assert.equal(new Set(Object.values(migrated)).size, keyboardCodes.length);
  assert.deepEqual(loadSettings({ getItem: () => JSON.stringify({ keys: migrated }) }).keys, migrated);
});

test('legacy assignments survive introduction of modifier keys', () => {
  const keys = { ...settings.keys, KeyQ: 'F1' };
  for (const code of ['F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F10', 'F11', 'F12', 'ControlLeft', 'ControlRight', 'AltLeft', 'IntlBackslash']) delete keys[code];
  const restored = loadSettings({ getItem: () => JSON.stringify({ keys }) }).keys;
  assert.equal(restored.KeyQ, 'F1');
  assert.equal(Object.hasOwn(restored, 'F1'), false);
  assert.equal(restored.ControlLeft, 'ControlLeft');
  assert.equal(new Set(Object.values(restored)).size, keyboardCodes.length);
});

test('chunked SoundFont directories retain their unique traversal paths', () => {
  const bank = () => ({ name: 'Piano', type: 'directory', children: [{ name: 'part_00', type: 'file' }] });
  const entries = listSoundFonts({ name: 'VOICES', type: 'directory', children: [
    { name: 'VendorA', type: 'directory', children: [bank()] },
    { name: 'VendorB', type: 'directory', children: [bank()] }
  ] });
  assert.deepEqual(entries.map(item => item.path), ['VOICES/VendorA/Piano', 'VOICES/VendorB/Piano']);
});

test('program changes address all variations, fills and breaks using configured numbers', () => {
  const events = [];
  const arranger = {
    getState: () => ({ isPlaying: true }),
    setVariation: n => events.push(['variation', n]),
    playFill: n => events.push(['fill', n]),
    playBreak: n => events.push(['break', n])
  };
  for (let n = 0; n < 16; n++) routeProgramChange(n, arranger);
  assert.deepEqual(events, [
    ...Array.from({ length: 8 }, (_, i) => ['variation', i]),
    ...Array.from({ length: 4 }, (_, i) => ['fill', i]),
    ...Array.from({ length: 4 }, (_, i) => ['break', i])
  ]);
  const previous = settings.programs[8];
  try {
    settings.programs[8] = 50;
    routeProgramChange(50, arranger);
    assert.deepEqual(events.at(-1), ['fill', 0]);
    arranger.getState = () => ({ isPlaying: false });
    routeProgramChange(50, arranger);
    assert.equal(events.length, 17);
  } finally { settings.programs[8] = previous; }
});

test('configured chord, keyboard key and whammy mask drive the existing controllers', t => {
  const previousChord = settings.chords[4], previousKey = settings.keys.KeyQ, previousMask = settings.whammy[1];
  const previousWorker = globalThis.Worker, previousParser = globalThis.DOMParser;
  t.after(() => {
    settings.chords[4] = previousChord; settings.keys.KeyQ = previousKey; settings.whammy[1] = previousMask;
    applyChordSettings(); globalThis.Worker = previousWorker; globalThis.DOMParser = previousParser;
  });
  globalThis.Worker = class { postMessage() {} };
  globalThis.DOMParser = class { parseFromString() { return { querySelector: () => ({ getAttribute: () => null }), querySelectorAll: () => [] }; } };
  settings.chords[4] = ['Min', 3, 5];
  settings.keys.KeyQ = 'F1';
  settings.whammy[1] = 30;
  applyChordSettings();
  assert.deepEqual(guitarChords[4], ['Min', 3, 5]);
  const events = [];
  const controller = new QwertyController({ onEvent: e => events.push(e) }, {}, {});
  const key = code => controller.keyDown({ code, target: {}, preventDefault() {} });
  key('KeyQ');
  assert.equal(events.length, 0);
  key('F1');
  assert.equal(events.at(-1).type, 'chord');
  const strummer = new CRKDStrummerEngine();
  strummer.playMode = 'BOOM_CHICK';
  strummer.gamepad.handlers.onWhammyCommand(30);
  assert.equal(strummer.playMode, 'STRUMSEQ');
});

test('band peer settings build Trystero room options and reject invalid saved values', () => {
  const storage = { getItem: () => JSON.stringify({ band: { appId: 'club/v2', relayUrls: 'wss://a.example, wss://b.example', turnUrl: 'turn:t.example:3478', turnUsername: 'u', turnCredential: 'c' } }) };
  const loaded = loadSettings(storage);
  assert.deepEqual(bandRoomConfig(loaded), {
    appId: 'club/v2', relayConfig: { urls: ['wss://a.example', 'wss://b.example'] },
    turnConfig: [{ urls: 'turn:t.example:3478', username: 'u', credential: 'c' }]
  });

  test('Band text limits agree with restored settings at their boundaries', () => {
    for (const [key, prefix, limit] of [
      ['appId', '', 200], ['turnUrl', 'turn:', 500], ['turnUsername', '', 500], ['turnCredential', '', 500]
    ]) {
      const valid = prefix + 'a'.repeat(limit - prefix.length);
      const invalid = valid + 'a';
      const restore = value => loadSettings({ getItem: () => JSON.stringify({ band: { [key]: value } }) }).band[key];
      assert.equal(bandTextError(key, valid), '');
      assert.equal(restore(valid), valid);
      assert.notEqual(bandTextError(key, invalid), '');
      assert.notEqual(restore(invalid), invalid);
    }
  });
  const bad = loadSettings({ getItem: () => JSON.stringify({ band: { appId: ' ', relayUrls: 'http://x', relayRedundancy: 99, turnUrl: 'http://x' } }) });
  assert.deepEqual(bandRoomConfig(bad), { appId: 'jamin-software-foundation/jamin-band-v1' });
});
