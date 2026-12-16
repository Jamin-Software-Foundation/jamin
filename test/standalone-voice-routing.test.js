import test from 'node:test';
import assert from 'node:assert/strict';
import { createCrkdBridge } from '../docs/crkd-bridge.js';
import { createControllerVoiceRouting } from '../docs/dual-guitar-voice.js';
import { initMidiAndKeyboard } from '../docs/midi-keyboard.js';

test('standalone devices share voices only while both are connected, without changing band routing', async () => {
  const saved = Object.getOwnPropertyDescriptors(globalThis);
  const elements = new Map(), frames = [], calls = [];
  const get = id => {
    if (!elements.has(id)) elements.set(id, {
      style: {}, value: '', handlers: {}, options: [], selectedIndex: 0,
      classList: { add() {}, remove() {}, toggle() {} },
      addEventListener(type, handler) { this.handlers[type] = handler; },
      setAttribute() {}, appendChild() {}, replaceChildren(...children) { this.options = children; },
      add(child) { this.options.push(child); }
    });
    return elements.get(id);
  };
  let pad = null;
  const input = { id: 'keyboard', name: 'Keyboard', state: 'connected', close: async () => {} };
  const access = { inputs: new Map([[input.id, input]]) };
  Object.defineProperties(globalThis, {
    document: { configurable: true, value: { getElementById: get, createElement: () => ({}), querySelector: () => ({}), addEventListener() {} } },
    navigator: { configurable: true, value: { getGamepads: () => [pad], requestMIDIAccess: async () => access } },
    requestAnimationFrame: { configurable: true, value: fn => { frames.push(fn); return frames.length; } },
    cancelAnimationFrame: { configurable: true, value: () => {} },
    Option: { configurable: true, value: class { constructor(text, value) { this.textContent = text; this.value = value; } } },
    DOMParser: { configurable: true, value: class { parseFromString() { return { querySelector: () => null }; } } },
    Worker: { configurable: true, value: class { postMessage() {} } }
  });
  try {
    const voices = {
      noteOn: (...args) => calls.push(['midiOn', ...args]),
      noteOff: (...args) => calls.push(['midiOff', ...args]),
      noteOnVoice: (...args) => calls.push(['guitarOn', ...args]),
      noteOffVoice: (...args) => calls.push(['guitarOff', ...args])
    };
    let routing;
    const guitar = createCrkdBridge({
      getAudio: () => null, voices, arranger: {}, mixerState: {}, mixerUpdaters: {}, getRegs: () => null, logger() {},
      onConnectionChange: connected => routing.setGuitarConnected(connected)
    });
    const midi = initMidiAndKeyboard({
      getAudio: () => null, voices, mixer: () => null, mixerState: {}, callbacks: { isGuitarEnabled: () => false }, logger() {},
      getVoiceIndex: () => routing.getVoiceIndex(),
      onConnectionChange: connected => routing.setMidiConnected(connected)
    });
    routing = createControllerVoiceRouting(guitar.strummer.voice, () => midi.clearActiveNotes(true));
    const chord = { strings: [60, 64, 67, null, null, null] };

    guitar.setEnabled(true);
    await get('btn-midi-init').handlers.click();
    input.onmidimessage({ data: [144, 60, 100] });
    assert.deepEqual(calls.pop(), ['midiOn', 60, 100, null]);

    pad = { connected: true, mapping: 'standard', index: 0, buttons: [] };
    frames.shift()();
    assert.ok(calls.some(call => call[0] === 'midiOff' && call[1] === 60));
    calls.length = 0;
    guitar.strummer.voice.playPadChord(chord);
    guitar.strummer.voice.pluckString(0, 60, 100);
    input.onmidimessage({ data: [144, 64, 90] });
    assert.deepEqual(calls, [['guitarOn', 0, 60, 100], ['midiOn', 64, 90, 1]]);

    input.state = 'disconnected';
    access.onstatechange({ port: { ...input, type: 'input' } });
    calls.length = 0;
    guitar.strummer.voice.playPadChord(chord);
    assert.equal(calls.filter(call => call[0] === 'guitarOn' && call[1] === 1).length, 3);

    input.state = 'connected';
    access.onstatechange({ port: { ...input, type: 'input' } });
    assert.equal(calls.filter(call => call[0] === 'guitarOff' && call[1] === 1).length, 3);
    pad = null;
    frames.shift()();
    calls.length = 0;
    input.onmidimessage({ data: [144, 65, 90] });
    assert.deepEqual(calls, [['midiOn', 65, 90, null]]);
    pad = { connected: true, mapping: 'standard', index: 0, buttons: [] };
    frames.shift()();
    calls.length = 0;
    input.onmidimessage({ data: [144, 66, 90] });
    assert.deepEqual(calls, [['midiOn', 66, 90, 1]]);
    routing.setBandMode(true);
    guitar.setEnabled(false);
    midi.disconnectMidi();
    assert.equal(routing.getVoiceIndex(), 1);
    assert.equal(guitar.strummer.voice.padEnabled, false);
    routing.setBandMode(false);
    assert.equal(routing.getVoiceIndex(), null);
    assert.equal(guitar.strummer.voice.padEnabled, true);
  } finally {
    for (const key of ['document', 'navigator', 'requestAnimationFrame', 'cancelAnimationFrame', 'Option', 'DOMParser', 'Worker']) {
      if (saved[key]) Object.defineProperty(globalThis, key, saved[key]);
      else delete globalThis[key];
    }
  }
});
