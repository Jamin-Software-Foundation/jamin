// docs/crkd-bridge.js
import { CRKDStrummerEngine } from './crkd-strummer-engine.js';
import { crkdProfile } from './crkd-gamepad.js';
import { settings } from './settings.js';
import { renderGuitarHud } from './guitar-hud.js';
import { createKeyboardBridge } from './keyboard-bridge.js';

const noteNames = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export function createCrkdBridge({ getAudio, voices, arranger, mixerState, mixerUpdaters, getRegs, onGamepad = () => {}, onKeyboard = () => {}, onConnectionChange = () => {}, onGuitarModeChange = () => {}, onMixerChange = () => {}, canControlTransport = () => true, onNoFretStrum = () => {} }) {
  const keyInput = document.getElementById('ctrl-key');
  const guitarBtn = document.getElementById('btn-guitar');
  const guitarStatus = document.getElementById('guitar-status');

  let guitarEnabled = false;
  let guitarIndex = null;
  let guitarFrame = null;
  let lastButtons = '';
  let guitarConnected = false;
  const bleDevices = {};
  let bleDevice = null;
  let bleActive = false;

  const strummer = new CRKDStrummerEngine({
    voices,
    profile: crkdProfile,
    onLogoPress: (frets) => {
      if (!canControlTransport()) return;
      return arranger.getState().isPlaying
        ? (frets === 0 ? arranger.toggleStartEnd() : arranger.stopImmediate())
        : arranger.toggleStartEnd();
    },
    onStarPress: (frets) => {
      if (frets === 0) return arranger.nextVar();
      if (frets === 16) return arranger.prevVar();
      const varMap = { 1: 0, 2: 1, 4: 2, 8: 3, 3: 4, 6: 5, 12: 6, 24: 7 };
      if (varMap[frets] !== undefined) arranger.setVariation(varMap[frets]);
    },
    onFillBreak: (frets) => {
      if (frets === 0) return arranger.playBreak();
      const fillMap = { 1: 0, 2: 1, 4: 2, 8: 3 };
      if (fillMap[frets] !== undefined) arranger.playFill(fillMap[frets]);
    },
    onRecallReg: (frets) => {
      const regs = getRegs();
      if (regs && frets >= 1 && frets <= 20) {
        const regSelect = document.getElementById('reg-select');
        if (regSelect) regSelect.selectedIndex = frets - 1;
        regs.recall(frets);
      }
    },
    onChordCommit: ([t, r, b]) => {
      arranger.requestVariation();
      arranger.changeChord(t, r, b);
    },
    onTranspose: (step) => {
      const nextIdx = (noteNames.indexOf(keyInput.value) + step + 12) % 12;
      keyInput.value = noteNames.at(nextIdx);
      keyInput.dispatchEvent(new Event('change'));
    },
    onOctave: step => voices.shiftVoice1Octave(step, () => strummer.voice.muteAllStrings()),
    onNoFretStrum,
    onTrackMute: (track, isMuted) => {
      if (mixerState[track]) {
        mixerState[track].muted = isMuted;
        mixerUpdaters[track]?.();
        onMixerChange();
      }
    },
    onStateChange: renderGuitarHud
  });

  const keyboard = createKeyboardBridge({
    getAudio,
    strummer,
    arranger,
    canControlTransport,
    onKeyboard,
    onToggle: (enabled) => {
      if (enabled) setEnabled(false);
      else strummer.stop();
      onConnectionChange(guitarConnected || enabled);
    }
  });

  function setConnected(connected) {
    if (connected === guitarConnected) return;
    guitarConnected = connected;
    if (!connected && !keyboard.isEnabled()) strummer.stop();
    onConnectionChange(connected || keyboard.isEnabled());
  }

  function pollGuitar() {
    if (!guitarEnabled) return;
    const pads = navigator.getGamepads();
    let pad = guitarIndex !== null ? pads[guitarIndex] : null;
    if (!pad?.connected || pad.mapping !== 'standard') {
      strummer.gamepad.reset();
      pad = Array.from(pads).find(c => c?.connected && c.mapping === 'standard');
      guitarIndex = pad ? pad.index : null;
      guitarStatus.textContent = pad ? 'Guitar: On' : 'Waiting....';
    }
    setConnected(Boolean(pad));
    if (pad) {
      const ctx = getAudio();
      if (ctx && strummer.clock.audioCtx !== ctx) strummer.setAudioContext(ctx);
      strummer.gamepad.update(pad);
      const buttons = pad.buttons.map(button => Boolean(button.pressed));
      const signature = buttons.map(Number).join('');
      if (signature !== lastButtons) { lastButtons = signature; onGamepad(buttons); }
    } else if (lastButtons) {
      lastButtons = '';
      onGamepad([]);
    }
    guitarFrame = requestAnimationFrame(pollGuitar);
  }

  function bleDisconnected() {
    bleActive = false;
    bleDevice = null;
    guitarBtn.textContent = 'Guitar Off';
    guitarBtn.classList.remove('active');
    guitarStatus.textContent = 'Guitar off';
    onGuitarModeChange();
  }

  function setEnabled(enabled) {
    if (!enabled) {
      bleDevice?.disconnect();
      bleDevice = null;
      if (bleActive) { bleActive = false; bleDisconnected(); }
    }
    if (guitarEnabled === enabled) return;
    if (enabled && keyboard.isEnabled()) keyboard.setEnabled(false);
    guitarEnabled = enabled;
    if (guitarEnabled) {
      pollGuitar();
    } else {
      cancelAnimationFrame(guitarFrame);
      if (!guitarConnected) strummer.stop();
      setConnected(false);
      strummer.gamepad.reset();
      guitarIndex = null;
      lastButtons = '';
      onGamepad([]);
      guitarStatus.textContent = 'Guitar off';
    }
    guitarBtn.textContent = guitarEnabled ? 'Guitar On' : 'Guitar Off';
    guitarBtn.classList.toggle('active', guitarEnabled);
  }

  guitarBtn.addEventListener('click', async () => {
    if (settings.guitarDevice === 'crkd') return setEnabled(!guitarEnabled);
    if (bleActive) { setEnabled(false); return; }
    if (keyboard.isEnabled()) keyboard.setEnabled(false);
    if (guitarEnabled) setEnabled(false);
    guitarBtn.disabled = true;
    try {
      const device = bleDevices[settings.guitarDevice];
      if (!device) return;
      bleDevice = device;
      bleActive = await device.connect();
      if (!bleActive) bleDevice = null;
      const label = settings.guitarDevice === 'liberlive' ? 'LiberLive' : 'NeoUke';
      guitarBtn.textContent = bleActive ? 'Guitar On' : 'Guitar Off';
      guitarBtn.classList.toggle('active', bleActive);
      guitarStatus.textContent = bleActive ? `${label} connected` : 'Guitar off';
      onGuitarModeChange();
    } finally { guitarBtn.disabled = false; }
  });

  return {
    strummer,
    isGuitarEnabled: () => guitarEnabled || keyboard.isEnabled() || bleActive,
    setEnabled,
    setKeyboardEnabled: keyboard.setEnabled,
    applyKeyboardEvent: keyboard.applyKeyboardEvent,
    setBleDevice: (type, device) => { bleDevices[type] = device; },
    bleDisconnected
  };
}
