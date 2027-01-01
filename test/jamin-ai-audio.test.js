// test/jamin-ai-audio.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';
import { createMockAudioContext, buildSampleJaiaBundle } from './helpers/mock-jaia-env.js';

globalThis.self = globalThis;
globalThis.window = globalThis;

const { saveJaiStyle, loadAllAiStyles, packJaiaBytes } = await import('../docs/jai-format.js');
const { importAssets, mergeImportedAssets } = await import('../docs/imported-assets.js');
const { createEmptySectionPools, assignDrumSections, finalizeSectionPools } = await import('../docs/orinayo-sections.js');
const { AudioMarkovRunner } = await import('../docs/audio-markov-runner.js');
const { scheduleStemBarVoice } = await import('../docs/audio-markov-voice.js');
const { wrapDanZaiWithJai } = await import('../docs/danzai-jai-bridge.js');

test('assignDrumSections maps 1-bar count-in to INT1, grooves to ARRA..ARRD, and final crash to END1', () => {
  const pools = createEmptySectionPools();
  const rmsList = Array.of(0.03, 0.14, 0.15, 0.16, 0.17, 0.19);
  assignDrumSections({
    sectionPools: pools,
    entryId: 'drums_oa00',
    sectionMs: Array.of(4000, 4000, 2000),
    barDurSec: 2.0,
    totalBars: 6,
    rmsList
  });
  finalizeSectionPools(pools);

  assert.equal(pools.INT1.drums[0].sliceIdx, 0);
  assert.equal(pools.END1.drums[0].sliceIdx, 5);
  assert.ok(pools.ARRA.drums.length >= 1);
  assert.ok(pools.ARRD.drums.length >= 1);
});

test('saveJaiStyle, importAssets, and loadAllAiStyles persist and load .jaia audio styles', async () => {
  const { manifest, blob } = buildSampleJaiaBundle('AI: Desert Groove');
  const fullBuf = await blob.arrayBuffer();
  const jsonLen = new DataView(fullBuf).getUint32(8, true);
  manifest._rawAudioBuffer = fullBuf.slice(16 + jsonLen);

  await saveJaiStyle(manifest);

  const exportedBytes = packJaiaBytes({ ...manifest, name: 'AI: Imported Audio' }, manifest._rawAudioBuffer);
  const mockFile = { name: 'AI_ Imported Audio.jaia', arrayBuffer: async () => exportedBytes.buffer };
  const importedCount = await importAssets(mockFile, null);
  assert.equal(importedCount, 1);

  const rootDir = await mergeImportedAssets({ type: 'directory', children: [] });
  const styles = await loadAllAiStyles(rootDir);

  const savedStyle = styles.find(s => s.name === 'AI: Desert Groove');
  assert.ok(savedStyle);
  assert.equal(savedStyle.jai.engine, 'markov-audio');

  const importedStyle = styles.find(s => s.name === 'AI: Imported Audio');
  assert.ok(importedStyle);
  assert.equal(importedStyle.jai.engine, 'markov-audio');
});

test('scheduleStemBarVoice locks concert pitch across tempo shifts and maps quality-first slices', () => {
  const ctx = createMockAudioContext();
  const { manifest } = buildSampleJaiaBundle();
  const chordItem = {
    meta: { sourceBpm: 120, gainNorm: 1.0, sliceCount: 36 },
    buffer: { duration: 72.0 }
  };

  scheduleStemBarVoice({
    ctx,
    outputNode: ctx.destination,
    manifest,
    item: chordItem,
    stem: 'chords',
    grainRef: { entryId: 'chords_oa00' },
    section: 'ARRB',
    chord: { root: 0, type: 'MIN', bass: 0 },
    targetBpm: 120 * Math.pow(2, 2 / 12),
    startBeatStep: 0,
    whenSec: 1.0
  });

  const src = ctx.startedSources[0];
  assert.ok(src);
  assert.equal(src.started.offset, 44.0);
  assert.ok(Math.abs(src.started.detune) < 0.1);
});

test('AudioMarkovRunner switches drum and harmonic banks between VAR 1-4 and VAR 5-8', async () => {
  const ctx = createMockAudioContext();
  const { blob } = buildSampleJaiaBundle();
  const runner = new AudioMarkovRunner(ctx);
  await runner.loadJaiaBlob(blob);
  runner.setWildness(0);

  runner.setVariation('ARRA');
  runner.tick(0, 0.0);
  const var1ChordOffset = ctx.startedSources.find(s => s.buffer.duration === 72.0)?.started.offset;
  assert.equal(var1ChordOffset, 0);

  runner.setVariation('ARRE');
  assert.equal(runner.isAltBank, true);
  assert.equal(runner.state.chords.entryIdx, 1);
});

test('wrapDanZaiWithJai handles INT1 count-in and END2 2-bar fade-out', async () => {
  const savedSetInterval = globalThis.setInterval, savedClearInterval = globalThis.clearInterval;
  const savedSetTimeout = globalThis.setTimeout, savedClearTimeout = globalThis.clearTimeout;
  const savedDoc = globalThis.document;
  const intervals = new Map();
  let nextId = 0;
  const ctx = createMockAudioContext();

  globalThis.setInterval = fn => { const id = ++nextId; intervals.set(id, fn); return id; };
  globalThis.clearInterval = id => intervals.delete(id);
  globalThis.setTimeout = fn => { fn(); return ++nextId; };
  globalThis.clearTimeout = () => {};
  globalThis.document = { getElementById: () => ({ value: 'C' }) };

  const baseEngine = {
    hasMidi: () => false, hasSection: () => false,
    selectAiStyle: async () => {}, clearAiStyle: () => {}, syncSettings: () => {},
    start: () => false, stop: () => {}, setBpm: () => {}, setSoloMode: () => {},
    scheduleChordProPhrase: () => {}, releaseLiveChordMode: () => {},
    setChord: () => {}, playTransitionMidBar: () => false, queueSectionAtTime: () => false
  };
  const synth = {
    ensureReady: async () => {}, programChange() {}, controllerChange() {},
    noteOn() {}, noteOff() {}, allNotesOff() {}
  };

  try {
    const { manifest, blob } = buildSampleJaiaBundle();
    const fullBuf = await blob.arrayBuffer();
    const jsonLen = new DataView(fullBuf).getUint32(8, true);
    manifest._rawAudioBuffer = fullBuf.slice(16 + jsonLen);

    const wrapped = wrapDanZaiWithJai({ danzaiEngine: baseEngine, getAudio: () => ctx, synth });
    await wrapped.selectAiStyle(manifest, {}, false);
    assert.equal(wrapped.hasSection('INT1'), true);
    assert.equal(wrapped.hasSection('END2'), true);

    let introFinished = false;
    wrapped.start('INT1', 120, 0, 0, () => { introFinished = true; });
    ctx.currentTime = 2.05;
    for (const fn of intervals.values()) fn();
    assert.equal(introFinished, true);

    let endingFinished = false;
    wrapped.queueSectionAtTime('END2', 4.0, () => { endingFinished = true; });
    ctx.currentTime = 4.05;
    for (const fn of intervals.values()) fn();
    ctx.currentTime = 8.10;
    for (const fn of intervals.values()) fn();
    assert.equal(endingFinished, true);
  } finally {
    globalThis.setInterval = savedSetInterval; globalThis.clearInterval = savedClearInterval;
    globalThis.setTimeout = savedSetTimeout; globalThis.clearTimeout = savedClearTimeout;
    globalThis.document = savedDoc;
  }
});
