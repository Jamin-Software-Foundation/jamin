// crkd-bridge.js
import { CRKDStrummerEngine } from './crkd-strummer-engine.js';
import { crkdProfile } from './crkd-gamepad.js';
import { QwertyController, isKeyboardPerformanceEvent } from './qwerty-controller.js';
import { settings } from './settings.js';

const noteNames = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export function createCrkdBridge({ getAudio, voices, arranger, mixerState, mixerUpdaters, getRegs, logger, onGamepad = () => {}, onKeyboard = () => {}, onConnectionChange = () => {}, onGuitarModeChange = () => {}, onMixerChange = () => {}, canControlTransport = () => true, onNoFretStrum = () => {} }) {
  const keyInput = document.getElementById('ctrl-key');
  const guitarBtn = document.getElementById('btn-guitar');
  const keyboardBtn = document.getElementById('btn-qwerty');
  const guitarStatus = document.getElementById('guitar-status');
  
  const MODE_COLORS = {
	  STRUMSEQ:   { bg: '#2ea043', fg: '#fff', label: 'STRUMSEQ' },
	  BOOM_CHICK: { bg: '#da3633', fg: '#fff', label: 'BOOM-CHICK' },
	  ARP_YELLOW: { bg: '#d29922', fg: '#000', label: 'ARP: YELLOW' },
	  ARP_BLUE:   { bg: '#1f6feb', fg: '#fff', label: 'ARP: BLUE' },
	  ARP_ORANGE: { bg: '#db6d28', fg: '#fff', label: 'ARP: ORANGE' }
  };
  
  let guitarEnabled = false;
  let guitarIndex = null;
  let guitarFrame = null;
  let lastButtons = '';
  let guitarConnected = false;
  let keyboardEnabled = false;
  let keyboardStarting = false, keyboardGeneration = 0, keyboardOwnsFullscreen = false;
  let neoUke = null, neoActive = false;

  function setConnected(connected) {
    if (connected === guitarConnected) return;
    guitarConnected = connected;
    if (!connected && !keyboardEnabled) strummer.stop();
    onConnectionChange(connected || keyboardEnabled);
  }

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
    onNoFretStrum,

    onTrackMute: (track, isMuted) => {
      if (mixerState[track]) {
        mixerState[track].muted = isMuted;
        mixerUpdaters[track]?.();
        onMixerChange();
      }
    },
    onStateChange: (state) => {
      const modeEl = document.getElementById('hud-mode');
      const holdEl = document.getElementById('hud-hold');
      const noiseEl = document.getElementById('hud-noise');
      const chordEl = document.getElementById('hud-chord');
      if (!modeEl) return;
	  
      const autoStrumEl = document.getElementById('hud-autostrum');
      if (autoStrumEl) {
        autoStrumEl.textContent = `STRUM: ${state.autoStrum ? 'AUTO' : 'MAN'}`;
        autoStrumEl.style.background = state.autoStrum ? '#2ea043' : '#313244';
        autoStrumEl.style.color = state.autoStrum ? '#fff' : '#a6adc8';
      }
	  

      const theme = MODE_COLORS[state.playMode] || MODE_COLORS.STRUMSEQ;
      modeEl.textContent = theme.label;
      modeEl.style.background = theme.bg;
      modeEl.style.color = theme.fg;

      holdEl.textContent = `HOLD: ${state.autoHold ? 'ON' : 'OFF'}`;
      holdEl.style.background = state.autoHold ? '#2ea043' : '#313244';
      holdEl.style.color = state.autoHold ? '#fff' : '#a6adc8';

      noiseEl.textContent = `NOISE: ${state.noiseMode === 'MUTED_SYNC' ? 'SYNC' : 'FX'}`;

      if (state.chordDef) {
        const [qual, root, bass] = state.chordDef;
        const rName = noteNames[(root + state.transpose + 120) % 12];
        const bName = noteNames[(bass + state.transpose + 120) % 12];
        chordEl.textContent = `CHORD: ${rName} ${qual}${root === bass ? '' : `/${bName}`}`;
      } else {
        chordEl.textContent = 'CHORD: --';
      }
    },
	
  });

  function applyKeyboardEvent(event) {
    if (!isKeyboardPerformanceEvent(event)) return;
    const ctx = getAudio();
    if (ctx && strummer.clock.audioCtx !== ctx) strummer.setAudioContext(ctx);
    switch (event.type) {
      case 'chord': strummer.handleFretChange(event.value); break;
      case 'strum': strummer.handleStrum(event.value); break;
      case 'release': strummer.handleStrumRelease(); break;
      case 'command': strummer.executeWhammyCommand(event.value); break;
      case 'startEnd': strummer.onLogoPress(0); break;
      case 'stop':
        if (canControlTransport()) arranger.stopImmediate();
        strummer.executeWhammyCommand(0);
        break;
      case 'next': arranger.nextVar(); break;
      case 'previous': arranger.prevVar(); break;
      case 'variation': arranger.setVariation(event.value); break;
      case 'registration': strummer.onRecallReg(event.value); break;
      case 'toggleBank': {
        const state = arranger.getState();
        arranger.setVariation((Math.max(0, state.currentVariation) % 4) + (state.altVariation ? 0 : 4));
        break;
      }
      case 'break': arranger.playBreak(); break;
      case 'fill': arranger.playFill(Math.max(0, arranger.getState().currentVariation)); break;
      case 'tap': if (strummer.clock.registerTap()) { strummer.syncClock(); strummer.emitState(); } break;
      case 'transposeDown': strummer.onTranspose(-1); break;
      case 'transposeUp': strummer.onTranspose(1); break;
    }
  }

  const keyboard = new QwertyController({
    onEvent: event => { applyKeyboardEvent(event); onKeyboard(event); }
  }, document, globalThis.window);

  async function setKeyboardEnabled(enabled) {
    if (enabled && (keyboardEnabled || keyboardStarting)) return;
    const generation = ++keyboardGeneration;
    if (enabled) {
      keyboardStarting = true;
      setEnabled(false);
      try {
        if (!navigator.keyboard?.lock || !document.documentElement?.requestFullscreen) {
          throw new Error('Fullscreen keyboard lock is not supported by this browser.');
        }
        if (!document.fullscreenElement) {
          await document.documentElement.requestFullscreen();
          keyboardOwnsFullscreen = true;
        }
        if (generation !== keyboardGeneration) {
          if (keyboardOwnsFullscreen && document.fullscreenElement) await document.exitFullscreen();
          keyboardOwnsFullscreen = false;
          return;
        }
        await navigator.keyboard.lock();
        if (generation !== keyboardGeneration || !document.fullscreenElement) {
          navigator.keyboard.unlock();
          if (keyboardOwnsFullscreen && document.fullscreenElement) await document.exitFullscreen();
          keyboardOwnsFullscreen = false;
          return;
        }
      } catch (error) {
        if (keyboardOwnsFullscreen && document.fullscreenElement) await document.exitFullscreen();
        keyboardOwnsFullscreen = false;
        guitarStatus.textContent = `Keyboard unavailable: ${error.message}`;
        logger?.(guitarStatus.textContent);
        return;
      } finally {
        keyboardStarting = false;
      }
    } else {
      navigator.keyboard?.unlock();
      if (keyboardOwnsFullscreen && document.fullscreenElement) {
        keyboardOwnsFullscreen = false;
        document.exitFullscreen().catch(error => {
          guitarStatus.textContent = `Could not exit fullscreen: ${error.message}`;
          logger?.(guitarStatus.textContent);
        });
      }
      keyboardOwnsFullscreen = false;
    }
    if (keyboardEnabled === enabled) return;
    keyboardEnabled = enabled;
    keyboard.setEnabled(enabled);
    if (!enabled) strummer.stop();
    onConnectionChange(guitarConnected || enabled);
    keyboardBtn.textContent = enabled ? 'Keyboard On' : 'Keyboard Off';
    keyboardBtn.classList.toggle('active', enabled);
    keyboardBtn.setAttribute('aria-pressed', String(enabled));
    if (enabled) keyboardBtn.blur?.();
  }
  document.addEventListener('fullscreenchange', () => {
    if (keyboardEnabled && !document.fullscreenElement) setKeyboardEnabled(false);
  });

  function pollGuitar() {
    if (!guitarEnabled) return;
    const pads = navigator.getGamepads();
    let pad = guitarIndex !== null ? pads[guitarIndex] : null;
    if (!pad?.connected || pad.mapping !== 'standard') {
      strummer.gamepad.reset();
      pad = Array.from(pads).find(c => c?.connected && c.mapping === 'standard');
      guitarIndex = pad ? pad.index : null;
      guitarStatus.textContent = pad ? `Guitar: On` : 'Waiting....';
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

  function setEnabled(enabled) {
    if (!enabled) {
      neoUke?.disconnect();
      if (neoActive) { neoActive = false; neoDisconnected(); }
    }
    if (guitarEnabled === enabled) return;
    if (enabled && (keyboardEnabled || keyboardStarting)) setKeyboardEnabled(false);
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
    if (settings.guitarDevice !== 'neouke') return setEnabled(!guitarEnabled);
    if (neoActive) { setEnabled(false); return; }
    if (keyboardEnabled || keyboardStarting) setKeyboardEnabled(false);
    if (guitarEnabled) setEnabled(false);
    guitarBtn.disabled = true;
    try {
      neoActive = await neoUke.connect();
      guitarBtn.textContent = neoActive ? 'Guitar On' : 'Guitar Off';
      guitarBtn.classList.toggle('active', neoActive);
      guitarStatus.textContent = neoActive ? 'NeoUke connected' : 'Guitar off';
      onGuitarModeChange();
    } finally { guitarBtn.disabled = false; }
  });
  keyboardBtn.addEventListener('click', () => setKeyboardEnabled(!(keyboardEnabled || keyboardStarting)));

  function neoDisconnected() {
    neoActive = false;
    guitarBtn.textContent = 'Guitar Off'; guitarBtn.classList.remove('active');
    guitarStatus.textContent = 'Guitar off';
    onGuitarModeChange();
  }
  return { strummer, isGuitarEnabled: () => guitarEnabled || keyboardEnabled || neoActive, setEnabled, setKeyboardEnabled, applyKeyboardEvent,
    setNeoUke: device => { neoUke = device; }, neoDisconnected };
}
