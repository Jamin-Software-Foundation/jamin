import { createPptPresenter } from './ppt-presenter.js';
import { MoqBroadcaster } from './moq-broadcaster.js';
import { createVoices } from './voices.js';
import { importAssets, mergeImportedAssets, readAsset, readAssetForTransfer, saveImportedAsset, deleteImportedAsset } from './imported-assets.js';
import { createStrumSeqBrowser } from './strumseq-browser.js';
import { scanStyleFolderDeep, parseAndLoadKst } from './kshp-loader.js';
import { createStyleEditor, createStylePreview } from './style-editor.js';
import { initMidiAndKeyboard } from './midi-keyboard.js';
import { createControllerVoiceRouting } from './dual-guitar-voice.js';
import { createArrangerPlayer } from './arranger-player.js';
import { createCrkdBridge } from './crkd-bridge.js';
import { initNeoUke } from './neouke-ble.js';
import { initRigBridge } from './rig-bridge.js';
import { initBandSession, missingAssetPaths } from './band-session.js';
import { getBandMixerState, applyBandMixerState } from './band-mixer.js';
import { findBandAsset, listBandAssetFiles, styleBandAssetPaths, missingBandAssetPaths, missingStyleAssetPaths } from './band-assets.js';
import { createAssetManager } from './asset-manager.js';

