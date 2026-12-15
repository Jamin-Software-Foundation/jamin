// test/kst-midi-engine.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
globalThis.self = globalThis;
const { createKstMidiEngine } = await import('../docs/kst-midi-engine.js');
const { createKstMidiSynth } = await import('../docs/kst-midi-synth.js');
const { settings } = await import('../docs/settings.js');

function createMockAudioEnv({ initError = false } = {}) {
  let now = 0;
  const sentMessages = [];
  const connections = [];
  const makeGain = () => ({
    gain: {
      value: 1,
      setTargetAtTime(v) { this.value = v; }
    },
    connect(target) { connections.push([this, target]); }
  });

  globalThis.AudioBuffer = class AudioBuffer {};
  globalThis.AudioWorkletNode = class AudioWorkletNode {
    constructor() {
      this.port = {
        onmessage: null,
        postMessage: (msg) => {
          sentMessages.push(msg);
          if (msg.type === 'init') {
            queueMicrotask(() => this.port.onmessage?.({ data: initError ? { type: 'error', message: 'invalid bank' } : { type: 'ready' } }));
          }
        }
      };
    }
    connect(target, output) { connections.push([this, target, output]); }
  };

  const audioCtx = {
    get currentTime() { return now; },
    set currentTime(t) { now = t; },
    audioWorklet: { addModule: async () => {} },
    createGain: makeGain
  };

  const mixer = { drums: makeGain(), bass: makeGain(), chords: makeGain() };
  const rootDirJson = {
    list: {
      VOICES: {
        children: [{ name: 'General MIDI.sf2', type: 'file', path: 'assets/VOICES/General MIDI.sf2', imported: false }]
      }
    }
  };

  globalThis.fetch = async () => ({
    ok: true,
    arrayBuffer: async () => new ArrayBuffer(16)
  });

  return { audioCtx, mixer, rootDirJson, sentMessages, connections, advanceTime: (sec) => { now += sec; } };
}

function buildChordTestKst(tpq = 480) {
  const bytes = [];
  const pushVar = (v) => {
    const out = [v & 0x7f];
    while ((v >>= 7)) out.unshift((v & 0x7f) | 0x80);
    bytes.push(...out);
  };
  const label = new TextEncoder().encode('ARRA_MAJ');
  pushVar(0);
  bytes.push(0xff, 0x06, label.length, ...label);
  // Chord note E4 (64) on Ch 6 (index 5) at tick 10
  pushVar(10);
  bytes.push(0x95, 64, 90);
  pushVar(tpq * 4 - 10);
  bytes.push(0x85, 64, 0);
  pushVar(0);
  bytes.push(0xff, 0x2f, 0x00);

  const buf = new ArrayBuffer(22 + bytes.length);
  const view = new DataView(buf);
  view.setUint32(0, 0x4d546864);
  view.setUint32(4, 6);
  view.setUint16(8, 0);
  view.setUint16(10, 1);
  view.setUint16(12, tpq);
  view.setUint32(14, 0x4d54726b);
  view.setUint32(18, bytes.length);
  new Uint8Array(buf).set(bytes, 22);
  return buf;
}

function buildRoundedSectionKst(zeroVelocity) {
  const bytes = [];
  const pushVar = value => {
    const encoded = [value & 0x7f];
    while ((value >>= 7)) encoded.unshift((value & 0x7f) | 0x80);
    bytes.push(...encoded);
  };
  const marker = (delta, text) => {
    const label = new TextEncoder().encode(text);
    pushVar(delta); bytes.push(0xff, 6, label.length, ...label);
  };
  marker(0, 'ARRA_MAJ');
  bytes.push(0, 0x95, 64, 90);
  pushVar(1920); bytes.push(zeroVelocity ? 0x95 : 0x85, 64, 0);
  bytes.push(0, 0x95, 65, 90, 0, 0xb5, 7, 42);
  pushVar(280); bytes.push(0x85, 65, 0);
  marker(200, 'ARRB_MAJ');
  bytes.push(0, 0x95, 67, 90);
  pushVar(480); bytes.push(0x85, 67, 0, 0, 0xff, 0x2f, 0);
  const buffer = new ArrayBuffer(22 + bytes.length);
  const view = new DataView(buffer);
  view.setUint32(0, 0x4d546864); view.setUint32(4, 6);
  view.setUint16(10, 1); view.setUint16(12, 480);
  view.setUint32(14, 0x4d54726b); view.setUint32(18, bytes.length);
  new Uint8Array(buffer).set(bytes, 22);
  return buffer;
}

