import test from 'node:test';
import assert from 'node:assert/strict';
import { QwertyController, isKeyboardPerformanceEvent } from '../docs/qwerty-controller.js';
import { guitarChords, keyboardChordKeys, keyboardModifiers, keyboardBassThirdKeys, keyboardBassFifthKeys, resolveSixStringVoicing } from '../docs/guitar-voicing.js';
import { CRKDStrummerEngine } from '../docs/crkd-strummer-engine.js';
import { createBandPerformance } from '../docs/band-performance.js';
import { createCrkdBridge } from '../docs/crkd-bridge.js';
import { settings } from '../docs/settings.js';

function mockAudioRuntime(t) {
  const worker = globalThis.Worker, parser = globalThis.DOMParser;
  t.after(() => { globalThis.Worker = worker; globalThis.DOMParser = parser; });
  globalThis.Worker = class { postMessage() {} };
  globalThis.DOMParser = class {
    parseFromString() { return { querySelector: () => ({ getAttribute: () => null }), querySelectorAll: () => [] }; }
  };
}

function setup() {
  const events = [], listeners = new Map(), blurListeners = new Map();
  const target = {
    addEventListener: (type, fn) => listeners.set(type, fn),
    removeEventListener: type => listeners.delete(type)
  };
  const blurTarget = {
    addEventListener: (type, fn) => blurListeners.set(type, fn),
    removeEventListener: type => blurListeners.delete(type)
  };
  const controller = new QwertyController({ onEvent: event => events.push(event) }, target, blurTarget);
  controller.setEnabled(true);
  function key(type, code, props = {}) {
    let prevented = false;
    listeners.get(type)?.({ code, target: {}, preventDefault: () => { prevented = true; }, ...props });
    return prevented;
  }
  return { controller, events, key, blur: () => blurListeners.get('blur')() };
}

function mockKeyboardLock(t, doc) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const calls = [];
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
    keyboard: { lock: async () => { calls.push('lock'); }, unlock: () => { calls.push('unlock'); } }
  } });
  t.after(() => descriptor ? Object.defineProperty(globalThis, 'navigator', descriptor) : delete globalThis.navigator);
  doc.documentElement = { requestFullscreen: async () => { doc.fullscreenElement = doc.documentElement; calls.push('fullscreen'); } };
  doc.exitFullscreen = async () => { doc.fullscreenElement = null; calls.push('exit'); };
  return calls;
}

test('all columns resolve slash basses and vertical chord combinations in either order', () => {
  for (let column = 0; column < 12; column++) {
    const root = keyboardChordKeys[column][2], minorRoot = keyboardChordKeys[column + 12][2];
    const major = keyboardChordKeys[column][0], minor = keyboardChordKeys[column + 12][0];
    const third = keyboardBassThirdKeys[column], fifth = keyboardBassFifthKeys[column];
    const cases = [
      [[major], ['Maj', root, root]], [[minor], ['Min', minorRoot, minorRoot]],
      [[third], ['Maj', root, (root + 4) % 12]],
      [[major, minor], ['Sus4', root, root]],
      [[major, third], ['Maj', root, (root + 2) % 12]],
      [[minor, third], ['Min', minorRoot, (minorRoot + 10) % 12]]
    ];
    if (fifth) cases.push(
      [[fifth], ['Maj', root, (root + 7) % 12]],
      [[major, fifth], ['7th', root, root]],
      [[minor, fifth], ['Min7', minorRoot, minorRoot]],
      [[third, fifth], ['6th', root, root]]
    );
    for (const [keys, expected] of cases) for (const order of [keys, [...keys].reverse()]) {
      const { events, key } = setup();
      for (const code of order) key('keydown', code);
      assert.deepEqual(guitarChords[events.at(-1).value], expected, order.join('+'));
      for (const code of order) key('keyup', code);
      assert.deepEqual(events.at(-1), { type: 'chord', value: 0 });
    }
  }
});

