// docs/index.js
import { createPptSequencerBridge } from './ppt-sequencer-bridge.js';
import { MoqBroadcaster } from './moq-broadcaster.js';
import { createVoices } from './voices.js';
import { mergeImportedAssets } from './imported-assets.js';
import { createStrumSeqBrowser } from './strumseq-browser.js';
import { scanStyleFolderDeep, parseAndLoadKst } from './kshp-loader.js';
import { createKstMidiEngine } from './kst-midi-engine.js';
import { createDanZaiEngine } from './danzai-engine.js';
import { wrapDanZaiWithJai } from './danzai-jai-bridge.js';
import { loadAllAiStyles } from './jai-format.js';
import { createStyleEditor, createStylePreview } from './style-editor.js';
import { createControllerVoiceRouting } from './dual-guitar-voice.js';
import { createArrangerPlayer } from './arranger-player.js';
import { createCrkdBridge } from './crkd-bridge.js';
import { findBandAsset } from './band-assets.js';
import { createAssetManager } from './asset-manager.js';
import { createPptAssetBridge } from './ppt-asset-bridge.js';
import { createMixerController, createStyleAndTransportController } from './mixer-style-bridge.js';
import { applyChordSettings } from './settings.js';
import { initAppBridges } from './app-bridges.js';

applyChordSettings();
let audioCtx = null, rootDirJson = null, rigBridge = null, band = null, midi = null;
const styleGroups = new Map(), styleView = { open: null }, bridgeRef = { strummer: null };
const getAudio = () => (audioCtx ||= new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' }));
const moqBroadcaster = new MoqBroadcaster();
const { getMixer, ensureMixer, createRecordingDestination, mixerState, mixerUpdaters, getWamRack } = createMixerController({
  getAudio, getRootDir: () => rootDirJson, moqBroadcaster, bridgeRef, getBand: () => band
});

function logger(msg) {
  const win = document.getElementById('log-window'), line = document.createElement('div');
  line.textContent = `[${new Date().toLocaleTimeString()}] ${msg}`;
  win.appendChild(line); win.scrollTop = win.scrollHeight;
  document.getElementById('engine-status').textContent = msg;
}

const voices = createVoices(getAudio, ensureMixer, logger, (s) => rigBridge?.attachVoice1Synth(s), () => band?.publishState('voices'));
const kstMidiEngine = createKstMidiEngine({ getAudio, ensureMixer, logger });
const baseDanZaiEngine = createDanZaiEngine({
  getAudio,
  synth: kstMidiEngine.synth,
  logger,
  getBand: () => band
});
const danzaiEngine = wrapDanZaiWithJai({
  danzaiEngine: baseDanZaiEngine,
  getAudio,
  synth: kstMidiEngine.synth,
  getBand: () => band,
  getAudioStemDestinations: () => {
    const mx = ensureMixer();
    return { drums: mx.drums, bass: mx.bass, chords: mx.chords };
  }
});


// Automatically delegates to DanZai FM-AI / .JAI when an AI style is active, or KST MIDI otherwise
const activeMidiEngine = new Proxy(kstMidiEngine, {
  get(target, prop) {
    const engine = danzaiEngine.hasMidi() ? danzaiEngine : target;
    const val = engine[prop];
    return typeof val === 'function' ? val.bind(engine) : val;
  }
});

const tempoInput = document.getElementById('ctrl-tempo'), keyInput = document.getElementById('ctrl-key');

const { pptPresenter, syncStylePptx } = createPptAssetBridge({
  getAudio, getRootDir: () => rootDirJson, setRootDir: (r) => { rootDirJson = r; },
  getSelectedStyle: () => styleCtrl.getSelectedStyle(), initializeAssets, logger
});

window.addEventListener('load', initializeAssets);
const assetManager = createAssetManager({ getRootDir: () => rootDirJson, logger, onAssetsChanged: async () => { if (rootDirJson) await initializeAssets(); } });
window.addEventListener('jamin-storage-shown', () => assetManager.refresh());

const arranger = createArrangerPlayer({
  getAudio, ensureMixer, midiEngine: activeMidiEngine, logger,
  onTransport: () => { if (!stylePreview.isActive()) band?.publishState('transport'); pptPresenter.onTransportStartOrStop(); },
  onVariation: () => { if (!stylePreview.isActive() && band?.isLeader()) band.publishState('transport'); },
  strummer: {
    set externalClockLocked(v) { if (bridgeRef.strummer) bridgeRef.strummer.externalClockLocked = v; },
    clock: { get isRunning() { return Boolean(bridgeRef.strummer?.clock.isRunning); }, get barStartTimeSec() { return bridgeRef.strummer?.clock.barStartTimeSec ?? null; }, set bpm(v) { if (bridgeRef.strummer) bridgeRef.strummer.clock.bpm = v; } },
    setVariationIndex: v => bridgeRef.strummer?.setVariationIndex(v), syncBarStart: t => bridgeRef.strummer?.syncBarStart(t), stop: () => bridgeRef.strummer?.stop()
  }
});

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

const { strummer } = guitar;
const voiceRouting = createControllerVoiceRouting(strummer.voice, () => midi?.clearActiveNotes(true));
bridgeRef.strummer = strummer;

createPptSequencerBridge({
  getAudio, arranger, pptPresenter, voices, strummer, keyInput, tempoInput,
  createRecordingDestination, getBand: () => band, danzaiEngine, logger
});

const styleCtrl = createStyleAndTransportController({
  getAudio, getRootDir: () => rootDirJson, styleGroups, styleView, arranger,
  kstMidiEngine: activeMidiEngine, danzaiEngine,
  stylePreview, syncStylePptx, getRigBridge: () => rigBridge, getBand: () => band, voices, strummer,
  keyInput, tempoInput, logger
});

const styleEditor = createStyleEditor({
  onChannelMuteChange: (muted) => activeMidiEngine.setMutedChannels?.(muted),
  getRootDir: () => rootDirJson, getSelectedStyle: () => styleCtrl.getSelectedStyle(),
  danzaiEngine,
  onAiTempoChange: (baseBpm) => {
    arranger.setStyleData(baseBpm, { drums: {}, bass: {}, chords: {} });
    const effectiveBpm = Math.ceil(baseBpm * Math.pow(2, Number(tempoInput.value) / 12));
    document.getElementById('style-tempo').textContent = `${effectiveBpm} BPM`;
    danzaiEngine.setBpm(effectiveBpm);
    strummer.clock.bpm = effectiveBpm;
    rigBridge?.syncTempo(effectiveBpm);
    if (arranger.getState().isPlaying) arranger.restart();
    else band?.publishState('transport');
  },
  onSaveAiStyle: async (savedPath) => {
    await initializeAssets();
    const match = Array.from(styleGroups.get('AI Generative') || Array.of()).find(e => e.path === savedPath);
    if (match) await styleCtrl.selectStyle(match, 'AI Generative');
    styleEditor.refresh();
  },
  onPreview: (session, selections) => stylePreview.start(session, selections), onStopPreview: () => stylePreview.stop(), logger,
  onSave: async ({ path }) => {
    await initializeAssets();
    const folder = path.slice(0, path.lastIndexOf('/')).split('/').slice(1).join('/') || 'Root';
    const entry = findBandAsset(rootDirJson, path);
    const genre = Array.from(styleGroups).find(([, list]) => list.includes(entry))?.[0] ?? folder;
    await styleCtrl.selectStyle(entry, genre);
    styleEditor.refresh();
  }
});
window.addEventListener('jamin-style-edit-shown', () => { stylePreview.stop(); styleEditor.refresh(); });

const strumSeqBrowser = createStrumSeqBrowser('strumseq-browser', 'strumseq-status', xml => strummer.loadStrumSeqXML(xml, Boolean(styleCtrl.getSelectedStyle())), logger);
document.getElementById('btn-scan-sf2').addEventListener('click', () => rootDirJson && voices.scan(rootDirJson.list['VOICES']));

window.setVariation = arranger.setVariation; window.setVariationLetter = arranger.setVarLetter; window.toggleAltVariation = arranger.toggleAlt;
window.playFillX = () => arranger.playFill(Math.max(0, arranger.getState().currentVariation)); window.playBreakX = arranger.playBreak;

const bridges = initAppBridges({
  getAudio, getMixer, ensureMixer, getWamRack, moqBroadcaster,
  voices, arranger, guitar, voiceRouting, pptPresenter,
  mixerState, mixerUpdaters, stylePreview, styleGroups, styleCtrl,
  strumSeqBrowser, initializeAssets, getRootDir: () => rootDirJson,
  setBand: b => { band = b; }, getBand: () => band,
  danzaiEngine, keyInput, tempoInput, logger
});
rigBridge = bridges.rigBridge;
midi = bridges.midi;

async function initializeAssets() {
  stylePreview.stop();
  const json = await (await fetch('./manifest.json')).json();
  await mergeImportedAssets(json);
  if (arranger.getState().isPlaying) arranger.stopImmediate();
  rootDirJson = json; voices.cancelScan(); styleGroups.clear(); styleView.open = null;
  if (json.list['USER_STYLE']) await scanStyleFolderDeep(json.list['USER_STYLE'], styleGroups);

  // Register DanZai FM-AI 1.0 & saved/trained .JAI Styles in the style browser
  styleGroups.set('AI Generative', await loadAllAiStyles(json));

  styleCtrl.renderStyles(); await voices.scan(json.list['VOICES']);
  bridges.settingsUI.updateSoundFonts(json); bridges.settingsUI.refreshWams?.();
  await strumSeqBrowser.scan(json); rigBridge.scanManifestIRs(json);
  document.getElementById('btn-scan-sf2').disabled = false; logger('Assets ready.');
}
