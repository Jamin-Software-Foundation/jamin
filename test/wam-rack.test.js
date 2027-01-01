// test/wam-rack.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';
import 'fake-indexeddb/auto';
import { createMockAudioContext, createFakeWamDataUrl } from './helpers/mock-wam-env.js';

globalThis.window ??= globalThis;
globalThis.self ??= globalThis;

const { saveImportedAssetsBatch, deleteImportedAssetsBatch } = await import('../docs/imported-assets.js');
const { listAvailableWams } = await import('../docs/wam-storage.js');
const { createWamRack, ensureWamHost } = await import('../docs/wam-rack.js');
const { loadWamInstrument } = await import('../docs/wam-instrument.js');
const { ensureWamGuiDialog } = await import('../docs/wam-dialog.js');

test('shared WAM dialog sends bypass to the rack that owns the open slot', async t => {
  const savedDocument = globalThis.document;
  t.after(() => { globalThis.document = savedDocument; });
  const parts = new Map(), events = new Map();
  const part = id => {
    if (!parts.has(id)) parts.set(id, { style: {}, addEventListener(type, fn) { this[type] = fn; }, replaceChildren() {} });
    return parts.get(id);
  };
  const dialog = {
    style: {}, open: false, querySelector: part,
    addEventListener(type, fn) { events.set(type, fn); },
    showModal() { this.open = true; },
    close() { this.open = false; events.get('close')(); }
  };
  let created = false;
  globalThis.document = {
    getElementById: () => created ? dialog : null,
    createElement: () => dialog,
    body: { appendChild() { created = true; } }
  };
  const calls = [];
  const mainRack = { setBypass: (...args) => calls.push(['main', ...args]) };
  const inputRack = { setBypass: (...args) => calls.push(['input', ...args]) };
  const slot = { id: 'fx', name: 'Effect', instance: { createGui: async () => ({}) } };
  const shared = ensureWamGuiDialog(mainRack);
  await shared.openSlot('input', slot, inputRack);
  part('#wam-gui-bypass').change({ target: { checked: true } });
  assert.deepEqual(calls, [['input', 'input', 'fx', true]]);
  shared.closeSlot(slot);
  assert.equal(shared.open, false);
});

test('built-in SDK initializes the worklet WAM environment and group', async t => {
  const savedDocument = globalThis.document;
  t.after(() => { if (savedDocument === undefined) delete globalThis.document; else globalThis.document = savedDocument; });
  globalThis.document = { baseURI: new URL('../docs/', import.meta.url).href };
  const worklet = vm.createContext({ AudioWorkletProcessor: class {} });
  const audioCtx = {
    audioWorklet: {
      async addModule(url) { vm.runInContext(await (await fetch(url)).text(), worklet); }
    }
  };
  const info = await ensureWamHost(audioCtx);
  assert.ok(worklet.webAudioModules.getModuleScope('test'));
  assert.equal(worklet.webAudioModules.getGroup(info.hostGroupId, info.hostGroupKey).groupId, info.hostGroupId);
  assert.equal(await ensureWamHost(audioCtx), info);
});

