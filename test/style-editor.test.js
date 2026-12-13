import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import 'fake-indexeddb/auto';
globalThis.self = globalThis;
const { DRUM_PARTS, getStyleAudioFolders, setStyleAudioFolders, parseAndLoadKst } = await import('../docs/kshp-loader.js');
const { createStylePreview, createStyleEditor } = await import('../docs/style-editor.js');
const { eligibleDrumFolders, buildDrumAssets, buildPreviewStyle } = await import('../docs/style-editor-builder.js');
const { saveImportedAsset, saveImportedAssetsBatch, mergeImportedAssets, readAssetForTransfer, listAllImportedAssets } = await import('../docs/imported-assets.js');
const { styleBandAssetPaths } = await import('../docs/band-assets.js');

const kst = readFileSync(new URL('../docs/assets/USER_STYLE/Pop/AFRO BEATS DREAM.KST', import.meta.url));
const buffer = kst.buffer.slice(kst.byteOffset, kst.byteOffset + kst.byteLength);

test('setStyleAudioFolders rewrites variation folders and fills missing ones from ARRA', () => {
  const out = setStyleAudioFolders(buffer, { bass: ['B-ARRA_104', 'B-ARRB_104'], chord: ['C-ARRA_104'] });
  const folders = getStyleAudioFolders(out.buffer);
  assert.deepEqual(folders.bass, ['B-ARRA_104', 'B-ARRB_104', 'B-ARRA_104', 'B-ARRA_104']);
  assert.deepEqual(folders.chord, Array(4).fill('C-ARRA_104'));
  assert.equal(folders.drum, getStyleAudioFolders(buffer).drum);
  assert.deepEqual(getStyleAudioFolders(setStyleAudioFolders(buffer, { bass: [], chord: ['C'] }).buffer).bass, Array(4).fill(null));
});

test('drum folder names fit before the assumed field boundary despite leftover bytes', () => {
  const crowded = buffer.slice(0);
  const original = new Uint8Array(crowded);
  const start = 0x4d2c, boundary = 0x4eab;
  original.set(new TextEncoder().encode('LOTH_96\0C_fx\0'), start);
  const longName = 'JE-0123456789abcdef_96';
  const result = setStyleAudioFolders(crowded, { drum: longName, bass: ['B'], chord: ['C'] });
  assert.equal(getStyleAudioFolders(result.buffer).drum, longName);
  assert.deepEqual(result.slice(boundary, boundary + 20), original.slice(boundary, boundary + 20));
  assert.equal(getStyleAudioFolders(setStyleAudioFolders(crowded, {
    drum: 'X'.repeat(boundary - start - 1), bass: ['B'], chord: ['C']
  }).buffer).drum.length, boundary - start - 1);
  assert.throws(() => setStyleAudioFolders(crowded, {
    drum: 'X'.repeat(boundary - start), bass: ['B'], chord: ['C']
  }), /Invalid LiveDrum folder name/);
});

