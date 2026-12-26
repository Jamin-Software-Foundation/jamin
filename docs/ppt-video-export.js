function webmOptions(Recorder) {
  if (typeof Recorder.isTypeSupported !== 'function') {
    throw new Error('This browser cannot confirm WebM recording support.');
  }
  const mimeTypes = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
  ];
  const mimeType = mimeTypes.find(type => Recorder.isTypeSupported(type));
  if (!mimeType) throw new Error('This browser does not support WebM recording.');
  return { mimeType };
}

function videoFileName(deckName = '') {
  const baseName = String(deckName)
    .split(/[\\/]/)
    .pop()
    .replace(/\.[^.]+$/, '')
    .replace(/[^\p{L}\p{N}_-]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 100);
  return `${baseName || 'ppt-song'}.webm`;
}

export function createPptVideoRecorder({
  button,
  canvas,
  getAudio,
  createRecordingDestination,
  getDeckName = () => '',
  canRecord = () => true,
  goToFirstSlide,
  beforeStart = () => {},
  startSong,
  stopSong,
  onRecordingStateChange = () => {},
  logger = () => {},
} = {}) {
  let recorder = null;
  let videoStream = null;
  let audioCapture = null;
  let chunks = [];
  let shouldDownload = true;
  let isStopping = false;
  let isStarting = false;
  let recordingFileName = '';

  function resetButton() {
    button.disabled = !canRecord();
    button.textContent = 'Create Video';
    button.setAttribute('aria-pressed', 'false');
    button.classList.remove('active');
  }

  function releaseCapture() {
    for (const track of videoStream?.getTracks() ?? []) track.stop();
    for (const track of audioCapture?.stream?.getTracks() ?? []) track.stop();
    audioCapture?.disconnect();
    videoStream = null;
    audioCapture = null;
  }

  function downloadRecording() {
    if (!chunks.length) {
      logger('Video recording ended without any data.');
      return;
    }

    const blob = new Blob(chunks, { type: recorder?.mimeType || 'video/webm' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = recordingFileName;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    logger(`Created ${anchor.download}.`);
  }

  function finishRecording(stopPlayback = false) {
    if (!recorder || recorder.state === 'inactive' || isStopping) return;
    isStopping = true;
    if (stopPlayback) stopSong();
    recorder.stop();
  }

  function onPlaybackStopped() {
    finishRecording();
  }

  function onRecorderStopped() {
    if (shouldDownload) downloadRecording();
    recorder = null;
    chunks = [];
    isStopping = false;
    releaseCapture();
    onRecordingStateChange(false);
    resetButton();
  }

  async function startRecording() {
    if (isStarting || recorder) return;
    isStarting = true;
    button.disabled = true;

    try {
      if (!canRecord()) throw new Error('Load a presentation before creating a video.');
      if (!canvas?.captureStream) throw new Error('Canvas video capture is not supported by this browser.');
      if (typeof MediaRecorder === 'undefined') throw new Error('MediaRecorder is not supported by this browser.');
      if (typeof MediaStream === 'undefined') throw new Error('MediaStream is not supported by this browser.');

      beforeStart();
      const audio = getAudio();
      if (audio.state === 'suspended') await audio.resume();
      if (audio.state !== 'running') throw new Error('Audio could not be started for recording.');

      await goToFirstSlide();
      recordingFileName = videoFileName(getDeckName());
      videoStream = canvas.captureStream(30);
      audioCapture = createRecordingDestination();
      const tracks = [
        ...videoStream.getVideoTracks(),
        ...audioCapture.stream.getAudioTracks(),
      ];
      if (!videoStream.getVideoTracks().length) throw new Error('Canvas did not provide a video track.');
      if (!audioCapture.stream.getAudioTracks().length) throw new Error('Audio mixer did not provide an audio track.');

      const stream = new MediaStream(tracks);
      const options = webmOptions(MediaRecorder);
      recorder = new MediaRecorder(stream, options);
      chunks = [];
      shouldDownload = true;
      isStopping = false;
      recorder.addEventListener('dataavailable', event => {
        if (event.data?.size) chunks.push(event.data);
      });
      recorder.addEventListener('stop', onRecorderStopped, { once: true });
      recorder.addEventListener('error', event => {
        shouldDownload = false;
        logger(`Video recording failed: ${event.error?.message || 'MediaRecorder error.'}`);
        finishRecording(true);
      }, { once: true });
      recorder.start(1000);
      onRecordingStateChange(true);
      button.disabled = false;
      button.textContent = 'Stop & Save Video';
      button.setAttribute('aria-pressed', 'true');
      button.classList.add('active');

      logger('Recording PPT song to WebM.');
      if (startSong() === false) {
        shouldDownload = false;
        finishRecording();
      }
    } catch (err) {
      if (recorder && recorder.state !== 'inactive') {
        shouldDownload = false;
        finishRecording(true);
      } else {
        releaseCapture();
        recorder = null;
        resetButton();
      }
      logger(`Video creation failed: ${err.message}`);
    } finally {
      isStarting = false;
      if (recorder?.state === 'recording') button.disabled = false;
    }
  }

  button.addEventListener('click', () => {
    if (recorder) finishRecording(true);
    else return startRecording();
  });

  return { onPlaybackStopped, isRecording: () => Boolean(recorder) };
}
