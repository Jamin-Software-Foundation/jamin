// test/moq-broadcaster.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
const oldNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
if (!oldNavigator) globalThis.navigator = { userAgent: 'Node.js' };
const { MoqBroadcaster } = await import('../docs/moq-broadcaster.js');
if (!oldNavigator) delete globalThis.navigator;

function createMockMoqDeps({ pendingOrigin = false, failBroadcast = false } = {}) {
  const state = {
    connectedUrl: null,
    broadcasts: [],
    announced: [],
    writtenMeta: [],
    closed: [],
    captureProps: null,
    encoderArgs: null,
    originReady: null,
    connectionCount: 0,
    failBroadcast,
  };

  const mockMetaTrack = {
    writeJson(payload) { state.writtenMeta.push(payload); },
    close() { state.closed.push('metaTrack'); },
  };

  const mockOrigin = {
    createBroadcast(path) {
      state.broadcasts.push(path);
      return {
        createTrack(name, opts) {
          state.metaTrackInfo = { name, opts };
          return mockMetaTrack;
        },
        announce() { state.announced.push(path); },
        close() { state.closed.push('metaBroadcast'); },
      };
    },
  };
  const originSignal = {
    peek: () => pendingOrigin ? null : mockOrigin,
    changed: () => new Promise(resolve => { state.originReady = () => resolve(mockOrigin); }),
  };

  const Moq = {
    Path: { from: p => p },
    Connection: class {
      constructor({ url }) {
        state.connectionCount++;
        state.connectedUrl = url.toString();
        this.origin = originSignal;
      }
      close() { state.closed.push('connection'); }
    },
  };

  const Publish = {
    Broadcast: class {
      constructor({ name, enabled }) {
        if (state.failBroadcast) throw new Error('broadcast setup failed');
        state.broadcasts.push({ name, enabled });
      }
      close() { state.closed.push('broadcast'); }
    },
    Audio: {
      Capture: class {
        constructor(props) {
          state.captureProps = props;
        }
      },
      Encoder: class {
        constructor(name, props) {
          state.encoderArgs = { name, props };
        }
        close() { state.closed.push('encoder'); }
      },
    },
  };

  return { Moq, Publish, state };
}

function createMockAudio({ tracks = null } = {}) {
  const connected = [];
  const fakeTrack = { kind: 'audio' };
  const destNode = { stream: { getAudioTracks: () => tracks ?? [fakeTrack] } };
  const audioCtx = {
    state: 'running',
    createMediaStreamDestination: () => destNode,
    resume: async () => {},
  };
  const outputNode = {
    connect(target) { connected.push(target); },
  };
  return { audioCtx, outputNode, connected, fakeTrack };
}

test('live metadata counts occupied remote slots rather than empty placeholders', t => {
  const savedDocument = globalThis.document, savedObserver = globalThis.MutationObserver;
  t.after(() => { globalThis.document = savedDocument; globalThis.MutationObserver = savedObserver; });
  let occupied = 0;
  const slots = { querySelectorAll: selector => {
    assert.equal(selector, '.band-remote-slot:not(.inactive)');
    return Array(occupied).fill({});
  } };
  globalThis.document = {
    getElementById: id => id === 'band-remote-streams' ? slots : null,
    querySelectorAll: () => []
  };
  globalThis.MutationObserver = class { observe() {} };
  const broadcaster = new MoqBroadcaster(createMockMoqDeps());
  broadcaster.observeMetadata({ getState: () => ({}) });
  assert.equal(broadcaster.readMetadata().extCount, 0);
  occupied = 2;
  assert.equal(broadcaster.readMetadata().extCount, 2);
});
test('joinRelayUrl handles local URLs and trims slashes when appending JWT tokens', () => {
  const { Moq, Publish } = createMockMoqDeps();
  const broadcaster = new MoqBroadcaster({ Moq, Publish });
  const relay = 'https://example.test';

  assert.equal(
    broadcaster.joinRelayUrl('http://localhost:4443/anon', ''),
    'http://localhost:4443/anon'
  );
  assert.equal(
    broadcaster.joinRelayUrl(`${relay}/`, '/jwt-pub-123'),
    `${relay}/jwt-pub-123`
  );
});

