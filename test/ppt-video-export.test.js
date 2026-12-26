import test from 'node:test';
import assert from 'node:assert/strict';
import { createPptVideoRecorder } from '../docs/ppt-video-export.js';

function createHarness(startSong = () => true) {
  const buttonHandlers = {};
  const logs = [];
  const downloaded = [];
  const state = { stoppedTracks: 0, disconnected: 0, beforeStart: 0, started: 0, stopped: 0, captureStates: [] };
  const button = {
    disabled: false,
    textContent: 'Create Video',
    attributes: {},
    classes: new Set(),
    addEventListener: (name, handler) => { buttonHandlers[name] = handler; },
    setAttribute(name, value) { this.attributes[name] = value; },
    classList: {
      add(name) { button.classes.add(name); },
      remove(name) { button.classes.delete(name); },
    },
  };
  const makeTrack = () => ({ stop: () => { state.stoppedTracks++; } });
  const videoTrack = makeTrack();
  const videoStream = {
    getVideoTracks: () => [videoTrack],
    getTracks: () => [videoTrack],
  };
  const audioTrack = makeTrack();
  const audioCapture = {
    stream: {
      getAudioTracks: () => [audioTrack],
      getTracks: () => [audioTrack],
    },
    disconnect: () => { state.disconnected++; },
  };

  class FakeMediaStream {
    constructor(tracks) { this.tracks = tracks; }
  }

  class FakeMediaRecorder {
    static isTypeSupported = type => type === 'video/webm;codecs=vp8,opus';
    constructor(stream, options) {
      this.stream = stream;
      this.mimeType = options.mimeType;
      this.state = 'inactive';
      this.handlers = {};
      state.recorder = this;
    }
    addEventListener(name, handler) { this.handlers[name] = handler; }
    start(timeslice) {
      this.timeslice = timeslice;
      this.state = 'recording';
    }
    stop() {
      this.state = 'inactive';
      this.handlers.dataavailable({ data: new Blob(['recorded video']) });
      this.handlers.stop();
    }
  }

  const previous = {
    MediaRecorder: globalThis.MediaRecorder,
    MediaStream: globalThis.MediaStream,
    document: globalThis.document,
    createObjectURL: URL.createObjectURL,
    revokeObjectURL: URL.revokeObjectURL,
  };
  globalThis.MediaRecorder = FakeMediaRecorder;
  globalThis.MediaStream = FakeMediaStream;
  globalThis.document = {
    body: { append: () => {} },
    createElement: () => ({
      click() { downloaded.push({ name: this.download, href: this.href }); },
      remove() {},
    }),
  };
  URL.createObjectURL = () => 'blob:video';
  URL.revokeObjectURL = () => {};

  const recorder = createPptVideoRecorder({
    button,
    canvas: { captureStream: fps => {
      assert.equal(fps, 30);
      return videoStream;
    } },
    getAudio: () => ({
      state: 'suspended',
      async resume() { this.state = 'running'; },
    }),
    createRecordingDestination: () => audioCapture,
    getDeckName: () => 'worship-song.pptx',
    canRecord: () => true,
    goToFirstSlide: async () => {},
    beforeStart: () => { state.beforeStart++; },
    startSong: () => { state.started++; return startSong(); },
    stopSong: () => { state.stopped++; },
    onRecordingStateChange: active => state.captureStates.push(active),
    logger: message => logs.push(message),
  });

  const restore = () => {
    for (const [key, value] of Object.entries({
      MediaRecorder: previous.MediaRecorder,
      MediaStream: previous.MediaStream,
      document: previous.document,
    })) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
    if (previous.createObjectURL === undefined) delete URL.createObjectURL;
    else URL.createObjectURL = previous.createObjectURL;
    if (previous.revokeObjectURL === undefined) delete URL.revokeObjectURL;
    else URL.revokeObjectURL = previous.revokeObjectURL;
  };
  return { button, buttonHandlers, recorder, logs, downloaded, state, restore };
}

test('records song playback with the composed audio stream and downloads WebM when playback ends', async t => {
  const h = createHarness();
  t.after(h.restore);

  await h.buttonHandlers.click();

  assert.equal(h.recorder.isRecording(), true);
  assert.equal(h.state.beforeStart, 1);
  assert.equal(h.state.started, 1);
  assert.equal(h.state.recorder.mimeType, 'video/webm;codecs=vp8,opus');
  assert.equal(h.state.recorder.timeslice, 1000);
  assert.deepEqual(h.state.captureStates, [true]);
  assert.equal(h.button.textContent, 'Stop & Save Video');

  h.recorder.onPlaybackStopped();

  assert.equal(h.recorder.isRecording(), false);
  assert.equal(h.downloaded[0].name, 'worship-song.webm');
  assert.equal(h.state.stopped, 0);
  assert.equal(h.state.disconnected, 1);
  assert.equal(h.state.stoppedTracks, 2);
  assert.deepEqual(h.state.captureStates, [true, false]);
  assert.equal(h.button.textContent, 'Create Video');
  assert.ok(h.logs.includes('Created worship-song.webm.'));
});

test('discards an empty recording if ChordPro playback cannot start', async t => {
  const h = createHarness(() => false);
  t.after(h.restore);

  await h.buttonHandlers.click();

  assert.equal(h.recorder.isRecording(), false);
  assert.equal(h.downloaded.length, 0);
  assert.equal(h.state.disconnected, 1);
  assert.equal(h.state.stoppedTracks, 2);
  assert.equal(h.button.textContent, 'Create Video');
});

test('manual stop ends playback and saves the partial WebM', async t => {
  const h = createHarness();
  t.after(h.restore);

  await h.buttonHandlers.click();
  h.buttonHandlers.click();

  assert.equal(h.state.stopped, 1);
  assert.equal(h.downloaded[0].name, 'worship-song.webm');
  assert.equal(h.recorder.isRecording(), false);
});
