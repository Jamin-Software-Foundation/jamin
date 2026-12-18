// index.js
import { createPptSequencerBridge } from './ppt-sequencer-bridge.js';
import { MoqBroadcaster } from './moq-broadcaster.js';
import { createVoices } from './voices.js';
import { mergeImportedAssets } from './imported-assets.js';
import { createStrumSeqBrowser } from './strumseq-browser.js';
import { scanStyleFolderDeep, parseAndLoadKst } from './kshp-loader.js';
import { createKstMidiEngine } from './kst-midi-engine.js';
import { createStyleEditor, createStylePreview } from './style-editor.js';
import { initMidiAndKeyboard } from './midi-keyboard.js';
import { createControllerVoiceRouting } from './dual-guitar-voice.js';
import { createArrangerPlayer } from './arranger-player.js';
import { createCrkdBridge } from './crkd-bridge.js';
import { initNeoUke } from './neouke-ble.js';
import { initRigBridge } from './rig-bridge.js';
import { findBandAsset } from './band-assets.js';
import { createAssetManager } from './asset-manager.js';
import { createBandBridge } from './band-session-bridge.js';
import { createPptAssetBridge } from './ppt-asset-bridge.js';
import { createChordProSequencer } from './chordpro-sequencer.js';
import { noteNames, createMixerController, createStyleAndTransportController } from './mixer-style-bridge.js';
import { settings, applyChordSettings, routeProgramChange } from './settings.js';
import { createSettingsUI } from './settings-ui.js';

