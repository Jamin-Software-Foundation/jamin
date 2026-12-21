// test/liberlive-ble.test.js
import test from 'node:test';
import assert from 'node:assert/strict';

const { initLiberLive } = await import('../docs/liberlive-ble.js');

function createMockBle() {
  const listeners = new Map();
  const deviceListeners = new Map();
  let disconnectCalls = 0;
  let lastRequestOptions = null;

  const characteristic = {
    properties: { notify: true },
    async startNotifications() { return characteristic; },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    emitPacket(bytes) {
      const buffer = new Uint8Array(bytes).buffer;
      for (const fn of listeners.get('characteristicvaluechanged') || []) {
        fn({ target: { value: { buffer } } });
      }
    }
  };

  const device = {
    name: 'LiberLive C1',
    gatt: {
      async connect() {
        return { async getPrimaryServices() { return [{ async getCharacteristics() { return [characteristic]; } }]; } };
      },
      disconnect() { disconnectCalls++; }
    },
    addEventListener(type, fn) {
      if (!deviceListeners.has(type)) deviceListeners.set(type, new Set());
      deviceListeners.get(type).add(fn);
    },
    triggerDisconnect() {
      for (const fn of deviceListeners.get('gattserverdisconnected') || []) fn();
    }
  };

  return {
    bluetooth: { async requestDevice(opts) { lastRequestOptions = opts; return device; } },
    device,
    characteristic,
    getDisconnectCalls: () => disconnectCalls,
    getLastRequestOptions: () => lastRequestOptions
  };
}

function createMockArranger(initial = { isPlaying: false, currentVariation: 1 }) {
  const state = { ...initial };
  const calls = [];
  return {
    state,
    calls,
    getState: () => ({ ...state }),
    toggleStartEnd() { state.isPlaying = !state.isPlaying; calls.push(['toggleStartEnd']); },
    nextVar() { calls.push(['nextVar']); },
    prevVar() { calls.push(['prevVar']); },
    playFill(v) { calls.push(['playFill', v]); },
    playBreak() { calls.push(['playBreak']); },
    requestVariation() { calls.push(['requestVariation']); },
    changeChord(q, r, b) { calls.push(['changeChord', q, r, b]); }
  };
}

function makePacket(overrides = {}) {
  const bytes = new Uint8Array(14);
  bytes[1] = 255; // neutral key byte (not 0..6) unless explicitly tested
  bytes[9] = 52;
  bytes[10] = 52;
  for (const [idx, val] of Object.entries(overrides)) bytes[Number(idx)] = val;
  return bytes;
}

test('initLiberLive maps chords, drives Voice 1/2 strummer, syncs song key, and debounces paddles', async t => {
  const env = createMockBle();
  const savedNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const savedDoc = globalThis.document;
  Object.defineProperty(globalThis, 'navigator', { value: { bluetooth: env.bluetooth }, configurable: true });

  const keyEvents = [];
  const keyInput = { value: 'C', dispatchEvent(ev) { keyEvents.push({ type: ev.type, value: this.value }); } };
  globalThis.document = { getElementById: id => (id === 'ctrl-key' ? keyInput : null) };

  t.after(() => {
    savedNav ? Object.defineProperty(globalThis, 'navigator', savedNav) : delete globalThis.navigator;
    savedDoc === undefined ? delete globalThis.document : (globalThis.document = savedDoc);
  });

  const arranger = createMockArranger({ isPlaying: true, currentVariation: 0 });
  const strummerCalls = [];
  const bandEvents = [];
  const strummer = {
    autoHold: false,
    transpose: 0,
    clock: { audioCtx: null },
    setAudioContext(ctx) { this.clock.audioCtx = ctx; },
    setExternalChord(chord, opts) { strummerCalls.push(['setExternalChord', chord, opts]); },
    stop() { strummerCalls.push(['stop']); },
    emitState() { strummerCalls.push(['emitState']); }
  };

  let disconnected = 0;
  const liber = initLiberLive({
    arranger, strummer, getRegs: () => null, logger: () => {},
    onBandEvent: event => bandEvents.push(event),
    onDisconnect: () => { disconnected++; }
  });

  assert.equal(await liber.connect(), true);
  assert.deepEqual(env.getLastRequestOptions(), { filters: [{ services: ['000000ff-0000-1000-8000-00805f9b34fb'] }] });

  // Song key sync while paddle is neutral (byte 1 = 4 -> G)
  env.characteristic.emitPacket(makePacket({ 1: 4, 5: 0 }));
  assert.equal(keyInput.value, 'G');
  assert.equal(keyEvents.length, 1);
  assert.deepEqual(bandEvents.at(-1), { type: 'key', semitone: 7 });

  // Byte 4 chord (16 -> Maj 0/0) + Paddle A Down -> arranger + Voice 1/2 downbeat strum
  env.characteristic.emitPacket(makePacket({ 4: 16, 5: 12, 9: 65 }));
  assert.deepEqual(arranger.calls, [['requestVariation'], ['changeChord', 'Maj', 0, 0]]);
  assert.deepEqual(bandEvents.at(-1), { type: 'chord', chord: ['Maj', 0, 0], direction: 'down' });
  assert.deepEqual(strummerCalls.at(-1), ['setExternalChord', ['Maj', 0, 0], { playVoice1: true, playVoice2: true, isBarDownbeat: true }]);

  // Held paddle does not re-trigger until neutral (byte 5 === 0)
  arranger.calls.length = 0;
  env.characteristic.emitPacket(makePacket({ 4: 16, 5: 12, 9: 65 }));
  assert.deepEqual(arranger.calls, []);

  // Returning paddle to neutral stops Voice 1/2 when autoHold is false
  env.characteristic.emitPacket(makePacket({ 4: 16, 5: 0 }));
  assert.deepEqual(strummerCalls.at(-1), ['stop']);
  assert.deepEqual(bandEvents.at(-1), { type: 'release' });

  // Byte 3 slash chord (32 -> Maj 0/4) + Paddle B Up -> upbeat treble strum
  env.characteristic.emitPacket(makePacket({ 3: 32, 5: 3, 10: 30 }));
  assert.deepEqual(arranger.calls, [['requestVariation'], ['changeChord', 'Maj', 0, 4]]);
  assert.deepEqual(strummerCalls.at(-1), ['setExternalChord', ['Maj', 0, 4], { playVoice1: true, playVoice2: true, isBarDownbeat: false }]);

  // Byte 2 sus4 chord (64 -> Sus4 0/0) + Paddle A Up
  arranger.calls.length = 0;
  env.characteristic.emitPacket(makePacket({ 5: 0 }));
  env.characteristic.emitPacket(makePacket({ 2: 64, 5: 12, 9: 30 }));
  assert.deepEqual(arranger.calls, [['requestVariation'], ['changeChord', 'Sus4', 0, 0]]);

  env.device.triggerDisconnect();
  assert.equal(disconnected, 1);
});