let audioCtx = null, mixer = null, rootDirJson = null, selectedStyleInfo = null, rigBridge = null;
let band = null;
let styleGroups = new Map();
const styleView = { open: null }, noteNames = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const mixerState = Object.fromEntries(['drums', 'bass', 'chords', 'voice1', 'voice2', 'master'].map(n => [n, { volume: 1, muted: false }]));
const getAudio = () => (audioCtx ||= new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' }));
const getChannelGain = (n) => (mixerState[n].muted ? 0 : mixerState[n].volume * (n === 'voice1' || n === 'voice2' ? 2.8 : 1));

const moqBroadcaster = new MoqBroadcaster();

function ensureMixer() {
  if (mixer) return mixer; getAudio(); mixer = {};
  for (const n of Object.keys(mixerState)) { mixer[n] = audioCtx.createGain(); mixer[n].gain.value = getChannelGain(n); }
  const limiter = audioCtx.createDynamicsCompressor();
  limiter.threshold.value = -3; limiter.knee.value = 6; limiter.ratio.value = 12;
  limiter.attack.value = 0.003; limiter.release.value = 0.15;
  mixer.master.connect(limiter); limiter.connect(audioCtx.destination);
  moqBroadcaster.attach(audioCtx, limiter);
  for (const n of ['drums', 'bass', 'chords', 'voice1', 'voice2']) mixer[n].connect(mixer.master);
  return mixer;
}

const mixerUpdaters = {};
for (const n of Object.keys(mixerState)) {
  const slider = document.getElementById(`volume-${n}`), mute = document.getElementById(`mute-${n}`);
  const update = () => {
    document.getElementById(`level-${n}`).textContent = `${Math.round(mixerState[n].volume * 100)}%`;
    mute.setAttribute('aria-pressed', String(mixerState[n].muted));
    if (mixer) mixer[n].gain.setValueAtTime(getChannelGain(n), audioCtx.currentTime);
    if (band?.active() && bridgeRef.strummer) {
      if (['drums', 'bass', 'chords'].includes(n)) bridgeRef.strummer.trackMutes[n] = mixerState[n].muted;
      if (n === 'voice1' && bridgeRef.strummer.voice.mutes.guitar !== mixerState[n].muted) {
        bridgeRef.strummer.voice.setVoiceMute('guitar', mixerState[n].muted, false);
      }
    }
  };
  mixerUpdaters[n] = () => { slider.value = Math.round(mixerState[n].volume * 100); update(); };
  slider.addEventListener('input', () => { mixerState[n].volume = Number(slider.value) / 100; update(); band?.publishState('mixer'); });
  mute.addEventListener('click', () => { mixerState[n].muted = !mixerState[n].muted; update(); band?.publishState('mixer'); });
}

function logger(msg) {
  const win = document.getElementById('log-window'), line = document.createElement('div');
  line.textContent = `[${new Date().toLocaleTimeString()}] ${msg}`;
  win.appendChild(line); win.scrollTop = win.scrollHeight;
  document.getElementById('engine-status').textContent = msg;
}

const voices = createVoices(getAudio, ensureMixer, logger, (s) => rigBridge?.attachVoice1Synth(s), () => band?.publishState('voices'));
const tempoInput = document.getElementById('ctrl-tempo'), keyInput = document.getElementById('ctrl-key');
const bridgeRef = { strummer: null };

const pptPresenter = createPptPresenter({
  logger,
  onFileLoaded: async (buffer, fileName) => {
    if (!selectedStyleInfo?.handle?.path) {
      pptPresenter.setCanDelete(false);
      logger(`Loaded ${fileName} (not saved: no active style selected).`);
      return;
    }

    const targetPath = selectedStyleInfo.handle.path
      .replace(/^assets\//, '')
      .replace(/\.kst$/i, '.pptx');

    const alreadyExists = Boolean(findMatchingPptxEntry(rootDirJson, selectedStyleInfo.handle));
    const promptMsg = alreadyExists
      ? `"${selectedStyleInfo.name}" already has a saved presentation.\n\nOverwrite "${targetPath}" with "${fileName}"?`
      : `Save "${fileName}" as "${targetPath}" so it loads automatically with this style?`;

    if (!window.confirm(promptMsg)) {
      logger(`Loaded ${fileName} for this session only (not saved to ${targetPath}).`);
      return;
    }

    await saveImportedAsset(targetPath, buffer);
    if (rootDirJson) {
      await mergeImportedAssets(rootDirJson);
    }
    pptPresenter.setCanDelete(true);
    logger(`Saved ${fileName} as ${targetPath}`);
  },
  onDeleteRequested: async () => {
    if (!selectedStyleInfo?.handle?.path) return;
    const matchingPptx = findMatchingPptxEntry(rootDirJson, selectedStyleInfo.handle);
    if (!matchingPptx?.imported) {
      logger('Only user-saved presentations in IndexedDB can be deleted.');
      return;
    }

    if (!window.confirm(`Delete saved presentation "${matchingPptx.path}" from browser storage?`)) return;

    await deleteImportedAsset(matchingPptx.path);

    // Reload clean manifest tree so deleted node is removed (or static fallback is restored)
    const freshManifest = await (await fetch('./manifest.json')).json();
    rootDirJson = await mergeImportedAssets(freshManifest);

    const fallbackPptx = findMatchingPptxEntry(rootDirJson, selectedStyleInfo.handle);
    if (fallbackPptx) {
      await pptPresenter.loadArrayBuffer(await readAsset(fallbackPptx), fallbackPptx.name);
      pptPresenter.setCanDelete(Boolean(fallbackPptx.imported));
      logger(`Deleted saved override; restored built-in ${fallbackPptx.name}.`);
    } else {
      pptPresenter.clear();
      logger(`Deleted ${matchingPptx.path}.`);
    }
  }
});
window.addEventListener('jamin-ppt-shown', () => pptPresenter.refreshView());

const assetManager = createAssetManager({
  getRootDir: () => rootDirJson,
  logger,
  onAssetsChanged: async () => {
    if (rootDirJson) await initializeAssets();
  },
});
window.addEventListener('jamin-storage-shown', () => assetManager.refresh());

const styleEditor = createStyleEditor({
  getRootDir: () => rootDirJson,
  getSelectedStyle: () => selectedStyleInfo,
  onPreview: (session, selections) => stylePreview.start(session, selections),
  onStopPreview: () => stylePreview.stop(),
  logger,
  onSave: async ({ path, bytes }) => {
    await initializeAssets();
    const slash = path.lastIndexOf('/');
    const folder = path.slice(0, slash).split('/').slice(1).join('/') || 'Root';
    const entry = findBandAsset(rootDirJson, path);
    const genre = [...styleGroups].find(([, list]) => list.includes(entry))?.[0] ?? folder;
    await selectStyle(entry, genre);
    styleEditor.refresh();
  }
});
window.addEventListener('jamin-style-edit-shown', () => { stylePreview.stop(); styleEditor.refresh(); });


const arranger = createArrangerPlayer({
  getAudio, ensureMixer, logger,
  onTransport: () => {
    if (!stylePreview.isActive()) band?.publishState('transport');
    pptPresenter.onTransportStartOrStop();
  },
  onVariation: () => {
    if (!stylePreview.isActive() && band?.isLeader()) band.publishState('transport');
  },
  strummer: {
    set externalClockLocked(v) { if (bridgeRef.strummer) bridgeRef.strummer.externalClockLocked = v; },
    clock: { get isRunning() { return Boolean(bridgeRef.strummer?.clock.isRunning); }, get barStartTimeSec() { return bridgeRef.strummer?.clock.barStartTimeSec ?? null; }, set bpm(v) { if (bridgeRef.strummer) bridgeRef.strummer.clock.bpm = v; } },
    setVariationIndex: v => bridgeRef.strummer?.setVariationIndex(v), syncBarStart: t => bridgeRef.strummer?.syncBarStart(t), stop: () => bridgeRef.strummer?.stop()
  }
});

let savedStyleData = null;
const stylePreview = createStylePreview({
  getRootDir: () => rootDirJson,
  getSelectedStyle: () => selectedStyleInfo,
  getSavedStyle: () => styleLoaded ? savedStyleData : null,
  isBandActive: () => Boolean(band?.active()),
  getAudio,
  load: (buffer, root, audio) => parseAndLoadKst(buffer, root, audio, () => {}, () => {}, { updateDisplay: false }),
  player: arranger,
  logger
});
window.addEventListener('jamin-browser-shown', () => {
  if (window.currentBrowserView !== 'styleEdit') stylePreview.stop();
});

moqBroadcaster.observeMetadata(arranger);

const guitar = createCrkdBridge({
  getAudio, voices, arranger, mixerState, mixerUpdaters,
  getRegs: () => rigBridge?.regs,
  logger,
  onGamepad: buttons => band?.sendGuitar(buttons),
  onConnectionChange: connected => voiceRouting.setGuitarConnected(connected),
  onMixerChange: () => band?.publishState('mixer'),
  canControlTransport: () => !band?.active() || band.isLeader(),
  onNoFretStrum: direction => {
    if (!pptPresenter.isActive()) return false;
    if (direction === 'down') pptPresenter.nextSlide();
    else if (direction === 'up') pptPresenter.prevSlide();
    return true;
  }
});

const { strummer, isGuitarEnabled } = guitar;
const voiceRouting = createControllerVoiceRouting(strummer.voice, () => midi.clearActiveNotes(true));
bridgeRef.strummer = strummer;
const strumSeqBrowser = createStrumSeqBrowser('strumseq-browser', 'strumseq-status', xml => strummer.loadStrumSeqXML(xml, Boolean(selectedStyleInfo)), logger);

async function initializeAssets() {
  stylePreview.stop();
  const json = await (await fetch('./manifest.json')).json();
  await mergeImportedAssets(json);
  if (arranger.getState().isPlaying) arranger.stopImmediate();
  rootDirJson = json; voices.cancelScan(); styleGroups.clear(); styleView.open = null;

  if (json.list['USER_STYLE']) await scanStyleFolderDeep(json.list['USER_STYLE'], styleGroups);
  renderStyles(); await voices.scan(json.list['VOICES']); await strumSeqBrowser.scan(json); rigBridge.scanManifestIRs(json);
  document.getElementById('btn-link-dir').textContent = 'ON'; document.getElementById('btn-link-dir').classList.add('active');
  document.getElementById('btn-scan-sf2').disabled = false; logger('Assets ready.');
}

function renderStyles() {
  const groups = [...styleGroups].sort((a, b) => a.at(0).localeCompare(b.at(0))).map(([name, entries]) => ({
    name, items: entries.map(entry => ({ label: entry.name, selected: selectedStyleInfo?.handle === entry, onClick: () => selectStyle(entry, name) }))
  }));
  window.renderTwoLevel(document.getElementById('kst-items'), styleView, groups, 'No KST styles found.');
}

let styleLoadToken = 0, styleLoaded = false;

function findMatchingPptxEntry(rootJson, kstEntry) {
  if (!rootJson || !kstEntry?.path) return null;
  const parts = kstEntry.path.replace(/^assets\//, '').split('/');
  const pptxName = parts.pop().replace(/\.kst$/i, '.pptx');

  let folder = rootJson;
  for (const dir of parts) {
    folder = folder?.list?.[dir];
    if (!folder) return null;
  }

  return folder.children?.find(
    c => c.type === 'file' && c.name.toLowerCase() === pptxName.toLowerCase()
  ) || null;
}

async function selectStyle(entry, genre) {
  stylePreview.stop();
  const token = ++styleLoadToken;
  styleLoaded = false;
  savedStyleData = null;
  if (arranger.getState().isPlaying) arranger.stopImmediate();
  arranger.setStyleData(120, { drums: {}, bass: {}, chords: {} });

  const playBtn = document.getElementById('btn-play');
  playBtn.disabled = true;
  playBtn.style.background = '';

  selectedStyleInfo = { handle: entry, path: genre, name: entry.name };
  document.getElementById('style-name').textContent = entry.name.replace(/\.kst$/i, '');
  document.getElementById('style-category').textContent = genre;
  renderStyles();

  try {
    const statusEl = document.getElementById('engine-status');
    const styleLabel = entry.name.replace(/\.kst$/i, '');
    statusEl.textContent = `Loading ${styleLabel}...`;

    const loaded = await parseAndLoadKst(
      await readAsset(entry),
      rootDirJson,
      getAudio(),
      logger,
      (done, total) => {
        if (token !== styleLoadToken) return;
        const pct = total ? Math.round((done / total) * 100) : 100;
        statusEl.textContent = `Loading ${styleLabel}: ${done}/${total} (${pct}%)`;
      }
    );
    if (token !== styleLoadToken) return;
    savedStyleData = loaded;
    arranger.setStyleData(loaded.tempo, loaded.loopAudioBuffers);

    const matchingPptx = findMatchingPptxEntry(rootDirJson, entry);
    if (matchingPptx) {
      const pptxBuffer = await readAsset(matchingPptx);
      if (token === styleLoadToken) {
        window.showBrowser('ppt');
        await pptPresenter.loadArrayBuffer(pptxBuffer, matchingPptx.name);
        pptPresenter.setCanDelete(Boolean(matchingPptx.imported));
      }
    } else if (token === styleLoadToken) {
      pptPresenter.clear();
    }
	
    styleLoaded = true;
    const effectiveBpm = Math.ceil(loaded.tempo * Math.pow(2, Number(tempoInput.value) / 12));
    rigBridge?.syncTempo(effectiveBpm);

    playBtn.disabled = false;
    playBtn.style.background = '#ff3d00';
    band?.publishState('transport');
  } catch (err) {
    if (token === styleLoadToken) logger(`Error loading style: ${err.message}`);
    throw err;
  }

}


function syncKeyToVoices() {
  const idx = noteNames.indexOf(keyInput.value); if (idx < 0) return;
  strummer.voice.stopPadChord(); strummer.voice.muteAllStrings();
  voices.setTransposeBoth?.(idx > 6 ? idx - 12 : idx);
}

document.getElementById('btn-link-dir').addEventListener('click', initializeAssets);
document.getElementById('btn-scan-sf2').addEventListener('click', () => rootDirJson && voices.scan(rootDirJson.list['VOICES']));
document.getElementById('btn-import').addEventListener('click', () => document.getElementById('import-input').click());

document.getElementById('import-input').addEventListener('change', async e => {
  const file = e.target.files?.[0];
  if (!file) return;

  const importBtn = document.getElementById('btn-import');
  const statusEl = document.getElementById('engine-status');
  importBtn.disabled = true;
  statusEl.textContent = `Validating ${file.name}...`;

  try {
    const count = await importAssets(file, getAudio(), msg => {
      statusEl.textContent = msg;
    });
    logger(`Imported ${count} files from ${file.name}.`);
    if (rootDirJson) await initializeAssets();
  } catch (err) {
    logger(`Import failed: ${err.message}`);
  } finally {
    importBtn.disabled = false;
    e.target.value = ''; // Allows re-importing the same file if needed
  }
});

document.querySelectorAll('.intro-choice').forEach(b => b.addEventListener('click', () => { arranger.setIntroEnding(Number(b.dataset.intro)); document.querySelectorAll('.intro-choice').forEach(c => c.setAttribute('aria-pressed', String(c === b))); band?.publishState('transport'); }));
const canControlTransport = () => !band?.active() || band.isLeader();
document.getElementById('btn-play').addEventListener('click', () => { if (canControlTransport()) arranger.toggleStartEnd(); else logger('Only the band leader controls style playback.'); });
document.getElementById('btn-stop').addEventListener('click', () => { if (canControlTransport()) arranger.stopImmediate(); else logger('Only the band leader controls style playback.'); });
document.getElementById('btn-solo').addEventListener('click', () => document.getElementById('btn-solo').classList.toggle('active', arranger.toggleSolo()));
const lblTempo = document.getElementById('lbl-tempo');
lblTempo.style.cursor = 'pointer';
lblTempo.title = 'Click to reset tempo shift to 0';

function renderTempoLabel() {
  const step = Number(tempoInput.value);
  lblTempo.textContent = `Tempo Shift Step: ${step > 0 ? `+${step}` : step}`;
}

tempoInput.addEventListener('input', e => {
  renderTempoLabel();
  const s = arranger.getState();
  const bpm = Math.ceil(s.tempo * Math.pow(2, Number(e.target.value) / 12));
  document.getElementById('style-tempo').textContent = `${bpm} BPM`;
  strummer.clock.bpm = bpm;
  rigBridge?.syncTempo(bpm);
  if (s.isPlaying) arranger.restart();
  else band?.publishState('transport');
});

lblTempo.addEventListener('click', () => {
  if (Number(tempoInput.value) === 0) return;
  tempoInput.value = '0';
  tempoInput.dispatchEvent(new Event('input', { bubbles: true }));
});
keyInput.addEventListener('change', () => { syncKeyToVoices(); if (arranger.getState().isPlaying) arranger.restart(); else band?.publishState('transport'); });

window.setVariation = arranger.setVariation; window.setVariationLetter = arranger.setVarLetter; window.toggleAltVariation = arranger.toggleAlt;
window.playFillX = () => arranger.playFill(Math.max(0, arranger.getState().currentVariation)); window.playBreakX = arranger.playBreak;
const midi = initMidiAndKeyboard({ getAudio, voices, mixer: () => mixer, mixerState, logger, canPlay: () => band?.canPlayMidi() ?? true, getVoiceIndex: () => voiceRouting.getVoiceIndex(),
onConnectionChange: connected => voiceRouting.setMidiConnected(connected),
onMidi: (status, data1, data2, ...rest) => {
  moqBroadcaster.recordMidiNote(status, data1, data2);
  band?.sendMidi(status, data1, data2, ...rest);
},
onMixerChange: () => band?.publishState('mixer'), callbacks: { isGuitarEnabled: () => isGuitarEnabled() || band?.hasGuitar(), onTogglePlay: () => { if (canControlTransport()) arranger.toggleStartEnd(); }, onChordDetected: arranger.changeChord, onProgramChange: n => arranger.getState().isPlaying && n < 8 && arranger.setVariation(n) } });

rigBridge = initRigBridge({
  getAudio, ensureMixer, getRootDir: () => rootDirJson, initializeAssets, voices, mixerState, mixerUpdaters,
  arranger, strummer, isGuitarEnabled, strumSeqBrowser, styleGroups,
  getSelectedStyle: () => selectedStyleInfo, selectStyle, keyInput, tempoInput, noteNames, syncKeyToVoices, logger, canRecall: () => !band?.active(),
  getBandGuitar: () => band?.active() ? band.hasGuitar() : null,
  onRigChange: () => band?.publishState('rig')
});
let syncedPlayback = null;
let bandAssetsPromise = null;
async function ensureBandAssets() {
  if (bandAssetsPromise) return bandAssetsPromise;
  if (rootDirJson) return;
  bandAssetsPromise = initializeAssets();
  try { await bandAssetsPromise; } finally { bandAssetsPromise = null; }
}
band = initBandSession({
  getAudio, ensureMixer, broadcaster: moqBroadcaster, guitar: { ...guitar, getAudio }, midi, registrations: rigBridge.regs, syncRig: rigBridge.syncMode, logger,
  onLeaderLeave: () => { if (arranger.getState().isPlaying) arranger.stopImmediate(); },
  setBandMode: active => {
    if (active) stylePreview.stop();
    syncedPlayback = null;
    midi.clearActiveNotes();
    strummer.stop();
    voiceRouting.setBandMode(active);
  },
  listBandAssets: async path => {
    await ensureBandAssets();
    return listBandAssetFiles(rootDirJson, path).map(entry => ({
      path: entry.path.replace(/^assets\//, ''), read: () => readAssetForTransfer(entry)
    }));
  },
  getBandAssetPaths: async kind => {
    if (kind === 'transport' && selectedStyleInfo?.handle) {
      await ensureBandAssets();
      return styleBandAssetPaths(rootDirJson, selectedStyleInfo.handle);
    }
    if (kind === 'rig') {
      const path = rigBridge.getRigState().cabinet?.irPath;
      if (!path) return [];
      await ensureBandAssets();
      const entry = findBandAsset(rootDirJson, path);
      if (!entry || entry.type !== 'file') throw new Error(`IR not found: ${path}`);
      return [entry.path.replace(/^assets\//, '')];
    }
    return [];
  },
  findMissingAssets: async paths => {
    await ensureBandAssets();
    return missingBandAssetPaths(rootDirJson, paths);
  },
  storeBandAsset: saveImportedAsset,
  onAssetsReceived: initializeAssets,
  getLeaderState: kind => {
    if (kind === 'voices') return voices.getState();
    if (kind === 'mixer') return getBandMixerState(mixerState);
    if (kind === 'rig') return rigBridge.getRigState();
    const state = arranger.getState();
    return {
      style: selectedStyleInfo ? { path: selectedStyleInfo.path, name: selectedStyleInfo.name, assetPath: selectedStyleInfo.handle.path.replace(/^assets\//, '') } : null,
      key: keyInput.value, tempoShift: Number(tempoInput.value),
      introEnding: state.introEnding, playing: state.isPlaying,
      position: arranger.getPlaybackPosition(), playbackId: arranger.getPlaybackId()
    };
  },
  applyLeaderState: async (kind, state, receivedAt, isCurrent) => {
    if (!state || typeof state !== 'object') throw new Error('Invalid leader state.');
    if (kind === 'mixer') {
      applyBandMixerState(state, mixerState, mixerUpdaters);
      return;
    }
    if (kind === 'rig') {
      if (!Array.isArray(state.chain) || state.chain.length !== 5 ||
        state.chain.some(pedal => !pedal || typeof pedal.id !== 'string' ||
          !Number.isFinite(pedal.v1) || pedal.v1 < 0 || pedal.v1 > 127 ||
          !Number.isFinite(pedal.v2) || pedal.v2 < 0 || pedal.v2 > 127 ||
          typeof pedal.active !== 'boolean') ||
        (state.cabinet !== null && (!state.cabinet || typeof state.cabinet !== 'object' ||
          (state.cabinet.irPath !== null && typeof state.cabinet.irPath !== 'string') ||
          !Number.isFinite(state.cabinet.level) || state.cabinet.level < 0 || state.cabinet.level > 2 ||
          !Number.isFinite(state.cabinet.room) || state.cabinet.room < 0 || state.cabinet.room > 1 ||
          typeof state.cabinet.enabled !== 'boolean'))) throw new Error('Invalid guitar rig settings.');
      await rigBridge.setRigState(state);
      return;
    }
    if (kind === 'voices') {
      if (!Array.isArray(state.voices) || state.voices.length !== 2) throw new Error('Invalid voice settings.');
      if (state.voices.some(voice => voice.soundFont)) await ensureBandAssets();
      if (!isCurrent()) return;
      const missing = await voices.setState(state);
      if (missing.length) throw Object.assign(new Error(`Missing ${missing.join(', ')}`), { missing: missingAssetPaths(missing) });
      return;
    }
    if (typeof state.playing !== 'boolean' || !Number.isSafeInteger(state.playbackId) || state.playbackId < 0 ||
      !Number.isFinite(state.position) || state.position < 0 ||
      !noteNames.includes(state.key) || !Number.isFinite(state.tempoShift) || state.tempoShift < -6 || state.tempoShift > 6 ||
      !Number.isInteger(state.introEnding) || state.introEnding < 0 || state.introEnding > 2) throw new Error('Invalid style playback state.');
    const keyChanged = keyInput.value !== state.key;
    const tempoChanged = Number(tempoInput.value) !== state.tempoShift;
    keyInput.value = state.key;
    tempoInput.value = state.tempoShift;
    renderTempoLabel();

    if (keyChanged) syncKeyToVoices();
    arranger.setIntroEnding(state.introEnding);
    document.querySelectorAll('.intro-choice').forEach(button => button.setAttribute('aria-pressed', String(Number(button.dataset.intro) === state.introEnding)));
    let styleChanged = false;
    if (state.style) {
      if (typeof state.style.path !== 'string' || typeof state.style.name !== 'string') throw new Error('Invalid style selection.');
      await ensureBandAssets();
      if (!isCurrent()) return;
      if (!styleLoaded || selectedStyleInfo?.path !== state.style.path || selectedStyleInfo?.name !== state.style.name) {
        styleChanged = true;
        const entry = styleGroups.get(state.style.path)?.find(item => item.name === state.style.name);
        if (!entry) throw Object.assign(new Error(`Missing style: ${state.style.path}/${state.style.name}`), { missing: missingStyleAssetPaths(state.style) });
        await selectStyle(entry, state.style.path);
        if (!isCurrent()) return;
      }
    } else {
      if (state.playing) throw new Error('Leader has not selected a style.');
      if (selectedStyleInfo) {
        ++styleLoadToken;
        if (arranger.getState().isPlaying) arranger.stopImmediate();
        selectedStyleInfo = null;
        styleLoaded = false;
        arranger.setStyleData(120, { drums: {}, bass: {}, chords: {} });
        document.getElementById('style-name').textContent = 'SELECT A STYLE';
        document.getElementById('style-category').textContent = 'No category';
        document.getElementById('btn-play').disabled = true;
        pptPresenter.clear();
        renderStyles();
      }
    }
    const bpm = Math.ceil(arranger.getState().tempo * Math.pow(2, state.tempoShift / 12));
    document.getElementById('style-tempo').textContent = `${bpm} BPM`;
    rigBridge.syncTempo(bpm);
    if (!state.playing || !arranger.getState().isPlaying || syncedPlayback !== state.playbackId || styleChanged || keyChanged || tempoChanged) {
      const elapsed = state.position + Math.max(0, (Date.now() - receivedAt) / 1000);
      arranger.syncPlayback(state.playing, elapsed);
    }
    syncedPlayback = state.playing ? state.playbackId : null;
  }
});
initNeoUke({ arranger, getRegs: () => rigBridge.regs, logger });
