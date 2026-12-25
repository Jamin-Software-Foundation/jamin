import test from 'node:test';
import assert from 'node:assert/strict';
import { computeDynamicVelocity, getInstrumentCategory, inferGrooveFromStyle } from '../docs/velocity-engine.js';
import { WebHidKeyboardAdapter, depthSpeedToMidiVelocity, getGlobalWebHidKeyboard } from '../docs/webhid-keyboard.js';
import { createKeyboardBridge } from '../docs/keyboard-bridge.js';
import { CRKDStrummerEngine } from '../docs/crkd-strummer-engine.js';
import { settings, loadSettings } from '../docs/settings.js';

function mockAudioRuntime(t) {
  const worker = globalThis.Worker, parser = globalThis.DOMParser;
  t.after(() => { globalThis.Worker = worker; globalThis.DOMParser = parser; });
  globalThis.Worker = class { postMessage() {} };
  globalThis.DOMParser = class {
    parseFromString() { return { querySelector: () => ({ getAttribute: () => null }), querySelectorAll: () => [] }; }
  };
}

function makeSparseReport(entries) {
  const buf = new ArrayBuffer(entries.length * 3);
  const view = new DataView(buf);
  entries.forEach(([usage, depthByte], i) => {
    view.setUint16(i * 3, usage, false);
    view.setUint8(i * 3 + 2, depthByte);
  });
  return { data: view };
}

test('settings persists and validates keyboardVelocityMode', () => {
  const store = new Map();
  const storage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };

  assert.equal(loadSettings(storage).keyboardVelocityMode, 'auto');

  store.set('jamin-settings-v1', JSON.stringify({ keyboardVelocityMode: 'fixed' }));
  assert.equal(loadSettings(storage).keyboardVelocityMode, 'fixed');

  store.set('jamin-settings-v1', JSON.stringify({ keyboardVelocityMode: 'webhid' }));
  assert.equal(loadSettings(storage).keyboardVelocityMode, 'webhid');

  store.set('jamin-settings-v1', JSON.stringify({ keyboardVelocityMode: 'invalid-mode' }));
  assert.equal(loadSettings(storage).keyboardVelocityMode, 'auto');
});

test('fixed velocity mode returns constant velocities regardless of section or style', () => {
  assert.equal(computeDynamicVelocity({
    mode: 'fixed', direction: 'down', isArrangerPlaying: true, section: 'ARRD', styleName: 'FunkRock'
  }), 100);
  assert.equal(computeDynamicVelocity({
    mode: 'fixed', direction: 'up', isArrangerPlaying: true, section: 'ARRA', styleName: 'JazzSwing'
  }), 92);
});

test('auto velocity mode scales by section energy, groove step, and instrument category', () => {
  assert.equal(getInstrumentCategory(0, 0), 'piano');
  assert.equal(getInstrumentCategory(25, 0), 'guitar');
  assert.equal(getInstrumentCategory(48, 0), 'strings');
  assert.equal(getInstrumentCategory(0, 128), 'chromatic');

  assert.equal(inferGrooveFromStyle('BigBand_Swing'), 'swing');
  assert.equal(inferGrooveFromStyle('Bossa_Nova'), 'latin');
  assert.equal(inferGrooveFromStyle('70s_Funk_Pop'), 'backbeat');
  assert.equal(inferGrooveFromStyle('Church_Hymn'), 'straight');

  const noJitter = () => 0.5;
  const softVerseStrings = computeDynamicVelocity({
    mode: 'auto', direction: 'down', isArrangerPlaying: true,
    section: 'ARRA', barPhase: 0.0625, styleName: 'PopBallad', gmProgram: 48, randomFn: noJitter
  });
  const loudChorusPiano = computeDynamicVelocity({
    mode: 'auto', direction: 'down', isArrangerPlaying: true,
    section: 'ARRD', barPhase: 0.25, styleName: 'PopBallad', gmProgram: 0, randomFn: noJitter
  });
  const fillEnd = computeDynamicVelocity({
    mode: 'auto', direction: 'down', isArrangerPlaying: true,
    section: 'FILD', barPhase: 0.90, styleName: 'Rock', gmProgram: 0, randomFn: noJitter
  });

  assert.ok(loudChorusPiano > softVerseStrings, `expected ${loudChorusPiano} > ${softVerseStrings}`);
  assert.ok(fillEnd >= 115, `expected fill climax velocity >= 115, got ${fillEnd}`);
});