test('initLiberLive maps no-chord gestures to transport, variations, fills, breaks, and registrations', async t => {
  const env = createMockBle();
  const savedNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const savedDoc = globalThis.document;
  Object.defineProperty(globalThis, 'navigator', { value: { bluetooth: env.bluetooth }, configurable: true });
  const regSelect = { selectedIndex: 0 };
  globalThis.document = { getElementById: id => (id === 'reg-select' ? regSelect : null) };
  t.after(() => {
    savedNav ? Object.defineProperty(globalThis, 'navigator', savedNav) : delete globalThis.navigator;
    savedDoc === undefined ? delete globalThis.document : (globalThis.document = savedDoc);
  });

  const arranger = createMockArranger({ isPlaying: false, currentVariation: 2 });
  const recalled = [];
  const regs = { isRecalling: () => false, recall: slot => recalled.push(slot) };

  const liber = initLiberLive({ arranger, getRegs: () => regs, logger: () => {} });
  await liber.connect();

  // Tempo pad recall slot 3 when stopped
  env.characteristic.emitPacket(makePacket({ 1: 16, 4: 8, 5: 0 }));
  assert.deepEqual(recalled, [3]);
  assert.equal(regSelect.selectedIndex, 2);

  // Paddle A+B -> Start
  env.characteristic.emitPacket(makePacket({ 5: 15, 10: 30 }));
  assert.equal(arranger.state.isPlaying, true);

  // Tempo pad ignored while playing
  env.characteristic.emitPacket(makePacket({ 1: 16, 4: 16, 5: 0 }));
  assert.deepEqual(recalled, [3]);

  // Paddle A Up/Down -> prevVar / nextVar
  env.characteristic.emitPacket(makePacket({ 5: 12, 9: 30 }));
  assert.deepEqual(arranger.calls.at(-1), ['prevVar']);
  env.characteristic.emitPacket(makePacket({ 5: 0 }));
  env.characteristic.emitPacket(makePacket({ 5: 12, 9: 70 }));
  assert.deepEqual(arranger.calls.at(-1), ['nextVar']);

  // Paddle B Up/Down -> playBreak / playFill
  env.characteristic.emitPacket(makePacket({ 5: 0 }));
  env.characteristic.emitPacket(makePacket({ 5: 3, 10: 30 }));
  assert.deepEqual(arranger.calls.at(-1), ['playBreak']);
  env.characteristic.emitPacket(makePacket({ 5: 0 }));
  env.characteristic.emitPacket(makePacket({ 5: 3, 10: 70 }));
  assert.deepEqual(arranger.calls.at(-1), ['playFill', 2]);

  liber.disconnect();
  assert.equal(env.getDisconnectCalls(), 1);
});
