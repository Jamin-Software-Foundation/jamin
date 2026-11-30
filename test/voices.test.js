import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = (await readFile(new URL('../voices.js', import.meta.url), 'utf8'))
  .replace(/^import .*;\r?\n/gm, '')
  .replace('export function createVoices', 'function createVoices');

function setup() {
  const elements = new Map(), pending = [], synths = [];
  const document = {
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, { textContent: '', addEventListener() {} });
      return elements.get(id);
    }
  };
  class Synth {
    constructor() {
      this.isReady = new Promise(resolve => pending.push(resolve));
      this.soundBankManager = { addSoundBank: async () => {} };
      synths.push(this);
    }
    connect() {}
    noteOn(channel, note, velocity) { (this.calls ||= []).push(['on', channel, note, velocity]); }
    noteOff(channel, note) { (this.calls ||= []).push(['off', channel, note]); }
  }
  const patch = { key: '0', name: 'Piano' };
  const item = { path: 'piano.sf2', buffer: new ArrayBuffer(4), patches: [patch] };
  let selectPatch;
  const scanner = {
    render() {}, scan() {}, cancelScan() {}, getLastItems: () => [item]
  };
  const createScanner = (voices, select) => { selectPatch = select; return scanner; };
  const createVoices = new Function(
    'WorkletSynthesizer', 'createSf2Scanner', 'VOICE_FIELDS', 'initVoiceSettingsUI',
    'renderVoiceSettings', 'applyVoiceEffects', 'document', `${source}\nreturn createVoices;`
  )(Synth, createScanner, {}, () => {}, () => {}, () => {}, document);
  const audio = { audioWorklet: { addModule: async () => {} } };
  const voices = createVoices(() => audio, () => ({ voice1: {}, voice2: {} }), () => {});
  return { voices, item, patch, pending, synths, select: (...args) => selectPatch(...args) };
}

test('selecting a patch initializes both voices and waits for synth readiness', async () => {
  const h = setup();
  const loads = [h.select(0, h.item, h.patch), h.select(1, h.item, h.patch)];
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.synths.length, 2);
  assert.deepEqual(h.voices.getState().voices.map(v => v.patch), [null, null]);
  h.pending.forEach(resolve => resolve());
  await Promise.all(loads);
  assert.deepEqual(h.voices.getState().voices.map(v => v.patch?.name), ['Piano', 'Piano']);
});

test('MIDI voice routing isolates Voice 2 while solo mode keeps both voices', async () => {
  const h = setup();
  const loads = [h.select(0, h.item, h.patch), h.select(1, h.item, h.patch)];
  await new Promise(resolve => setImmediate(resolve));
  h.pending.forEach(resolve => resolve());
  await Promise.all(loads);
  h.voices.noteOn(60, 100, 1);
  assert.equal(h.synths[0].calls, undefined);
  assert.deepEqual(h.synths[1].calls, [['on', 0, 60, 100]]);
  h.voices.noteOff(60);
  h.voices.noteOn(62, 90);
  assert.deepEqual(h.synths[0].calls, [['on', 0, 62, 90]]);
  assert.deepEqual(h.synths[1].calls.at(-1), ['on', 0, 62, 90]);
});

test('registration restoration waits until the requested SoundFonts are loaded', async () => {
  const h = setup();
  let finished = false;
  const saved = { selected: 0, voices: [0, 1].map(() => ({ soundFont: h.item.path, patch: h.patch })) };
  const loading = h.voices.setState(saved).then(missing => { finished = true; return missing; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(finished, false);
  assert.equal(h.pending.length, 2);
  h.pending.forEach(resolve => resolve());
  assert.deepEqual(await loading, []);
  assert.deepEqual(h.voices.getState().voices.map(v => v.soundFont), ['piano.sf2', 'piano.sf2']);
});
