import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { CRKDGamepadController, crkdProfile } from '../docs/crkd-gamepad.js';
import { createCrkdBridge } from '../docs/crkd-bridge.js';
import { createBandPerformance } from '../docs/band-performance.js';

const source = (await readFile(new URL('../docs/voices.js', import.meta.url), 'utf8'))
  .replace(/^import .*;\r?\n/gm, '')
  .replace('export function createVoices', 'function createVoices');
const routerSource = (await readFile(new URL('../docs/wam-instrument.js', import.meta.url), 'utf8'))
  .replace(/^import .*;\r?\n/gm, '')
  .replaceAll('export ', '');
const createVoiceRouter = new Function(`${routerSource}\nreturn createVoiceRouter;`)();

function voiceFixture() {
  const elements = new Map(), rendered = [], notes = [];
  const document = { getElementById(id) {
    if (!elements.has(id)) elements.set(id, { addEventListener(type, fn) { this[type] = fn; } });
    return elements.get(id);
  } };
  let model, changes = 0;
  const create = new Function(
    'createSf2Scanner', 'VOICE_FIELDS', 'initVoiceSettingsUI', 'renderVoiceSettings',
    'createVoiceRouter', 'document', `${source}\nreturn createVoices;`
  )(
    voices => { model = voices; return {}; }, {}, () => {},
    (voices, selected) => rendered.push([selected, voices[selected].octave]),
    createVoiceRouter, document
  );
  const api = create(() => null, () => null, () => {}, null, () => changes++);
  model[0].synth = {
    noteOn: (channel, note) => notes.push(['on', channel, note]),
    noteOff: (channel, note) => notes.push(['off', channel, note])
  };
  model[0].patch = {};
  return { api, model, notes, rendered, elements, changes: () => changes };
}

test('octave updates Voice 1 only, clamps at both limits, and refreshes the selected UI', () => {
  const { api, model, rendered, elements, changes } = voiceFixture();
  let releases = 0;
  for (let i = 0; i < 4; i++) api.shiftVoice1Octave(1, () => releases++);
  assert.equal(model[0].octave, 2);
  assert.equal(releases, 2);
  assert.deepEqual(rendered.at(-1), [0, 2]);
  elements.get('select-voice2').click();
  const renderCount = rendered.length;
  for (let i = 0; i < 6; i++) api.shiftVoice1Octave(-1, () => releases++);
  assert.equal(model[0].octave, -2);
  assert.equal(model[1].octave, 0);
  assert.equal(releases, 6);
  assert.equal(rendered.length, renderCount);
  assert.equal(changes(), 1);
});

test('whammy octave gestures fire once on release and preserve other commands', () => {
  const events = [];
  const controller = new CRKDGamepadController(crkdProfile, {
    onOctave: step => events.push(['octave', step]),
    onWhammyCommand: mask => events.push(['command', mask]),
    onTapTempo: () => events.push(['tap'])
  });
  const update = (...pressed) => controller.update({
    buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: pressed.includes(i) }))
  });
  const [red, yellow, blue, orange] = crkdProfile.frets.slice(1);
  const w = crkdProfile.whammy;
  update(red, blue); update(red, blue, w); update(red, blue, w); update(red, blue); update();
  update(w); update(w, yellow); update(w, yellow, orange); update(w, orange); update();
  update(w, red); update();
  update(w, red, yellow); update(w, red, yellow, crkdProfile.strum[1]); update();
  assert.deepEqual(events, [['octave', 1], ['octave', -1], ['command', 2], ['tap']]);
});

test('keyboard and remote guitar octave events release old-pitch strings and update peers once', async t => {
  const saved = { document: globalThis.document, window: globalThis.window, Worker: globalThis.Worker, DOMParser: globalThis.DOMParser };
  t.after(() => Object.assign(globalThis, saved));
  const elements = new Map();
  globalThis.document = {
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, { value: 'C', style: {}, classList: { toggle() {} }, addEventListener() {} });
      return elements.get(id);
    }
  };
  globalThis.window = { addEventListener() {}, removeEventListener() {} };
  globalThis.Worker = class { postMessage() {} };
  globalThis.DOMParser = class {
    parseFromString() { return { querySelector: () => ({ getAttribute: () => null }), querySelectorAll: () => [] }; }
  };
  const local = voiceFixture(), remote = voiceFixture();
  const bridge = fixture => createCrkdBridge({
    getAudio: () => null, voices: fixture.api, arranger: {}, mixerState: {}, mixerUpdaters: {}, getRegs: () => null
  });
  const player = bridge(local), peer = bridge(remote);
  const perf = createBandPerformance({ guitar: { ...peer, getAudio: () => null } });
  player.strummer.voice.pluckString(0, 60, 100);
  player.applyKeyboardEvent({ type: 'octaveUp' });
  assert.deepEqual(local.notes, [['on', 0, 60], ['off', 0, 60]]);
  player.strummer.voice.pluckString(0, 60, 100);
  assert.deepEqual(local.notes.at(-1), ['on', 0, 72]);
  await perf.handlePerformance({ role: 'guitar', keyboard: { type: 'octaveUp' } }, 'player', true, { player: 'guitar' });
  assert.equal(remote.model[0].octave, 1);

  const buttons = (...pressed) => Array.from({ length: 17 }, (_, i) => pressed.includes(i));
  const red = crkdProfile.frets[1], blue = crkdProfile.frets[3], w = crkdProfile.whammy;
  for (const state of [buttons(red, blue, w), buttons(red, blue)]) {
    player.strummer.gamepad.update({ buttons: state.map(pressed => ({ pressed })) });
    await perf.handlePerformance({ role: 'guitar', buttons: state }, 'player', true, { player: 'guitar' });
  }
  assert.equal(local.model[0].octave, 2);
  assert.equal(remote.model[0].octave, 2);
  assert.deepEqual(local.notes.at(-1), ['off', 0, 72]);
  assert.equal(local.changes(), 0);
  assert.equal(remote.changes(), 0);
  player.strummer.stop();
  peer.strummer.stop();
});