test('WebHidKeyboardAdapter computes velocity from travel speed and releases cleanly', () => {
  assert.equal(depthSpeedToMidiVelocity(2), 127);
  assert.equal(depthSpeedToMidiVelocity(95), 24);
  assert.ok(depthSpeedToMidiVelocity(12) > depthSpeedToMidiVelocity(45));

  const triggers = [], pressures = [];
  const adapter = new WebHidKeyboardAdapter({
    onAnalogVelocity: (code, vel) => triggers.push([code, vel]),
    onPressure: (code, p) => pressures.push([code, p])
  });

  // 0x0051 = HID Usage ID for ArrowDown
  // 1. Arm key at depth ~10% (26/255)
  adapter.processKeyDepth('ArrowDown', 26 / 255, 100);
  assert.equal(adapter.getPendingVelocity('ArrowDown'), null);

  // 2. Actuate key 8ms later at depth ~55% (140/255) -> fast strike
  adapter.processKeyDepth('ArrowDown', 140 / 255, 108);
  const vel = adapter.getPendingVelocity('ArrowDown');
  assert.ok(Number.isInteger(vel) && vel >= 115, `expected fast strike velocity >= 115, got ${vel}`);
  assert.deepEqual(triggers, [['ArrowDown', vel]]);

  // 3. Push deeper -> polyphonic aftertouch pressure
  adapter.processKeyDepth('ArrowDown', 230 / 255, 120);
  assert.ok(pressures.length === 1 && pressures[0][0] === 'ArrowDown' && pressures[0][1] > 80);

  // 4. Empty sparse report releases key state
  adapter.parseInputReport(makeSparseReport([]));
  assert.equal(adapter.getPendingVelocity('ArrowDown'), null);
});

test('keyboard bridge routes dynamic velocity into strummer and outbound band events', t => {
  mockAudioRuntime(t);
  const prevMode = settings.keyboardVelocityMode;
  t.after(() => { settings.keyboardVelocityMode = prevMode; });

  const listeners = new Map(), notesOn = [], outbound = [];
  const doc = {
    getElementById: () => ({ textContent: '', classList: { toggle() {} }, setAttribute() {}, blur() {}, addEventListener() {} }),
    addEventListener: (type, fn) => listeners.set(type, fn),
    removeEventListener: type => listeners.delete(type)
  };
  const win = { addEventListener() {}, removeEventListener() {} };

  const strummer = new CRKDStrummerEngine({
    voices: {
      noteOnVoice: (voiceIdx, note, vel) => notesOn.push({ voiceIdx, note, vel }),
      noteOffVoice: () => {},
      getVoice1Program: () => 0,
      getVoice1Bank: () => 0
    }
  });
  strummer.playMode = 'BOOM_CHICK';

  // Temporarily swap global document/window for bridge creation
  const savedDoc = globalThis.document, savedWin = globalThis.window;
  globalThis.document = doc;
  globalThis.window = win;
  t.after(() => { globalThis.document = savedDoc; globalThis.window = savedWin; });

  const bridge = createKeyboardBridge({
    getAudio: () => ({ currentTime: 0 }),
    strummer,
    arranger: {
      requestVariation() {}, changeChord() {},
      getState: () => ({ isPlaying: true, bpm: 120, beatsPerBar: 4, barStartTime: 0, currentVariation: 3, styleName: 'Rock' })
    },
    canControlTransport: () => true,
    onKeyboard: ev => outbound.push(ev),
    onToggle: () => {}
  });

  bridge.setEnabled(true);

  // Test 'fixed' mode
  settings.keyboardVelocityMode = 'fixed';
  listeners.get('keydown')({ code: 'KeyW', target: {}, preventDefault() {} });
  listeners.get('keydown')({ code: 'ArrowDown', target: {}, preventDefault() {} });
  assert.equal(outbound.at(-1).velocity, 100);
  assert.equal(notesOn.filter(n => n.voiceIdx === 0).at(-1).vel, 100);
  listeners.get('keyup')({ code: 'ArrowDown', target: {}, preventDefault() {} });

  // Test 'webhid' mode with simulated analog strike
  settings.keyboardVelocityMode = 'webhid';
  const globalHid = getGlobalWebHidKeyboard();
  globalHid.processKeyDepth('ArrowDown', 0.10, 1000);
  globalHid.processKeyDepth('ArrowDown', 0.60, 1005); // 5ms strike -> ~125 velocity
  const expectedHidVel = globalHid.getPendingVelocity('ArrowDown');

  listeners.get('keydown')({ code: 'ArrowDown', target: {}, preventDefault() {} });
  assert.equal(outbound.at(-1).velocity, expectedHidVel);
  assert.equal(notesOn.filter(n => n.voiceIdx === 0).at(-1).vel, expectedHidVel);

  listeners.get('keyup')({ code: 'ArrowDown', target: {}, preventDefault() {} });
  globalHid.processKeyDepth('ArrowDown', 0, 1050);
  bridge.setEnabled(false);
});
