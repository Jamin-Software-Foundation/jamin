// test/moq-broadcaster.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { MoqBroadcaster } from '../moq-broadcaster.js';

function createMockMoqDeps() {
  const state = {
    connectedUrl: null,
    broadcasts: [],
    announced: [],
    writtenMeta: [],
    closed: [],
    captureProps: null,
    encoderArgs: null,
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

  const Moq = {
    Path: { from: p => p },
    Connection: class {
      constructor({ url }) {
        state.connectedUrl = url.toString();
        this.origin = { peek: () => mockOrigin };
      }
      close() { state.closed.push('connection'); }
    },
  };

  const Publish = {
    Broadcast: class {
      constructor({ name, enabled }) {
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

function createMockAudio() {
  const connected = [];
  const fakeTrack = { kind: 'audio' };
  const destNode = { stream: { getAudioTracks: () => [fakeTrack] } };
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

