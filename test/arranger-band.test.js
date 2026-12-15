import test from 'node:test';
import assert from 'node:assert/strict';
import { createArrangerPlayer } from '../docs/arranger-player.js';

test('explicit fill and break selections use their matching MIDI sections', () => {
  const oldDocument = globalThis.document, oldCounter = globalThis.BeatCounterWidget;
  const elements = { 'ctrl-tempo': { value: '0' }, 'ctrl-key': { value: 'C' }, 'btn-play': {}, 'auto-fill': { checked: false } };
  globalThis.document = { getElementById: id => elements[id], querySelector: id => elements[id.slice(1)], querySelectorAll: () => [] };
  globalThis.BeatCounterWidget = class { setBpm() {} start() {} stop() {} };
  const transitions = [];
  const midiEngine = {
    hasMidi: () => true, hasSection: () => true, setChord() {}, setBpm() {}, start() {},
    playTransitionMidBar: (...args) => transitions.push(args), stop() {}
  };
  const audio = { currentTime: 0, resume() {} };
  const strummer = { clock: { isRunning: false }, syncBarStart() {}, setVariationIndex() {}, stop() {} };
  try {
    const player = createArrangerPlayer({ getAudio: () => audio, ensureMixer: () => ({}), strummer, midiEngine, logger() {} });
    player.setStyleData(120, { drums: {}, bass: {}, chords: {} });
    player.toggleStartEnd();
    for (let i = 0; i < 4; i++) { player.playFill(i); player.playBreak(i); }
    assert.deepEqual(transitions.map(args => args[0]), ['FILA', 'BRKA', 'FILB', 'BRKB', 'FILC', 'BRKC', 'FILD', 'BRKD']);
  } finally { globalThis.document = oldDocument; globalThis.BeatCounterWidget = oldCounter; }
});

test('synchronized playback starts loops and beat counter at the received phase and stops them', () => {
  const oldDocument = globalThis.document, oldCounter = globalThis.BeatCounterWidget;
  const elements = {
    'ctrl-tempo': { value: '0' }, 'ctrl-key': { value: 'C' }, 'btn-play': { innerHTML: '' },
    'auto-fill': { checked: false }, 'out-chord': { innerText: '' }
  };
  const starts = [], counters = [];
  globalThis.document = {
    getElementById: id => elements[id],
    querySelector: id => elements[id.slice(1)],
    querySelectorAll: () => []
  };
  globalThis.BeatCounterWidget = class {
    constructor(container) { this.container = container; counters.push(this); }
    setBpm(bpm) { this.bpm = bpm; }
    start(time) { this.startTime = time; }
    stop() { this.stopped = true; }
  };
  const audio = {
    currentTime: 10,
    resume: async () => {},
    createGain: () => ({ connect() {}, disconnect() {}, gain: { setValueAtTime() {}, linearRampToValueAtTime() {} } }),
    createBufferSource: () => ({
      connect() {}, disconnect() {}, stop() {},
      start: (time, offset) => starts.push([time, offset]),
      playbackRate: { setValueAtTime() {} }
    })
  };
  const strummer = { clock: { isRunning: false }, syncBarStart() {}, setVariationIndex() {}, stop() {} };
  try {
    const player = createArrangerPlayer({ getAudio: () => audio, ensureMixer: () => ({ drums: {}, bass: {}, chords: {} }), strummer, logger() {} });
    player.setStyleData(120, { drums: { INT3: { duration: 8 } }, bass: {}, chords: {} });
    assert.equal(counters[0].container, '#beat-counter-display');
    player.changeChord('Min7', 1, 8);
    assert.match(elements['out-chord'].innerHTML, /^C#\/G#<span[^>]*>Min7<\/span>$/);
    player.syncPlayback(true, 3);
    assert.equal(player.getState().isPlaying, true);
    assert.deepEqual(starts, [[10.03, 3]]);
    assert.equal(counters[0].startTime, 7.029999999999999);
    assert.equal(counters[0].bpm, 120);
    player.syncPlayback(false);
    assert.equal(player.getState().isPlaying, false);
    assert.equal(counters[0].stopped, true);
  } finally {
    globalThis.document = oldDocument;
    globalThis.BeatCounterWidget = oldCounter;
  }
});

test('alternate drum bank works when selected before playback or during the intro', () => {
  const oldDocument = globalThis.document, oldCounter = globalThis.BeatCounterWidget;
  const altButton = { setAttribute(name, value) { this[name] = value; } };
  const elements = {
    'ctrl-tempo': { value: '0' }, 'ctrl-key': { value: 'C' }, 'btn-play': {},
    'btn-arr-x': altButton, 'auto-fill': { checked: false }, 'out-chord': {}
  };
  globalThis.document = {
    getElementById: id => elements[id],
    querySelector: id => elements[id.slice(1)],
    querySelectorAll: () => []
  };
  globalThis.BeatCounterWidget = class { setBpm() {} start() {} stop() {} };
  const starts = [];
  const audio = {
    currentTime: 10,
    resume: async () => {},
    createGain: () => ({ connect() {}, disconnect() {}, gain: {
      value: 1, setValueAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {}
    } }),
    createBufferSource: () => ({
      connect() {}, disconnect() {}, stop() {},
      start(time, offset) { starts.push({ buffer: this.buffer, time, offset }); },
      playbackRate: { setValueAtTime() {} }
    })
  };
  const strummer = { clock: { isRunning: false }, syncBarStart() {}, setVariationIndex() {}, stop() {} };
  const names = ['ARRA', 'ARRB', 'ARRC', 'ARRD'];
  const drums = Object.fromEntries(['INT3', ...names, ...names.map(name => `${name}_1`)]
    .map(name => [name, { name, duration: 8 }]));
  try {
    const player = createArrangerPlayer({ getAudio: () => audio, ensureMixer: () => ({ drums: {} }), strummer, logger() {} });
    player.setStyleData(120, { drums, bass: {}, chords: {} });

    player.toggleAlt();
    player.toggleStartEnd();
    assert.equal(player.getState().altVariation, true);
    for (let i = 0; i < 4; i++) {
      player.setVarLetter(i);
      assert.equal(starts.at(-1).buffer, drums[`${names[i]}_1`]);
      assert.equal(starts.at(-1).time, 10.03);
    }
    player.toggleAlt();
    assert.equal(starts.at(-1).buffer, drums.ARRD);
    for (let i = 0; i < 4; i++) {
      player.setVarLetter(i);
      assert.equal(starts.at(-1).buffer, drums[names[i]]);
    }
    player.stopImmediate();

    player.toggleStartEnd();
    player.toggleAlt();
    assert.equal(player.getState().currentVariation, 4);
    assert.equal(altButton['aria-pressed'], 'true');
    assert.equal(starts.at(-1).buffer, drums.ARRA_1);
  } finally {
    globalThis.document = oldDocument;
    globalThis.BeatCounterWidget = oldCounter;
  }
});