test('start enables Audio.Capture, decouples broadcast UUID, and uses subscribe-only token in listener URL', async () => {
  globalThis.window = {
    location: {
      protocol: 'https:',
      hostname: 'jamin.example.test',
      href: 'https://example.test',
    },
  };

  const relay = 'https://example.test';
  const { Moq, Publish, state } = createMockMoqDeps();
  const { audioCtx, outputNode, connected, fakeTrack } = createMockAudio();
  const broadcaster = new MoqBroadcaster({ Moq, Publish });
  broadcaster.attach(audioCtx, outputNode);

  assert.equal(connected.length, 1);

  broadcaster.readMetadata = () => ({ style: 'Afro Beats Dream', chord: 'Am', bpm: '104 BPM' });

  const listenerUrl = await broadcaster.start(
    relay,
    'secret-pub-token',
    'readonly-sub-token'
  );

  assert.equal(state.captureProps?.source, fakeTrack);
  assert.equal(state.captureProps?.enabled, true);
  assert.equal(state.encoderArgs?.name, 'audio');
  assert.equal(state.encoderArgs?.props?.enabled, true);
  assert.equal(state.encoderArgs?.props?.config?.numberOfChannels, 2);

  assert.equal(state.connectedUrl, `${relay}/secret-pub-token`);

  const parsed = new URL(listenerUrl);
  assert.equal(parsed.pathname, '/listen/');
  assert.equal(parsed.searchParams.get('relay'), `${relay}/readonly-sub-token`);
  assert.ok(!listenerUrl.includes('secret-pub-token'));

  const streamName = parsed.searchParams.get('stream');
  assert.match(streamName, /^jamin-[0-9a-f-]{36}\.hang$/);
  assert.ok(state.announced.includes(streamName.replace(/\.hang$/, '-meta')));

  assert.equal(state.writtenMeta.length, 1);
  broadcaster.sendMetadata({ style: 'Afro Beats Dream', chord: 'Am', bpm: '104 BPM' });
  assert.equal(state.writtenMeta.length, 1);
  broadcaster.sendMetadata({ style: 'Afro Beats Dream', chord: 'G', bpm: '104 BPM' });
  assert.equal(state.writtenMeta.length, 2);

  broadcaster.stop();
  assert.equal(broadcaster.isLive, false);
  assert.deepEqual(state.closed, ['encoder', 'metaTrack', 'metaBroadcast', 'broadcast', 'connection']);
});

test('attach can be retried if connecting the output node fails', () => {
  const { Moq, Publish } = createMockMoqDeps();
  const broadcaster = new MoqBroadcaster({ Moq, Publish });
  const { audioCtx } = createMockAudio();
  let attempts = 0;
  const outputNode = { connect() { if (attempts++ === 0) throw new Error('connect failed'); } };

  assert.throws(() => broadcaster.attach(audioCtx, outputNode), /connect failed/);
  assert.equal(broadcaster.destNode, null);
  broadcaster.attach(audioCtx, outputNode);
  assert.ok(broadcaster.destNode);
});

test('start rejects before opening a relay connection when the audio track is missing', async () => {
  const { Moq, Publish, state } = createMockMoqDeps();
  const { audioCtx, outputNode } = createMockAudio({ tracks: [] });
  const broadcaster = new MoqBroadcaster({ Moq, Publish });
  broadcaster.attach(audioCtx, outputNode);

  await assert.rejects(broadcaster.start('https://example.test'), /no active audio track/);
  assert.equal(state.connectionCount, 0);
});

test('concurrent starts share one startup and use the same published relay', async () => {
  globalThis.window = {
    location: { protocol: 'https:', hostname: 'jamin.example.test', href: 'https://example.test' },
  };
  const { Moq, Publish, state } = createMockMoqDeps({ pendingOrigin: true });
  const { audioCtx, outputNode } = createMockAudio();
  const broadcaster = new MoqBroadcaster({ Moq, Publish });
  broadcaster.attach(audioCtx, outputNode);

  const first = broadcaster.start('https://first.example.test', 'pub-token', 'sub-one');
  const second = broadcaster.start('https://other.example.test', 'other-token', 'sub-two');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(state.connectionCount, 1);
  state.originReady();
  const [firstUrl, secondUrl] = await Promise.all([first, second]);

  assert.equal(new URL(firstUrl).searchParams.get('relay'), 'https://first.example.test/sub-one');
  assert.equal(new URL(secondUrl).searchParams.get('relay'), 'https://first.example.test/sub-two');
  assert.equal(state.connectionCount, 1);
  broadcaster.stop();
});

test('stop cancels pending startup and a subsequent start uses a fresh connection', async () => {
  const { Moq, Publish, state } = createMockMoqDeps({ pendingOrigin: true });
  const { audioCtx, outputNode } = createMockAudio();
  const broadcaster = new MoqBroadcaster({ Moq, Publish });
  broadcaster.attach(audioCtx, outputNode);

  const starting = broadcaster.start('https://example.test');
  const cancelled = assert.rejects(starting, /startup was cancelled/);
  await new Promise(resolve => setImmediate(resolve));
  broadcaster.stop();
  const restarted = broadcaster.start('https://example.test');
  await new Promise(resolve => setImmediate(resolve));
  state.originReady();
  await restarted;
  await cancelled;
  assert.equal(broadcaster.isLive, true);
  assert.equal(state.connectionCount, 2);
  assert.deepEqual(state.closed, ['connection']);
  broadcaster.stop();
});

test('failed setup cleans up resources internally and permits a later start', async () => {
  const { Moq, Publish, state } = createMockMoqDeps({ failBroadcast: true });
  const { audioCtx, outputNode } = createMockAudio();
  const broadcaster = new MoqBroadcaster({ Moq, Publish });
  broadcaster.attach(audioCtx, outputNode);

  await assert.rejects(broadcaster.start('https://example.test'), /broadcast setup failed/);
  assert.equal(broadcaster.isLive, false);
  assert.equal(broadcaster.connection, null);
  assert.deepEqual(state.closed, ['connection']);
  state.failBroadcast = false;
  await broadcaster.start('https://example.test');
  assert.equal(broadcaster.isLive, true);
  broadcaster.stop();
});
