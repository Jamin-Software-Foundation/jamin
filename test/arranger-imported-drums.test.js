import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import 'fake-indexeddb/auto';

globalThis.self = globalThis;
const { importAssets, mergeImportedAssets, readAsset } = await import('../docs/imported-assets.js');
const { parseAndLoadKst, setStyleAudioFolders } = await import('../docs/kshp-loader.js');
const { createArrangerPlayer } = await import('../docs/arranger-player.js');

test('imported alternate drums switch and play fills and breaks at bar boundaries', async () => {
  const kst = readFileSync(new URL('../docs/assets/USER_STYLE/Pop/AFRO BEATS DREAM.KST', import.meta.url));
  const source = kst.buffer.slice(kst.byteOffset, kst.byteOffset + kst.byteLength);
  const style = setStyleAudioFolders(source, { drum: 'Alt_120', bass: ['B'], chord: ['C'] });
  const names = ['INT3', 'ARRA', 'ARRB', 'ARRC', 'ARRD',
    'ARRA_1', 'ARRB_1', 'ARRC_1', 'ARRD_1', 'FILA', 'FILB', 'FILC', 'FILD',
    'BRKA', 'BRKB', 'BRKC', 'BRKD'];
  const entries = { 'USER_STYLE/Test/Alt.KST': style };
  for (const name of names) entries[`USER_MODELING/LiveDrum/Alt_120/${name}.ogg`] = new TextEncoder().encode(name);
  await importAssets(new File([fflate.zipSync(entries)], 'style.zip'), null);
  const root = await mergeImportedAssets({ type: 'directory', children: [] });
  const sources = [];
  const audio = {
    currentTime: 0,
    resume: async () => {},
    decodeAudioData: async data => ({ name: new TextDecoder().decode(data), duration: 2 }),
    createGain: () => ({ connect() {}, disconnect() {}, gain: {
      value: 1, setValueAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {}
    } }),
    createBufferSource: () => {
      const source = {
        connect() {}, disconnect() {},
        start(time, offset) { this.started = time; this.offset = offset; },
        stop(time) { this.stopped = time; },
        playbackRate: { setValueAtTime() {} }
      };
      sources.push(source);
      return source;
    }
  };
  const loaded = await parseAndLoadKst(
    await readAsset(root.list.USER_STYLE.list.Test.list['Alt.KST']), root, audio, () => {}, () => {}, { updateDisplay: false }
  );
  assert.deepEqual(Object.keys(loaded.loopAudioBuffers.drums).sort(), names.sort());

  const oldDocument = globalThis.document, oldCounter = globalThis.BeatCounterWidget;
  const elements = {
    'ctrl-tempo': { value: '0' }, 'ctrl-key': { value: 'C' }, 'btn-play': {},
    'btn-arr-x': { setAttribute() {} }, 'auto-fill': { checked: false }, 'out-chord': {}
  };
  globalThis.document = {
    getElementById: id => elements[id],
    querySelector: id => elements[id.slice(1)],
    querySelectorAll: () => []
  };
  globalThis.BeatCounterWidget = class { setBpm() {} start() {} stop() {} };
  try {
    const strummer = { clock: { isRunning: false }, syncBarStart() {}, setVariationIndex() {}, stop() {} };
    const player = createArrangerPlayer({ getAudio: () => audio, ensureMixer: () => ({ drums: {} }), strummer, logger() {} });
    player.setStyleData(loaded.tempo, loaded.loopAudioBuffers);
    player.toggleStartEnd();
    audio.currentTime = 0.5;
    player.setVarLetter(0);
    assert.equal(sources.at(-1).buffer.name, 'ARRA');
    assert.equal(sources.at(-1).started, 2.03);
    audio.currentTime = 2.5;
    player.toggleAlt();
    assert.equal(sources.at(-1).buffer.name, 'ARRA_1');
    assert.equal(sources.at(-1).started, 4.03);
    audio.currentTime = 4.5;
    for (const [index, name] of ['ARRA_1', 'ARRB_1', 'ARRC_1', 'ARRD_1'].entries()) {
      player.setVarLetter(index);
      assert.equal(sources.at(-1).buffer.name, name);
      assert.equal(sources.at(-1).started, 6.03);
    }
    player.playFill(3);
    assert.equal(sources.at(-2).buffer.name, 'FILD');
    assert.equal(sources.at(-1).buffer.name, 'ARRD_1');
    player.playBreak();
    assert.equal(sources.at(-2).buffer.name, 'BRKD');
    assert.equal(sources.at(-1).buffer.name, 'ARRD_1');
    player.toggleAlt();
    assert.equal(sources.at(-1).buffer.name, 'ARRD');
  } finally {
    globalThis.document = oldDocument;
    globalThis.BeatCounterWidget = oldCounter;
  }
});