test('all mapped chord keys and modifiers resolve to the requested intervals', () => {
  for (const [index, [, quality, root]] of keyboardChordKeys.entries()) {
    const definitions = keyboardModifiers.map((_, modifier) => guitarChords[32 + index * keyboardModifiers.length + modifier]);
    assert.deepEqual(definitions, [
      [quality, root, root], [quality, root, (root + 2) % 12],
      [quality, root, (root + (quality === 'Min' ? 3 : 4)) % 12], ['Sus4', root, root],
      [quality === 'Min' ? 'Min6' : '6th', root, root], [quality, root, (root + (quality === 'Min' ? 10 : 7)) % 12],
      [quality === 'Min' ? 'Min7' : '7th', root, root]
    ]);
    for (const def of [definitions[4], definitions[6]]) {
      const intervals = [0, quality === 'Min' ? 3 : 4, 7, def[0].includes('6') ? 9 : 10];
      const voicing = resolveSixStringVoicing(def);
      for (const interval of intervals) {
        assert.ok(voicing.strings.some(note => note !== null && note % 12 === (root + interval) % 12), def.join('/'));
      }
    }
  }
});

test('S plus 2 selects Am/G, the fifth of its paired C major chord in the bass', () => {
  const { events, key } = setup();
  key('keydown', 'KeyS');
  key('keydown', 'Digit2');
  assert.deepEqual(guitarChords[events.at(-1).value], ['Min', 9, 7]);
});

test('first-column chords commit on strum in either key order', t => {
  mockAudioRuntime(t);
  for (const [keys, expected] of [
    [['KeyQ', 'KeyA'], ['Sus4', 5, 5]],
    [['Digit1', 'KeyA'], ['Min', 2, 0]]
  ]) {
    for (const order of [keys, [...keys].reverse()]) {
      for (const arrow of ['ArrowUp', 'ArrowDown']) {
        const commits = [], { events, key } = setup();
        const engine = new CRKDStrummerEngine({ onChordCommit: chord => commits.push(chord) });
        engine.playMode = 'ARP_YELLOW';
        for (const code of order) key('keydown', code);
        key('keydown', arrow);
        for (const event of events) {
          if (event.type === 'chord') engine.handleFretChange(event.value);
          if (event.type === 'strum') engine.handleStrum(event.value);
        }
        assert.deepEqual(commits, [expected], `${order.join('+')} ${arrow}`);
        engine.stop();
      }
    }
  }
});

test('chords stage on either modifier order, strum releases only after all arrows, and blur panics', () => {
  const { events, key, blur } = setup();
  key('keydown', 'KeyZ');
  assert.deepEqual(guitarChords[events.at(-1).value], ['Maj', 0, 7]);
  key('keydown', 'KeyW');
  assert.deepEqual(guitarChords[events.at(-1).value], ['7th', 0, 0]);
  key('keydown', 'ArrowUp');
  key('keydown', 'ArrowDown');
  key('keyup', 'ArrowUp');
  assert.equal(events.at(-1).type, 'strum');
  key('keyup', 'ArrowDown');
  assert.equal(events.at(-1).type, 'release');
  key('keyup', 'KeyZ');
  assert.deepEqual(guitarChords[events.at(-1).value], ['Maj', 0, 0]);
  blur();
  assert.deepEqual(events.slice(-3).map(event => [event.type, event.value]), [['chord', 0], ['release', undefined], ['command', 0]]);
});

test('left and right navigate variations without strumming or releasing held notes', () => {
  const { events, key } = setup();
  key('keydown', 'ArrowUp');
  assert.equal(key('keydown', 'ArrowRight'), true);
  assert.equal(key('keydown', 'ArrowRight', { repeat: true }), true);
  key('keyup', 'ArrowRight');
  assert.equal(key('keydown', 'ArrowLeft'), true);
  key('keyup', 'ArrowLeft');
  assert.deepEqual(events.map(event => [event.type, event.value]), [
    ['strum', 'up'], ['next', undefined], ['previous', undefined]
  ]);
  key('keyup', 'ArrowUp');
  assert.equal(events.at(-1).type, 'release');
});