function buildTransitionKst() {
  const bytes = [];
  const pushVar = value => {
    const encoded = [value & 0x7f];
    while ((value >>= 7)) encoded.unshift((value & 0x7f) | 0x80);
    bytes.push(...encoded);
  };
  const marker = (delta, text) => {
    const label = new TextEncoder().encode(text);
    pushVar(delta); bytes.push(0xff, 6, label.length, ...label);
  };
  for (const [index, quality] of ['MAJ', 'MIN'].entries()) {
    marker(index ? 1440 : 0, `ARRA_${quality}`);
    bytes.push(0, 0x95, index ? 67 : 64, 90);
    bytes.push(0, 0x94, 36, 80, 0, 0x99, 42, 100);
    pushVar(480); bytes.push(0x85, index ? 67 : 64, 0);
    bytes.push(0, 0x84, 36, 0, 0, 0x89, 42, 0);
  }
  pushVar(1440); bytes.push(0xff, 0x2f, 0);
  const buffer = new ArrayBuffer(22 + bytes.length);
  const view = new DataView(buffer);
  view.setUint32(0, 0x4d546864); view.setUint32(4, 6);
  view.setUint16(10, 1); view.setUint16(12, 480);
  view.setUint32(14, 0x4d54726b); view.setUint32(18, bytes.length);
  new Uint8Array(buffer).set(bytes, 22);
  return buffer;
}

test('chord changes release only affected stems and resume held notes in the new pattern', async t => {
  const env = createMockAudioEnv();
  const engine = createKstMidiEngine({ getAudio: () => env.audioCtx, ensureMixer: () => env.mixer, logger() {} });
  t.after(() => engine.stop());
  await engine.loadKstMidi(buildTransitionKst(), { drums: {}, bass: {}, chords: {} }, env.rootDirJson);
  engine.start('ARRA', 120, 0);
  env.advanceTime(0.25);
  await new Promise(resolve => setTimeout(resolve, 15));
  env.sentMessages.length = 0;

  engine.setChord('Min', 2, 5);
  assert.deepEqual(env.sentMessages, [
    { type: 'releaseStems', bass: true, chords: true },
    { type: 'noteOn', ch: 5, note: 69, vel: 90 },
    { type: 'noteOn', ch: 4, note: 41, vel: 80 }
  ]);
  env.sentMessages.length = 0;
  engine.setChord('Min', 2, 5);
  assert.deepEqual(env.sentMessages, []);
  engine.setChord('Min', 2, 7);
  assert.deepEqual(env.sentMessages, [
    { type: 'releaseStems', bass: true, chords: false },
    { type: 'noteOn', ch: 4, note: 43, vel: 80 }
  ]);

  env.sentMessages.length = 0;
  env.advanceTime(0.3);
  await new Promise(resolve => setTimeout(resolve, 15));
  assert.ok(env.sentMessages.some(m => m.type === 'noteOff' && m.ch === 5 && m.note === 69));
  assert.ok(env.sentMessages.some(m => m.type === 'noteOff' && m.ch === 4 && m.note === 43));
  assert.ok(env.sentMessages.some(m => m.type === 'noteOff' && m.ch === 9 && m.note === 42));
});

test('chord changes before a scheduled MIDI start do not trigger notes early', async t => {
  const env = createMockAudioEnv();
  const engine = createKstMidiEngine({ getAudio: () => env.audioCtx, ensureMixer: () => env.mixer, logger() {} });
  t.after(() => engine.stop());
  await engine.loadKstMidi(buildTransitionKst(), { drums: {}, bass: {}, chords: {} }, env.rootDirJson);
  engine.start('ARRA', 120, 2, 0.25);
  env.sentMessages.length = 0;
  engine.setChord('Min', 2, 5);
  assert.deepEqual(env.sentMessages, [{ type: 'releaseStems', bass: true, chords: true }]);
});

test('MIDI worklet releases selected stems without hard-stopping drum voices', async t => {
  const previousProcessor = globalThis.AudioWorkletProcessor;
  const previousRegister = globalThis.registerProcessor;
  t.after(() => {
    globalThis.AudioWorkletProcessor = previousProcessor;
    globalThis.registerProcessor = previousRegister;
  });
  globalThis.AudioWorkletProcessor = class { constructor() { this.port = {}; } };
  let Processor;
  globalThis.registerProcessor = (name, processor) => { Processor = processor; };
  await import('../docs/kst-midi-worklet.js');
  const processor = new Processor();
  const stops = [];
  processor.synths = [0, 1, 2].map(index => ({ stopAll: force => stops.push([index, force]) }));
  await processor.port.onmessage({ data: { type: 'releaseStems', bass: true, chords: true } });
  assert.deepEqual(stops, [[1, false], [2, false]]);
  stops.length = 0;
  await processor.port.onmessage({ data: { type: 'allNotesOff' } });
  assert.deepEqual(stops, [[0, true], [1, true], [2, true]]);
});

