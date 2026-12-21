import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import 'fake-indexeddb/auto';

// Load vendored UMD fflate.js onto globalThis so ESM top-level `this === undefined` does not throw
globalThis.self = globalThis;
if (!globalThis.fflate) {
  const fflateCode = fs.readFileSync(new URL('../docs/spessasynth/fflate.js', import.meta.url), 'utf8');
  vm.runInThisContext(fflateCode);
}

const {
  saveImportedAsset,
  mergeImportedAssets,
  readAsset,
  listAllImportedAssets,
  deleteImportedAsset,
  deleteImportedAssetsBatch,
  clearStagingStore,
  exportBackupZip,
} = await import('../docs/imported-assets.js');

const { styleBandAssetPaths, missingBandAssetPaths } = await import('../docs/band-assets.js');


// Helper to reset the 'jamin' IndexedDB between tests
async function clearJaminDatabase() {
  const keys = (await listAllImportedAssets()).map(item => item.path);
  if (keys.length) await deleteImportedAssetsBatch(keys);
  await clearStagingStore();
}

// Helper to construct a minimal valid .KST header containing LiveDrum/RealBass/RealChord references
function buildMockKstBuffer({ drum = 'Pop_120', bass = ['Bass1'], chord = ['Chord1'] } = {}) {
  const buf = new Uint8Array(4096);
  const enc = new TextEncoder();
  const writeStr = (offset, str) => buf.set(enc.encode(str), offset);

  const origin = 64;
  writeStr(origin, '/media/USBACK/USER_MODELING/LiveDrum/');
  writeStr(origin + 37, drum);
  bass.forEach((b, i) => writeStr(origin + 2542 + i * 80, b));
  chord.forEach((c, i) => writeStr(origin + 3022 + i * 80, c));
  return buf.buffer;
}

test('IndexedDB asset lifecycle: save, list, merge, and delete .pptx files', async () => {
  await clearJaminDatabase();

  const pptxBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4]); // Mock PK zip header
  await saveImportedAsset('USER_STYLE/Pop/Song1.pptx', pptxBytes);

  const items = await listAllImportedAssets();
  assert.equal(items.length, 1);
  assert.equal(items[0].path, 'USER_STYLE/Pop/Song1.pptx');
  assert.equal(items[0].size, 8);
  assert.equal(items[0].hasAudioMeta, false);

  // Verify mergeImportedAssets overlays the saved .pptx into the manifest tree
  const root = { type: 'directory', children: [] };
  await mergeImportedAssets(root);

  const mergedEntry = root.list['USER_STYLE']?.list['Pop']?.list['Song1.pptx'];
  assert.ok(mergedEntry, 'Song1.pptx should exist in merged asset tree');
  assert.equal(mergedEntry.imported, true);

  const readBack = new Uint8Array(await readAsset(mergedEntry));
  assert.deepEqual(readBack, pptxBytes);

  // Verify single deletion removes the asset
  await deleteImportedAsset('USER_STYLE/Pop/Song1.pptx');
  assert.equal((await listAllImportedAssets()).length, 0);
});

