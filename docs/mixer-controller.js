// docs/mixer-controller.js
import { createWamRack } from './wam-rack.js';

export function createMixerController({ getAudio, getRootDir, moqBroadcaster, bridgeRef, getBand }) {
  let mixer = null;
  let insertOut = null;
  let outputLimiter = null;
  const channelNames = Array.of('drums', 'bass', 'chords', 'voice1', 'voice2', 'master');
  const mixerState = Object.fromEntries(channelNames.map(n => Array.of(n, { volume: 1, muted: false })));
  const getChannelGain = (n) => (mixerState[n].muted ? 0 : mixerState[n].volume * (n === 'voice1' || n === 'voice2' ? 2.8 : 1));

  function ensureMixer() {
    if (mixer) return mixer;
    const audioCtx = getAudio();
    mixer = {};
    insertOut = {};
    for (const n of channelNames) {
      mixer[n] = audioCtx.createGain();
      mixer[n].gain.value = getChannelGain(n);
      insertOut[n] = audioCtx.createGain();
      mixer[n].connect(insertOut[n]);
    }
    const limiter = audioCtx.createDynamicsCompressor();
    limiter.threshold.value = -3; limiter.knee.value = 6; limiter.ratio.value = 12;
    limiter.attack.value = 0.003; limiter.release.value = 0.15;
    insertOut.master.connect(limiter); limiter.connect(audioCtx.destination);
    outputLimiter = limiter;
    moqBroadcaster.attach(audioCtx, limiter);
    for (const n of Array.of('drums', 'bass', 'chords', 'voice1', 'voice2')) insertOut[n].connect(mixer.master);
    return mixer;
  }

  const wamRack = createWamRack({
    getAudio,
    getRootDir,
    ensureMixer,
    getNodes: () => ({ mixer, insertOut }),
    channelNames
  });
  let wamPublishTimer = null;
  wamRack.onChange(() => {
    clearTimeout(wamPublishTimer);
    wamPublishTimer = setTimeout(() => getBand()?.publishState('wam'), 100);
  });

  const mixerUpdaters = {};
  for (const n of Object.keys(mixerState)) {
    const slider = document.getElementById(`volume-${n}`), mute = document.getElementById(`mute-${n}`);
    const update = () => {
      document.getElementById(`level-${n}`).textContent = `${Math.round(mixerState[n].volume * 100)}%`;
      mute.setAttribute('aria-pressed', String(mixerState[n].muted));
      if (mixer) mixer[n].gain.setValueAtTime(getChannelGain(n), getAudio().currentTime);
      const band = getBand();
      if (band?.active() && bridgeRef.strummer) {
        if (Array.of('drums', 'bass', 'chords').includes(n)) bridgeRef.strummer.trackMutes[n] = mixerState[n].muted;
        if (n === 'voice1' && bridgeRef.strummer.voice.mutes.guitar !== mixerState[n].muted) {
          bridgeRef.strummer.voice.setVoiceMute('guitar', mixerState[n].muted, false);
        }
      }
    };
    mixerUpdaters[n] = () => { slider.value = Math.round(mixerState[n].volume * 100); update(); };
    slider.addEventListener('input', () => { mixerState[n].volume = Number(slider.value) / 100; update(); getBand()?.publishState('mixer'); });
    mute.addEventListener('click', () => { mixerState[n].muted = !mixerState[n].muted; update(); getBand()?.publishState('mixer'); });
  }

  function createRecordingDestination() {
    const audioCtx = getAudio();
    ensureMixer();
    const destination = audioCtx.createMediaStreamDestination();
    outputLimiter.connect(destination);
    return {
      stream: destination.stream,
      disconnect: () => outputLimiter.disconnect(destination),
    };
  }

  return { getMixer: () => mixer, ensureMixer, createRecordingDestination, mixerState, mixerUpdaters, getWamRack: () => wamRack };
}