test('drum parts are arranged in six rows of three', async () => {
  const expected = ['INT1', 'INT2', 'INT3', 'END1', 'END2', 'END3',
    'ARRA', 'FILA', 'BRKA', 'ARRB', 'FILB', 'BRKB',
    'ARRC', 'FILC', 'BRKC', 'ARRD', 'FILD', 'BRKD'];
  assert.deepEqual(DRUM_PARTS, expected);
  const container = { innerHTML: '', querySelector: () => ({ addEventListener() {} }), querySelectorAll: () => [] };
  const button = { addEventListener() {} };
  const oldDocument = globalThis.document;
  globalThis.document = { getElementById: id => id === 'btn-style-edit' ? button : container };
  try {
    const handle = { imported: true, path: 'USER_STYLE/Test/layout.KST', name: 'layout.KST' };
    await saveImportedAsset(handle.path, buffer);
    const editor = createStyleEditor({ getRootDir: () => ({ list: {} }), getSelectedStyle: () => ({ handle, name: handle.name }) });
    await editor.refresh();
    assert.match(container.innerHTML, /grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
    assert.deepEqual([...container.innerHTML.matchAll(/<select id="se-drum-([^"]+)"/g)].map(m => m[1]), expected);
  } finally {
    globalThis.document = oldDocument;
  }
});

test('same-part tempo-compatible loops are copied into an independent style folder', async () => {
  const current = 'Current_104', other = 'Other_104';
  const prefix = 'USER_MODELING/LiveDrum/';
  await saveImportedAsset(`${prefix}${current}/INT1.wav`, 'original');
  await saveImportedAsset(`${prefix}${current}/ARRA.ogg`, 'unchanged', { frames: 123, sampleRate: 48000 });
  await saveImportedAsset(`${prefix}${other}/INT1.flac`, 'replacement');
  await saveImportedAsset(`${prefix}${other}/INT2.flac`, 'other part');
  await saveImportedAsset(`${prefix}Wrong_105/INT1.flac`, 'wrong tempo');
  await saveImportedAsset(`${prefix}Missing_104/INT2.flac`, 'wrong part');
  const root = await mergeImportedAssets({ type: 'directory', children: [] });
  assert.deepEqual(eligibleDrumFolders(root, 104, current, 'INT1'), [other]);
  assert.deepEqual(eligibleDrumFolders(root, 104, current, 'INT2'), ['Missing_104', other]);
  await assert.rejects(buildDrumAssets(root, current, 104, { INT1: current }), /Invalid drum selection/);
  await assert.rejects(buildDrumAssets(root, current, 104, { INT1: 'Wrong_105' }), /Invalid drum selection/);
  await assert.rejects(buildDrumAssets(root, current, 104, { INT1: 'Missing_104' }), /Invalid drum selection/);
  const result = await buildDrumAssets(root, current, 104, { INT1: other });
  assert.match(result.folder, /^Current-edit-[0-9a-f]{8}_104$/);
  const bytes = setStyleAudioFolders(buffer, { drum: result.folder, bass: ['B'], chord: ['C'] });
  assert.equal(getStyleAudioFolders(bytes.buffer).drum, result.folder);
  const stylePath = 'USER_STYLE/Test/generated.KST';
  await saveImportedAssetsBatch([...result.assets, { path: stylePath, data: bytes }]);
  const updated = await mergeImportedAssets({ type: 'directory', children: [] });
  const generated = updated.list.USER_MODELING.list.LiveDrum.list[result.folder];
  assert.equal(new TextDecoder().decode((await readAssetForTransfer(generated.list['INT1.flac'])).data), 'replacement');
  const untouched = await readAssetForTransfer(generated.list['ARRA.ogg']);
  assert.equal(new TextDecoder().decode(untouched.data), 'unchanged');
  assert.deepEqual(untouched.audio, { frames: 123, sampleRate: 48000 });
  assert.equal(new TextDecoder().decode((await readAssetForTransfer(root.list.USER_MODELING.list.LiveDrum.list[current].list['INT1.wav'])).data), 'original');
  const paths = await styleBandAssetPaths(updated, updated.list.USER_STYLE.list.Test.list['generated.KST']);
  assert.ok(paths.includes(`${prefix}${result.folder}/INT1.flac`));
  assert.ok(paths.includes(`${prefix}${result.folder}/ARRA.ogg`));
  const oldDocument = globalThis.document;
  globalThis.document = { getElementById: () => ({}) };
  try {
    const audio = { decodeAudioData: async data => ({
      text: new TextDecoder().decode(data), sampleRate: 48000, length: 123
    }) };
    const loaded = await parseAndLoadKst(bytes.buffer, updated, audio, () => {});
    assert.equal(loaded.loopAudioBuffers.drums.INT1.text, 'replacement');
    assert.equal(loaded.loopAudioBuffers.drums.ARRA.text, 'unchanged');
  } finally {
    globalThis.document = oldDocument;
  }
});

test('edited drum names avoid existing folders and preserve the tempo suffix', async () => {
  const prefix = 'USER_MODELING/LiveDrum/';
  await saveImportedAsset(`${prefix}Source_104/INT1.wav`, 'source');
  await saveImportedAsset(`${prefix}Alternative_104/INT1.wav`, 'alternative');
  await saveImportedAsset(`${prefix}Source-edit-12345678_104/INT1.wav`, 'existing');
  const root = await mergeImportedAssets({ type: 'directory', children: [] });
  const original = crypto.randomUUID;
  const uuids = ['12345678-0000-4000-8000-000000000000', 'abcdef12-0000-4000-8000-000000000000'];
  crypto.randomUUID = () => uuids.shift();
  try {
    const result = await buildDrumAssets(root, 'Source_104', 104, { INT1: 'Alternative_104' });
    assert.equal(result.folder, 'Source-edit-abcdef12_104');
    assert.equal(result.assets[0].path, `${prefix}${result.folder}/INT1.wav`);
  } finally {
    crypto.randomUUID = original;
  }
});

test('preview loads unsaved selections without changing stored assets', async () => {
  for (const [path, data] of [
    ['USER_MODELING/LiveDrum/AFRO-BEATS_104/INT1.wav', 'original'],
    ['USER_MODELING/LiveDrum/Preview_104/INT1.wav', 'replacement'],
    ['USER_MODELING/RealBass/PreviewBass_104/BMAJ_C.wav', 'bass'],
    ['USER_MODELING/RealChord/PreviewChord_104/MAJ_C.wav', 'chord']
  ]) await saveImportedAsset(path, data);
  const root = await mergeImportedAssets({ type: 'directory', children: [] });
  const session = { buffer, tempo: 104, folders: getStyleAudioFolders(buffer), handle: {} };
  const selections = { baseDrum: 'AFRO-BEATS_104', drums: { INT1: 'Preview_104' }, bass: Array(4).fill('PreviewBass_104'), chord: Array(4).fill('PreviewChord_104'), mutedChannels: [] };
  const before = await listAllImportedAssets();
  const preview = await buildPreviewStyle(root, session, selections);
  assert.equal(getStyleAudioFolders(preview.buffer).bass[0], 'PreviewBass_104');
  assert.equal(root.list.USER_MODELING.list.LiveDrum.list['AFRO-BEATS_104'].children[0].name, 'INT1.wav');
  const audio = { decodeAudioData: async data => new TextDecoder().decode(data) };
  const loaded = await parseAndLoadKst(preview.buffer, preview.root, audio, () => {}, () => {}, { updateDisplay: false });
  assert.equal(loaded.loopAudioBuffers.drums.INT1, 'replacement');
  assert.equal(loaded.loopAudioBuffers.bass['0_BMAJ_C'], 'bass');
  assert.equal(loaded.loopAudioBuffers.chords['0_MAJ_C'], 'chord');
  assert.deepEqual(await listAllImportedAssets(), before);
});

test('preview restores the saved style and cancels pending loads', async () => {
  await saveImportedAsset('USER_MODELING/RealBass/PreviewBass_104/BMAJ_C.wav', 'bass');
  await saveImportedAsset('USER_MODELING/RealChord/PreviewChord_104/MAJ_C.wav', 'chord');
  const root = await mergeImportedAssets({ type: 'directory', children: [] });
  const session = { buffer, tempo: 104, folders: getStyleAudioFolders(buffer), handle: {} };
  const selections = { baseDrum: '', drums: {}, bass: Array(4).fill('PreviewBass_104'), chord: Array(4).fill('PreviewChord_104'), mutedChannels: [] };
  const saved = { tempo: 104, loopAudioBuffers: { saved: true } };
  const preview = { tempo: 104, loopAudioBuffers: { preview: true } };
  let playing = false, activeData = saved.loopAudioBuffers, band = false, resolveLoad;
  const player = {
    getState: () => ({ isPlaying: playing }),
    stopImmediate: () => { playing = false; },
    setStyleData: (_tempo, data) => { activeData = data; },
    toggleStartEnd: () => { playing = true; }
  };
  const controller = createStylePreview({
    getRootDir: () => root, getSelectedStyle: () => ({ handle: session.handle }),
    getSavedStyle: () => saved, isBandActive: () => band,
    getAudio: () => ({ resume: async () => {} }),
    load: () => new Promise(resolve => { resolveLoad = resolve; }), player, logger: () => {}
  });
  const pending = controller.start(session, selections);
  await new Promise(resolve => setImmediate(resolve));
  controller.stop();
  resolveLoad(preview);
  await pending;
  assert.equal(activeData, saved.loopAudioBuffers);
  assert.equal(playing, false);
  assert.equal(controller.isActive(), false);
  const next = controller.start(session, selections);
  await new Promise(resolve => setImmediate(resolve));
  resolveLoad(preview);
  await next;
  assert.equal(activeData, preview.loopAudioBuffers);
  assert.equal(playing, true);
  assert.equal(controller.isActive(), true);
  controller.stop();
  assert.equal(activeData, saved.loopAudioBuffers);
  assert.equal(playing, false);
  assert.equal(controller.isActive(), false);
  band = true;
  await assert.rejects(controller.start(session, selections), /band session/);
});