test('navigation keys select modes and switch banks with no repeated commands', t => {
  mockAudioRuntime(t);
  const { events, key } = setup();
  const engine = new CRKDStrummerEngine();
  const modes = [
    ['Delete', 1, 'STRUMSEQ'], ['Home', 2, 'BOOM_CHICK'], ['End', 4, 'ARP_YELLOW'],
    ['PageUp', 8, 'ARP_BLUE'], ['PageDown', 16, 'ARP_ORANGE']
  ];
  for (const [code, mask, mode] of modes) {
    const count = events.length;
    assert.equal(key('keydown', code), true);
    assert.equal(key('keydown', code, { repeat: true }), true);
    key('keyup', code);
    assert.equal(events.length, count + 1);
    assert.deepEqual(events.at(-1), { type: 'command', value: mask });
    engine.executeWhammyCommand(mask);
    assert.equal(engine.playMode, mode);
  }
  key('keydown', 'Insert');
  key('keydown', 'Insert', { repeat: true });
  key('keyup', 'Insert');
  assert.equal(events.filter(event => event.type === 'toggleBank').length, 1);
  engine.stop();
});

test('Backspace triggers fill once per press', t => {
  const previous = { ...settings.keys };
  t.after(() => { settings.keys = previous; });
  const { events, key, controller } = setup();
  assert.equal(key('keydown', 'Backspace', { target: { closest: () => ({}) } }), false);
  assert.equal(key('keydown', 'Backspace'), true);
  assert.equal(key('keydown', 'Backspace', { repeat: true }), true);
  assert.equal(key('keyup', 'Backspace'), true);
  key('keydown', 'Backspace');
  key('keyup', 'Backspace');
  assert.deepEqual(events.map(event => event.type), ['fill', 'fill']);

  settings.keys.Backspace = 'F1';
  settings.keys.F1 = 'Backspace';
  assert.equal(key('keydown', 'Backspace'), false);
  key('keydown', 'ShiftLeft');
  assert.equal(key('keydown', 'Backspace'), true);
  assert.equal(events.at(-1).value, 1);
  key('keyup', 'Backspace');
  key('keyup', 'ShiftLeft');
  assert.equal(key('keydown', 'F1'), true);
  assert.equal(events.at(-1).type, 'fill');
  key('keyup', 'F1');
  controller.setEnabled(false);
  const count = events.length;
  assert.equal(key('keydown', 'F1'), false);
  assert.equal(events.length, count);
});

test('function keys address modes, mutes and registrations with either modifier', () => {
  const { events, key } = setup();
  assert.equal(key('keydown', 'KeyW', { target: { closest: () => ({}) } }), false);
  const run = (modifiers, number) => {
    for (const modifier of modifiers) key('keydown', modifier);
    assert.equal(key('keydown', `F${number}`), modifiers.length > 0);
    assert.equal(key('keydown', `F${number}`, { repeat: true }), modifiers.length > 0);
    key('keyup', `F${number}`);
    for (const modifier of [...modifiers].reverse()) key('keyup', modifier);
  };
  for (let n = 1; n <= 12; n++) run([], n);
  assert.deepEqual(events, []);
  for (const modifier of ['ShiftLeft', 'ShiftRight']) {
    const start = events.length;
    for (let n = 1; n <= 12; n++) run([modifier], n);
    assert.deepEqual(events.slice(start).map(e => [e.type, e.value]), [
      ...[1, 2, 4, 8, 16, 3, 5, 12, 24, 31].map(value => ['command', value]),
      ['tap', undefined], ['break', undefined]
    ]);
  }
  for (const modifier of ['ControlLeft', 'ControlRight']) {
    const start = events.length;
    for (let n = 1; n <= 5; n++) run([modifier], n);
    assert.deepEqual(events.slice(start).map(e => e.value), [7, 14, 28, 25, 19]);
  }
  for (const [modifiers, offset] of [
    [['AltLeft'], 0], [['AltRight'], 0],
    [['ControlLeft', 'ShiftLeft'], 10], [['ShiftLeft', 'ControlRight'], 10],
    [['ControlRight', 'ShiftRight'], 10], [['ShiftRight', 'ControlLeft'], 10]
  ]) {
    const start = events.length;
    for (let n = 1; n <= 10; n++) run(modifiers, n);
    assert.deepEqual(events.slice(start).map(e => e.value), Array.from({ length: 10 }, (_, i) => i + 1 + offset));
  }
  key('keydown', 'ControlLeft');
  key('keydown', 'AltRight');
  key('keydown', 'F1', { getModifierState: name => name === 'AltGraph' });
  const altGrEventCount = events.length;
  key('keyup', 'F1');
  key('keyup', 'AltRight');
  key('keyup', 'ControlLeft');
  assert.equal(events.length, altGrEventCount);
  const count = events.length;
  run(['ShiftLeft', 'AltLeft'], 1);
  run(['ShiftLeft', 'ControlLeft', 'AltLeft'], 1);
  run(['ControlLeft'], 6);
  run(['AltLeft'], 11);
  assert.equal(events.length, count);
});

