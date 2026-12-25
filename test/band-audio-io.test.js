// test/band-audio-io.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import 'fake-indexeddb/auto';
globalThis.self = globalThis;
const { createBandAudioIO } = await import('../docs/band-audio-io.js');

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
        return Promise.all((listeners.get(type) || []).map(fn => fn({ target: el })));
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
  Object.defineProperty(globalThis, 'navigator', {
    value: {
      mediaDevices: {
        enumerateDevices: async () => [
          { kind: 'audioinput', deviceId: 'dev-1', label: 'USB Guitar Interface' },
          { kind: 'audioinput', deviceId: 'dev-2', label: 'Line In' }
        ]
      }
    },
    configurable: true, writable: true
  });


  const inputSelect = makeEl('select', 'band-ext-input');
  inputSelect.disabled = true;
  inputSelect.add(new Option('Select device', ''));
  for (const id of ['band-ext-wam', 'band-ext-wam-load', 'band-ext-wam-ui', 'band-ext-wam-bypass', 'band-ext-wam-remove', 'band-ext-wam-current']) makeEl('div', id);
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

test('external input effect feeds both transmission and monitoring, supports bypass, and is cleaned up', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'jamin-band-wam-'));
  const pluginDir = join(dir, 'assets/USER_WAM/test-effect');
  await mkdir(pluginDir, { recursive: true });
  await writeFile(join(dir, 'package.json'), '{"type":"module"}');
  await writeFile(join(pluginDir, 'index.js'), `
    export default class {
      static async createInstance(group, audio) {
        return { audioNode: audio.makeNode('effect') };
      }
    }
  `);
  t.after(() => rm(dir, { recursive: true, force: true }));
  const { elements, inputSelect } = createMockDOM();
  document.baseURI = pathToFileURL(`${dir}/`).href;
  globalThis.window = globalThis;
  const nodes = [];
  function makeNode(name) {
    const node = {
      name, targets: new Set(), gain: { value: 1, setValueAtTime(value) { this.value = value; } },
      connect(target) { this.targets.add(target); },
      disconnect() { this.targets.clear(); },
      destroy() { this.destroyed = true; }
    };
    nodes.push(node);
    return node;
  }
  const { ctx } = createMockAudio();
  Object.assign(ctx, {
    makeNode, createGain: () => makeNode('gain'),
    createMediaStreamSource: () => makeNode('source'),
    audioWorklet: { addModule: async () => {} }
  });
  let stopped = 0;
  navigator.mediaDevices.getUserMedia = async () => ({ getTracks: () => [{ stop() { stopped++; } }] });
  const previousWorklet = globalThis.AudioWorkletNode;
  globalThis.AudioWorkletNode = class {
    constructor() { this.port = {}; nodes.push(this); this.targets = new Set(); }
    connect(target) { this.targets.add(target); }
    disconnect() { this.targets.clear(); }
  };
  t.after(() => { globalThis.AudioWorkletNode = previousWorklet; });
  const root = { list: { assets: { list: { USER_WAM: { list: {
    'test-effect': { type: 'directory', list: { 'index.js': { type: 'file' } } }
  } } } } } };
  const sent = [];
  const io = createBandAudioIO({
    getAudio: () => ctx, ensureMixer: () => ({ master: {} }), getRootDir: () => root, report() {}
  });
  await io.activate({ makeAction: () => ({ onMessage() {}, send: async data => sent.push(data) }) });
  io.onPeerJoin('peer');
  inputSelect.value = 'dev-1';
  await inputSelect.dispatch('change');
  const select = elements.get('band-ext-wam');
  assert.equal(select.options[0].value, 'test-effect');
  select.value = 'test-effect';
  await elements.get('band-ext-wam-load').dispatch('click');
  const source = nodes.find(n => n.name === 'source');
  const effect = nodes.find(n => n.name === 'effect');
  const input = [...source.targets][0], output = [...effect.targets][0];
  const worklet = nodes.find(n => n instanceof AudioWorkletNode);
  assert.deepEqual([...input.targets], [effect]);
  assert.ok(output.targets.has(worklet));
  assert.equal(output.targets.size, 2);
  worklet.port.onmessage({ data: new Float32Array([0.75]).buffer });
  assert.equal(new Float32Array(sent[0].buffer.slice(1))[0], 0.75);
  await elements.get('band-ext-wam-bypass').dispatch('click');
  assert.deepEqual([...input.targets], [output]);
  await elements.get('band-ext-wam-bypass').dispatch('click');
  assert.deepEqual([...input.targets], [effect]);
  await elements.get('band-ext-wam-load').dispatch('click');
  const replacement = nodes.filter(n => n.name === 'effect')[1];
  assert.equal(effect.destroyed, true);
  assert.deepEqual([...input.targets], [replacement]);
  await elements.get('band-ext-wam-remove').dispatch('click');
  assert.equal(replacement.destroyed, true);
  assert.deepEqual([...input.targets], [output]);
  await elements.get('band-ext-wam-load').dispatch('click');
  const finalEffect = nodes.filter(n => n.name === 'effect')[2];
  inputSelect.value = 'dev-2';
  await inputSelect.dispatch('change');
  const secondSource = nodes.filter(n => n.name === 'source')[1];
  const secondWorklet = nodes.filter(n => n instanceof AudioWorkletNode)[1];
  assert.deepEqual([...secondSource.targets], [input]);
  assert.deepEqual([...input.targets], [finalEffect]);
  assert.ok(output.targets.has(secondWorklet));
  assert.equal(worklet.port.onmessage, null);
  await io.deactivate();
  assert.equal(stopped, 2);
  assert.equal(finalEffect.destroyed, true);
  assert.equal(output.targets.size, 0);
  assert.equal(secondWorklet.port.onmessage, null);
});

test('a late device permission result is stopped after leaving the band', async () => {
  const { inputSelect } = createMockDOM();
  const { ctx } = createMockAudio();
  ctx.audioWorklet = { addModule: async () => {} };
  let resolveStream, requested;
  const request = new Promise(resolve => { requested = resolve; });
  navigator.mediaDevices.getUserMedia = () => {
    requested();
    return new Promise(resolve => { resolveStream = resolve; });
  };
  const io = createBandAudioIO({ getAudio: () => ctx, ensureMixer: () => ({ master: {} }), report() {} });
  await io.activate({ makeAction: () => ({ onMessage() {}, send: async () => {} }) });
  inputSelect.value = 'dev-1';
  const starting = inputSelect.dispatch('change');
  await request;
  await io.deactivate();
  let stopped = 0;
  resolveStream({ getTracks: () => [{ stop() { stopped++; } }] });
  await starting;
  assert.equal(stopped, 1);
  assert.equal(inputSelect.disabled, true);
});