test('Batch delete and clearStagingStore clean up IndexedDB stores', async () => {
  await clearJaminDatabase();

  await saveImportedAsset('USER_STYLE/Rock/TrackA.pptx', new Uint8Array(16));
  await saveImportedAsset('USER_MODELING/LiveDrum/Rock_130/ARRA.ogg', new Uint8Array(32), {
    frames: 44100,
    sampleRate: 44100,
  });
  await saveImportedAsset('USER_IR/CustomCab.wav', new Uint8Array(64));

  assert.equal((await listAllImportedAssets()).length, 3);

  // Seed a leftover staging record directly to verify clearStagingStore() purges it
  const db = await new Promise((resolve, reject) => {
    const req = indexedDB.open('jamin');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  await new Promise((resolve, reject) => {
    const tx = db.transaction('staging', 'readwrite');
    tx.objectStore('staging').put(new Blob([new Uint8Array(10)]), ['stale-uuid', 'USER_STYLE/Temp.kst']);
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
  db.close();

  const clearedStaging = await clearStagingStore();
  assert.equal(clearedStaging, 1);

  await deleteImportedAssetsBatch([
    'USER_STYLE/Rock/TrackA.pptx',
    'USER_MODELING/LiveDrum/Rock_130/ARRA.ogg',
  ]);

  const remaining = await listAllImportedAssets();
  assert.equal(remaining.length, 1);
  assert.equal(remaining[0].path, 'USER_IR/CustomCab.wav');
});

test('exportBackupZip creates a valid downloadable ZIP archive containing imported assets', async () => {
  await clearJaminDatabase();

  const fileA = new Uint8Array([10, 20, 30, 40]);
  const fileB = new Uint8Array([50, 60, 70, 80, 90]);
  await saveImportedAsset('USER_STYLE/Jazz/Autumn.pptx', fileA);
  await saveImportedAsset('VOICES/TestPiano.sf2', fileB);

  // Stub minimal browser DOM APIs used by exportBackupZip() in Node
  let capturedBlob = null;
  let clicked = false;
  let downloadName = '';

  const origCreateObjectURL = URL.createObjectURL;
  const origRevokeObjectURL = URL.revokeObjectURL;
  const origDocument = globalThis.document;

  URL.createObjectURL = (blob) => {
    capturedBlob = blob;
    return 'blob:mock-jamin-backup';
  };
  URL.revokeObjectURL = () => {};
  globalThis.document = {
    createElement: () => ({
      href: '',
      set download(val) { downloadName = val; },
      get download() { return downloadName; },
      click() { clicked = true; },
      remove() {},
    }),
    body: {
      appendChild() {},
    },
  };

  try {
    const progressCalls = [];
    const count = await exportBackupZip(null, (done, total, path) => {
      progressCalls.push({ done, total, path });
    });

    assert.equal(count, 2);
    assert.equal(clicked, true);
    assert.match(downloadName, /^jamin-assets-backup-\d{4}-\d{2}-\d{2}\.zip$/);
    assert.equal(progressCalls.length, 2);
    assert.ok(capturedBlob, 'Expected a Blob to be passed to URL.createObjectURL');

    // Verify the generated Blob starts with the standard ZIP local file header signature (PK\x03\x04)
    const zipBytes = new Uint8Array(await capturedBlob.arrayBuffer());
    assert.equal(zipBytes[0], 0x50);
    assert.equal(zipBytes[1], 0x4b);
    assert.equal(zipBytes[2], 0x03);
    assert.equal(zipBytes[3], 0x04);
  } finally {
    URL.createObjectURL = origCreateObjectURL;
    URL.revokeObjectURL = origRevokeObjectURL;
    globalThis.document = origDocument;
  }
});

test('Band asset discovery includes matching .pptx files alongside .kst styles', async () => {
  await clearJaminDatabase();

  const kstBuffer = buildMockKstBuffer({
    drum: 'Pop_120',
    bass: ['PopBass_120'],
    chord: ['PopChord_120'],
  });

  await saveImportedAsset('USER_STYLE/Pop/Ballad.kst', kstBuffer);
  await saveImportedAsset('USER_STYLE/Pop/Ballad.pptx', new Uint8Array([1, 2, 3]));
  await saveImportedAsset('USER_MODELING/LiveDrum/Pop_120/ARRA.ogg', new Uint8Array([4, 5]));
  await saveImportedAsset('USER_MODELING/RealBass/PopBass_120/0_BMAJ_C.ogg', new Uint8Array([6, 7]));
  await saveImportedAsset('USER_MODELING/RealChord/PopChord_120/0_MAJ_C.ogg', new Uint8Array([8, 9]));

  const leaderRoot = { type: 'directory', children: [] };
  await mergeImportedAssets(leaderRoot);

  const kstEntry = leaderRoot.list['USER_STYLE'].list['Pop'].list['Ballad.kst'];
  const bandPaths = await styleBandAssetPaths(leaderRoot, kstEntry);

  assert.ok(bandPaths.includes('USER_STYLE/Pop/Ballad.kst'), 'Should include .kst path');
  assert.ok(bandPaths.includes('USER_STYLE/Pop/Ballad.pptx'), 'Should include matching .pptx path');
  assert.ok(bandPaths.includes('USER_MODELING/LiveDrum/Pop_120/ARRA.ogg'), 'Should include drum loop');

  // Verify a band member without Ballad.pptx detects it as missing
  const memberRoot = { type: 'directory', children: [] };
  const missing = missingBandAssetPaths(memberRoot, bandPaths);
  assert.ok(missing.includes('USER_STYLE/Pop/Ballad.pptx'));
});