test('remapped keys release their original actions and logical shift controls commands', t => {
  const previous = { ...settings.keys };
  t.after(() => { settings.keys = previous; });
  const { events, key } = setup();
  settings.keys.KeyQ = 'IntlHash';
  key('keydown', 'IntlHash');
  assert.deepEqual(guitarChords[events.at(-1).value], ['Maj', 5, 5]);
  settings.keys.KeyQ = 'F1'; settings.keys.F1 = 'KeyQ';
  key('keyup', 'IntlHash');
  assert.deepEqual(events.at(-1), { type: 'chord', value: 0 });

  settings.keys.ShiftLeft = 'KeyQ';
  settings.keys.F1 = 'ShiftLeft';
  assert.equal(key('keydown', 'ShiftLeft'), false);
  key('keydown', 'KeyQ');
  key('keydown', 'ShiftLeft');
  assert.deepEqual(events.at(-1), { type: 'command', value: 1 });
  key('keyup', 'ShiftLeft');
  key('keyup', 'KeyQ');
  key('keydown', 'IntlHash');
  assert.ok(events.at(-1).type === 'chord');
  key('keyup', 'IntlHash');
  assert.equal(events.at(-1).value, 0);
});

test('keyboard chords commit and release through the existing strummer engine', t => {
  mockAudioRuntime(t);
  const commits = [], notes = [];
  const engine = new CRKDStrummerEngine({
    onChordCommit: chord => commits.push(chord),
    voices: { noteOnVoice: (...args) => notes.push(['on', ...args]), noteOffVoice: (...args) => notes.push(['off', ...args]) }
  });
  engine.playMode = 'ARP_YELLOW';
  const { events, key } = setup();
  key('keydown', 'KeyW');
  key('keydown', 'KeyZ');
  key('keydown', 'ArrowDown');
  for (const event of events) {
    if (event.type === 'chord') engine.handleFretChange(event.value);
    if (event.type === 'strum') engine.handleStrum(event.value);
  }
  assert.deepEqual(commits, [['7th', 0, 0]]);
  assert.ok(notes.some(note => note[0] === 'on'));
  engine.handleStrumRelease();
  assert.ok(notes.some(note => note[0] === 'off'));
  engine.stop();
});

test('band guitar keyboard events are validated, routed and snapshotted', () => {
  const sent = [], received = [];
  const perf = createBandPerformance({
    guitar: { applyKeyboardEvent: event => received.push(event) },
    getState: () => ({ leader: false }), send: (...args) => sent.push(args)
  });

  const chord = { type: 'chord', value: 39 };
  const strum = { type: 'strum', value: 'up' };
  perf.sendKeyboard('play', chord);
  perf.sendKeyboard('play', strum);
  perf.sendSnapshotTo('peer', 'guitar', 'control', 'play', () => null);
  assert.deepEqual(sent.slice(-2).map(args => args[1].keyboard), [chord, strum]);
  perf.handlePerformance({ role: 'guitar', keyboard: chord }, 'player', true, { player: 'guitar' });
  perf.handlePerformance({ role: 'guitar', keyboard: { type: 'command', value: 99 } }, 'player', true, { player: 'guitar' });
  assert.deepEqual(received, [chord]);
  assert.equal(isKeyboardPerformanceEvent({ type: 'chord', value: 31 }), false);
});

