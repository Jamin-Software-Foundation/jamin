import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
globalThis.self = globalThis;
const { initBandSession } = await import('../docs/band-session.js');
const { missingStyleAssetPaths } = await import('../docs/band-assets.js');

test('application initializes band sessions and retains the standard band entry point', async () => {
  const [app, layout] = await Promise.all([
    readFile(new URL('../docs/app-bridges.js', import.meta.url), 'utf8'),
    readFile(new URL('../docs/console-layout.js', import.meta.url), 'utf8')
  ]);
  assert.match(app, /createBandBridge/);
  assert.match(layout, /id="band-status"[^>]*>Not in a band session\./);
  const start = layout.indexOf("    const bandButton = document.createElement('button');");
  const end = layout.indexOf("    old('global-actions').appendChild(bandButton);", start);
  assert.ok(start >= 0 && end > start);
  const button = { disabled: false };
  vm.runInNewContext(layout.slice(start, end), { document: { createElement: () => button } });
  assert.equal(button.disabled, false);
  assert.equal(button.textContent, 'Join room');
  assert.match(layout, /window\.showBrowser\('style'\)/);
});

test('leader variation is restored for late members and updated without restarting playback', async () => {
  const { createBandBridge } = await import('../docs/band-session-bridge.js');
  const h = setup('#band=room~leader');
  const state = { tempo: 120, isPlaying: false, currentVariation: -1 };
  const calls = new Array();
  const actionHandlers = {};
  const fakeRoom = {
    makeAction(name) {
      return { send: async () => {}, onMessage: fn => { actionHandlers[name] = fn; }, onReceive: () => {} };
    },
    onError() {}, onPeerJoin: fn => { actionHandlers.join = fn; }, onPeerLeave() {}, onPeerStream() {},
    getSelf: async () => ({ peerId: 'guest', roomId: 'room~leader' }), leave: async () => {}
  };
  try {
    createBandBridge({
      getAudio: () => null, ensureMixer: () => ({ master: {} }), getWamRack: () => null,
      broadcaster: { getDefaultRelayUrl: () => 'wss://relay.example.test' },
      joinRoomFn: () => fakeRoom, rolePlugin: () => ({}),
      guitar: { strummer: { stop() {} }, setEnabled() {} }, midi: { clearActiveNotes() {}, disconnectMidi() {} },
      rigBridge: { regs: { isRecalling: () => false, getLastRecalled: () => null, applyRegistration: async () => {} }, syncMode() {}, syncTempo() {} },
      voices: { getState: async () => ({ voices: Array.of({}, {}) }), setState: async () => Array.of() },
      mixerState: {}, mixerUpdaters: {}, stylePreview: { stop() {} }, voiceRouting: { setBandMode() {} },
      pptPresenter: { clear() {} }, styleGroups: new Map(Array.of(Array.of('Pop', Array.of({ name: 'Song.kst' })))),
      selectStyle: async () => {}, renderStyles() {}, renderTempoLabel() {}, syncKeyToVoices() {},
      initializeAssets: async () => {}, getRootDir: () => ({}), ensureRootDir: async () => {},
      getSelectedStyle: () => ({ path: 'Pop', name: 'Song.kst' }), clearSelectedStyle() {}, isStyleLoaded: () => true,
      keyInput: { value: 'C' }, tempoInput: { value: '0' }, noteNames: Array.of('C'), logger() {},
      arranger: {
        getState: () => state, setIntroEnding() {},
        syncPlayback(playing) { calls.push('sync'); state.isPlaying = playing; state.currentVariation = -1; },
        setVariation(value) { calls.push(value); state.currentVariation = value; }
      }
    });
    await new Promise(r => setImmediate(r));
    const from = { peerId: 'leader', roles: Array.of('admin') };
    actionHandlers.join(from);
    const transport = {
      style: { path: 'Pop', name: 'Song.kst' }, key: 'C', tempoShift: 0,
      introEnding: 2, playing: true, playbackId: 1, position: 4, variation: 5
    };
    await actionHandlers['band-control']({ type: 'state', kind: 'transport', value: transport }, from);
    await new Promise(r => setImmediate(r));
    await actionHandlers['band-control']({ type: 'state', kind: 'transport', value: { ...transport, variation: 2 } }, from);
    await new Promise(r => setImmediate(r));
    assert.deepEqual(calls, Array.of('sync', 5, 2));
  } finally { await h.restore(); }
});


