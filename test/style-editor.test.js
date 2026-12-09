import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
globalThis.self = globalThis;
const { getStyleAudioFolders, setStyleAudioFolders, resolveDrumRef, parseDrumOverrides } = await import('../kshp-loader.js');

const kst = readFileSync(new URL('../assets/USER_STYLE/Pop/AFRO BEATS DREAM.KST', import.meta.url));
const buffer = kst.buffer.slice(kst.byteOffset, kst.byteOffset + kst.byteLength);

test('setStyleAudioFolders rewrites variation folders and fills missing ones from ARRA', () => {
  const out = setStyleAudioFolders(buffer, { bass: ['B-ARRA_104', 'B-ARRB_104'], chord: ['C-ARRA_104'] });
  const folders = getStyleAudioFolders(out.buffer);
  assert.deepEqual(folders.bass, ['B-ARRA_104', 'B-ARRB_104', 'B-ARRA_104', 'B-ARRA_104']);
  assert.deepEqual(folders.chord, Array(4).fill('C-ARRA_104'));
  assert.equal(folders.drum, getStyleAudioFolders(buffer).drum);
  assert.throws(() => setStyleAudioFolders(buffer, { bass: [], chord: ['C'] }), /ARRA/);
});

test('drum overrides resolve by folder and stem regardless of extension', () => {
  const root = { list: { USER_MODELING: { list: { LiveDrum: { list: { 'X_104': { children: [{ type: 'file', name: 'arrb.ogg', path: 'p' }] } } } } } } };
  assert.equal(resolveDrumRef(root, 'X_104/ARRB').path, 'p');
  assert.equal(resolveDrumRef(root, 'X_104/ARRC'), null);
  assert.deepEqual(parseDrumOverrides('{"drums":{"ARRA":"X_104/ARRB","BAD":"y"}}'), { ARRA: 'X_104/ARRB' });
});
