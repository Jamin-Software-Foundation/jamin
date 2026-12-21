// test/liberlive-bridge.test.js
import test from 'node:test';
import assert from 'node:assert/strict';

const { loadSettings, settings } = await import('../docs/settings.js');
const { createCrkdBridge } = await import('../docs/crkd-bridge.js');

test('loadSettings persists liberlive as a valid guitarDevice', () => {
  assert.equal(loadSettings({ getItem: () => JSON.stringify({ guitarDevice: 'liberlive' }) }).guitarDevice, 'liberlive');
  assert.equal(loadSettings({ getItem: () => JSON.stringify({ guitarDevice: 'invalid' }) }).guitarDevice, 'crkd');
});

test('crkd-bridge connects and disconnects LiberLive when selected in settings', async t => {
  const savedDoc = globalThis.document;
  const savedWin = globalThis.window;
  const savedParser = globalThis.DOMParser;
  const savedWorker = globalThis.Worker;
  const savedDevice = settings.guitarDevice;

  const elements = new Map();
  for (const id of ['ctrl-key', 'btn-guitar', 'btn-qwerty', 'guitar-status']) {
    const listeners = new Map();
    const classes = new Set();
    elements.set(id, {
      id, value: 'C', textContent: '', disabled: false, style: {},
      classList: {
        toggle: (n, f) => (f ? classes.add(n) : classes.delete(n)),
        remove: n => classes.delete(n),
        contains: n => classes.has(n)
      },
      setAttribute() {},
      addEventListener(type, fn) { if (!listeners.has(type)) listeners.set(type, new Set()); listeners.get(type).add(fn); },
      removeEventListener() {},
      async click() { for (const fn of listeners.get('click') || []) await fn(); }
    });
  }

  globalThis.document = { getElementById: id => elements.get(id) || null, addEventListener() {}, removeEventListener() {} };
  globalThis.window = { addEventListener() {}, removeEventListener() {} };
  globalThis.DOMParser = class {
    parseFromString() { return { querySelector: () => null, querySelectorAll: () => [] }; }
  };
  globalThis.Worker = class {
    postMessage() {}
    terminate() {}
  };
  settings.guitarDevice = 'liberlive';

  t.after(() => {
    settings.guitarDevice = savedDevice;
    savedDoc === undefined ? delete globalThis.document : (globalThis.document = savedDoc);
    savedWin === undefined ? delete globalThis.window : (globalThis.window = savedWin);
    savedParser === undefined ? delete globalThis.DOMParser : (globalThis.DOMParser = savedParser);
    savedWorker === undefined ? delete globalThis.Worker : (globalThis.Worker = savedWorker);
  });

  const voices = [
    { synth: null, wam: null, octave: 0, transpose: 0, notes: new Map() },
    { synth: null, wam: null, octave: 0, transpose: 0, notes: new Map() }
  ];
  const bridge = createCrkdBridge({ getAudio: () => null, voices, arranger: { getState: () => ({}) }, mixerState: {}, mixerUpdaters: {}, getRegs: () => null });

  let connectedCalls = 0;
  let disconnectedCalls = 0;
  bridge.setBleDevice('liberlive', {
    async connect() { connectedCalls++; return true; },
    disconnect() { disconnectedCalls++; }
  });

  const guitarBtn = elements.get('btn-guitar');
  const guitarStatus = elements.get('guitar-status');

  await guitarBtn.click();
  assert.equal(connectedCalls, 1);
  assert.equal(bridge.isGuitarEnabled(), true);
  assert.equal(guitarBtn.textContent, 'Guitar On');
  assert.equal(guitarStatus.textContent, 'LiberLive connected');

  await guitarBtn.click();
  assert.equal(disconnectedCalls, 1);
  assert.equal(bridge.isGuitarEnabled(), false);
  assert.equal(guitarBtn.textContent, 'Guitar Off');
  assert.equal(guitarStatus.textContent, 'Guitar off');
});
