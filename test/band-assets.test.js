import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';

globalThis.self = globalThis;
const { saveImportedAsset, mergeImportedAssets } = await import('../imported-assets.js');
const { styleBandAssetPaths, missingBandAssetPaths } = await import('../band-assets.js');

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
