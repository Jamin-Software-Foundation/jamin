import test from 'node:test';
import assert from 'node:assert/strict';
import { initNeoUke } from '../docs/neouke-ble.js';

test('NeoUke connects, handles input, and disconnects without processing stale notifications', async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const handlers = {}, calls = [];
  const characteristic = {
    properties: { notify: true },
    async startNotifications() { return this; },
    addEventListener(type, handler) { handlers[type] = handler; }
  };
  const device = {
    name: 'NeoUke',
    addEventListener(type, handler) { handlers[type] = handler; },
    gatt: {
      async connect() { return { getPrimaryServices: async () => [{ getCharacteristics: async () => [characteristic] }] }; },
      disconnect() { calls.push('disconnect'); }
    }
  };
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { bluetooth: { requestDevice: async () => device } } });
  try {
    const neo = initNeoUke({
      arranger: { getState: () => ({}), toggleStartEnd: () => calls.push('start') },
      getRegs: () => null, logger() {}
    });
    assert.equal(await neo.connect(), true);
    const bytes = new Uint8Array(13); bytes[2] = 240; bytes[12] = 247;
    handlers.characteristicvaluechanged({ target: { value: new DataView(bytes.buffer) } });
    neo.disconnect();
    handlers.characteristicvaluechanged({ target: { value: new DataView(bytes.buffer) } });
    assert.deepEqual(calls, ['start', 'disconnect']);
  } finally {
    if (previous) Object.defineProperty(globalThis, 'navigator', previous);
    else delete globalThis.navigator;
  }
});
