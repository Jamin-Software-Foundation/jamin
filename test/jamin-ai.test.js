// test/jamin-ai.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';

globalThis.self = globalThis;
globalThis.window = globalThis;

const { saveJaiStyle, loadAllAiStyles, JAI_FORMAT } = await import('../docs/jai-format.js');
const { createMarkovGridRunner } = await import('../docs/danzai-markov-runner.js');
const { wrapDanZaiWithJai } = await import('../docs/danzai-jai-bridge.js');
const { trainJaiFromKstFiles } = await import('../docs/danzai-trainer.js');
const { createStyleEditor } = await import('../docs/style-editor.js');
const { mergeImportedAssets } = await import('../docs/imported-assets.js');

function makeSampleJai(overrides = {}) {
  const emptyStep = Array.from({ length: 16 }, () => []);
  const drums = structuredClone(emptyStep);
  drums[0] = [{ v: 0, p: 1, pAfter: 1, vel: 110 }];
  drums[1] = [{ v: 3, p: 0.2, pAfter: 1, vel: 70 }];
  const bass = structuredClone(emptyStep);
  bass[0] = [{ n: 36, d: 2, p: 1, pAfter: 1, vel: 100 }];
  const grid = { drums, bass, chord: structuredClone(emptyStep), lead: structuredClone(emptyStep) };

  return {
    format: JAI_FORMAT, version: 1, engine: 'markov-grid', fmaiStyleIdx: null,
    name: 'AI: Test Groove', bpm: 124, trainedFrom: 2,
    preset: { djProgression: 'pop', wild: 20, vary: 24, muteMelody: false, fillGaps: false },
    grids: { ARRA: grid, ARRB: grid, ARRC: grid, ARRD: grid, FILA: grid, FILB: grid, FILC: grid, FILD: grid },
    ...overrides
  };
}

function aiEditorDom() {
  const nodes = new Map();
  function makeNode(id, value = '', checked = false) {
    const node = {
      id, value, checked, disabled: false, textContent: '', listeners: {},
      addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); },
      async dispatch(type) { for (const fn of this.listeners[type] || []) await fn({ target: this }); }
    };
    nodes.set(id, node);
    return node;
  }
  const container = {
    html: '',
    set innerHTML(html) {
      this.html = html;
      nodes.clear();
      for (const m of html.matchAll(/id="(se-ai-[^"]+)"([^>]*)/g)) {
        const [, id, attrs] = m;
        const val = attrs.match(/value="([^"]*)"/)?.[1] ?? '';
        const checked = /\bchecked\b/.test(attrs);
        makeNode(id, val, checked);
      }
      for (const m of html.matchAll(/<select id="(se-ai-[^"]+)"[^>]*>([\s\S]*?)<\/select>/g)) {
        const [, id, inner] = m;
        const opts = [...inner.matchAll(/<option value="([^"]*)"([^>]*)>/g)];
        const sel = (opts.find(o => o[2].includes(' selected')) || opts[0])?.[1] ?? '';
        makeNode(id, sel, false);
      }
    },
    get innerHTML() { return this.html; },
    querySelector(sel) { return nodes.get(sel.slice(1)); },
    querySelectorAll() { return [...nodes.values()]; }
  };
  return { container, nodes };
}

test('saveJaiStyle and loadAllAiStyles persist .jai files under USER_MODELING/AI_STYLE and override built-ins', async () => {
  await saveJaiStyle(makeSampleJai({ name: 'AI: Test Groove', bpm: 126 }));
  await saveJaiStyle({
    format: JAI_FORMAT, version: 1, engine: 'fmai-wasm',
    fmaiStyleIdx: 10, name: 'AI: Pop', bpm: 135, preset: { wild: 28 }, grids: null
  });

  const rootDir = await mergeImportedAssets({ type: 'directory', children: [] });
  const styles = await loadAllAiStyles(rootDir);

  const pop = styles.find(s => s.name === 'AI: Pop');
  assert.equal(pop.aiBpm, 135);
  assert.equal(pop.jai.preset.wild, 28);
  assert.ok(pop.handle);

  const trained = styles.find(s => s.name === 'AI: Test Groove');
  assert.equal(trained.jai.engine, 'markov-grid');
  assert.equal(trained.aiBpm, 126);
});

test('createMarkovGridRunner triggers 1st-order Markov follow-up hits and snaps bass to liveChord', () => {
  const hits = [], notes = [];
  const out = {
    drumHit: (v, vel) => hits.push({ v, vel }),
    noteOn: (part, note, vel, chord) => notes.push({ part, note, vel, chordRoot: chord.root }),
    noteOff: () => {}
  };
  const liveChord = { type: 'Maj', root: 7, bass: 7, hasBeenSet: true };
  const runner = createMarkovGridRunner({ out, liveChord, onActivity: () => {}, onBassHit: () => {} });
  runner.load(makeSampleJai(), 42);

  runner.step({ variation: 'ARRA', isFill: false, beatStep: 0, effectiveBpm: 120, muteMask: 0 });
  runner.step({ variation: 'ARRA', isFill: false, beatStep: 1, effectiveBpm: 120, muteMask: 0 });

  assert.deepEqual(hits.map(h => h.v), [0, 3]);
  assert.equal(notes.length, 1);
  assert.equal(notes[0].chordRoot, 7);
});

