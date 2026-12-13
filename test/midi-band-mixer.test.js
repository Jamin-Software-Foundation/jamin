import test from 'node:test';
import assert from 'node:assert/strict';
import { initMidiAndKeyboard } from '../docs/midi-keyboard.js';

test('MIDI mixer faders notify the band after updating the channel', () => {
  const previous = globalThis.document;
  const elements = new Map();
  const get = id => {
    if (!elements.has(id)) elements.set(id, {
      style: {}, classList: { add() {}, remove() {} },
      addEventListener() {}, setAttribute() {}, appendChild() {}
    });
    return elements.get(id);
  };
  globalThis.document = {
    getElementById: get, querySelector: selector => get(selector.slice(1)),
    createElement: () => ({})
  };
  try {
    const state = { drums: { volume: 1, muted: false } }, changes = [];
    const midi = initMidiAndKeyboard({
      getAudio: () => ({ currentTime: 0 }), voices: {}, mixer: () => null,
      mixerState: state, callbacks: {}, logger() {},
      onMixerChange: () => changes.push(state.drums.volume)
    });
    midi.routeMidi(176, 12, 64, 'Generic controller');
    assert.deepEqual(changes, [64 / 127]);
    assert.equal(get('volume-drums').value, 64 / 127 * 100);
    assert.equal(get('level-drums').textContent, '50%');
  } finally { globalThis.document = previous; }
});
