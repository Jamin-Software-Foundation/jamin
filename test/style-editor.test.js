import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import 'fake-indexeddb/auto';
globalThis.self = globalThis;
const { DRUM_PARTS, getStyleAudioFolders, setStyleAudioFolders, parseAndLoadKst } = await import('../kshp-loader.js');
const { eligibleDrumFolders, buildDrumAssets, createStyleEditor } = await import('../style-editor.js');
const { saveImportedAsset, saveImportedAssetsBatch, mergeImportedAssets, readAssetForTransfer } = await import('../imported-assets.js');
const { styleBandAssetPaths } = await import('../band-assets.js');

const kst = readFileSync(new URL('../assets/USER_STYLE/Pop/AFRO BEATS DREAM.KST', import.meta.url));
const buffer = kst.buffer.slice(kst.byteOffset, kst.byteOffset + kst.byteLength);

test('setStyleAudioFolders rewrites variation folders and fills missing ones from ARRA', () => {
  const out = setStyleAudioFolders(buffer, { bass: ['B-ARRA_104', 'B-ARRB_104'], chord: ['C-ARRA_104'] });
  const folders = getStyleAudioFolders(out.buffer);
  assert.deepEqual(folders.bass, ['B-ARRA_104', 'B-ARRB_104', 'B-ARRA_104', 'B-ARRA_104']);
  assert.deepEqual(folders.chord, Array(4).fill('C-ARRA_104'));
  assert.equal(folders.drum, getStyleAudioFolders(buffer).drum);
  assert.throws(() => setStyleAudioFolders(buffer, { bass: [], chord: ['C'] }), /ARRA/);
  const crowded = buffer.slice(0);
  new Uint8Array(crowded)[0x4d2c + 15] = 1;
  assert.throws(() => setStyleAudioFolders(crowded, { drum: 'longer-drum-folder_104', bass: ['B'], chord: ['C'] }), /available space/);
});

test('drum parts are arranged in six rows of three', async () => {
  const expected = ['INT1', 'INT2', 'INT3', 'END1', 'END2', 'END3',
    'ARRA', 'FILA', 'BRKA', 'ARRB', 'FILB', 'BRKB',
    'ARRC', 'FILC', 'BRKC', 'ARRD', 'FILD', 'BRKD'];
  assert.deepEqual(DRUM_PARTS, expected);
  const container = { innerHTML: '', querySelector: () => ({ addEventListener() {} }) };
  const button = { addEventListener() {} };
  const oldDocument = globalThis.document;
  globalThis.document = { getElementById: id => id === 'btn-style-edit' ? button : container };
  try {
    const handle = { imported: true, path: 'USER_STYLE/Test/layout.KST', name: 'layout.KST' };
    await saveImportedAsset(handle.path, buffer);
    const editor = createStyleEditor({ getRootDir: () => ({ list: {} }), getSelectedStyle: () => ({ handle, name: handle.name }) });
    await editor.refresh();
    assert.match(container.innerHTML, /grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
    assert.deepEqual([...container.innerHTML.matchAll(/id="se-drum-([^"]+)"/g)].map(m => m[1]), expected);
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
  assert.match(result.folder, /^JE-[0-9a-f]{16}_104$/);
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
