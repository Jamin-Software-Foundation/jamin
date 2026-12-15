import test from 'node:test';
import assert from 'node:assert/strict';
import { initMidiAndKeyboard } from '../docs/midi-keyboard.js';
import { settings } from '../docs/settings.js';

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

test('configured generic CC routes to the selected mixer track', () => {
  const previous = globalThis.document, oldCC = settings.cc.drums;
  const elements = new Map();
  const get = id => {
    if (!elements.has(id)) elements.set(id, { style: {}, classList: { add() {}, remove() {} }, addEventListener() {}, setAttribute() {}, appendChild() {} });
    return elements.get(id);
  };
  globalThis.document = { getElementById: get, querySelector: selector => get(selector.slice(1)), createElement: () => ({}) };
  try {
    settings.cc.drums = 40;
    const state = { drums: { volume: 1, muted: false } };
    const midi = initMidiAndKeyboard({ getAudio: () => ({ currentTime: 0 }), voices: {}, mixer: () => null, mixerState: state, callbacks: {}, logger() {} });
    midi.routeMidi(176, 12, 64, 'Generic controller');
    assert.equal(state.drums.volume, 1);
    midi.routeMidi(176, 40, 64, 'Generic controller');
    assert.equal(state.drums.volume, 64 / 127);
  } finally { globalThis.document = previous; settings.cc.drums = oldCC; }
});

test('MIDI reconnect restores the saved input rather than selecting all devices', async () => {
  const previousDocument = globalThis.document, previousNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator'), previousOption = globalThis.Option;
  const previousDevice = settings.midiDevice;
  const listeners = new Map(), elements = new Map(), received = [];
  const get = id => {
    if (!elements.has(id)) elements.set(id, {
      style: {}, classList: { add() {}, remove() {} }, options: [], selectedIndex: 0,
      addEventListener(type, fn) { listeners.set(`${id}:${type}`, fn); }, setAttribute() {}, appendChild() {},
      replaceChildren(...options) { this.options = options; }, add(option) { this.options.push(option); }
    });
    return elements.get(id);
  };
  const inputs = ['saved', 'other'].map(id => ({ id, name: id, state: 'connected', close: async () => {} }));
  globalThis.document = { getElementById: get, querySelector: selector => get(selector.slice(1)), createElement: () => ({}) };
  globalThis.Option = class { constructor(text, value) { this.textContent = text; this.value = value; } };
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { requestMIDIAccess: async () => ({ inputs: new Map(inputs.map(input => [input.id, input])) }) } });
  settings.midiDevice = 'saved';
  try {
    const midi = initMidiAndKeyboard({
      getAudio: () => ({}), voices: { noteOn: (...args) => received.push(args), noteOff() {} }, mixer: () => null,
      mixerState: {}, callbacks: {}, logger() {}
    });
    await listeners.get('btn-midi-init:click')();
    assert.equal(get('midi-input-select').value, 'saved');
    inputs[1].onmidimessage({ data: [144, 60, 100] });
    inputs[0].onmidimessage({ data: [144, 61, 100] });
    assert.equal(received.length, 1);
    assert.equal(received[0][0], 61);
    midi.disconnectMidi();
    await listeners.get('btn-midi-init:click')();
    assert.equal(get('midi-input-select').value, 'saved');
    midi.disconnectMidi();
  } finally {
    globalThis.document = previousDocument; globalThis.Option = previousOption;
    if (previousNavigator) Object.defineProperty(globalThis, 'navigator', previousNavigator);
    else delete globalThis.navigator;
    settings.midiDevice = previousDevice;
  }
});
