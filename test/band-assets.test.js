import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';

globalThis.self = globalThis;
const { saveImportedAsset, mergeImportedAssets, readAsset, readAssetForTransfer } = await import('../imported-assets.js');
const { styleBandAssetPaths, missingBandAssetPaths, missingStyleAssetPaths, listBandAssetFiles } = await import('../band-assets.js');

test('inventories a style and its referenced drum, bass and chord files, including partial folders', async () => {
  const buffer = new Uint8Array(3400);
  const write = (offset, value) => buffer.set(new TextEncoder().encode(value), offset);
  const prefix = '/media/USBACK/USER_MODELING/LiveDrum/';
  write(0, prefix);
  write(37, 'Drums');
  write(2542, 'Bass');
  write(3022, 'Chords');
  await saveImportedAsset('USER_STYLE/Pop/Example.kst', buffer);
  for (const path of [
    'USER_MODELING/LiveDrum/Drums/A.ogg',
    'USER_MODELING/LiveDrum/Drums/B.ogg',
    'USER_MODELING/RealBass/Bass/A.flac',
    'USER_MODELING/RealChord/Chords/A.ogg'
  ]) await saveImportedAsset(path, new Uint8Array([1]));
  const leader = await mergeImportedAssets({ type: 'directory', children: [] });
  const entry = leader.list.USER_STYLE.list.Pop.list['Example.kst'];
  const inventory = await styleBandAssetPaths(leader, entry);
  assert.deepEqual(new Set(inventory), new Set([
    'USER_STYLE/Pop/Example.kst',
    'USER_MODELING/LiveDrum/Drums/A.ogg',
    'USER_MODELING/LiveDrum/Drums/B.ogg',
    'USER_MODELING/RealBass/Bass/A.flac',
    'USER_MODELING/RealChord/Chords/A.ogg'
  ]));
  const member = {
    list: {
      USER_MODELING: { list: { LiveDrum: { list: { Drums: {
        list: { 'A.wav': { type: 'file', name: 'A.wav' } },
        children: [{ type: 'file', name: 'A.wav' }]
      } } } } }
    }
  };
  assert.deepEqual(missingBandAssetPaths(member, inventory), inventory.filter(path => !path.endsWith('/Drums/A.ogg')));
});

test('transfers an IndexedDB style and preserves its exact path', async () => {
  const path = 'USER_STYLE/Root/Example.KST';
  const data = new TextEncoder().encode('style data');
  await saveImportedAsset(path, data);
  const leader = await mergeImportedAssets({ type: 'directory', children: [] });
  const style = { path: 'Root', name: 'Example.KST', assetPath: path };
  assert.deepEqual(missingStyleAssetPaths(style), [path]);
  assert.deepEqual(missingStyleAssetPaths({ path: 'Root', name: 'Example.KST' }), ['USER_STYLE/Example.KST']);
  assert.deepEqual(missingStyleAssetPaths({ path: 'Pop/Rock', name: 'Example.KST' }), ['USER_STYLE/Pop/Rock/Example.KST']);
  assert.deepEqual(missingStyleAssetPaths({ ...style, assetPath: 'VOICES/Example.KST' }), ['USER_STYLE/Example.KST']);

  const member = { type: 'directory', children: [], list: {} };
  assert.deepEqual(missingBandAssetPaths(member, [path]), [path]);
  const [entry] = listBandAssetFiles(leader, path);
  const transferred = await readAssetForTransfer(entry);
  assert.equal(transferred.audio, undefined);
  await saveImportedAsset(path, transferred.data, transferred.audio);
  await mergeImportedAssets(member);
  assert.deepEqual(missingBandAssetPaths(member, [path]), []);
  assert.deepEqual(new Uint8Array(await readAsset(member.list.USER_STYLE.list.Root.list['Example.KST'])), data);
});
