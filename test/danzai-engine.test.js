import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
globalThis.self = globalThis;
const { createDanZaiEngine } = await import('../docs/danzai-engine.js');
const { createDanZaiOutput } = await import('../docs/danzai-output.js');
const { settings } = await import('../docs/settings.js');

async function withEngine(run, { realWasm = false, style = 4 } = {}) {
  const wasmBytes = realWasm ? await readFile(new URL('../docs/vendor/danzai/fmai.wasm', import.meta.url)) : null;
  const saved = {
    fetch: globalThis.fetch, instantiate: WebAssembly.instantiate,
    setInterval: globalThis.setInterval, clearInterval: globalThis.clearInterval,
    setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout,
    settings: { ...settings.danzai }
  };
  const audio = { currentTime: 0 };
  const timers = new Map(), intervals = new Map(), events = [], knobs = new Map();
  let nextId = 0, env, emit = () => {}, seedWrites = 0;
  const W = {
    memory: new WebAssembly.Memory({ initial: 1 }),
    seed_buf: () => 0, band_pos: () => 0,
    band_set_seed: () => { seedWrites++; },
    band_init() {}, band_play() {}, band_mute() {},
    band_knob: (id, value) => knobs.set(id, value),
    band_step: () => emit(env)
  };
  globalThis.fetch = async () => ({ arrayBuffer: async () => new ArrayBuffer(0) });
  WebAssembly.instantiate = async (_bytes, imports) => {
    env = imports.env;
    return realWasm ? saved.instantiate(wasmBytes, imports) : { instance: { exports: W } };
  };
  globalThis.setInterval = fn => { const id = ++nextId; intervals.set(id, fn); return id; };
  globalThis.clearInterval = id => intervals.delete(id);
  globalThis.setTimeout = fn => { const id = ++nextId; timers.set(id, fn); return id; };
  globalThis.clearTimeout = id => timers.delete(id);
  const synth = {
    ensureReady: async () => {}, isReady: () => true,
    programChange() {}, controllerChange() {}, setStemMutes() {}, allNotesOff() {},
    noteOn: (...args) => events.push(['on', ...args]),
    noteOff: (...args) => events.push(['off', ...args])
  };
  const engine = createDanZaiEngine({ getAudio: () => audio, synth, getBand: () => ({ active: () => true }) });
  const tick = time => { audio.currentTime = time; for (const fn of intervals.values()) fn(); };
  try {
    Object.assign(settings.danzai, { muteMelody: true, fillGaps: false, wild: 40, vary: 24, watchdog: true });
    await engine.selectAiStyle(style);
    await run({ engine, W, knobs, events, timers, tick, audio, setEmit: fn => { emit = fn; }, getSeedWrites: () => seedWrites });
  } finally {
    engine.stop();
    Object.assign(settings.danzai, saved.settings);
    globalThis.fetch = saved.fetch;
    WebAssembly.instantiate = saved.instantiate;
    globalThis.setInterval = saved.setInterval;
    globalThis.clearInterval = saved.clearInterval;
    globalThis.setTimeout = saved.setTimeout;
    globalThis.clearTimeout = saved.clearTimeout;
  }
}

test('AI starts in ARRA, seeds the initial chord, and switches after auto-fill at the bar', async () => {
  await withEngine(({ engine, knobs, tick, getSeedWrites }) => {
    assert.equal(engine.hasSection('INT3'), false);
    assert.equal(engine.hasSection('END3'), true);
    engine.setChord('Min', 2, 2);
    engine.start('ARRA', 120, 0);
    assert.equal(knobs.get(1), 64);
    assert.equal(getSeedWrites(), 1);
    engine.playTransitionMidBar('FILD', 'ARRD', 0, 2);
    assert.equal(knobs.get(2), 96);
    tick(1);
    assert.equal(knobs.get(1), 64);
    assert.equal(knobs.get(2), 32);
    tick(2);
    assert.equal(knobs.get(1), 127);
    assert.equal(knobs.get(5), 0);
  });
});

test('a late scheduler tick applies a queued variation at its step boundary', async () => {
  await withEngine(({ engine, events, tick, setEmit }) => {
    setEmit(env => env.drum_hit(0, 100, 0));
    engine.start('ARRA', 120, 0);
    engine.queueSectionAtTime('ARRD', 2);
    tick(2.5);
    const velocities = events.filter(event => event[0] === 'on' && event[2] === 36).map(event => event[3]);
    assert.deepEqual(velocities, [...Array(16).fill(85), ...Array(5).fill(100)]);
  });
});

