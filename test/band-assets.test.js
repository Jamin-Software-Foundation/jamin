import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';

globalThis.self = globalThis;
const { saveImportedAsset, mergeImportedAssets, readAsset, readAssetForTransfer } = await import('../docs/imported-assets.js');
const { styleBandAssetPaths, voiceBandAssetPaths, wamBandAssetPaths, missingBandAssetPaths, missingStyleAssetPaths, listBandAssetFiles } = await import('../docs/band-assets.js');
const { isSafeAssetPath, missingAssetPaths } = await import('../docs/band-asset-sync.js');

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

test('MIDI style inventory includes all General MIDI chunks, but audio-only styles do not', async () => {
  const marker = new TextEncoder().encode('ARRA_MAJ');
  const track = [0, 0xff, 6, marker.length, ...marker, 0, 0x94, 48, 100, 0x83, 0x60, 0x84, 48, 0, 0, 0xff, 0x2f, 0];
  const buffer = new ArrayBuffer(22 + track.length);
  const view = new DataView(buffer);
  view.setUint32(0, 0x4d546864); view.setUint32(4, 6); view.setUint16(10, 1); view.setUint16(12, 480);
  view.setUint32(14, 0x4d54726b); view.setUint32(18, track.length);
  new Uint8Array(buffer).set(track, 22);
  await saveImportedAsset('USER_STYLE/Pop/Midi.kst', new Uint8Array(buffer));
  await saveImportedAsset('USER_STYLE/Pop/Audio.kst', new Uint8Array([0]));
  await saveImportedAsset('VOICES/General MIDI/part_00', new Uint8Array([1]));
  await saveImportedAsset('VOICES/General MIDI/part_01', new Uint8Array([2]));
  const root = await mergeImportedAssets({ type: 'directory', children: [] });
  const midi = await styleBandAssetPaths(root, root.list.USER_STYLE.list.Pop.list['Midi.kst']);
  assert.deepEqual(midi, ['USER_STYLE/Pop/Midi.kst', 'VOICES/General MIDI/part_00', 'VOICES/General MIDI/part_01']);
  const audio = await styleBandAssetPaths(root, root.list.USER_STYLE.list.Pop.list['Audio.kst']);
  assert.ok(audio.every(path => !path.startsWith('VOICES/')));
});

test('inventories WAM plugins and shared SDK dependencies for voices and FX inserts', async () => {
  await saveImportedAsset('USER_WAM/piano/index.js', new Uint8Array([1]));
  await saveImportedAsset('USER_WAM/piano/descriptor.json', new Uint8Array([2]));
  await saveImportedAsset('USER_WAM/sdk/src/initializeWamHost.js', new Uint8Array([3]));
  await saveImportedAsset('USER_WAM/sdk-parammgr/dist/index.js', new Uint8Array([4]));
  const root = await mergeImportedAssets({ type: 'directory', children: [] });
  const expected = [
    'USER_WAM/piano/index.js', 'USER_WAM/piano/descriptor.json',
    'USER_WAM/sdk/src/initializeWamHost.js', 'USER_WAM/sdk-parammgr/dist/index.js'
  ];
  assert.deepEqual(new Set(voiceBandAssetPaths(root, [{ wamSlug: 'piano' }])), new Set(expected));
  assert.deepEqual(new Set(wamBandAssetPaths(root, ['piano'])), new Set(expected));
  assert.equal(isSafeAssetPath('USER_WAM/piano/index.js'), true);
  assert.equal(isSafeAssetPath('USER_WAM/../outside.js'), false);
  assert.deepEqual(missingAssetPaths(['Voice 1 WAM: piano', 'WAM: effect', 'Voice 2: bank.sf2']), [
    'USER_WAM/piano', 'USER_WAM/effect', 'VOICES/bank.sf2'
  ]);
});