test('createKstMidiEngine transposes _MAJ patterns to Minor chords and fires notes', async () => {
  const env = createMockAudioEnv();
  const engine = createKstMidiEngine({
    getAudio: () => env.audioCtx,
    ensureMixer: () => env.mixer,
    logger: () => {}
  });

  const info = await engine.loadKstMidi(buildChordTestKst(), { drums: { ARRA: new globalThis.AudioBuffer() }, bass: {}, chords: {} }, env.rootDirJson);
  assert.equal(info.hasMidi, true);
  assert.equal(info.mode, 'HYBRID_AUDIO_MIDI');

  // Set chord to A Minor (root = 9, type = 'Min'): E4 (64, major 3rd of C) -> C5 (72, minor 3rd of A)
  engine.setChord('Min', 9, 9);
  engine.start('ARRA', 120, 0, 0);

  env.advanceTime(0.05); // Advance 50ms (~48 ticks at 120 BPM)
  await new Promise(r => setTimeout(r, 15));

  const noteOns = env.sentMessages.filter(m => m.type === 'noteOn');
  assert.equal(noteOns.length, 1);
  assert.equal(noteOns[0].ch, 5);
  assert.equal(noteOns[0].note, 72);

  engine.stop();
});

test('createKstMidiEngine fires onSectionEnded once without wrapping into a second loop', async () => {
  const env = createMockAudioEnv();
  const engine = createKstMidiEngine({
    getAudio: () => env.audioCtx,
    ensureMixer: () => env.mixer,
    logger: () => {}
  });

  await engine.loadKstMidi(buildChordTestKst(), { drums: {}, bass: {}, chords: {} }, env.rootDirJson);

  let endCount = 0;
  engine.start('ARRA', 120, 0, 0, () => { endCount++; });

  // 1 bar at 120 BPM = 2.0 seconds; advance 2.1 seconds
  env.advanceTime(2.1);
  await new Promise(r => setTimeout(r, 15));

  assert.equal(endCount, 1);
  engine.stop();
});

test('MIDI style loading reports a missing soundfont and retries after it appears', async () => {
  const env = createMockAudioEnv();
  const engine = createKstMidiEngine({ getAudio: () => env.audioCtx, ensureMixer: () => env.mixer, logger() {} });
  const loops = { drums: {}, bass: {}, chords: {} };
  await assert.rejects(engine.loadKstMidi(buildChordTestKst(), loops, { list: {} }), /VOICES directory missing/);
  const info = await engine.loadKstMidi(buildChordTestKst(), loops, env.rootDirJson);
  assert.equal(info.hasMidi, true);
  assert.equal(engine.start('ARRA', 120, 0), true);
  engine.stop();
});

test('MIDI soundfont initialization errors are surfaced to the caller', async () => {
  const env = createMockAudioEnv({ initError: true });
  const engine = createKstMidiEngine({ getAudio: () => env.audioCtx, ensureMixer: () => env.mixer, logger() {} });
  await assert.rejects(engine.loadKstMidi(buildChordTestKst(), { drums: {}, bass: {}, chords: {} }, env.rootDirJson),
    /General MIDI initialization failed: invalid bank/);
});

test('MIDI style synthesizer connects each output to its mixer stem', async () => {
  const env = createMockAudioEnv();
  const engine = createKstMidiEngine({ getAudio: () => env.audioCtx, ensureMixer: () => env.mixer, logger() {} });
  await engine.loadKstMidi(buildChordTestKst(), { drums: {}, bass: {}, chords: {} }, env.rootDirJson);
  for (const [index, stem] of ['drums', 'bass', 'chords'].entries()) {
    const gate = env.connections.find(([, target]) => target === env.mixer[stem])?.[0];
    assert.ok(gate, `${stem} mixer gate`);
    assert.ok(env.connections.some(([, target, output]) => target === gate && output === index));
  }
});