function setup(hash = '', sync = {}) {
  class Element {
    constructor(id) {
      this.id = id; this.handlers = {}; this.children = []; this.textContent = ''; this.value = ''; this.disabled = false;
      this.style = {}; this.classList = { add() {}, remove() {}, toggle() {} };
      this.options = id === 'band-role' ? ['', 'guitar', 'midi'].map(value => ({ value, disabled: false })) : [];
    }
    addEventListener(type, fn) { this.handlers[type] = fn; }
    dispatch(type, event = {}) {
      const result = this.handlers[type]?.({ preventDefault() {}, ...event });
      return this.id === 'btn-band' && type === 'click' ? new Promise(resolve => setImmediate(resolve)) : result;
    }
    appendChild(child) { this.children.push(child); }
    replaceChildren() { this.children = []; }
    querySelector(selector) { this.parts ||= new Map(); if (!this.parts.has(selector)) this.parts.set(selector, new Element(selector)); return this.parts.get(selector); }
    setAttribute() {}
    remove() {}
  }
  const elements = new Map();
  const get = id => { if (!elements.has(id)) elements.set(id, new Element(id)); return elements.get(id); };
  const old = { document: globalThis.document, window: globalThis.window, location: globalThis.location, history: globalThis.history };
  const oldNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { value: {}, configurable: true, writable: true });
  globalThis.document = { getElementById: get, createElement: id => new Element(id) };
  globalThis.window = { showBrowser() {} };
  globalThis.location = { href: `https://example.test/${hash}`, hash };
  globalThis.history = { replaceState() {} };
  const handlers = {}, actions = {}, sent = [];
  const fakeRoom = {
    makeAction(name) {
      return actions[name] = {
        send: async (data, options) => { sent.push({ name, data, options }); },
        onMessage: fn => { handlers[name] = fn; },
        onReceive: fn => { handlers[`${name}-receive`] = fn; }
      };
    },
    onError: fn => { handlers.error = fn; },
    onPeerJoin: fn => { handlers.join = fn; },
    onPeerLeave: fn => { handlers.leave = fn; },
    onPeerStream: fn => { handlers.stream = fn; },
    getSelf: async () => ({ peerId: 'self', roomId: 'room~leader' }),
    leave: async () => {},
    addStream: async () => {},
    removeStream: async () => {}
  };
  const received = [], releases = [];
  const audio = { currentTime: 0, destination: {}, resume: async () => {},
    createGain: () => ({ gain: { setValueAtTime() {} }, connect() {}, disconnect() {} }) };
  const guitar = {
    setEnabled: value => releases.push(['guitar', value]),
    getAudio: () => audio,
    strummer: { stop: () => releases.push(['stop']), gamepad: { reset() {}, update: pad => received.push(pad) }, setAudioContext() {} }
  };
  const midi = { disconnectMidi() {}, clearActiveNotes: () => releases.push(['midi']), routeMidi: (...args) => received.push(args) };
  const registrations = { isRecalling: () => false, getLastRecalled: () => ({ version: 1, label: 'Dance set' }), applyRegistration: async reg => received.push(reg) };
  const band = initBandSession({ guitar, midi, registrations, logger() {}, ensureMixer: () => ({ master: {} }), joinRoomFn: () => fakeRoom, rolePlugin: () => ({}), ...sync });
  return { get, handlers, sent, band, received, releases, restore: async () => {
    try { if (band.active()) await get('band-leave').dispatch('click'); }
    finally {
      Object.assign(globalThis, old);
      if (oldNavigator) Object.defineProperty(globalThis, 'navigator', oldNavigator);
      else delete globalThis.navigator;
    }
  } };
}

