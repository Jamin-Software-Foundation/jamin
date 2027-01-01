// docs/danzai-engine.js
import { settings } from './settings.js';
import { DANZAI_STYLES } from './danzai-maps.js';
import { createDanZaiOutput } from './danzai-output.js';
import { createDanZaiDjController } from './danzai-dj.js';
import { loadDanZaiWasm, DRUM_VELOCITY } from './danzai-wasm.js';

export { DANZAI_STYLES };

const FMAI_MUTE_DRUMS = 1;
const FMAI_MUTE_BASS = 2;
const FMAI_MUTE_MELODY = 8;
const ENERGY = { ARRA: 64, ARRB: 64, ARRC: 96, ARRD: 127 };
const ALT_ARR_MAP = { ARRE: 'ARRA', ARRF: 'ARRB', ARRG: 'ARRC', ARRH: 'ARRD' };
const toBaseArr = (v) => ALT_ARR_MAP[v] || v;

export function createDanZaiEngine({ getAudio, synth, logger, getBand = () => null }) {
  let W = null;
  let activeStyleIdx = null;
  let isPlaying = false;
  let effectiveBpm = 120;
  let activeVariation = 'ARRA';

  let lastAudioTime = 0, stepAccumulator = 0, stepCounter = 0;
  let timerId = null, queuedChange = null, fadeTimer = null;
  let fillStepsRemaining = 0, breakStepsRemaining = 0, lastFillStep = -128, silentSteps = 0, extraMuteMask = 0;
  let hatThisStep = false, kickThisStep = false, bassThisBar = false;

  const liveChord = { type: 'Maj', root: 0, bass: 0, hasBeenSet: false };
  const out = createDanZaiOutput({ synth });
  const dj = createDanZaiDjController({ out, liveChord });

  const getPhraseBars = () => (settings.danzai.fillIntervalBars === 8 ? 8 : 4);
  const getMuteMask = () => extraMuteMask
    | (breakStepsRemaining > 0 ? FMAI_MUTE_DRUMS : 0)
    | (settings.danzai.muteMelody ? FMAI_MUTE_MELODY : 0);

  function syncSettings() {
    if (!W) return;
    W.band_knob(2, Math.min(32, settings.danzai.wild ?? 20));
    W.band_knob(5, 0);
    W.band_mute(getMuteMask());
    out.applyPrograms();
    if (isPlaying) {
      if (dj.isSolo()) dj.applyDjBar(W, true, Math.floor(stepCounter / 16));
      else out.updatePad(true, liveChord, false);
    }
  }

  async function ensureWasmReady(rootDirJson) {
    await synth.ensureReady(rootDirJson);
    if (W) return;
    W = await loadDanZaiWasm({
      synth, out, liveChord, logger,
      getState: () => ({ activeVariation, effectiveBpm }),
      onActivity: (type) => {
        silentSteps = 0;
        if (type === 'kick') kickThisStep = true;
        if (type === 'hat') hatThisStep = true;
      },
      onBassHit: () => { bassThisBar = true; },
    });
  }

  async function selectAiStyle(styleIdx, rootDirJson, isSolo = false) {
    stop();
    await ensureWasmReady(rootDirJson);
    activeStyleIdx = styleIdx;
    activeVariation = 'ARRA';
    dj.reset(isSolo);
    synth.setStemMutes({ drumMuted: false, bassMuted: false, chordMuted: false });
    out.resetPrograms();

    const bandActive = Boolean(getBand()?.active());
    const rngSeed = bandActive ? (((styleIdx + 1) * 2654435761) >>> 0) : ((Date.now() ^ (styleIdx * 7919)) >>> 0);
    W.band_init(0, rngSeed);
    W.band_knob(0, Math.min(127, Math.round((styleIdx / 12) * 127)));
    W.band_knob(1, ENERGY[activeVariation]);
    syncSettings();
  }

  function applyVariationEnergy(partName) {
    if (!W) return;
    const p = partName.toUpperCase();
    const phraseSteps = getPhraseBars() * 16;
    if (p.startsWith('ARR')) {
      const baseVar = toBaseArr(p.slice(0, 4));
      if (!(baseVar in ENERGY)) return;
      activeVariation = baseVar;
      fillStepsRemaining = 0;
      breakStepsRemaining = 0;
      W.band_mute(getMuteMask());
      W.band_knob(1, ENERGY[activeVariation]);
      W.band_knob(2, Math.min(32, settings.danzai.wild ?? 20));
      W.band_knob(5, 0);
    } else if (p.startsWith('BRK')) {
      lastFillStep = stepCounter;
      breakStepsRemaining = 8;
      W.band_mute(getMuteMask());
    } else if (p.startsWith('FIL') && stepCounter - lastFillStep >= phraseSteps) {
      lastFillStep = stepCounter;
      W.band_knob(2, 96);
      W.band_knob(5, Math.min(127, (settings.danzai.vary ?? 24) + 32));
      fillStepsRemaining = 8;
    }
  }

  function beginEndingFade(onEnd, bars = 2) {
    clearInterval(fadeTimer);
    const totalMs = Math.max(800, (60 / effectiveBpm) * 4000 * bars);
    const startMs = performance.now();
    W?.band_knob(1, 32);
    W?.band_knob(2, 16);

    fadeTimer = setInterval(() => {
      const progress = Math.min(1, (performance.now() - startMs) / totalMs);
      const ratio = Math.pow(1 - progress, 1.6);
      out.setMasterFade(ratio);
      if (progress >= 1) {
        clearInterval(fadeTimer);
        fadeTimer = null;
        stop();
        onEnd?.();
      }
    }, 30);
  }

  function start(part = 'ARRA', bpm = 120, startTimeSec = null) {
    if (activeStyleIdx === null || !W || !synth.isReady()) return false;
    clearInterval(fadeTimer);
    fadeTimer = null;
    out.setMasterFade(1);

    effectiveBpm = bpm;
    silentSteps = 0; stepCounter = 0; lastFillStep = -128; bassThisBar = false;
    fillStepsRemaining = 0; breakStepsRemaining = 0;
    W.band_knob(3, Math.min(127, Math.max(0, bpm - 60)));
    applyVariationEnergy(part.toUpperCase().startsWith('ARR') ? part : 'ARRA');

    const now = getAudio().currentTime;
    const anchorTime = startTimeSec ?? now;
    isPlaying = true;
    lastAudioTime = anchorTime;
    stepAccumulator = 60 / effectiveBpm / 4;

    syncSettings();
    if (dj.isSolo()) dj.applyDjBar(W, true, 0);
    else dj.seedLiveChord(W);
    W.band_play(1);

    clearInterval(timerId);
    timerId = setInterval(tickLoop, 4);
    if (now >= anchorTime) tickLoop();
    return true;
  }

  function tickLoop() {
    if (!isPlaying || !W) return;
    const now = getAudio().currentTime;
    if (now < lastAudioTime) return;
    stepAccumulator += now - lastAudioTime;
    lastAudioTime = now;

    const stepSec = 60 / effectiveBpm / 4;
    const phraseSteps = getPhraseBars() * 16;
    while (stepAccumulator >= stepSec) {
      const stepTime = now - stepAccumulator + stepSec;
      stepAccumulator -= stepSec;
      if (queuedChange && stepTime >= queuedChange.targetTime - 1e-9) {
        const { part, onEnd } = queuedChange;
        queuedChange = null;
        if (part.toUpperCase().startsWith('END')) {
          beginEndingFade(onEnd, 2);
        } else {
          applyVariationEnergy(part);
        }
      }

      const beatStep = stepCounter % 16;
      if (beatStep === 0) bassThisBar = false;
      if (dj.isSolo() && stepCounter > 0 && beatStep === 0) dj.applyDjBar(W, true, Math.floor(stepCounter / 16));

      // Only trigger auto-fill at the end of a full 4/8-bar phrase if no fill/break ran recently
      if (!fadeTimer && fillStepsRemaining === 0 && breakStepsRemaining === 0
        && stepCounter > 0 && (stepCounter % phraseSteps === phraseSteps - 8)
        && (stepCounter - lastFillStep >= phraseSteps)
        && (settings.danzai.vary ?? 24) > 0) {
        lastFillStep = stepCounter;
        W.band_knob(2, Math.min(110, (settings.danzai.wild ?? 20) + 48));
        W.band_knob(5, Math.min(127, (settings.danzai.vary ?? 24) + 24));
        fillStepsRemaining = 8;
      }

      silentSteps++; hatThisStep = false; kickThisStep = false;
      W.band_step();

      if (!(getMuteMask() & FMAI_MUTE_DRUMS)) {
        if (beatStep % 8 === 0 && !kickThisStep) out.drumHit(0, Math.round(100 * DRUM_VELOCITY[activeVariation]), 0, effectiveBpm);
        const extraHat = activeVariation === 'ARRC' ? beatStep % 8 === 6 : activeVariation === 'ARRD' && beatStep % 4 === 2;
        if ((beatStep % 4 === 0 || extraHat) && !hatThisStep) out.drumHit(3, extraHat && activeVariation === 'ARRC' ? 40 : 48, 0, effectiveBpm);
      }

      if (!(getMuteMask() & FMAI_MUTE_BASS) && liveChord.hasBeenSet && !bassThisBar && (beatStep === 0 || beatStep === 8)) {
        out.pulseFallbackBass(liveChord, effectiveBpm);
      }

      stepCounter++;
      if (settings.danzai.watchdog && silentSteps >= 32) {
        silentSteps = 0;
        W.band_knob(1, Math.max(96, ENERGY[activeVariation]));
        W.band_knob(2, Math.min(32, settings.danzai.wild ?? 20));
        if (dj.hasSeed()) dj.writeSeedToWasm(W, 16);
      }
      if (fillStepsRemaining > 0 && --fillStepsRemaining === 0) {
        W.band_knob(2, Math.min(32, settings.danzai.wild ?? 20));
        W.band_knob(1, ENERGY[activeVariation]);
        W.band_knob(5, 0);
      }
      if (breakStepsRemaining > 0 && --breakStepsRemaining === 0) {
        W.band_mute(getMuteMask());
      }
    }
  }

  function stop() {
    isPlaying = false;
    clearInterval(timerId);
    clearInterval(fadeTimer);
    fadeTimer = null; timerId = null; queuedChange = null; fillStepsRemaining = 0; breakStepsRemaining = 0;
    out.cancelDrums(); out.releasePad(); out.releaseSounding();
    W?.band_play(0);
    synth.allNotesOff();
    out.setMasterFade(1);
  }

  return {
    hasMidi: () => activeStyleIdx !== null,
    hasSection: (part) => activeStyleIdx !== null && /^(ARR[A-H]|FIL[A-H]|BRK[A-H]|END[123])(?:_1)?$/i.test(part),
    selectAiStyle,
    clearAiStyle: () => { stop(); activeStyleIdx = null; },
    syncSettings,
    setSoloMode: (active) => dj.setSoloMode(W, isPlaying, stepCounter, active),
    scheduleChordProPhrase: (events32) => dj.schedulePhrase(W, events32),
    setChord: (type, root, bass) => dj.setLiveChord(W, isPlaying, type, root, bass),
    releaseLiveChordMode: () => dj.releaseLiveMode(),
    setKnob: (id, val) => W?.band_knob(id, val),
    muteParts: (mask) => { extraMuteMask = mask; W?.band_mute(getMuteMask()); },
    start,
    playTransitionMidBar: (fillPart, returnPart, barStartTime, barDuration) => {
      if (!isPlaying) return false;
      applyVariationEnergy(fillPart);
      const now = getAudio().currentTime;
      const targetTime = barStartTime + (Math.floor((now - barStartTime) / barDuration) + 1) * barDuration;
      queuedChange = { part: returnPart, targetTime, onEnd: null };
      return true;
    },
    queueSectionAtTime: (part, targetTime, onEnd = null) => {
      queuedChange = { part, targetTime, onEnd };
      return true;
    },
    setBpm: (bpm) => { effectiveBpm = bpm; W?.band_knob(3, Math.min(127, Math.max(0, bpm - 60))); },
    stop,
  };
}
