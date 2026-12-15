import test from 'node:test';
import assert from 'node:assert/strict';
import { QwertyController, isKeyboardPerformanceEvent } from '../docs/qwerty-controller.js';
import { guitarChords, keyboardChordKeys, keyboardModifiers, resolveSixStringVoicing } from '../docs/guitar-voicing.js';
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

test('all mapped chord keys and modifiers resolve to the requested intervals', () => {
  for (const [index, [, quality, root]] of keyboardChordKeys.entries()) {
    const definitions = keyboardModifiers.map((_, modifier) => guitarChords[32 + index * keyboardModifiers.length + modifier]);
    assert.deepEqual(definitions, [
      [quality, root, root], [quality, root, (root + 2) % 12],
      [quality, root, (root + (quality === 'Min' ? 3 : 4)) % 12], ['Sus4', root, root],
      [quality === 'Min' ? 'Min6' : '6th', root, root], [quality, root, (root + 7) % 12],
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

test('chords stage on either modifier order, strum releases only after all arrows, and blur panics', () => {
  const { events, key, blur } = setup();
  key('keydown', 'KeyX');
  key('keydown', 'KeyW');
  assert.deepEqual(guitarChords[events.at(-1).value], ['Maj', 0, 4]);
  key('keydown', 'ArrowUp');
  key('keydown', 'ArrowDown');
  key('keyup', 'ArrowUp');
  assert.equal(events.at(-1).type, 'strum');
  key('keyup', 'ArrowDown');
  assert.equal(events.at(-1).type, 'release');
  key('keyup', 'KeyX');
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

test('Backspace triggers fill once per press, alongside the existing command shortcut', t => {
  const previous = { ...settings.keys };
  t.after(() => { settings.keys = previous; });
  const { events, key, controller } = setup();
  assert.equal(key('keydown', 'Backspace', { target: { closest: () => ({}) } }), false);
  assert.equal(key('keydown', 'Backspace', { ctrlKey: true }), false);
  assert.equal(key('keydown', 'Backspace'), true);
  assert.equal(key('keydown', 'Backspace', { repeat: true }), true);
  assert.equal(key('keyup', 'Backspace'), true);
  key('keydown', 'Backspace');
  key('keyup', 'Backspace');
  key('keydown', 'KeyM');
  key('keydown', 'Period');
  key('keyup', 'KeyM');
  assert.deepEqual(events.map(event => event.type), ['fill', 'fill', 'fill']);

  settings.keys.Backspace = 'F1';
  assert.equal(key('keydown', 'Backspace'), false);
  assert.equal(key('keydown', 'F1'), true);
  assert.equal(events.at(-1).type, 'fill');
  key('keyup', 'F1');
  controller.setEnabled(false);
  const count = events.length;
  assert.equal(key('keydown', 'F1'), false);
  assert.equal(events.length, count);
});

test('numeric commands, variations and shortcuts do not capture browser shortcuts or typing', () => {
  const { events, key } = setup();
  assert.equal(key('keydown', 'Digit1', { ctrlKey: true }), false);
  assert.equal(key('keydown', 'KeyW', { target: { closest: () => ({}) } }), false);
  key('keydown', 'Digit0');
  key('keydown', 'ShiftLeft');
  key('keydown', 'Digit1', { shiftKey: true });
  key('keyup', 'ShiftLeft');
  key('keydown', 'KeyM');
  key('keydown', 'Digit0');
  key('keydown', 'ShiftLeft');
  key('keydown', 'Digit1', { shiftKey: true });
  key('keyup', 'ShiftLeft');
  key('keyup', 'KeyM');
  assert.deepEqual(events.map(event => event.value), [10, 11, 30, 31]);
  for (let number = 1; number <= 8; number++) {
    const before = events.length;
    key('keydown', 'AltRight');
    key('keydown', `Digit${number}`);
    key('keyup', `Digit${number}`);
    key('keyup', 'AltRight');
    assert.deepEqual(events.slice(before), [{ type: 'variation', value: number - 1 }]);
  }
  key('keydown', 'KeyM');
  key('keydown', 'AltRight');
  key('keydown', 'ShiftRight');
  key('keydown', 'Digit0', { shiftKey: true });
  key('keyup', 'ShiftRight');
  key('keyup', 'AltRight');
  key('keyup', 'KeyM');
  assert.deepEqual(events.at(-1), { type: 'registration', value: 20 });
});

test('remapped keys release their original actions and logical shift controls commands', t => {
  const previous = { ...settings.keys };
  t.after(() => { settings.keys = previous; });
  const { events, key } = setup();
  settings.keys.KeyQ = 'IntlHash';
  key('keydown', 'IntlHash');
  assert.deepEqual(guitarChords[events.at(-1).value], ['Maj', 5, 5]);
  settings.keys.KeyQ = 'F1';
  key('keyup', 'IntlHash');
  assert.deepEqual(events.at(-1), { type: 'chord', value: 0 });

  settings.keys.ShiftLeft = 'KeyQ';
  settings.keys.KeyQ = 'ShiftLeft';
  key('keydown', 'ShiftLeft');
  key('keydown', 'Digit1', { shiftKey: true });
  assert.deepEqual(events.at(-1), { type: 'command', value: 1 });
  key('keyup', 'ShiftLeft');
  key('keydown', 'KeyQ');
  key('keydown', 'Digit1');
  assert.deepEqual(events.at(-1), { type: 'command', value: 11 });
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
  key('keydown', 'KeyN');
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

test('keyboard button connects the controller to arranger and voice routing', t => {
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
  get('btn-qwerty').click();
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
  get('btn-qwerty').click();
  assert.equal(bridge.isGuitarEnabled(), false);
  assert.equal(calls.at(-1), false);
  assert.equal(listeners.size, 0);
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
  get('btn-qwerty').click();
  assert.equal(cancelled, true);
  resolve(); await pending;
  assert.equal(bridge.isGuitarEnabled(), true);
  get('btn-qwerty').click();
  cancelled = false;
  const connected = get('btn-guitar').click();
  resolve(); await connected;
  assert.equal(modes.at(-1), true);
  bridge.neoDisconnected();
  assert.equal(modes.at(-1), false);
});