test('leader arbitrates exclusive roles, routes only assigned performers, and releases on disconnect', async () => {
  const h = setup();
  try {
    await h.get('btn-band').dispatch('click');
    assert.equal(h.get('btn-reg-recall').disabled, true);
    h.handlers.join({ peerId: 'other', roles: [] });
    assert.equal(h.sent.at(-1).data.registration.version, 1);
    assert.equal(h.sent.at(-1).data.registration.label, 'Dance set');
    h.handlers['band-control']({ type: 'request', role: 'guitar' }, { peerId: 'other' });
    assert.equal(h.get('band-role').options[1].disabled, true);
    h.handlers['band-control']({ type: 'request', role: 'guitar' }, { peerId: 'third' });
    assert.equal(h.sent.at(-1).data.type, 'denied');
    h.handlers['band-play']({ role: 'guitar', buttons: [true] }, { peerId: 'third' });
    assert.equal(h.received.length, 0);
    h.handlers['band-play']({ role: 'guitar', buttons: [true] }, { peerId: 'other' });
    assert.equal(h.received.length, 1);
    h.handlers.leave({ peerId: 'other' });
    assert.equal(h.get('band-role').options[1].disabled, false);
    assert.ok(h.releases.some(([kind]) => kind === 'stop'));
    h.get('band-role').value = 'midi';
    h.get('band-role').dispatch('change');
    h.band.sendMidi(144, 60, 100, 'keyboard');
    await h.handlers['band-control']({ type: 'ready' }, { peerId: 'newcomer' });
    assert.deepEqual(h.sent.at(-1), {
      name: 'band-play',
      data: { role: 'midi', bytes: [144, 60, 100], device: 'keyboard' },
      options: { target: 'newcomer' }
    });

    await h.get('band-leave').dispatch('click');
    assert.equal(h.get('btn-reg-recall').disabled, false);
    assert.equal(h.band.active(), false);
  } finally { await h.restore(); }
});

test('acknowledges audio only after storage and rejects unrequested paths', async () => {
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  const stored = [];
  const member = setup('#band=room~leader', {
    findMissingAssets: async paths => paths,
    storeBandAsset: async (...args) => { await pending; stored.push(args); }
  });
  try {
    await new Promise(resolve => setTimeout(resolve, 0));
    const from = { peerId: 'leader', roles: ['admin'] };
    member.handlers.join(from);
    await member.handlers['band-control']({ type: 'asset-inventory', paths: ['USER_IR/cab.ogg'] }, from);
    const metadata = { id: '1', root: 'USER_IR/cab.ogg', path: 'USER_IR/cab.ogg', audio: { frames: 10, sampleRate: 44100 } };
    const receive = member.handlers['band-file-receive'];
    assert.equal(receive({ peerId: 'intruder', metadata, byteLength: 10 }), false);
    assert.equal(receive({ peerId: 'leader', metadata: { ...metadata, path: 'USER_IR/other.ogg' }, byteLength: 10 }), false);
    assert.equal(receive({ peerId: 'leader', metadata, byteLength: 10 }), true);
    const writing = member.handlers['band-file'](new Uint8Array([1]), { peerId: 'leader', metadata });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(member.sent.some(m => m.data.type === 'asset-stored'), false);
    release();
    await writing;
    assert.deepEqual(stored[0][2], metadata.audio);
    assert.equal(member.sent.at(-1).data.type, 'asset-stored');
  } finally { release(); await member.restore(); }
});

test('leader publishes voice and transport state to late joiners and on changes', async () => {
  const h = setup('', { getLeaderState: async kind => ({ kind, playing: true }) });
  try {
    await h.get('btn-band').dispatch('click');
    await h.handlers['band-control']({ type: 'ready' }, { peerId: 'newcomer' });
    assert.deepEqual(h.sent.filter(message => message.data.type === 'state').map(message => message.data.kind), ['voices', 'transport', 'mixer', 'rig', 'wam']);
    assert.equal(h.sent.find(message => message.data.kind === 'voices').data.value.kind, 'voices');
    await h.band.publishState('transport');
    assert.equal(h.sent.at(-1).data.value.playing, true);
    await h.get('band-leave').dispatch('click');
  } finally { await h.restore(); }
});

test('mixer and rig changes are accepted only from the leader', async () => {
  const applied = [];
  const h = setup('#band=room~leader', { applyLeaderState: async (kind, value) => applied.push([kind, value]) });
  try {
    await new Promise(resolve => setTimeout(resolve, 0));
    h.handlers.join({ peerId: 'leader', roles: ['admin'] });
    await h.handlers['band-control']({ type: 'snapshot', assignments: {}, registration: null }, { peerId: 'leader', roles: ['admin'] });
    await h.handlers['band-control']({ type: 'state', kind: 'mixer', value: 'forged' }, { peerId: 'intruder', roles: [] });
    await h.handlers['band-control']({ type: 'state', kind: 'mixer', value: 'mix' }, { peerId: 'leader', roles: ['admin'] });
    await h.handlers['band-control']({ type: 'state', kind: 'rig', value: 'effects' }, { peerId: 'leader', roles: ['admin'] });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(applied, [['mixer', 'mix'], ['rig', 'effects']]);
    await h.get('band-leave').dispatch('click');
  } finally { await h.restore(); }
});

