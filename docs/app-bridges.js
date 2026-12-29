// docs/app-bridges.js
import { initMidiAndKeyboard } from './midi-keyboard.js';
import { initNeoUke } from './neouke-ble.js';
import { initLiberLive } from './liberlive-ble.js';
import { initRigBridge } from './rig-bridge.js';
import { createBandBridge } from './band-session-bridge.js';
import { noteNames } from './mixer-style-bridge.js';
import { settings, routeProgramChange } from './settings.js';
import { createSettingsUI } from './settings-ui.js';

export function initAppBridges({
  getAudio, getMixer, ensureMixer, getWamRack, moqBroadcaster,
  voices, arranger, guitar, voiceRouting, pptPresenter,
  mixerState, mixerUpdaters, stylePreview, styleGroups, styleCtrl,
  strumSeqBrowser, initializeAssets, getRootDir, setBand, getBand,
  danzaiEngine = null, keyInput, tempoInput, logger
}) {
  const { strummer, isGuitarEnabled } = guitar;
  let rigBridge = null;

  const midi = initMidiAndKeyboard({
    getAudio, voices, mixer: getMixer, mixerState, logger,
    canPlay: () => getBand()?.canPlayMidi() ?? true,
    getVoiceIndex: () => voiceRouting.getVoiceIndex(),
    onConnectionChange: c => voiceRouting.setMidiConnected(c),
    onMidi: (status, d1, d2, ...rest) => { moqBroadcaster.recordMidiNote(status, d1, d2); getBand()?.sendMidi(status, d1, d2, ...rest); },
    onMixerChange: () => getBand()?.publishState('mixer'),
    callbacks: {
      isGuitarEnabled: () => isGuitarEnabled() || getBand()?.hasGuitar(),
      onTogglePlay: () => { if (styleCtrl.canControlTransport()) arranger.toggleStartEnd(); },
      onChordDetected: arranger.changeChord,
      onProgramChange: n => { if (styleCtrl.canControlTransport()) routeProgramChange(n, arranger); }
    }
  });

  rigBridge = initRigBridge({
    getAudio, ensureMixer, getWamRack, getRootDir, initializeAssets, voices, mixerState, mixerUpdaters,
    arranger, strummer, isGuitarEnabled, strumSeqBrowser, styleGroups, getSelectedStyle: () => styleCtrl.getSelectedStyle(),
    selectStyle: styleCtrl.selectStyle, keyInput, tempoInput, noteNames, syncKeyToVoices: styleCtrl.syncKeyToVoices, logger,
    canRecall: () => !getBand()?.active(),
    getBandGuitar: () => getBand()?.active() ? getBand().hasGuitar() : null,
    onRigChange: () => getBand()?.publishState('rig')
  });

  const band = createBandBridge({
    getAudio, ensureMixer, getWamRack, broadcaster: moqBroadcaster, guitar, midi, rigBridge, voices,
    arranger, mixerState, mixerUpdaters, stylePreview, voiceRouting, pptPresenter, styleGroups,
    selectStyle: styleCtrl.selectStyle, renderStyles: styleCtrl.renderStyles, renderTempoLabel: styleCtrl.renderTempoLabel,
    syncKeyToVoices: styleCtrl.syncKeyToVoices, initializeAssets, getRootDir, ensureRootDir: initializeAssets,
    getSelectedStyle: () => styleCtrl.getSelectedStyle(), isStyleLoaded: () => styleCtrl.isStyleLoaded(),
    clearSelectedStyle: () => { styleCtrl.clearSelectedStyle(); },
    keyInput, tempoInput, noteNames, logger
  });
  setBand(band);

  guitar.setBleDevice('neouke', initNeoUke({ arranger, getRegs: () => rigBridge.regs, logger, onDisconnect: guitar.bleDisconnected }));
  guitar.setBleDevice('liberlive', initLiberLive({
    arranger, strummer, getAudio, getRegs: () => rigBridge.regs, logger,
    onBandEvent: event => getBand()?.sendLiberLive(event),
    onDisconnect: guitar.bleDisconnected
  }));
  
  strummer.clock.bpm = settings.tempo;
  rigBridge.syncTempo(strummer.clock.bpm);

  const settingsUI = createSettingsUI({
    getWamRack, getRootDir, voices, logger,
    onAiSettingsChange: () => danzaiEngine?.syncSettings(),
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

  return { midi, rigBridge, settingsUI };
}
