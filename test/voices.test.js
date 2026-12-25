import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = (await readFile(new URL('../docs/voices.js', import.meta.url), 'utf8'))
  .replace(/^import .*;\r?\n/gm, '')
  .replace('export function createVoices', 'function createVoices');
const routerSource = (await readFile(new URL('../docs/wam-instrument.js', import.meta.url), 'utf8'))
  .replace(/^import .*;\r?\n/gm, '')
  .replaceAll('export ', '');
const voiceHelpers = new Function(`${routerSource}\nreturn { loadWamInstrument, releaseVoiceNotes, unloadWamVoice, createVoiceRouter };`)();

function setup() {
  const elements = new Map(), pending = [], synths = [], effects = [];
  const document = {
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, {
        textContent: '', value: '', handlers: {},
        addEventListener(type, handler) { this.handlers[type] = handler; }
      });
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
    'renderVoiceSettings', 'applyVoiceEffects', 'loadWamInstrument', 'releaseVoiceNotes',
    'unloadWamVoice', 'createVoiceRouter', 'document',
    `${source}\nreturn createVoices;`
  )(Synth, createScanner, { 'effect-type': 'effect', 'eq-low-gain': 'lowGain' }, () => {}, () => {},
    (voice, isVoice1) => effects.push({ effect: voice.effect, lowGain: voice.lowGain, isVoice1 }),
    voiceHelpers.loadWamInstrument, voiceHelpers.releaseVoiceNotes, voiceHelpers.unloadWamVoice,
    voiceHelpers.createVoiceRouter, document);
  const audio = { audioWorklet: { addModule: async () => {} } };
  let changes = 0;
  const voices = createVoices(() => audio, () => ({ voice1: {}, voice2: {} }), () => {}, null, () => changes++);
  return { voices, item, patch, pending, synths, document, effects, changes: () => changes, select: (...args) => selectPatch(...args) };
}

test('selecting a patch initializes both voices and waits for synth readiness', async () => {
  const h = setup();
  const loads = [h.select(0, h.item, h.patch), h.select(1, h.item, h.patch)];
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.synths.length, 2);
  assert.deepEqual((await h.voices.getState()).voices.map(v => v.patch), [null, null]);
  h.pending.forEach(resolve => resolve());
  await Promise.all(loads);
  assert.deepEqual((await h.voices.getState()).voices.map(v => v.patch?.name), ['Piano', 'Piano']);
});

test('voice effect edits publish and leader snapshots apply to the selected voice', async () => {
  const h = setup();
  const effect = h.document.getElementById('effect-type');
  effect.value = '293';
  effect.handlers.input();
  const eq = h.document.getElementById('eq-low-gain');
  eq.value = '4';
  eq.handlers.input();
  assert.equal(h.changes(), 2);
  const state = await h.voices.getState();
  assert.equal(state.voices[0].effect, '293');
  assert.equal(state.voices[0].lowGain, '4');
  state.voices[1].effect = 'symphonic';
  state.voices[1].lowGain = '-3';
  await h.voices.setState(state);
  assert.ok(h.effects.some(value => value.effect === 'symphonic' && value.lowGain === '-3' && !value.isVoice1));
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
  assert.deepEqual((await h.voices.getState()).voices.map(v => v.soundFont), ['piano.sf2', 'piano.sf2']);
});
