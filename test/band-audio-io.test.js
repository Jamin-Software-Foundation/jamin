// test/band-audio-io.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { createBandAudioIO } from '../band-audio-io.js';

function createMockDOM() {
  const elements = new Map();
  const makeEl = (tag, id = '') => {
    const listeners = new Map();
    const el = {
      tagName: tag.toUpperCase(),
      id,
      value: '',
      textContent: '',
      disabled: false,
      className: '',
      options: [],
      children: [],
      attributes: new Map(),
      classList: {
        set: new Set(),
        add(c) { this.set.add(c); },
        remove(c) { this.set.delete(c); }
      },
      add(opt) { this.options.push(opt); },
      replaceChildren(...nodes) {
        this.options = nodes.filter(n => n.tagName === 'OPTION');
        this.children = [...nodes];
      },
      appendChild(child) { this.children.push(child); return child; },
      insertBefore(child) { this.children.push(child); return child; },
      remove() {},
      set innerHTML(html) {
        const matches = [...html.matchAll(/id="([^"]+)"/g)];
        this._byId = new Map();
        for (const [, subId] of matches) {
          const sub = makeEl('div', subId);
          sub.value = subId.includes('vol') ? '100' : '';
          this._byId.set(subId, sub);
        }
      },
      querySelector(sel) {
        return this._byId?.get(sel.replace(/^#/, '')) || null;
      },
      setAttribute(k, v) { this.attributes.set(k, String(v)); },
      getAttribute(k) { return this.attributes.get(k); },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      dispatch(type) {
        for (const fn of listeners.get(type) || []) fn({ target: el });
      }
    };
    if (id) elements.set(id, el);
    return el;
  };

  globalThis.Option = function Option(text, value = '') {
    return { tagName: 'OPTION', text, value };
  };
  globalThis.document = {
    getElementById: id => elements.get(id) || null,
    createElement: tag => makeEl(tag)
  };
  globalThis.navigator =  Object.defineProperty(globalThis, 'navigator', {
    value: {
      mediaDevices: {
        enumerateDevices: async () => [
          { kind: 'audioinput', deviceId: 'dev-1', label: 'USB Guitar Interface' },
          { kind: 'audioinput', deviceId: 'dev-2', label: 'Line In' }
        ]
      }
    },
    configurable: true
  });


  const inputSelect = makeEl('select', 'band-ext-input');
  inputSelect.disabled = true;
  inputSelect.add(new Option('Select device', ''));
  makeEl('div', 'band-remote-streams');
  makeEl('div', 'console-mixer');
  return { elements, inputSelect };
}

function createMockAudio() {
  const scheduled = [];
  const ctx = {
    state: 'running',
    currentTime: 10.0,
    sampleRate: 48000,
    destination: { id: 'dest' },
    resume: async () => {},
    createGain() {
      return {
        gain: { value: 1, setValueAtTime(v) { this.value = v; } },
        connect() {},
        disconnect() {}
      };
    },
    createBuffer(channels, length, sampleRate) {
      const data = new Float32Array(length);
      return {
        duration: length / sampleRate,
        copyToChannel(src) { data.set(src); },
        getChannelData: () => data
      };
    },
    createBufferSource() {
      return {
        buffer: null,
        connect() {},
        start(when) { scheduled.push({ when, duration: this.buffer.duration, samples: this.buffer.getChannelData(0) }); }
      };
    }
  };
  return { ctx, scheduled };
}

function makePcmPacket(values) {
  const samples = new Float32Array(values);
  const pkt = new Uint8Array(1 + samples.byteLength);
  pkt[0] = 1;
  pkt.set(new Uint8Array(samples.buffer), 1);
  return pkt;
}

test('band-audio-io enumerates devices, measures RTT, and routes remote PCM streams', async () => {
  const { elements, inputSelect } = createMockDOM();
  const { ctx, scheduled } = createMockAudio();
  let messageHandler = null;

  const mockRoom = {
    makeAction(name, opts) {
      assert.equal(name, 'band-pcm');
      assert.deepEqual(opts, { reliable: false });
      return {
        onMessage(fn) { messageHandler = fn; },
        send: async () => {}
      };
    }
  };

  const io = createBandAudioIO({ getAudio: () => ctx, ensureMixer: () => ({ master: {} }), report: () => {} });

  await io.activate(mockRoom);
  assert.equal(inputSelect.disabled, false);
  assert.equal(inputSelect.value, '');
  assert.equal(inputSelect.options[0].text, 'Select device');
  assert.equal(inputSelect.options[1].text, 'USB Guitar Interface');

  io.onPeerJoin('peer-abc123');
  const pong = new Uint8Array(9);
  pong[0] = 3;
  new DataView(pong.buffer).setFloat64(1, performance.now() - 40, true);
  messageHandler(pong, { peerId: 'peer-abc123' });

  const oneWay = io.getOneWayLatencySec('peer-abc123');
  assert.ok(oneWay >= 0.018 && oneWay <= 0.05, `Expected ~0.020s one-way latency, got ${oneWay}`);

  const slot0 = elements.get('band-remote-streams').children[0];
  const vol0 = slot0.querySelector('#rem-vol-0');
  vol0.value = '65';
  vol0.dispatch('input');
  assert.equal(slot0.querySelector('#rem-pct-0').textContent, '65%');

  messageHandler(makePcmPacket([0.25, -0.25, 0.5, -0.5]), { peerId: 'peer-abc123' });
  assert.equal(scheduled.length, 1);
  assert.equal(scheduled[0].samples[0], 0.25);

  io.onPeerLeave('peer-abc123');
  assert.equal(io.getOneWayLatencySec('peer-abc123'), 0);
  await io.deactivate();
  assert.equal(inputSelect.disabled, true);
});

test('band-audio-io enforces 4-member cap (3 remote slots) and locks input when full', async () => {
  const { inputSelect } = createMockDOM();
  const { ctx, scheduled } = createMockAudio();
  let messageHandler = null;

  const mockRoom = {
    makeAction: () => ({ onMessage(fn) { messageHandler = fn; }, send: async () => {} })
  };

  const io = createBandAudioIO({ getAudio: () => ctx, ensureMixer: () => ({ master: {} }), report: () => {} });
  await io.activate(mockRoom);

  // Members 2, 3, and 4 join (filling all 3 remote slots)
  io.onPeerJoin('peer-1');
  io.onPeerJoin('peer-2');
  assert.equal(inputSelect.disabled, false);

  io.onPeerJoin('peer-3');
  assert.equal(inputSelect.disabled, true);
  assert.equal(inputSelect.options[0].text, 'Room full (max 4 audio members)');

  // 5th band member (4th remote peer) joins -> PCM frames are ignored
  io.onPeerJoin('peer-4');
  messageHandler(makePcmPacket([0.9, 0.8]), { peerId: 'peer-4' });
  assert.equal(scheduled.length, 0);

  // One of the first 3 remote peers leaves -> dropdown unlocks
  io.onPeerLeave('peer-2');
  assert.equal(inputSelect.disabled, false);
  assert.equal(inputSelect.options[0].text, 'Select device');

  await io.deactivate();
});
