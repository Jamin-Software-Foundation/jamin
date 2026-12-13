import test from 'node:test';
import assert from 'node:assert/strict';

// Minimal browser stubs for StrumSeqPattern and StrumClockRunner in Node.js
if (!globalThis.DOMParser) {
  globalThis.DOMParser = class {
    parseFromString() {
      const emptyNodeList = [];
      const makeEl = () => ({
        getAttribute: () => null,
        querySelector: () => null,
        querySelectorAll: () => emptyNodeList,
      });
      return {
        querySelector: () => makeEl(),
        querySelectorAll: () => emptyNodeList,
      };
    }
  };
}

if (!globalThis.Worker) {
  globalThis.Worker = class {
    constructor() {
      this.onmessage = null;
    }
    postMessage() {}
    terminate() {}
  };
}

import { crkdProfile } from '../docs/crkd-gamepad.js';
import { CRKDStrummerEngine } from '../docs/crkd-strummer-engine.js';



// Helper to build a standard 17-button gamepad snapshot
function makeGamepadState(pressedIndices = []) {
  const pressed = new Set(pressedIndices);
  return {
    connected: true,
    mapping: 'standard',
    buttons: Array.from({ length: 17 }, (_, idx) => ({ pressed: pressed.has(idx) })),
  };
}

// Helper to create a CRKDStrummerEngine with spied voice methods
function createTestEngine(onNoFretStrum) {
  let noiseCalls = 0;
  let strumCalls = 0;
  let committedChords = [];

  const engine = new CRKDStrummerEngine({
    profile: crkdProfile,
    onNoFretStrum,
    onChordCommit: (chord) => committedChords.push(chord),
  });

  // Spy on DualGuitarVoice audio triggers without needing a live Web Audio synthesizer
  engine.voice.triggerGuitarNoise = () => { noiseCalls++; };
  engine.voice.strumChord = () => { strumCalls++; };
  engine.voice.playPadChord = () => {};
  engine.voice.stopPadChord = () => {};
  engine.voice.muteAllStrings = () => {};

  return {
    engine,
    getCounts: () => ({ noiseCalls, strumCalls, committedChords }),
  };
}

test('No-fret strums trigger guitar noise and do not turn slides when PPT mode is inactive', () => {
  let pptActive = false;
  const slideMoves = [];

  const { engine, getCounts } = createTestEngine((direction) => {
    if (!pptActive) return false;
    slideMoves.push(direction);
    return true;
  });

  // Neutral -> Strum Down (no frets) -> Neutral
  engine.gamepad.update(makeGamepadState([]));
  engine.gamepad.update(makeGamepadState([crkdProfile.strum[1]])); // Strum Down (13)
  engine.gamepad.update(makeGamepadState([]));

  assert.equal(slideMoves.length, 0, 'Slides should not move when PPT mode is off');
  assert.equal(getCounts().noiseCalls, 1, 'Guitar noise should play when PPT mode is off');
});

test('No-fret strums silently advance/rewind slides on rising edge only when PPT mode is active', () => {
  let pptActive = true;
  const slideMoves = [];

  const { engine, getCounts } = createTestEngine((direction) => {
    if (!pptActive) return false;
    slideMoves.push(direction);
    return true;
  });

  // 1. Strum Down held across 3 frames -> should fire only ONCE on rising edge and mute noise
  engine.gamepad.update(makeGamepadState([]));
  engine.gamepad.update(makeGamepadState([crkdProfile.strum[1]])); // Rising edge Down
  engine.gamepad.update(makeGamepadState([crkdProfile.strum[1]])); // Held Down
  engine.gamepad.update(makeGamepadState([crkdProfile.strum[1]])); // Held Down
  engine.gamepad.update(makeGamepadState([]));                     // Release

  assert.deepEqual(slideMoves, ['down']);
  assert.equal(getCounts().noiseCalls, 0, 'Guitar noise must be muted when PPT mode consumes strum');
  assert.equal(getCounts().strumCalls, 0, 'Open chord strum must be muted when PPT mode consumes strum');

  // 2. Strum Up -> should fire 'up' once and remain silent
  engine.gamepad.update(makeGamepadState([crkdProfile.strum[0]])); // Rising edge Up (12)
  engine.gamepad.update(makeGamepadState([]));

  assert.deepEqual(slideMoves, ['down', 'up']);
  assert.equal(getCounts().noiseCalls, 0);
});

test('Arpeggio mode open strums are also muted when PPT mode is active', () => {
  let pptActive = true;
  const slideMoves = [];

  const { engine, getCounts } = createTestEngine((direction) => {
    if (!pptActive) return false;
    slideMoves.push(direction);
    return true;
  });

  engine.playMode = 'ARP_YELLOW';

  engine.gamepad.update(makeGamepadState([]));
  engine.gamepad.update(makeGamepadState([crkdProfile.strum[1]]));
  engine.gamepad.update(makeGamepadState([]));

  assert.deepEqual(slideMoves, ['down']);
  assert.equal(getCounts().strumCalls, 0, 'Arpeggio no-fret open strum should be suppressed in PPT mode');
});

test('Holding a fret plays guitar chords normally without moving slides even when PPT mode is active', () => {
  let pptActive = true;
  const slideMoves = [];

  const { engine, getCounts } = createTestEngine((direction) => {
    if (!pptActive) return false;
    slideMoves.push(direction);
    return true;
  });

  // Switch to manual strum mode so strumChord() is called directly on strum
  engine.autoStrum = false;

  const yellowFretBtn = crkdProfile.frets[2]; // Yellow fret (button 2 -> chord 1)
  engine.gamepad.update(makeGamepadState([yellowFretBtn]));
  engine.gamepad.update(makeGamepadState([yellowFretBtn, crkdProfile.strum[1]]));
  engine.gamepad.update(makeGamepadState([]));

  assert.equal(slideMoves.length, 0, 'Fretted strums must never trigger slide turns');
  assert.equal(getCounts().committedChords.length, 1, 'Chord should commit normally');
  assert.equal(getCounts().strumCalls, 1, 'Guitar chord strum should play normally');
});