test('guest applies only leader state without blocking transport on voice loading', async () => {
  const applied = [];
  let release;
  const h = setup('#band=room~leader', {
    applyLeaderState: async (kind, value) => {
      if (kind === 'voices') await new Promise(resolve => { release = resolve; });
      applied.push([kind, value]);
    }
  });

  try {
    await new Promise(resolve => setTimeout(resolve, 0));
    h.handlers.join({ peerId: 'leader', roles: ['admin'] });
    await h.handlers['band-control']({ type: 'snapshot', assignments: {}, registration: null }, { peerId: 'leader', roles: ['admin'] });
    await h.handlers['band-control']({ type: 'state', kind: 'transport', value: 'forged' }, { peerId: 'intruder', roles: [] });
    await h.handlers['band-control']({ type: 'state', kind: 'voices', value: 'piano' }, { peerId: 'leader', roles: ['admin'] });
    await h.handlers['band-control']({ type: 'state', kind: 'transport', value: 'start' }, { peerId: 'leader', roles: ['admin'] });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(applied, [['transport', 'start']]);
    release();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(applied, [['transport', 'start'], ['voices', 'piano']]);
    await h.get('band-leave').dispatch('click');
  } finally { await h.restore(); }
});

test('guest requests a missing style from transport state and retries after receiving it', async () => {
  const style = { path: 'Root', name: 'Example.kst', assetPath: 'USER_STYLE/Root/Example.kst' };
  let available = false, applied = 0;
  const h = setup('#band=room~leader', {
    applyLeaderState: async (kind, value) => {
      if (kind !== 'transport') return;
      if (!available) throw Object.assign(new Error('Missing style'), { missing: missingStyleAssetPaths(value.style) });
      applied++;
    },
    storeBandAsset: async (path, data) => {
      assert.equal(path, style.assetPath);
      assert.deepEqual(data, new Uint8Array([1, 2]));
      available = true;
    }
  });
  try {
    await new Promise(resolve => setTimeout(resolve, 0));
    const from = { peerId: 'leader', roles: ['admin'] };
    h.handlers.join(from);
    await h.handlers['band-control']({ type: 'state', kind: 'transport', value: { style } }, from);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(h.sent.find(m => m.data.type === 'need').data.paths, [style.assetPath]);
    const metadata = { id: '1', root: style.assetPath, path: style.assetPath };
    assert.equal(h.handlers['band-file-receive']({ peerId: 'leader', metadata, byteLength: 2 }), true);
    await h.handlers['band-file'](new Uint8Array([1, 2]), { peerId: 'leader', metadata });
    await h.handlers['band-control']({ type: 'assets-done', unavailable: [] }, from);
    assert.ok(h.sent.some(m => m.data.type === 'ready'));
    await h.handlers['band-control']({ type: 'state', kind: 'transport', value: { style } }, from);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(applied, 1);
  } finally { await h.restore(); }
});

test('guest waits for leader settings, then pauses roles on leader disconnect', async () => {
  const h = setup('#band=room~leader');
  try {
    await new Promise(resolve => setTimeout(resolve, 0));
    h.handlers.join({ peerId: 'leader', roles: ['admin'] });
    assert.equal(h.get('band-role').disabled, true);
    await h.handlers['band-control']({ type: 'snapshot', assignments: { self: 'midi' }, registration: { version: 1, label: 'Dance set' } }, { peerId: 'leader', roles: ['admin'] });
    assert.equal(h.get('band-role').value, 'midi');
    assert.equal(h.get('btn-midi-init').disabled, false);
    assert.equal(h.get('btn-guitar').disabled, true);
    assert.deepEqual(h.received[0], { version: 1, label: 'Dance set' });
    h.handlers.leave({ peerId: 'leader' });
    assert.equal(h.get('band-role').disabled, true);
    assert.equal(h.band.canPlayMidi(), false);
    await h.get('band-leave').dispatch('click');
  } finally { await h.restore(); }
});