test('watchdog counts drum events and restores the selected energy after silence', async () => {
  await withEngine(({ engine, knobs, tick, setEmit }) => {
    setEmit(env => env.drum_hit(0, 100, 0));
    engine.start('ARRB', 120, 0);
    tick(2);
    assert.equal(knobs.get(1), 64);
    setEmit(() => {});
    tick(4);
    assert.equal(knobs.get(1), 64);
    tick(4.5);
    assert.equal(knobs.get(1), 64);
    assert.equal(knobs.get(2), 32);
  });
});

test('variations increase drum dynamics and add hi-hats without doubling model hats', async () => {
  const results = [];
  for (const part of ['ARRA', 'ARRB', 'ARRC', 'ARRD']) {
    await withEngine(({ engine, events, tick, setEmit }) => {
      setEmit(env => { env.drum_hit(0, 100, 0); env.drum_hit(3, 80, 0); });
      engine.start(part, 120, 0);
      tick(1.875);
      const on = events.filter(event => event[0] === 'on');
      assert.equal(on.filter(event => event[2] === 42).length, 16);
      results.push(on.find(event => event[2] === 36)[3]);
    });
  }
  assert.deepEqual(results, [85, 90, 95, 100]);

  const hats = [];
  for (const part of ['ARRA', 'ARRB', 'ARRC', 'ARRD']) {
    await withEngine(({ engine, events, tick, setEmit }) => {
      setEmit(env => env.drum_hit(0, 100, 0));
      engine.start(part, 120, 0);
      tick(1.875);
      hats.push(events.filter(event => event[0] === 'on' && event[2] === 42).length);
    });
  }
  assert.deepEqual(hats, [4, 4, 6, 8]);

  await withEngine(({ engine, events, tick, setEmit }) => {
    setEmit(env => env.drum_hit(5, 100, 0));
    engine.start('ARRA', 120, 0);
    tick(1.875);
    const notes = events.filter(event => event[0] === 'on').map(event => event[2]);
    assert.equal(notes.filter(note => note === 36).length, 2);
    assert.equal(notes.filter(note => note === 51).length, 0);
  });

  await withEngine(({ engine, events, tick }) => {
    engine.muteParts(1);
    engine.start('ARRD', 120, 0);
    tick(1.875);
    assert.equal(events.filter(event => event[0] === 'on' && event[2] === 42).length, 0);
  });
});

test('stopping cancels delayed drum hits and releases active drums', () => {
  const savedSetTimeout = globalThis.setTimeout, savedClearTimeout = globalThis.clearTimeout;
  const timers = new Map(), events = [];
  let nextId = 0;
  globalThis.setTimeout = fn => { const id = ++nextId; timers.set(id, fn); return id; };
  globalThis.clearTimeout = id => timers.delete(id);
  try {
    const out = createDanZaiOutput({ synth: {
      noteOn: (...args) => events.push(['on', ...args]),
      noteOff: (...args) => events.push(['off', ...args])
    } });
    out.drumHit(0, 90, 0, 120);
    out.drumHit(1, 90, 1, 120);
    out.cancelDrums();
    for (const fn of timers.values()) fn();
    assert.deepEqual(events.map(event => [event[0], event[2]]), [['on', 36], ['off', 36]]);
  } finally {
    globalThis.setTimeout = savedSetTimeout;
    globalThis.clearTimeout = savedClearTimeout;
  }
});

test('real FM-AI generates distinct drum energy across variations', async () => {
  for (const style of Array.of(0, 4, 10)) {
    const scores = [];
    for (const part of ['ARRA', 'ARRD']) {
      await withEngine(({ engine, events, tick }) => {
        engine.setChord('Maj', 0, 0);
        engine.start(part, 120, 0);
        for (let step = 1; step < 512; step++) tick(step / 8);
        const drums = events.filter(event => event[0] === 'on' && event[1] === 9);
        assert.ok(drums.some(event => event[2] === 36), `${part} style ${style} has no kicks`);
        scores.push(drums.reduce((sum, event) => sum + event[3], 0));
      }, { realWasm: true, style });
    }
    assert.ok(scores[1] > scores[0], `style ${style}: ${scores.join(' vs ')}`);
  }
});
