import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const styleSource = await readFile(new URL('../docs/mixer-style-bridge.js', import.meta.url), 'utf8');
const bandSource = await readFile(new URL('../docs/band-session-bridge.js', import.meta.url), 'utf8');
const tempoControls = styleSource.slice(styleSource.indexOf("  const lblTempo ="), styleSource.indexOf("  keyInput.addEventListener('change'"));
const applyStart = bandSource.indexOf('applyLeaderState: async');
const applyState = bandSource.slice(applyStart, bandSource.indexOf('\n    }\n  });', applyStart) + '\n    }'.length);

function harness() {
  class Element {
    constructor(value = '') {
      this.value = value;
      this.textContent = '';
      this.style = {};
      this.handlers = {};
      this.attributes = {};
      this.dataset = {};
    }
    addEventListener(type, handler) { (this.handlers[type] ||= []).push(handler); }
    dispatchEvent(event) { for (const handler of this.handlers[event.type] || []) handler({ target: this }); }
    setAttribute(name, value) { this.attributes[name] = value; }
  }
  const tempoInput = new Element('0'), keyInput = new Element('C');
  const elements = { 'lbl-tempo': new Element(), 'style-tempo': new Element() };
  const choices = [0, 1, 2].map(intro => Object.assign(new Element(), { dataset: { intro: String(intro) } }));
  const document = {
    getElementById: id => elements[id],
    querySelectorAll: selector => selector === '.intro-choice' ? choices : []
  };
  const state = { tempo: 120, isPlaying: false };
  const calls = { publish: 0, restart: 0, sync: [], rig: [], key: 0, select: [], wam: [] };
  const arranger = {
    getState: () => state,
    setIntroEnding: value => { state.introEnding = value; },
    restart: () => { calls.restart++; },
    syncPlayback: (playing, position) => { calls.sync.push([playing, position]); state.isPlaying = playing; }
  };
  const entry = { name: 'Song.kst' };
  const context = {
    document, tempoInput, keyInput, arranger, Event,
    strummer: { clock: {} }, kstMidiEngine: { setBpm() {} },
    rigBridge: { syncTempo: bpm => calls.rig.push(bpm) },
    getWamRack: () => ({ setState: async state => calls.wam.push(state) }),
    isValidWamRackState: state => Boolean(state && typeof state === 'object' &&
      ['master', 'drums', 'bass', 'chords', 'voice1', 'voice2'].every(channel =>
        Array.isArray(state[channel]) && state[channel].every(item => item && typeof item.slug === 'string' &&
          typeof item.bypassed === 'boolean' && (item.state === null || typeof item.state === 'object')))),
    band: { publishState: () => { calls.publish++; } },
    noteNames: ['C', 'D'], syncKeyToVoices: () => { calls.key++; },
    ensureBandAssets: async () => {},
    styleGroups: new Map([['Pop', [entry]]]),
    selectedStyleInfo: null, styleLoaded: false, syncedPlayback: null,
    selectStyle: async (item, path) => { calls.select.push([item.name, path]); context.selectedStyleInfo = { name: item.name, path }; context.styleLoaded = true; }
  };
  context.getBand = () => context.band;
  context.getRigBridge = () => context.rigBridge;
  context.getSelectedStyle = () => context.selectedStyleInfo;
  context.isStyleLoaded = () => context.styleLoaded;
  const applyLeaderState = vm.runInNewContext(`${tempoControls}\n({${applyState}}).applyLeaderState`, context);
  return { tempoInput, keyInput, elements, choices, state, calls, context, applyLeaderState };
}

test('guest applies transport metadata before any local tempo input', async () => {
  const h = harness();
  const transport = {
    style: { path: 'Pop', name: 'Song.kst' }, key: 'D', tempoShift: 2,
    introEnding: 1, playing: true, playbackId: 7, position: 3
  };
  await h.applyLeaderState('transport', transport, Date.now(), () => true);
  assert.equal(h.tempoInput.value, 2);
  assert.equal(h.keyInput.value, 'D');
  assert.equal(h.elements['lbl-tempo'].textContent, 'Tempo Shift Step: +2');
  assert.equal(h.elements['style-tempo'].textContent, '135 BPM');
  assert.equal(h.choices[1].attributes['aria-pressed'], 'true');
  assert.deepEqual(h.calls.select, [['Song.kst', 'Pop']]);
  assert.equal(h.calls.key, 1);
  assert.equal(h.calls.rig.at(-1), 135);
  assert.equal(h.calls.sync.length, 1);
  assert.equal(h.calls.sync[0][0], true);
  assert.ok(h.calls.sync[0][1] >= 3);
  assert.equal(h.calls.publish, 0);

  await h.applyLeaderState('transport', { ...transport, tempoShift: -2, playing: false }, Date.now(), () => true);
  assert.equal(h.elements['lbl-tempo'].textContent, 'Tempo Shift Step: -2');
  assert.equal(h.elements['style-tempo'].textContent, '107 BPM');
  assert.equal(h.calls.sync.at(-1)[0], false);
  assert.equal(h.calls.select.length, 1);
});

test('tempo input and reset each update transport once', () => {
  const h = harness();
  assert.equal(h.elements['lbl-tempo'].style.cursor, 'pointer');
  h.tempoInput.value = '2';
  h.tempoInput.dispatchEvent(new Event('input'));
  assert.equal(h.elements['lbl-tempo'].textContent, 'Tempo Shift Step: +2');
  assert.equal(h.elements['style-tempo'].textContent, '135 BPM');
  assert.equal(h.context.strummer.clock.bpm, 135);
  assert.equal(h.calls.publish, 1);

  h.tempoInput.value = '-2';
  h.tempoInput.dispatchEvent(new Event('input'));
  assert.equal(h.calls.publish, 2);
  h.state.isPlaying = true;
  h.elements['lbl-tempo'].dispatchEvent(new Event('click'));
  assert.equal(h.tempoInput.value, '0');
  assert.equal(h.elements['lbl-tempo'].textContent, 'Tempo Shift Step: 0');
  assert.equal(h.calls.restart, 1);
  h.elements['lbl-tempo'].dispatchEvent(new Event('click'));
  assert.equal(h.calls.restart, 1);
  assert.equal(h.tempoInput.handlers.input.length, 1);
  assert.equal(h.elements['lbl-tempo'].handlers.click.length, 1);
});

test('guest loads the leader WAM effect rack state', async () => {
  const h = harness();
  const state = Object.fromEntries(['master', 'drums', 'bass', 'chords', 'voice1', 'voice2'].map(channel => [channel, []]));
  state.master = [{ slug: 'reverb', bypassed: true, state: { mix: 0.5 } }];
  await h.applyLeaderState('wam', state, Date.now(), () => true);
  assert.deepEqual(h.calls.wam, [state]);
});