test('WAM loaders select the SDK matching the plugin source and fall back to the other SDK', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'jamin-wam-'));
  const savedDocument = globalThis.document;
  const importedPath = 'USER_WAM/source-test/index.js';
  t.after(async () => {
    if (savedDocument === undefined) delete globalThis.document; else globalThis.document = savedDocument;
    await deleteImportedAssetsBatch([importedPath]);
    await rm(dir, { recursive: true, force: true });
  });
  await saveImportedAssetsBatch([{ path: importedPath, data: new TextEncoder().encode('export default {}') }]);
  const rootDir = { list: { assets: { list: { USER_WAM: { list: {
    'built-in-test': { type: 'directory', list: { 'index.js': { type: 'file' } } }
  } } } } } };
  const fakeWam = createFakeWamDataUrl({ name: 'test' });

  for (const [index, scenario] of [
    { slug: 'built-in-test', sdks: ['assets/USER_WAM', 'USER_WAM'], expected: 'assets/USER_WAM', instrument: true },
    { slug: 'source-test', sdks: ['assets/USER_WAM', 'USER_WAM'], expected: 'USER_WAM', instrument: false },
    { slug: 'built-in-test', sdks: ['USER_WAM'], expected: 'USER_WAM', instrument: false },
    { slug: 'source-test', sdks: ['assets/USER_WAM'], expected: 'assets/USER_WAM', instrument: true }
  ].entries()) {
    const base = join(dir, String(index));
    for (const sdk of scenario.sdks) {
      const sdkDir = join(base, sdk, 'sdk/src');
      await mkdir(sdkDir, { recursive: true });
      await writeFile(join(sdkDir, 'initializeWamHost.js'),
        `export default async ctx => { ctx.sdk = ${JSON.stringify(sdk)}; return ['group', 'key']; };`);
    }
    globalThis.document = { baseURI: pathToFileURL(`${base}/`).href };
    const audioCtx = createMockAudioContext();
    const loadModule = () => import(fakeWam);
    if (scenario.instrument) {
      await loadWamInstrument({ audioCtx, getRootDir: () => rootDir, targetNode: audioCtx.makeNode('out'), slug: scenario.slug, loadModule });
    } else {
      const mixer = { voice: audioCtx.makeNode('fader') };
      const insertOut = { voice: audioCtx.makeNode('out') };
      const rack = createWamRack({ getAudio: () => audioCtx, getRootDir: () => rootDir, ensureMixer() {},
        getNodes: () => ({ mixer, insertOut }), channelNames: ['voice'], loadModule });
      await rack.addInsert('voice', scenario.slug);
    }
    assert.equal(audioCtx.sdk, scenario.expected);
  }
});

test('listAvailableWams discovers built-in and IndexedDB USER_WAM plugins while ignoring sdk folders', async t => {
  const paths = Array.of(
    'USER_WAM/kb-verb/index.js',
    'USER_WAM/kb-verb/descriptor.json',
    'USER_WAM/obxd/index.js',
    'USER_WAM/obxd/descriptor.json',
    'USER_WAM/sdk/index.js',
    'USER_WAM/sdk-parammgr/index.js'
  );
  t.after(async () => { await deleteImportedAssetsBatch(paths); });

  await saveImportedAssetsBatch(Array.of(
    { path: 'USER_WAM/kb-verb/index.js', data: new TextEncoder().encode('export default {}') },
    { path: 'USER_WAM/kb-verb/descriptor.json', data: new TextEncoder().encode(JSON.stringify({ name: 'KB Verb Custom', vendor: 'User' })) },
    { path: 'USER_WAM/obxd/index.js', data: new TextEncoder().encode('export default {}') },
    { path: 'USER_WAM/obxd/descriptor.json', data: new TextEncoder().encode(JSON.stringify({ name: 'OBXD', vendor: 'DiscoDSP', isInstrument: true })) },
    { path: 'USER_WAM/sdk/index.js', data: new TextEncoder().encode('export default {}') },
    { path: 'USER_WAM/sdk-parammgr/index.js', data: new TextEncoder().encode('export default {}') }
  ));

  const mockRootDir = {
    list: {
      assets: {
        list: {
          USER_WAM: {
            list: {
              'kb-verb': {
                type: 'directory',
                list: { 'index.js': { type: 'file', path: 'assets/USER_WAM/kb-verb/index.js' } }
              }
            }
          }
        }
      }
    }
  };

  const wams = await listAvailableWams(mockRootDir);
  assert.equal(wams.length, 2);
  assert.deepEqual(wams.map(w => w.slug), Array.of('kb-verb', 'obxd'));
  assert.equal(wams[0].isInstrument, false);
  assert.equal(wams[1].isInstrument, true);
});
