import test from 'node:test';
import assert from 'node:assert/strict';
import { initBandSession } from '../band-session.js';

function setup(hash = '') {
  class Element {
    constructor(id) {
      this.id = id; this.handlers = {}; this.children = []; this.textContent = ''; this.value = ''; this.disabled = false;
      this.options = id === 'band-role' ? ['', 'guitar', 'midi'].map(value => ({ value, disabled: false })) : [];
    }
    addEventListener(type, fn) { this.handlers[type] = fn; }
    dispatch(type, event = {}) { return this.handlers[type]?.({ preventDefault() {}, ...event }); }
    appendChild(child) { this.children.push(child); }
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
        onMessage: fn => { handlers[name] = fn; }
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
    getAudio: () => ({ resume: async () => {} }),
    strummer: { stop: () => releases.push(['stop']), gamepad: { reset() {}, update: pad => received.push(pad) }, setAudioContext() {} }
  };
  const midi = { disconnectMidi() {}, clearActiveNotes: () => releases.push(['midi']), routeMidi: (...args) => received.push(args) };
  const registrations = { isRecalling: () => false, getLastRecalled: () => ({ version: 1 }), applyRegistration: async reg => received.push(reg) };
  const band = initBandSession({ guitar, midi, registrations, logger() {}, joinRoomFn: () => fakeRoom, rolePlugin: () => ({}) });
  return { get, handlers, sent, band, received, releases, restore: () => Object.assign(globalThis, old) };
}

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
