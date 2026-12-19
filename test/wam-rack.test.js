// test/wam-rack.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';

globalThis.window ??= globalThis;
globalThis.self ??= globalThis;

const { saveImportedAssetsBatch, deleteImportedAssetsBatch } = await import('../docs/imported-assets.js');
const { listAvailableWams } = await import('../docs/wam-storage.js');
const { createWamRack } = await import('../docs/wam-rack.js');
const { loadWamInstrument, createVoiceRouter, unloadWamVoice } = await import('../docs/wam-instrument.js');

function createMockAudioContext() {
  const modules = new Array();
  function makeNode(name) {
    const targets = new Set();
    const events = new Array();
    return {
      name,
      targets,
      events,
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

  const s1 = await rack.addInsert('voice1', 'chorus');
  const s2 = await rack.addInsert('voice1', 'kb-verb');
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