test('band state guards become stale when the leader or session changes during loading', async () => {
  let state = { room: {}, leaderPeer: 'leader', session: 1 };
  let release, current;
  const perf = createBandPerformance({
    getState: () => state,
    applyLeaderState: async (_kind, _value, _receivedAt, isCurrent) => {
      await new Promise(resolve => { release = resolve; });
      current = isCurrent();
    },
    assetSync: { requestAssets() {} }, report() {}
  });
  perf.resetQueues();
  perf.handleState(state.room, 1, 'leader', { kind: 'transport', value: {} });
  await new Promise(resolve => setImmediate(resolve));
  state = { ...state, session: 2 };
  release();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(current, false);
});

test('only assigned remote MIDI events reach the player and live metadata', () => {
  const played = [], published = [];
  const perf = createBandPerformance({
    midi: { routeMidi: (...args) => played.push(args) },
    onRemoteMidi: (...args) => published.push(args)
  });
  const event = { role: 'midi', bytes: [144, 60, 100], device: 'keys' };
  perf.handlePerformance(event, 'intruder', true, { member: 'midi' });
  perf.handlePerformance(event, 'member', true, { member: 'midi' });
  assert.deepEqual(played, [[144, 60, 100, 'keys']]);
  assert.deepEqual(published, [[144, 60, 100]]);
});

test('keyboard button connects the controller to arranger and voice routing', async t => {
  mockAudioRuntime(t);
  const savedDocument = globalThis.document, savedWindow = globalThis.window;
  t.after(() => { globalThis.document = savedDocument; globalThis.window = savedWindow; });
  const elements = new Map(), listeners = new Map(), calls = [], sent = [];
  const get = id => {
    if (!elements.has(id)) elements.set(id, {
      style: {}, value: 'C', classList: { toggle() {} }, setAttribute() {}, blur() {},
      addEventListener(type, handler) { this[type] = handler; }
    });

    return elements.get(id);
  };
  globalThis.document = {
    getElementById: get,
    addEventListener: (type, handler) => listeners.set(type, handler),
    removeEventListener: type => listeners.delete(type)
  };
  globalThis.window = { addEventListener() {}, removeEventListener() {} };
  const lockCalls = mockKeyboardLock(t, globalThis.document);
  const arranger = {
    requestVariation() {}, changeChord: (...chord) => calls.push(chord),
    stopImmediate: () => calls.push('stop'), playFill: variation => calls.push(['fill', variation]),
    getState: () => ({ currentVariation: 2 })
  };
  const bridge = createCrkdBridge({
    getAudio: () => null, voices: { noteOnVoice() {}, noteOffVoice() {} }, arranger,
    mixerState: {}, mixerUpdaters: {}, getRegs: () => null,
    onKeyboard: event => sent.push(event), onConnectionChange: connected => calls.push(connected)
  });
  await get('btn-qwerty').click();
  bridge.strummer.playMode = 'ARP_YELLOW';
  const press = code => listeners.get('keydown')({ code, target: {}, preventDefault() {} });
  press('KeyW');
  press('ArrowDown');
  press('Escape');
  press('Backspace');
  assert.ok(calls.some(call => Array.isArray(call) && call.join() === 'Maj,0,0'));
  assert.ok(calls.includes('stop'));
  assert.ok(calls.some(call => Array.isArray(call) && call.join() === 'fill,2'));
  assert.ok(sent.some(event => event.type === 'fill'));
  assert.ok(sent.some(event => event.type === 'strum'));
  await get('btn-qwerty').click();
  assert.equal(bridge.isGuitarEnabled(), false);
  assert.equal(calls.at(-1), false);
  assert.equal(listeners.has('keydown'), false);
  assert.deepEqual(lockCalls, ['fullscreen', 'lock', 'unlock', 'exit']);
});