applyChordSettings();
let audioCtx = null, rootDirJson = null, rigBridge = null, band = null;
const styleGroups = new Map(), styleView = { open: null }, bridgeRef = { strummer: null };
const getAudio = () => (audioCtx ||= new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' }));
const moqBroadcaster = new MoqBroadcaster();
const { getMixer, ensureMixer, mixerState, mixerUpdaters } = createMixerController({ getAudio, moqBroadcaster, bridgeRef, getBand: () => band });

function logger(msg) {
  const win = document.getElementById('log-window'), line = document.createElement('div');
  line.textContent = `[${new Date().toLocaleTimeString()}] ${msg}`;
  win.appendChild(line); win.scrollTop = win.scrollHeight;
  document.getElementById('engine-status').textContent = msg;
}

const voices = createVoices(getAudio, ensureMixer, logger, (s) => rigBridge?.attachVoice1Synth(s), () => band?.publishState('voices'));
const kstMidiEngine = createKstMidiEngine({ getAudio, ensureMixer, logger });
const tempoInput = document.getElementById('ctrl-tempo'), keyInput = document.getElementById('ctrl-key');

const { pptPresenter, syncStylePptx } = createPptAssetBridge({
  getAudio, getRootDir: () => rootDirJson, setRootDir: (r) => { rootDirJson = r; },
  getSelectedStyle: () => styleCtrl.getSelectedStyle(), initializeAssets, logger
});

window.addEventListener('load', initializeAssets);
const assetManager = createAssetManager({ getRootDir: () => rootDirJson, logger, onAssetsChanged: async () => { if (rootDirJson) await initializeAssets(); } });
window.addEventListener('jamin-storage-shown', () => assetManager.refresh());

let chordProSeq = null;

const arranger = createArrangerPlayer({
  getAudio, ensureMixer, midiEngine: kstMidiEngine, logger,
  onTransport: () => { if (!stylePreview.isActive()) band?.publishState('transport'); pptPresenter.onTransportStartOrStop(); },
  onVariation: () => { if (!stylePreview.isActive() && band?.isLeader()) band.publishState('transport'); },
  strummer: {
    set externalClockLocked(v) { if (bridgeRef.strummer) bridgeRef.strummer.externalClockLocked = v; },
    clock: { get isRunning() { return Boolean(bridgeRef.strummer?.clock.isRunning); }, get barStartTimeSec() { return bridgeRef.strummer?.clock.barStartTimeSec ?? null; }, set bpm(v) { if (bridgeRef.strummer) bridgeRef.strummer.clock.bpm = v; } },
    setVariationIndex: v => bridgeRef.strummer?.setVariationIndex(v), syncBarStart: t => bridgeRef.strummer?.syncBarStart(t), stop: () => bridgeRef.strummer?.stop()
  }
});

const seqPlayBtn = document.getElementById('ppt-seq-play-btn');
const seqPlaySlideBtn = document.getElementById('ppt-seq-play-slide-btn');
let playingFromSlide = false;

const stylePreview = createStylePreview({
  getRootDir: () => rootDirJson, getSelectedStyle: () => styleCtrl.getSelectedStyle(), getSavedStyle: () => styleCtrl.getSavedStyle(),
  isBandActive: () => Boolean(band?.active()), getAudio,
  load: (buffer, root, audio) => parseAndLoadKst(buffer, root, audio, () => {}, () => {}, { updateDisplay: false }),
  player: arranger, logger
});
window.addEventListener('jamin-browser-shown', () => { if (window.currentBrowserView !== 'styleEdit') stylePreview.stop(); });
moqBroadcaster.observeMetadata(arranger);

const guitar = createCrkdBridge({
  getAudio, voices, arranger, mixerState, mixerUpdaters, getRegs: () => rigBridge?.regs, logger,
  onGamepad: b => band?.sendGuitar(b), onKeyboard: e => band?.sendKeyboard(e),
  onConnectionChange: c => voiceRouting.setGuitarConnected(c), onGuitarModeChange: () => rigBridge?.syncMode(), onMixerChange: () => band?.publishState('mixer'),
  canControlTransport: () => styleCtrl.canControlTransport(),
  onNoFretStrum: dir => { if (!pptPresenter.isActive()) return false; dir === 'down' ? pptPresenter.nextSlide() : pptPresenter.prevSlide(); return true; }
});

const { strummer, isGuitarEnabled } = guitar;
const voiceRouting = createControllerVoiceRouting(strummer.voice, () => midi.clearActiveNotes(true));
bridgeRef.strummer = strummer;

chordProSeq = createPptSequencerBridge({
  getAudio,
  arranger,
  pptPresenter,
  voices,
  strummer,
  keyInput,
  tempoInput,
  logger,
});

const styleCtrl = createStyleAndTransportController({
  getAudio, getRootDir: () => rootDirJson, styleGroups, styleView, arranger, kstMidiEngine,
  stylePreview, syncStylePptx, getRigBridge: () => rigBridge, getBand: () => band, voices, strummer,
  keyInput, tempoInput, logger
});

const styleEditor = createStyleEditor({
  onChannelMuteChange: (muted) => kstMidiEngine.setMutedChannels(muted),
  getRootDir: () => rootDirJson, getSelectedStyle: () => styleCtrl.getSelectedStyle(),
  onPreview: (session, selections) => stylePreview.start(session, selections), onStopPreview: () => stylePreview.stop(), logger,
  onSave: async ({ path }) => {
    await initializeAssets();
    const folder = path.slice(0, path.lastIndexOf('/')).split('/').slice(1).join('/') || 'Root';
    const entry = findBandAsset(rootDirJson, path);
    const genre = [...styleGroups].find(([, list]) => list.includes(entry))?.[0] ?? folder;
    await styleCtrl.selectStyle(entry, genre);
    styleEditor.refresh();
  }
});
window.addEventListener('jamin-style-edit-shown', () => { stylePreview.stop(); styleEditor.refresh(); });

const strumSeqBrowser = createStrumSeqBrowser('strumseq-browser', 'strumseq-status', xml => strummer.loadStrumSeqXML(xml, Boolean(styleCtrl.getSelectedStyle())), logger);
document.getElementById('btn-scan-sf2').addEventListener('click', () => rootDirJson && voices.scan(rootDirJson.list['VOICES']));

async function initializeAssets() {
  stylePreview.stop();
  const json = await (await fetch('./manifest.json')).json();
  await mergeImportedAssets(json);
  if (arranger.getState().isPlaying) arranger.stopImmediate();
  rootDirJson = json; voices.cancelScan(); styleGroups.clear(); styleView.open = null;
  if (json.list['USER_STYLE']) await scanStyleFolderDeep(json.list['USER_STYLE'], styleGroups);
  styleCtrl.renderStyles(); await voices.scan(json.list['VOICES']); settingsUI.updateSoundFonts(json); await strumSeqBrowser.scan(json); rigBridge.scanManifestIRs(json);
  document.getElementById('btn-scan-sf2').disabled = false; logger('Assets ready.');
}

window.setVariation = arranger.setVariation; window.setVariationLetter = arranger.setVarLetter; window.toggleAltVariation = arranger.toggleAlt;
window.playFillX = () => arranger.playFill(Math.max(0, arranger.getState().currentVariation)); window.playBreakX = arranger.playBreak;

const midi = initMidiAndKeyboard({
  getAudio, voices, mixer: getMixer, mixerState, logger, canPlay: () => band?.canPlayMidi() ?? true, getVoiceIndex: () => voiceRouting.getVoiceIndex(),
  onConnectionChange: c => voiceRouting.setMidiConnected(c),
  onMidi: (status, d1, d2, ...rest) => { moqBroadcaster.recordMidiNote(status, d1, d2); band?.sendMidi(status, d1, d2, ...rest); },
  onMixerChange: () => band?.publishState('mixer'),
  callbacks: { isGuitarEnabled: () => isGuitarEnabled() || band?.hasGuitar(), onTogglePlay: () => { if (styleCtrl.canControlTransport()) arranger.toggleStartEnd(); }, onChordDetected: arranger.changeChord, onProgramChange: n => { if (styleCtrl.canControlTransport()) routeProgramChange(n, arranger); } }
});

rigBridge = initRigBridge({
  getAudio, ensureMixer, getRootDir: () => rootDirJson, initializeAssets, voices, mixerState, mixerUpdaters,
  arranger, strummer, isGuitarEnabled, strumSeqBrowser, styleGroups, getSelectedStyle: () => styleCtrl.getSelectedStyle(),
  selectStyle: styleCtrl.selectStyle, keyInput, tempoInput, noteNames, syncKeyToVoices: styleCtrl.syncKeyToVoices, logger, canRecall: () => !band?.active(),
  getBandGuitar: () => band?.active() ? band.hasGuitar() : null, onRigChange: () => band?.publishState('rig')
});

band = createBandBridge({
  getAudio, ensureMixer, broadcaster: moqBroadcaster, guitar, midi, rigBridge, voices,
  arranger, mixerState, mixerUpdaters, stylePreview, voiceRouting, pptPresenter, styleGroups,
  selectStyle: styleCtrl.selectStyle, renderStyles: styleCtrl.renderStyles, renderTempoLabel: styleCtrl.renderTempoLabel,
  syncKeyToVoices: styleCtrl.syncKeyToVoices, initializeAssets, getRootDir: () => rootDirJson, ensureRootDir: initializeAssets,
  getSelectedStyle: () => styleCtrl.getSelectedStyle(), isStyleLoaded: () => styleCtrl.isStyleLoaded(),
  clearSelectedStyle: () => { styleCtrl.clearSelectedStyle(); },
  keyInput, tempoInput, noteNames, logger
});

guitar.setNeoUke(initNeoUke({ arranger, getRegs: () => rigBridge.regs, logger, onDisconnect: guitar.neoDisconnected }));
strummer.clock.bpm = settings.tempo;
rigBridge.syncTempo(strummer.clock.bpm);
const settingsUI = createSettingsUI({
  logger,
  onGuitarDeviceChange: () => { guitar.setEnabled(false); rigBridge.syncMode(); },
  onGuitarDefaultsChange: () => {
    strummer.playMode = settings.guitarMode;
    strummer.autoStrum = settings.autoStrum;
    strummer.autoHold = settings.autoHold;
    strummer.voice.noiseMode = settings.guitarNoise;
    strummer.syncModeReverb(); strummer.syncClock(); strummer.emitState();
  },
  onTempoChange: bpm => {
    if (!styleCtrl.isStyleLoaded()) {
      arranger.setStyleData(bpm, { drums: {}, bass: {}, chords: {} });
      document.getElementById('style-tempo').textContent = `${strummer.clock.bpm} BPM`;
      rigBridge.syncTempo(strummer.clock.bpm);
    }
  }
});
strummer.syncModeReverb();
strummer.emitState();
