import test from 'node:test';
import assert from 'node:assert/strict';
import { initBandSession } from '../band-session.js';

globalThis.self = globalThis;
const { missingStyleAssetPaths } = await import('../band-assets.js');

function setup(hash = '', sync = {}) {
  class Element {
    constructor(id) {
      this.id = id; this.handlers = {}; this.children = []; this.textContent = ''; this.value = ''; this.disabled = false;
      this.options = id === 'band-role' ? ['', 'guitar', 'midi'].map(value => ({ value, disabled: false })) : [];
    }
    addEventListener(type, fn) { this.handlers[type] = fn; }
    dispatch(type, event = {}) { return this.handlers[type]?.({ preventDefault() {}, ...event }); }
    appendChild(child) { this.children.push(child); }
    append(...children) { this.children.push(...children); }
    querySelector() { return this.submit ||= new Element('submit'); }
    setAttribute() {}
    remove() {}
  }
  const elements = new Map();
  const get = id => { if (!elements.has(id)) elements.set(id, new Element(id)); return elements.get(id); };
  const old = { document: globalThis.document, window: globalThis.window, location: globalThis.location, history: globalThis.history };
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
  const guitar = {
    setEnabled: value => releases.push(['guitar', value]),
    getAudio: () => ({ resume: async () => {}, createGain: () => ({ gain: {}, connect() {}, disconnect() {} }) }),
    strummer: { stop: () => releases.push(['stop']), gamepad: { reset() {}, update: pad => received.push(pad) }, setAudioContext() {} }
  };
  const midi = { disconnectMidi() {}, clearActiveNotes: () => releases.push(['midi']), routeMidi: (...args) => received.push(args) };
  const registrations = { isRecalling: () => false, getLastRecalled: () => ({ version: 1 }), applyRegistration: async reg => received.push(reg) };
  const band = initBandSession({ guitar, midi, registrations, logger() {}, joinRoomFn: () => fakeRoom, rolePlugin: () => ({}), ...sync });
  return { get, handlers, sent, band, fakeRoom, received, releases, restore: () => Object.assign(globalThis, old) };
}

test('voice microphone remains a separate optional WebRTC stream', async () => {
  const h = setup(), original = globalThis.navigator;
  const track = { stopped: false, stop() { this.stopped = true; }, addEventListener() {} };
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  const added = [], removed = [];
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
    mediaDevices: { getUserMedia: async () => stream }
  } });
  h.fakeRoom.addStream = async (...args) => added.push(args);
  h.fakeRoom.removeStream = async value => removed.push(value);
  try {
    await h.get('btn-band').dispatch('click');
    assert.equal(added.length, 0);
    await h.get('band-mic').dispatch('click');
    assert.equal(added[0][0], stream);
    h.handlers.join({ peerId: 'other', roles: [] });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(added[1], [stream, { target: 'other' }]);
    await h.get('band-mic').dispatch('click');
    assert.deepEqual(removed, [stream]);
    assert.equal(track.stopped, true);
    await h.get('band-leave').dispatch('click');
  } finally {
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: original });
    h.restore();
  }
});

test('transport state waits briefly for the leader latency measurement', async () => {
  const applied = [];
  const h = setup('#band=room~leader', { applyLeaderState: async (...args) => applied.push(args) });
  h.fakeRoom.getPeers = () => ({ leader: { connection: {
    createDataChannel: () => ({ close() {}, bufferedAmount: 0 })
  } } });
  h.fakeRoom.ping = async () => 80;
  try {
    await new Promise(resolve => setTimeout(resolve, 0));
    const leader = { peerId: 'leader', roles: ['admin'] };
    h.handlers.join(leader);
    await h.handlers['band-control']({ type: 'state', kind: 'transport', value: {} }, leader);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(applied[0][4], 0.04);
    await h.get('band-leave').dispatch('click');
  } finally { h.restore(); }
});

test('leader arbitrates exclusive roles, routes only assigned performers, and releases on disconnect', async () => {
  const h = setup();
  try {
    await h.get('btn-band').dispatch('click');
    assert.equal(h.get('btn-reg-recall').disabled, true);
    h.handlers.join({ peerId: 'other', roles: [] });
    assert.equal(h.sent.at(-1).data.registration.version, 1);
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
    h.handlers['band-control']({ type: 'ready' }, { peerId: 'newcomer' });
    assert.deepEqual(h.sent.at(-1), {
      name: 'band-play',
      data: { role: 'midi', bytes: [144, 60, 100], device: 'keyboard' },
      options: { target: 'newcomer' }
    });

    await h.get('band-leave').dispatch('click');
    assert.equal(h.get('btn-reg-recall').disabled, false);
    assert.equal(h.band.active(), false);
  } finally { h.restore(); }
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
  } finally { release(); member.restore(); }
});

test('leader publishes voice and transport state to late joiners and on changes', async () => {
  const h = setup('', { getLeaderState: kind => ({ kind, playing: true }) });
  try {
    await h.get('btn-band').dispatch('click');
    h.handlers['band-control']({ type: 'ready' }, { peerId: 'newcomer' });
    assert.deepEqual(h.sent.filter(message => message.data.type === 'state').map(message => message.data.kind), ['voices', 'transport', 'mixer', 'rig']);
    h.band.publishState('transport');
    assert.equal(h.sent.at(-1).data.value.playing, true);
    await h.get('band-leave').dispatch('click');
  } finally { h.restore(); }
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
  } finally { h.restore(); }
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
  } finally { h.restore(); }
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
  } finally { h.restore(); }
});

test('guest waits for leader settings, then pauses roles on leader disconnect', async () => {
  const h = setup('#band=room~leader');
  try {
    await new Promise(resolve => setTimeout(resolve, 0));
    h.handlers.join({ peerId: 'leader', roles: ['admin'] });
    assert.equal(h.get('band-role').disabled, true);
    await h.handlers['band-control']({ type: 'snapshot', assignments: { self: 'midi' }, registration: { version: 1 } }, { peerId: 'leader', roles: ['admin'] });
    assert.equal(h.get('band-role').value, 'midi');
    assert.equal(h.get('btn-midi-init').disabled, false);
    assert.equal(h.get('btn-guitar').disabled, true);
    assert.deepEqual(h.received[0], { version: 1 });
    h.handlers.leave({ peerId: 'leader' });
    assert.equal(h.get('band-role').disabled, true);
    assert.equal(h.band.canPlayMidi(), false);
    await h.get('band-leave').dispatch('click');
  } finally { h.restore(); }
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
  } finally { leader.restore(); }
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
  } finally { member.restore(); }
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
  } finally { member.restore(); }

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
  } finally { leader.restore(); }
});
