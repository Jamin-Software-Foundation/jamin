import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = (await readFile(new URL('../docs/listen/listen.js', import.meta.url), 'utf8'))
  .replace(/^import .*;\n/gm, '');

function harness(initialContext) {
  const elements = new Map();
  const windowListeners = {};
  let context = initialContext;
  let onContext;
  let closed = 0;
  let removed = 0;

  function element(id) {
    if (!elements.has(id)) {
      const listeners = {};
      elements.set(id, {
        value: id === 'volume' ? '0.9' : '200ms',
        classList: { toggle() {} },
        addEventListener(type, fn) { listeners[type] = fn; },
        setAttribute() {},
        dispatch(type, event = {}) { listeners[type](event); },
      });
    }
    return elements.get(id);
  }

  const player = element('player');
  Object.assign(player, {
    muted: true,
    audio: { out: { context: {
      peek: () => context,
      subscribe(fn) { onContext = fn; },
    } } },
    connection: {
      origin: { peek: () => null, changed: () => new Promise(() => {}) },
      close() { closed++; },
    },
    remove() { removed++; },
  });
  class AudioNode { connect() {} }
  vm.runInNewContext(source, {
    document: { getElementById: element },
    window: {
      location: { search: '?stream=test.hang', protocol: 'https:', hostname: 'example.test' },
      addEventListener(type, fn) { windowListeners[type] = fn; },
    },
    URLSearchParams, AudioNode,
    createStageRenderer: () => ({ start() {}, setState() {} }),
    Moq: {},
  });

  return {
    player,
    button: element('listen-btn'),
    setContext(value) { context = value; onContext(value); },
    pagehide(persisted) { windowListeners.pagehide({ persisted }); },
    get closed() { return closed; },
    get removed() { return removed; },
  };
}

function audioContext() {
  const listeners = new Set();
  return {
    state: 'suspended',
    resumes: 0,
    resume() { this.resumes++; return Promise.resolve(); },
    addEventListener(type, fn) { if (type === 'statechange') listeners.add(fn); },
    removeEventListener(type, fn) { if (type === 'statechange') listeners.delete(fn); },
    setState(state) { this.state = state; for (const fn of listeners) fn(); },
  };
}

test('unmute resumes an existing context and retries if it stays suspended', () => {
  const ctx = audioContext();
  const h = harness(ctx);
  h.button.dispatch('click');
  assert.equal(h.player.muted, false);
  assert.equal(ctx.resumes, 1);
  assert.equal(h.button.textContent, 'Tap to Enable Audio');
  h.button.dispatch('click');
  assert.equal(ctx.resumes, 2);
  assert.equal(h.player.muted, false);
  ctx.setState('running');
  assert.equal(h.button.textContent, 'Mute Audio');
  h.button.dispatch('click');
  assert.equal(h.player.muted, true);
  assert.equal(h.button.textContent, 'Unmute Audio');
});

test('a late or replacement context is resumed only while listening', () => {
  const h = harness();
  h.button.dispatch('click');
  assert.equal(h.button.textContent, 'Connecting Audio… (tap to mute)');
  const first = audioContext();
  h.setContext(first);
  assert.equal(first.resumes, 1);
  first.setState('running');
  h.button.dispatch('click');
  const second = audioContext();
  h.setContext(second);
  assert.equal(second.resumes, 0);
  first.setState('suspended');
  assert.equal(h.button.textContent, 'Unmute Audio');
  h.button.dispatch('click');
  assert.equal(second.resumes, 1);
  second.setState('interrupted');
  h.button.dispatch('click');
  assert.equal(second.resumes, 2);
});

test('pagehide preserves the player for back-forward cache but tears down on exit', () => {
  const h = harness();
  h.pagehide(true);
  assert.equal(h.closed, 0);
  assert.equal(h.removed, 0);
  h.pagehide(false);
  assert.equal(h.closed, 1);
  assert.equal(h.removed, 1);
});
