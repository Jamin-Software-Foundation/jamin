// test/wam-rack.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';
import 'fake-indexeddb/auto';

globalThis.window ??= globalThis;
globalThis.self ??= globalThis;

const { saveImportedAssetsBatch, deleteImportedAssetsBatch } = await import('../docs/imported-assets.js');
const { listAvailableWams } = await import('../docs/wam-storage.js');
const { createWamRack, ensureWamHost } = await import('../docs/wam-rack.js');
const { loadWamInstrument, createVoiceRouter, unloadWamVoice } = await import('../docs/wam-instrument.js');
const { ensureWamGuiDialog } = await import('../docs/wam-dialog.js');

function createMockAudioContext() {
  const modules = new Array();
  function makeNode(name) {
    const targets = new Set();
    const events = new Array();
    const listeners = new Map();
    return {
      name,
      targets,
      events,
      addEventListener(type, fn) {
        let handlers = listeners.get(type);
        if (!handlers) listeners.set(type, handlers = new Set());
        handlers.add(fn);
      },
      removeEventListener(type, fn) { listeners.get(type)?.delete(fn); },
      dispatchEvent(event) { for (const fn of listeners.get(event.type) || []) fn(event); },
      connect(dest) { targets.add(dest); return dest; },
      disconnect(dest) { if (dest) targets.delete(dest); else targets.clear(); },
      scheduleEvents(...evts) { events.push(...evts); },
      destroy() { this.destroyed = true; }
    };
  }
  return {
    currentTime: 1.25,
    modules,
    makeNode,
    audioWorklet: {
      async addModule(url) { modules.push(url); }
    }
  };
}

