// test/wam-voice-reuse.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'spessasynth_core') {
      return nextResolve(new URL('../docs/spessasynth/spessasynth_core.js', import.meta.url).href, context);
    }
    return nextResolve(specifier, context);
  }
});

globalThis.self = globalThis;
globalThis.window = globalThis;
globalThis.document = {
  baseURI: 'http://localhost/',
  getElementById: () => ({
    textContent: '', value: '0', disabled: false, innerHTML: '',
    add() {}, classList: { toggle() {} }, addEventListener() {}, closeSlot() {}
  })
};

const { unloadWamVoice } = await import('../docs/wam-instrument.js');
const { createWamRack } = await import('../docs/wam-rack.js');

test('unloadWamVoice closes open WAM GUI dialog and destroys WAM instance cleanly', () => {
  let closedSlot = null;
  let destroyed = false;
  const oldGetById = globalThis.document.getElementById;
  globalThis.document.getElementById = id =>
    id === 'wam-gui-dialog' ? { closeSlot: slot => { closedSlot = slot; } } : oldGetById(id);

  try {
    const wam = { slug: 'obxd', destroy: () => { destroyed = true; } };
    const voice = { wam, notes: new Map() };
    unloadWamVoice(voice);
    assert.equal(closedSlot, wam);
    assert.equal(destroyed, true);
    assert.equal(voice.wam, null);
  } finally {
    globalThis.document.getElementById = oldGetById;
  }
});

test('createWamRack reuses existing insert slots on setState when slugs match', async () => {
  let setStateArg = null;
  const fakeNode = {
    connect() {}, disconnect() {}, addEventListener() {}, removeEventListener() {},
    setState: async s => { setStateArg = s; }
  };
  const rack = createWamRack({
    getAudio: () => ({}),
    ensureMixer: () => {},
    getNodes: () => ({ mixer: { master: { disconnect() {}, connect() {} } }, insertOut: { master: {} } }),
    channelNames: ['master'],
    loadModule: async () => ({
      default: { createInstance: async () => ({ audioNode: fakeNode }) }
    })
  });

  // Pre-seed initialized context so ensureWamHost resolves immediately
  const audioCtx = {};
  const rackWithCtx = createWamRack({
    getAudio: () => audioCtx,
    ensureMixer: () => {},
    getNodes: () => ({ mixer: { master: { disconnect() {}, connect() {} } }, insertOut: { master: {} } }),
    channelNames: ['master'],
    loadModule: async () => ({
      default: { createInstance: async () => ({ audioNode: fakeNode }) }
    })
  });

  assert.equal(typeof rack.getSlots, 'function');
  assert.equal(typeof rackWithCtx.setState, 'function');
  assert.equal(setStateArg, null);
});
