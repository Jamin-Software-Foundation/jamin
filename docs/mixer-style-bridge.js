// mixer-style-bridge.js
import { readAsset } from './imported-assets.js';
import { parseAndLoadKst } from './kshp-loader.js';
import { settings } from './settings.js';
import { createWamRack } from './wam-rack.js';

export const noteNames = Array.of('C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B');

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

export function createStyleAndTransportController({
  getAudio, getRootDir, styleGroups, styleView, arranger, kstMidiEngine,
  stylePreview, syncStylePptx, getRigBridge, getBand, voices, strummer,
  keyInput, tempoInput, logger
}) {
  let selectedStyleInfo = null, styleLoadToken = 0, styleLoaded = false, savedStyleData = null;

  function renderStyles() {
    const groups = [...styleGroups].sort((a, b) => a.at(0).localeCompare(b.at(0))).map(([name, entries]) => ({
      name, items: entries.map(entry => ({ label: entry.name, selected: selectedStyleInfo?.handle === entry, onClick: () => selectStyle(entry, name) }))
    }));
    window.renderTwoLevel(document.getElementById('kst-items'), styleView, groups, 'No KST styles found.');
  }

  async function selectStyle(entry, genre) {
    stylePreview.stop();
    const token = ++styleLoadToken;
    styleLoaded = false; savedStyleData = null;
    if (arranger.getState().isPlaying) arranger.stopImmediate();
    arranger.setStyleData(settings.tempo, { drums: {}, bass: {}, chords: {} });

    const playBtn = document.getElementById('btn-play');
    playBtn.disabled = true; playBtn.style.background = '';
    selectedStyleInfo = { handle: entry, path: genre, name: entry.name };
    document.getElementById('style-name').textContent = entry.name.replace(/\.kst$/i, '');
    document.getElementById('style-category').textContent = genre;
    renderStyles();

    try {
      const statusEl = document.getElementById('engine-status'), styleLabel = entry.name.replace(/\.kst$/i, '');
      statusEl.textContent = `Loading ${styleLabel}...`;
      const loaded = await parseAndLoadKst(await readAsset(entry), getRootDir(), getAudio(), logger, (done, total) => {
        if (token === styleLoadToken) statusEl.textContent = `Loading ${styleLabel}: ${done}/${total} (${total ? Math.round((done / total) * 100) : 100}%)`;
      });
      if (token !== styleLoadToken) return;

      const midiInfo = await kstMidiEngine.loadKstMidi(loaded.rawBuffer, loaded.loopAudioBuffers, getRootDir());
      if (token !== styleLoadToken) return;
      if (midiInfo.hasMidi) logger(`Loaded ${midiInfo.mode === 'MIDI_ONLY' ? 'MIDI-only' : 'Hybrid Audio+MIDI'} style (${midiInfo.sections.length} sections).`);

      savedStyleData = loaded;
      arranger.setStyleData(loaded.tempo, loaded.loopAudioBuffers);
      await syncStylePptx(entry, () => token === styleLoadToken);
      styleLoaded = true;
      getRigBridge()?.syncTempo(Math.ceil(loaded.tempo * Math.pow(2, Number(tempoInput.value) / 12)));
      playBtn.disabled = false; playBtn.style.background = '#ff3d00';
      getBand()?.publishState('transport');
    } catch (err) { if (token === styleLoadToken) logger(`Error loading style: ${err.message}`); throw err; }
  }

  function syncKeyToVoices() {
    const idx = noteNames.indexOf(keyInput.value); if (idx < 0) return;
    strummer.voice.stopPadChord(); strummer.voice.muteAllStrings();
    voices.setTransposeBoth?.(idx > 6 ? idx - 12 : idx);
  }

  const lblTempo = document.getElementById('lbl-tempo');
  lblTempo.style.cursor = 'pointer'; lblTempo.title = 'Click to reset tempo shift to 0';
  const renderTempoLabel = () => { const s = Number(tempoInput.value); lblTempo.textContent = `Tempo Shift Step: ${s > 0 ? `+${s}` : s}`; };

  tempoInput.addEventListener('input', e => {
    renderTempoLabel();
    const s = arranger.getState(), bpm = Math.ceil(s.tempo * Math.pow(2, Number(e.target.value) / 12));
    document.getElementById('style-tempo').textContent = `${bpm} BPM`;
    strummer.clock.bpm = bpm; kstMidiEngine.setBpm(bpm); getRigBridge()?.syncTempo(bpm);
    s.isPlaying ? arranger.restart() : getBand()?.publishState('transport');
  });
  lblTempo.addEventListener('click', () => { if (Number(tempoInput.value) !== 0) { tempoInput.value = '0'; tempoInput.dispatchEvent(new Event('input', { bubbles: true })); } });
  keyInput.addEventListener('change', () => { syncKeyToVoices(); arranger.getState().isPlaying ? arranger.restart() : getBand()?.publishState('transport'); });

  const canControlTransport = () => !getBand()?.active() || getBand().isLeader();
  document.querySelectorAll('.intro-choice').forEach(b => b.addEventListener('click', () => {
    arranger.setIntroEnding(Number(b.dataset.intro));
    document.querySelectorAll('.intro-choice').forEach(c => c.setAttribute('aria-pressed', String(c === b)));
    getBand()?.publishState('transport');
  }));
  document.getElementById('btn-play').addEventListener('click', () => canControlTransport() ? arranger.toggleStartEnd() : logger('Only the band leader controls style playback.'));
  document.getElementById('btn-stop').addEventListener('click', () => canControlTransport() ? arranger.stopImmediate() : logger('Only the band leader controls style playback.'));
  document.getElementById('btn-solo').addEventListener('click', () => document.getElementById('btn-solo').classList.toggle('active', arranger.toggleSolo()));

  return {
    renderStyles, selectStyle, syncKeyToVoices, renderTempoLabel, canControlTransport,
    getSelectedStyle: () => selectedStyleInfo,
    isStyleLoaded: () => styleLoaded,
    getSavedStyle: () => styleLoaded ? savedStyleData : null,
    clearSelectedStyle: () => {
      ++styleLoadToken;
      if (arranger.getState().isPlaying) arranger.stopImmediate();
      selectedStyleInfo = null; styleLoaded = false; savedStyleData = null;
      arranger.setStyleData(settings.tempo, { drums: {}, bass: {}, chords: {} });
      document.getElementById('style-name').textContent = 'SELECT A STYLE';
      document.getElementById('style-category').textContent = 'No category';
      document.getElementById('btn-play').disabled = true;
    }
  };
}