function createFakeWamDataUrl({ name, initialState = { mix: 0.5 } }) {
  const code = `
    export default class FakeWam {
      static async createInstance(groupId, audioCtx) {
        let state = ${JSON.stringify(initialState)};
        const node = audioCtx.makeNode(${JSON.stringify(name)});
        node.getState = async () => ({ ...state });
        node.setState = async next => { state = { ...state, ...next }; };
        return { groupId, audioNode: node };
      }
    }
  `;
  return `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
}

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

test('wamRack wires serial chains, bypasses slots, reorders inserts, and round-trips state', async t => {
  const savedBaseURI = globalThis.document?.baseURI;
  t.after(() => {
    if (savedBaseURI === undefined) delete globalThis.document;
  });
  globalThis.document = { baseURI: 'http://localhost/' };

  const audioCtx = createMockAudioContext();
  const channelNames = Array.of('drums', 'bass', 'chords', 'voice1', 'voice2', 'master');
  const mixer = Object.fromEntries(channelNames.map(n => Array.of(n, audioCtx.makeNode(`fader:${n}`))));
  const insertOut = Object.fromEntries(channelNames.map(n => Array.of(n, audioCtx.makeNode(`out:${n}`))));
  for (const n of channelNames) mixer[n].connect(insertOut[n]);

  const chorusUrl = createFakeWamDataUrl({ name: 'Chorus', initialState: { depth: 0.4 } });
  const verbUrl = createFakeWamDataUrl({ name: 'KB Verb', initialState: { mix: 0.25 } });

  const idbPaths = Array.of(
    'USER_WAM/chorus/index.js', 'USER_WAM/chorus/descriptor.json',
    'USER_WAM/kb-verb/index.js', 'USER_WAM/kb-verb/descriptor.json'
  );
  t.after(async () => { await deleteImportedAssetsBatch(idbPaths); });

  await saveImportedAssetsBatch(Array.of(
    { path: 'USER_WAM/chorus/index.js', data: new TextEncoder().encode('export default {}') },
    { path: 'USER_WAM/chorus/descriptor.json', data: new TextEncoder().encode(JSON.stringify({ name: 'Chorus' })) },
    { path: 'USER_WAM/kb-verb/index.js', data: new TextEncoder().encode('export default {}') },
    { path: 'USER_WAM/kb-verb/descriptor.json', data: new TextEncoder().encode(JSON.stringify({ name: 'KB Verb' })) }
  ));

  let ensured = 0;
  const rack = createWamRack({
    getAudio: () => audioCtx,
    getRootDir: () => ({ list: {} }),
    ensureMixer: () => { ensured++; },
    getNodes: () => ({ mixer, insertOut }),
    channelNames,
    loadModule: url => {
      if (url.includes('/chorus/')) return import(chorusUrl);
      if (url.includes('/kb-verb/')) return import(verbUrl);
      throw new Error(`Unexpected module URL: ${url}`);
    }
  });

  let otherRackChanges = 0;
  const otherRack = createWamRack({
    getAudio: () => audioCtx, getRootDir: () => ({ list: {} }), ensureMixer() {},
    getNodes: () => ({ mixer, insertOut }), channelNames
  });
  otherRack.onChange(() => { otherRackChanges++; });
  const s1 = await rack.addInsert('voice1', 'chorus');
  const s2 = await rack.addInsert('voice1', 'kb-verb');
  assert.equal(otherRackChanges, 0);
  let changes = 0;
  rack.onChange(() => { changes++; });
  s1.instance.audioNode.dispatchEvent({ type: 'wam-automation' });
  assert.equal(changes, 1);
  assert.equal(ensured, 2);
  assert.deepEqual([...mixer.voice1.targets].map(n => n.name), Array.of('Chorus'));
  assert.deepEqual([...s1.instance.audioNode.targets].map(n => n.name), Array.of('KB Verb'));
  assert.deepEqual([...s2.instance.audioNode.targets].map(n => n.name), Array.of('out:voice1'));

  rack.moveInsert('voice1', s2.id, -1);
  assert.deepEqual([...mixer.voice1.targets].map(n => n.name), Array.of('KB Verb'));
  assert.deepEqual([...s2.instance.audioNode.targets].map(n => n.name), Array.of('Chorus'));

  rack.setBypass('voice1', s2.id, true);
  assert.deepEqual([...mixer.voice1.targets].map(n => n.name), Array.of('Chorus'));

  await s1.instance.audioNode.setState({ depth: 0.85 });
  const snapshot = await rack.getState();
  snapshot.drums.push({ slug: 'nonexistent-wam', bypassed: false, state: null });

  const missing = new Array();
  await rack.setState(snapshot, missing);
  assert.deepEqual(missing, Array.of('WAM: nonexistent-wam'));
  const restored = rack.getSlots('voice1');
  assert.equal(restored.length, 2);
  assert.equal(restored[0], s2);
  assert.equal(restored[1], s1);
  assert.equal(restored[0].slug, 'kb-verb');
  assert.equal(restored[0].bypassed, true);
  assert.deepEqual(await restored[1].instance.audioNode.getState(), { depth: 0.85 });
});

test('loadWamInstrument and createVoiceRouter route transposed MIDI notes and clean up on unload', async t => {
  const savedBaseURI = globalThis.document?.baseURI;
  t.after(() => {
    if (savedBaseURI === undefined) delete globalThis.document;
  });
  globalThis.document = { baseURI: 'file:///D:/' };

  const audioCtx = createMockAudioContext();
  const voice1Fader = audioCtx.makeNode('fader:voice1');
  const synthUrl = createFakeWamDataUrl({ name: 'OBXD', initialState: { cutoff: 0.7 } });

  const mockRootDir = {
    list: {
      assets: {
        list: {
          USER_WAM: {
            list: {
              obxd: {
                type: 'directory',
                list: { 'index.js': { type: 'file', path: 'assets/USER_WAM/obxd/index.js' } }
              }
            }
          }
        }
      }
    }
  };

  // Override entryRelUrl via imported data URL
  const idbPaths = Array.of('USER_WAM/obxd/index.js', 'USER_WAM/obxd/descriptor.json');
  t.after(async () => { await deleteImportedAssetsBatch(idbPaths); });
  await saveImportedAssetsBatch(Array.of(
    { path: 'USER_WAM/obxd/index.js', data: new TextEncoder().encode(`export { default } from ${JSON.stringify(synthUrl)};`) },
    { path: 'USER_WAM/obxd/descriptor.json', data: new TextEncoder().encode(JSON.stringify({ name: 'OBXD', isInstrument: true })) }
  ));

  const wamVoice = await loadWamInstrument({
    audioCtx,
    getRootDir: () => mockRootDir,
    targetNode: voice1Fader,
    slug: 'obxd',
    initialState: { cutoff: 0.9 },
    loadModule: () => import(synthUrl)
  });


  assert.deepEqual([...wamVoice.instance.audioNode.targets], Array.of(voice1Fader));
  assert.deepEqual(await wamVoice.getState(), { cutoff: 0.9 });

  const voices = Array.of(
    { synth: null, wam: wamVoice, patch: null, channel: 0, octave: 1, transpose: -2, notes: new Map() },
    { synth: null, wam: null, patch: null, channel: 0, octave: 0, transpose: 0, notes: new Map() }
  );
  const router = createVoiceRouter(voices);

  // Middle C (60) + octave 1 (+12) + transpose (-2) = MIDI note 70
  router.noteOn(60, 110, 0);
  router.noteOff(60, 0);

  const midiEvents = wamVoice.instance.audioNode.events;
  assert.equal(midiEvents.length, 2);
  assert.deepEqual(midiEvents[0].data.bytes, Array.of(0x90, 70, 110));
  assert.deepEqual(midiEvents[1].data.bytes, Array.of(0x80, 70, 0));

  unloadWamVoice(voices[0]);
  assert.equal(voices[0].wam, null);
  assert.equal(wamVoice.instance.audioNode.destroyed, true);
});
