// docs/keyboard-bridge.js
import { QwertyController, isKeyboardPerformanceEvent } from './qwerty-controller.js';
import { computeDynamicVelocity } from './velocity-engine.js';
import { getGlobalWebHidKeyboard } from './webhid-keyboard.js';
import { settings } from './settings.js';

export function createKeyboardBridge({ getAudio, strummer, arranger, canControlTransport, onKeyboard, onToggle }) {
  const keyboardBtn = document.getElementById('btn-qwerty');
  let enabled = false;

  function resolveStrumVelocity(event) {
    const state = arranger?.getState?.() || {};
    const audio = getAudio?.();
    const bpm = state.bpm || strummer.clock.bpm || 120;
    const barDurationSec = (60 / bpm) * (state.beatsPerBar || 4);
    const barStart = state.barStartTime ?? strummer.clock.barStartTimeSec ?? 0;
    const barPhase = audio && barDurationSec > 0
      ? Math.max(0, (audio.currentTime - barStart) / barDurationSec)
      : 0;

    return computeDynamicVelocity({
      mode: settings.keyboardVelocityMode,
      analogVelocity: event.velocity ?? null,
      direction: event.value,
      isArrangerPlaying: Boolean(state.isPlaying),
      section: state.currentSection || ['ARRA', 'ARRB', 'ARRC', 'ARRD', 'ARRA', 'ARRB', 'ARRC', 'ARRD'][state.currentVariation ?? 0] || 'ARRA',
      barPhase,
      styleName: state.styleName || '',
      gmProgram: strummer.voice?.voices?.getVoice1Program?.() ?? 24,
      bank: strummer.voice?.voices?.getVoice1Bank?.() ?? 0
    });
  }

  function applyKeyboardEvent(event) {
    if (!isKeyboardPerformanceEvent(event)) return;
    const ctx = getAudio();
    if (ctx && strummer.clock.audioCtx !== ctx) strummer.setAudioContext(ctx);
    switch (event.type) {
      case 'chord': strummer.handleFretChange(event.value); break;
      case 'strum': {
        const velocity = resolveStrumVelocity(event);
        const outbound = event.velocity === velocity ? event : { ...event, velocity };
        strummer.handleStrum(event.value, velocity);
        return outbound;
      }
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
      case 'octaveDown': strummer.onOctave(-1); break;
      case 'octaveUp': strummer.onOctave(1); break;
    }
    return event;
  }

  const controller = new QwertyController({
    getAnalogVelocity: code => getGlobalWebHidKeyboard().getPendingVelocity(code),
    onEvent: event => {
      const processed = applyKeyboardEvent(event) || event;
      onKeyboard(processed);
    }
  }, document, globalThis.window);

  function setEnabled(next) {
    if (enabled === next) return;
    enabled = next;
    controller.setEnabled(next);
    keyboardBtn.textContent = next ? 'Keyboard On' : 'Keyboard Off';
    keyboardBtn.classList.toggle('active', next);
    keyboardBtn.setAttribute('aria-pressed', String(next));
    if (next) keyboardBtn.blur?.();
    onToggle(next);
  }

  keyboardBtn.addEventListener('click', () => setEnabled(!enabled));

  return {
    isEnabled: () => enabled,
    setEnabled,
    applyKeyboardEvent
  };
}