test('wrapDanZaiWithJai steps Solo DJ chord progressions and ChordPro 32-step lookahead', async () => {
  const savedSetInterval = globalThis.setInterval, savedClearInterval = globalThis.clearInterval;
  const savedSetTimeout = globalThis.setTimeout, savedClearTimeout = globalThis.clearTimeout;
  const savedDoc = globalThis.document;
  const intervals = new Map();
  let nextId = 0;
  const audio = { currentTime: 0 };
  const chordBadge = { innerHTML: '' };

  globalThis.setInterval = fn => { const id = ++nextId; intervals.set(id, fn); return id; };
  globalThis.clearInterval = id => intervals.delete(id);
  globalThis.setTimeout = () => ++nextId;
  globalThis.clearTimeout = () => {};
  globalThis.document = {
    getElementById: id => (id === 'ctrl-key' ? { value: 'C' } : id === 'out-chord' ? chordBadge : null)
  };

  const baseEngine = {
    hasMidi: () => false, hasSection: () => false,
    selectAiStyle: async () => {}, clearAiStyle: () => {}, syncSettings: () => {},
    start: () => false, stop: () => {}, setBpm: () => {}, setSoloMode: () => {},
    scheduleChordProPhrase: () => {}, releaseLiveChordMode: () => {},
    setChord: () => {}, playTransitionMidBar: () => false, queueSectionAtTime: () => false,
  };
  const synth = {
    ensureReady: async () => {}, programChange() {}, controllerChange() {},
    noteOn() {}, noteOff() {}, allNotesOff() {}
  };

  try {
    const wrapped = wrapDanZaiWithJai({ danzaiEngine: baseEngine, getAudio: () => audio, synth });
    await wrapped.selectAiStyle(makeSampleJai(), {}, true);
    assert.equal(wrapped.hasMidi(), true);

    wrapped.start('ARRA', 120);
    assert.ok(chordBadge.innerHTML.startsWith('C<'));

    audio.currentTime = 2.0; // Bar 1 in C Pop (I - V - vi - IV) -> G
    for (const fn of intervals.values()) fn();
    assert.ok(chordBadge.innerHTML.startsWith('G<'));

    wrapped.setSoloMode(false);
    const phrase = new Array(32).fill(null);
    phrase[0] = { type: 'Min', root: 9, bass: 9 };
    wrapped.scheduleChordProPhrase(phrase);
    audio.currentTime = 4.0;
    for (const fn of intervals.values()) fn();
    assert.equal(wrapped.hasSection('ARRA'), true);
  } finally {
    globalThis.setInterval = savedSetInterval; globalThis.clearInterval = savedClearInterval;
    globalThis.setTimeout = savedSetTimeout; globalThis.clearTimeout = savedClearTimeout;
    globalThis.document = savedDoc;
  }
});

test('trainJaiFromKstFiles builds a valid .jai model from a MIDI/KST buffer', async () => {
  const header = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 0x01, 0xe0]; // tpq = 480
  const trackEvents = [
    0x00, 0xff, 0x51, 0x03, 0x08, 0x52, 0xae, // ~110 BPM
    0x00, 0xff, 0x06, 0x04, 0x41, 0x52, 0x52, 0x41, // "ARRA"
    0x00, 0x99, 0x24, 0x64, // Kick On at tick 0 (Step 0)
    0x00, 0x94, 0x24, 0x60, // Bass On at tick 0 (Step 0)
    0x78, 0x89, 0x24, 0x00, // Kick Off at tick 120
    0x82, 0x68, 0x84, 0x24, 0x00, // Bass Off at tick 480 (120 + 360)
    0x8f, 0x00, 0xff, 0x2f, 0x00
  ];
  const len = trackEvents.length;
  const trackHeader = [0x4d, 0x54, 0x72, 0x6b, (len >> 24) & 255, (len >> 16) & 255, (len >> 8) & 255, len & 255];
  const bytes = new Uint8Array([...header, ...trackHeader, ...trackEvents]);

  const result = await trainJaiFromKstFiles({
    name: 'Latin Bossa',
    files: [{ name: 'BossaTest.KST', arrayBuffer: async () => bytes.buffer }]
  });
  assert.equal(result.path, 'USER_MODELING/AI_STYLE/AI_ Latin Bossa.jai');
  assert.equal(result.jai.bpm, 110);
  assert.equal(result.jai.grids.ARRA.drums[0][0].v, 0);
  assert.equal(result.jai.grids.ARRA.bass[0][0].n, 36);
});


test('createStyleEditor renders AI Style Editor for .jai styles and supports Save & Save As', async () => {
  const { container, nodes } = aiEditorDom();
  const oldDocument = globalThis.document;
  const oldPrompt = globalThis.window.prompt;
  globalThis.document = { getElementById: id => (id === 'btn-style-edit' ? { addEventListener() {} } : container) };
  globalThis.window.prompt = () => 'Synth Pop Custom';

  const savedPaths = [];
  let liveTempo = 0;
  const entry = { isDanZaiAi: true, aiStyleIdx: 10, aiBpm: 118, name: 'AI: Pop' };

  try {
    const editor = createStyleEditor({
      getRootDir: () => ({ list: {} }),
      getSelectedStyle: () => ({ handle: entry, name: 'AI: Pop' }),
      onAiTempoChange: bpm => { liveTempo = bpm; },
      onSaveAiStyle: async path => { savedPaths.push(path); }
    });
    await editor.refresh();

    const bpmSlider = nodes.get('se-ai-bpm');
    bpmSlider.value = '132';
    await bpmSlider.dispatch('input');
    assert.equal(liveTempo, 132);

    await nodes.get('se-ai-save').dispatch('click');
    await nodes.get('se-ai-save-as').dispatch('click');

    assert.deepEqual(savedPaths, [
      'USER_MODELING/AI_STYLE/AI_ Pop.jai',
      'USER_MODELING/AI_STYLE/AI_ Synth Pop Custom.jai'
    ]);
  } finally {
    globalThis.document = oldDocument;
    globalThis.window.prompt = oldPrompt;
  }
});
