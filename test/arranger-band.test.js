import test from 'node:test';
import assert from 'node:assert/strict';
import { createArrangerPlayer } from '../arranger-player.js';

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
    assert.equal(elements['out-chord'].innerText, 'C# Min7 / G#');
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