test('leader serves requested assets to members and members store leader files then reload', async () => {
  const stored = [];
  const leader = setup('', { listBandAssets: async path => path === 'VOICES/a.sf2' ? [{ path, read: async () => new Uint8Array([1, 2]).buffer }] : [] });
  try {
    await leader.get('btn-band').dispatch('click');
    await leader.handlers['band-control']({ type: 'need', paths: ['VOICES/a.sf2', 'VOICES/../x', 'VOICES/b.sf2'] }, { peerId: 'm' });
    await new Promise(resolve => setTimeout(resolve, 10));
    const file = leader.sent.find(m => m.name === 'band-file');
    assert.deepEqual(file.options, { target: 'm', metadata: { root: 'VOICES/a.sf2', path: 'VOICES/a.sf2', id: '1', audio: undefined } });
    await leader.handlers['band-control']({ type: 'asset-stored', id: '1' }, { peerId: 'm' });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(leader.sent.at(-1).data.unavailable, ['VOICES/../x', 'VOICES/b.sf2']);
  } finally { await leader.restore(); }
  let reloaded = 0;
  const member = setup('#band=room~leader', {
    storeBandAsset: async (path, data) => stored.push([path, data]), onAssetsReceived: async () => { reloaded++; },
    applyLeaderState: async () => { throw Object.assign(new Error('Missing'), { missing: ['VOICES/a.sf2'] }); }
  });
  try {
    await new Promise(resolve => setTimeout(resolve, 0));
    const from = { peerId: 'leader', roles: ['admin'] };
    member.handlers.join(from);
    await member.handlers['band-control']({ type: 'state', kind: 'voices', value: {} }, from);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(member.sent.find(m => m.data.type === 'need').data.paths, ['VOICES/a.sf2']);
    await member.handlers['band-file'](new Uint8Array([9]), { peerId: 'intruder', metadata: { root: 'VOICES/a.sf2', path: 'VOICES/a.sf2' } });
    await member.handlers['band-file'](new Uint8Array([9]), { peerId: 'leader', metadata: { root: 'VOICES/a.sf2', path: 'VOICES/../a.sf2' } });
    assert.equal(stored.length, 0);
    await member.handlers['band-file'](new Uint8Array([9]), { peerId: 'leader', metadata: { root: 'VOICES/a.sf2', path: 'VOICES/a.sf2', id: '1' } });
    await member.handlers['band-control']({ type: 'assets-done', unavailable: [] }, from);
    assert.deepEqual(stored.map(([path]) => path), ['VOICES/a.sf2']);
    assert.equal(reloaded, 1);
  } finally { await member.restore(); }
});

test('style and IR inventory requests missing files and serializes overlapping transfers', async () => {
  const member = setup('#band=room~leader', {
    findMissingAssets: async paths => paths.filter(path => !path.endsWith('present.ogg'))
  });
  try {
    await new Promise(resolve => setTimeout(resolve, 0));
    const from = { peerId: 'leader', roles: ['admin'] };
    member.handlers.join(from);
    await member.handlers['band-control']({
      type: 'asset-inventory',
      paths: ['USER_IR/cab.ogg', 'USER_STYLE/Pop/a.kst', 'USER_MODELING/LiveDrum/Beat/present.ogg', 'USER_MODELING/RealBass/Bass/missing.ogg', 'USER_IR/../evil']
    }, from);
    assert.deepEqual(member.sent.find(m => m.data.type === 'need').data.paths,
      ['USER_IR/cab.ogg', 'USER_STYLE/Pop/a.kst', 'USER_MODELING/RealBass/Bass/missing.ogg']);
  } finally { await member.restore(); }

  const leader = setup('', {
    listBandAssets: async path => [{ path, read: async () => ({ data: new Uint8Array([1]).buffer, audio: { frames: 10, sampleRate: 44100 } }) }]
  });
  try {
    await leader.get('btn-band').dispatch('click');
    await leader.handlers['band-control']({ type: 'need', paths: ['USER_IR/a.ogg'] }, { peerId: 'm' });
    await leader.handlers['band-control']({ type: 'need', paths: ['USER_MODELING/LiveDrum/Beat/a.ogg'] }, { peerId: 'm' });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(leader.sent.filter(m => m.name === 'band-file').length, 1);
    assert.deepEqual(leader.sent.find(m => m.name === 'band-file').options.metadata.audio, { frames: 10, sampleRate: 44100 });
    await leader.handlers['band-control']({ type: 'asset-stored', id: '1' }, { peerId: 'm' });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(leader.sent.filter(m => m.name === 'band-file').length, 2);
    await leader.handlers['band-control']({ type: 'asset-stored', id: '2' }, { peerId: 'm' });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(leader.sent.filter(m => m.data.type === 'assets-done').length, 2);
  } finally { await leader.restore(); }
});