test('changing the style SoundFont reloads it and reports a missing selection', async () => {
  const env = createMockAudioEnv();
  const entry = { name: 'Other.sf2', type: 'file', path: 'assets/VOICES/Other.sf2', imported: false };
  env.rootDirJson.list.VOICES.children.push(entry);
  const engine = createKstMidiEngine({ getAudio: () => env.audioCtx, ensureMixer: () => env.mixer, logger() {} });
  const loops = { drums: {}, bass: {}, chords: {} };
  const previous = settings.soundFont;
  try {
    settings.soundFont = '';
    await engine.loadKstMidi(buildChordTestKst(), loops, env.rootDirJson);
    settings.soundFont = entry.path;
    await engine.loadKstMidi(buildChordTestKst(), loops, env.rootDirJson);
    assert.equal(env.sentMessages.filter(message => message.type === 'init').length, 2);
    settings.soundFont = 'missing.sf2';
    await assert.rejects(engine.loadKstMidi(buildChordTestKst(), loops, env.rootDirJson), /Style SoundFont not found/);
  } finally { settings.soundFont = previous; }
});

test('SoundFont loads serialize and recheck the selected bank after a pending load', async t => {
  const env = createMockAudioEnv();
  const originalNode = globalThis.AudioWorkletNode, previous = settings.soundFont;
  t.after(() => { globalThis.AudioWorkletNode = originalNode; settings.soundFont = previous; });
  const requests = [], replies = [];
  globalThis.fetch = async path => {
    requests.push(path);
    return { ok: true, arrayBuffer: async () => new ArrayBuffer(16) };
  };
  globalThis.AudioWorkletNode = class {
    constructor() {
      this.port = { postMessage: () => replies.push(() => this.port.onmessage({ data: { type: 'ready' } })) };
    }
    connect() {}
  };
  const bank = name => ({ name: 'Piano', type: 'directory', children: [
    { name: 'part_00', type: 'file', path: `VOICES/${name}/Piano/part_00` }
  ] });
  env.rootDirJson.list.VOICES = { name: 'VOICES', type: 'directory', children: [
    { name: 'VendorA', type: 'directory', children: [bank('VendorA')] },
    { name: 'VendorB', type: 'directory', children: [bank('VendorB')] }
  ] };
  const synth = createKstMidiSynth({ getAudio: () => env.audioCtx, ensureMixer: () => env.mixer, logger() {} });
  const waitForReply = async () => {
    for (let i = 0; i < 10 && !replies.length; i++) await new Promise(resolve => setImmediate(resolve));
    assert.ok(replies.length);
    replies.shift()();
  };
  settings.soundFont = 'VOICES/VendorA/Piano';
  const first = synth.ensureReady(env.rootDirJson);
  await waitForReply(); await first;
  settings.soundFont = 'VOICES/VendorB/Piano';
  const second = synth.ensureReady(env.rootDirJson);
  while (requests.length < 2) await new Promise(resolve => setImmediate(resolve));
  settings.soundFont = 'VOICES/VendorA/Piano';
  const third = synth.ensureReady(env.rootDirJson);
  await waitForReply(); await second;
  await waitForReply(); await third;
  assert.deepEqual(requests, ['VOICES/VendorA/Piano/part_00', 'VOICES/VendorB/Piano/part_00', 'VOICES/VendorA/Piano/part_00']);
});

test('notes ending exactly on a loop boundary are released', async () => {
  const env = createMockAudioEnv();
  const engine = createKstMidiEngine({ getAudio: () => env.audioCtx, ensureMixer: () => env.mixer, logger() {} });
  await engine.loadKstMidi(buildChordTestKst(), { drums: {}, bass: {}, chords: {} }, env.rootDirJson);
  engine.start('ARRA', 120, 0);
  env.advanceTime(2.01);
  await new Promise(resolve => setTimeout(resolve, 15));
  assert.ok(env.sentMessages.some(message => message.type === 'noteOff' && message.note === 64));
  engine.stop();
});

test('rounded loop boundary admits releases but not new notes or controller events', async () => {
  for (const zeroVelocity of [false, true]) {
    const env = createMockAudioEnv();
    const engine = createKstMidiEngine({ getAudio: () => env.audioCtx, ensureMixer: () => env.mixer, logger() {} });
    await engine.loadKstMidi(buildRoundedSectionKst(zeroVelocity), { drums: {}, bass: {}, chords: {} }, env.rootDirJson);
    engine.start('ARRA', 120, 0);
    try {
      env.advanceTime(2.01);
      await new Promise(resolve => setTimeout(resolve, 15));
      assert.ok(env.sentMessages.some(message => message.type === 'noteOff' && message.note === 64));
      assert.ok(!env.sentMessages.some(message => message.type === 'noteOn' && message.note === 65));
      assert.ok(!env.sentMessages.some(message => message.type === 'cc' && message.cc === 7 && message.val === 42));
    } finally { engine.stop(); }
  }
});