test('keyboard lock failure is reported and leaving fullscreen disables input', async t => {
  mockAudioRuntime(t);
  const savedDocument = globalThis.document, savedWindow = globalThis.window;
  t.after(() => { globalThis.document = savedDocument; globalThis.window = savedWindow; });
  const elements = new Map(), listeners = new Map(), messages = [];
  const get = id => {
    if (!elements.has(id)) elements.set(id, {
      style: {}, value: 'C', classList: { toggle() {} }, setAttribute() {}, blur() {},
      addEventListener(type, handler) { this[type] = handler; }
    });
    return elements.get(id);
  };
  globalThis.document = {
    getElementById: get,
    addEventListener: (type, handler) => listeners.set(type, handler),
    removeEventListener: type => listeners.delete(type)
  };
  globalThis.window = { addEventListener() {}, removeEventListener() {} };
  const calls = mockKeyboardLock(t, document);
  navigator.keyboard.lock = async () => { throw new Error('denied'); };
  const bridge = createCrkdBridge({
    getAudio: () => null, voices: {}, arranger: {}, mixerState: {}, mixerUpdaters: {}, getRegs: () => null,
    logger: message => messages.push(message)
  });
  await get('btn-qwerty').click();
  assert.equal(bridge.isGuitarEnabled(), false);
  assert.match(messages.at(-1), /denied/);
  assert.equal(document.fullscreenElement, null);
  assert.deepEqual(calls, ['fullscreen', 'exit']);
  navigator.keyboard.lock = async () => { calls.push('lock'); };
  await get('btn-qwerty').click();
  assert.equal(bridge.isGuitarEnabled(), true);
  document.fullscreenElement = null;
  listeners.get('fullscreenchange')();
  assert.equal(bridge.isGuitarEnabled(), false);
  assert.equal(listeners.has('keydown'), false);
  assert.equal(calls.at(-1), 'unlock');
});

test('enabling keyboard cancels a pending NeoUke connection and mode follows its connection', async t => {
  mockAudioRuntime(t);
  const savedDocument = globalThis.document, savedWindow = globalThis.window, device = settings.guitarDevice;
  t.after(() => { globalThis.document = savedDocument; globalThis.window = savedWindow; settings.guitarDevice = device; });
  const elements = new Map(), modes = [];
  const get = id => {
    if (!elements.has(id)) elements.set(id, {
      style: {}, value: 'C', classList: { toggle() {}, remove() {} }, setAttribute() {}, blur() {},
      addEventListener(type, handler) { this[type] = handler; }
    });
    return elements.get(id);
  };
  globalThis.document = { getElementById: get, addEventListener() {}, removeEventListener() {} };
  globalThis.window = { addEventListener() {}, removeEventListener() {} };
  mockKeyboardLock(t, globalThis.document);
  const bridge = createCrkdBridge({
    getAudio: () => null, voices: {}, arranger: {}, mixerState: {}, mixerUpdaters: {}, getRegs: () => null,
    onGuitarModeChange: () => modes.push(bridge.isGuitarEnabled())
  });
  let resolve, cancelled = false;
  bridge.setNeoUke({
    connect: () => new Promise(done => { resolve = () => done(!cancelled); }),
    disconnect: () => { cancelled = true; }
  });
  settings.guitarDevice = 'neouke';
  const pending = get('btn-guitar').click();
  await get('btn-qwerty').click();
  assert.equal(cancelled, true);
  resolve(); await pending;
  assert.equal(bridge.isGuitarEnabled(), true);
  await get('btn-qwerty').click();
  cancelled = false;
  const connected = get('btn-guitar').click();
  resolve(); await connected;
  assert.equal(modes.at(-1), true);
  bridge.neoDisconnected();
  assert.equal(modes.at(-1), false);
});
