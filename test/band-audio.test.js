import test from 'node:test';
import assert from 'node:assert/strict';
import { createBandAudio } from '../band-audio.js';

function setup() {
  const old = { document: globalThis.document, navigator: globalThis.navigator, AudioWorkletNode: globalThis.AudioWorkletNode };
  class Element {
    constructor() { this.children = []; this.attributes = {}; this.handlers = {}; this.value = ''; }
    append(...items) { items.forEach(item => this.appendChild(item)); }
    appendChild(item) { item.parent = this; this.children.push(item); }
    replaceChildren() { this.children = []; }
    get options() { return this.children; }
    addEventListener(type, fn) { this.handlers[type] = fn; }
    setAttribute(name, value) { this.attributes[name] = value; }
    getAttribute(name) { return this.attributes[name]; }
    remove() { this.parent.children = this.parent.children.filter(item => item !== this); }
  }
  class Node {
    constructor() { this.gain = { value: 1 }; this.connections = []; }
    connect(node) { this.connections.push(node); }
    disconnect() { this.disconnected = true; }
    start(time) { this.startTime = time; }
    stop() { this.stopped = true; }
  }
  const sources = [], channels = [], captures = [], tracks = [], errors = [];
  const audio = {
    state: 'running', sampleRate: 48000, currentTime: 1, destination: new Node(),
    audioWorklet: { addModule: async () => {} }, resume: async () => {},
    createGain: () => new Node(), createMediaStreamSource: () => new Node(),
    createBuffer: (count, length, rate) => ({ duration: length / rate, copyToChannel: data => { assert.equal(data.length, length); } }),
    createBufferSource: () => { const node = new Node(); sources.push(node); return node; }
  };
  globalThis.document = { createElement: () => new Element() };
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
    mediaDevices: {
      enumerateDevices: async () => [{ kind: 'audioinput', deviceId: 'external', label: 'Interface' }],
      getUserMedia: async constraints => {
        captures.push(constraints);
        const track = { stopped: false, stop() { this.stopped = true; }, addEventListener() {} };
        tracks.push(track);
        return { getTracks: () => [track], getAudioTracks: () => [track] };
      }
    }
  } });
  globalThis.AudioWorkletNode = class extends Node { constructor() { super(); this.port = {}; captures.push(this); } };
  const connection = { createDataChannel(label, options) {
    const channel = { label, options, readyState: 'open', bufferedAmount: 0, sent: [], send(packet) { this.sent.push(packet); }, close() { this.closed = true; } };
    channels.push(channel); return channel;
  } };
  const container = new Element(), localContainer = new Element(), select = new Element(), master = new Node();
  const band = createBandAudio({ getAudio: () => audio, getMaster: () => master, report: error => errors.push(error), container, localContainer, deviceSelect: select });
  const room = { getPeers: () => Object.fromEntries(['peer1', 'peer2', 'peer3', 'peer4'].map(id => [id, { connection }])), ping: async () => 80 };
  return { band, room, container, select, audio, channels, captures, tracks, sources, errors,
    restore() {
      globalThis.document = old.document; globalThis.AudioWorkletNode = old.AudioWorkletNode;
      Object.defineProperty(globalThis, 'navigator', { configurable: true, value: old.navigator });
    } };
}

test('external input uses bounded unordered PCM channels and independent mixer controls', async () => {
  const h = setup();
  try {
    h.band.join(h.room);
    for (const id of ['peer1', 'peer2', 'peer3', 'peer4']) h.band.addPeer(id);
    await h.band.waitForLatency('peer1');
    assert.equal(h.band.oneWayLatency('peer1'), 0.04);
    assert.equal(h.channels.length, 3);
    assert.deepEqual(h.channels[0].options, { negotiated: true, id: 100, ordered: false, maxRetransmits: 0 });
    assert.match(h.errors[0], /three remote/);
    await new Promise(resolve => setImmediate(resolve));
    h.select.value = 'external';
    await h.band.startInput();
    assert.deepEqual(h.captures[0].audio.deviceId, { exact: 'external' });
    const worklet = h.captures[1];
    worklet.port.onmessage({ data: new Float32Array(512).fill(0.25) });
    const packet = h.channels[0].sent[0];
    assert.equal(packet.byteLength, 2056);
    assert.equal(new DataView(packet).getUint32(4, true), 48000);
    h.channels[0].onmessage({ data: packet });
    assert.equal(h.sources.length, 1);
    h.channels[0].onmessage({ data: packet });
    assert.equal(h.sources.length, 1, 'duplicate packets are discarded');
    const remoteRow = h.container.children[0], slider = remoteRow.children[1], mute = remoteRow.children[2];
    slider.value = '35'; slider.handlers.input();
    mute.handlers.click();
    assert.equal(mute.getAttribute('aria-pressed'), 'true');
    h.band.removePeer('peer1');
    assert.equal(h.channels[0].closed, true);
    assert.equal(h.sources[0].stopped, true);
    h.band.leave();
    assert.equal(h.tracks[0].stopped, true);
    assert.equal(h.container.children.length, 0);
  } finally { h.band.leave(); h.restore(); }
});

test('a late permission grant after leaving does not start capture', async () => {
  const h = setup();
  try {
    let resolve;
    navigator.mediaDevices.getUserMedia = () => new Promise(done => { resolve = done; });
    h.band.join(h.room);
    const pending = h.band.startInput();
    h.band.leave();
    const track = { stopped: false, stop() { this.stopped = true; } };
    resolve({ getTracks: () => [track] });
    assert.equal(await pending, false);
    assert.equal(track.stopped, true);
  } finally { h.band.leave(); h.restore(); }
});
