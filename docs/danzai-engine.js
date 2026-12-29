// docs/danzai-engine.js
import { settings } from './settings.js';
import { DANZAI_STYLES } from './danzai-maps.js';
import { createDanZaiOutput } from './danzai-output.js';
import { createDanZaiDjController } from './danzai-dj.js';

export { DANZAI_STYLES };

const FMAI_MUTE_DRUMS = 1;
const FMAI_MUTE_MELODY = 8;
const VARY_OFFSETS = { ARRA: -8, ARRB: 0, ARRC: 8, ARRD: 16 };
// ARRA shares ARRB's groove energy: at lower energy the model drops the beat
const ENERGY = { ARRA: 64, ARRB: 64, ARRC: 96, ARRD: 127 };
const ARRA_DRUM_VOICES = new Set([0, 1, 2, 3]); // kick, snare, clap, closed hat
const DRUM_VELOCITY = { ARRA: 0.85, ARRB: 0.9, ARRC: 0.95, ARRD: 1 };

export function createDanZaiEngine({ getAudio, synth, logger, getBand = () => null }) {
  let W = null;
  let activeStyleIdx = null;
  let isPlaying = false;
  let effectiveBpm = 120;
  let activeVariation = 'ARRA';

  let lastAudioTime = 0;
  let stepAccumulator = 0;
  let stepCounter = 0;
  let timerId = null;
  let queuedChange = null;
  let fillStepsRemaining = 0;
  let silentSteps = 0;
  let extraMuteMask = 0;
  let hatThisStep = false;
  let kickThisStep = false;
  let endingTimer = null;

  const liveChord = { type: 'Maj', root: 0, bass: 0, hasBeenSet: false };
  const out = createDanZaiOutput({ synth });
  const dj = createDanZaiDjController({ out, liveChord });

  function getMuteMask() {
    return extraMuteMask | (settings.danzai.muteMelody ? FMAI_MUTE_MELODY : 0);
  }

  function getScaledVary(partName = activeVariation) {
    const base = settings.danzai.vary ?? 24;
    const key = String(partName).toUpperCase().slice(0, 4);
    return Math.min(127, Math.max(0, base + (VARY_OFFSETS[key] ?? 0)));
  }

  function syncSettings() {
    if (!W) return;
    W.band_knob(2, settings.danzai.wild);
    W.band_knob(5, getScaledVary(activeVariation));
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

    const env = {
      fill_rect() {},
      drum_hit: (v, vel, late) => {
        silentSteps = 0;
        if (activeVariation === 'ARRA' && !ARRA_DRUM_VOICES.has(v)) return;
        if (v === 0) kickThisStep = true;
        if (v === 3 || v === 4) hatThisStep = true;
        const scaled = Math.max(1, Math.min(127, Math.round(vel * DRUM_VELOCITY[activeVariation])));
        out.drumHit(v, scaled, late, effectiveBpm);
      },
      note_on: (part, note, vel) => {
        if (part === 1 && settings.danzai.muteMelody) return;
        silentSteps = 0;
        out.noteOn(part, note, vel, liveChord, false);
      },
      note_off: (part, note) => out.noteOff(part, note),
      wobble() {},
      one_shot() {},
      sound: (slot, family) => out.setSlotFamily(slot, family),
      shape: (part, tone, slide) => out.shape(part, tone, slide),
      knob: (which, val) => out.knob(which, val),
      end_move: (kind) => synth.setStemMutes({ drumMuted: kind === 5, bassMuted: false, chordMuted: false }),
    };

    const bytes = await (await fetch('./vendor/danzai/fmai.wasm')).arrayBuffer();
    W = (await WebAssembly.instantiate(bytes, { env })).instance.exports;
    logger?.('DanZai FM-AI WASM neural network loaded.');
  }

  async function selectAiStyle(styleIdx, rootDirJson, isSolo = false) {
    stop();
    await ensureWasmReady(rootDirJson);
    activeStyleIdx = styleIdx;
    activeVariation = 'ARRA';
    dj.reset(isSolo);

    synth.setStemMutes({ drumMuted: false, bassMuted: false, chordMuted: false });
    out.resetPrograms();

    // Use deterministic seed in Band Mode so all peers generate identical AI grooves locally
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
    if (p.startsWith('ARR')) {
      const variation = p.slice(0, 4);
      if (!(variation in ENERGY)) return;
      activeVariation = variation;
      fillStepsRemaining = 0;
      W.band_knob(1, ENERGY[activeVariation]);
      W.band_knob(2, settings.danzai.wild);
      W.band_knob(5, getScaledVary(activeVariation));
    } else if (p.startsWith('FIL') || p.startsWith('BRK')) {
      W.band_knob(2, 110);
      W.band_knob(5, Math.min(127, getScaledVary(activeVariation) + 24));
      fillStepsRemaining = 8;
    }
  }

  function start(part = 'ARRA', bpm = 120, startTimeSec = null) {
    if (activeStyleIdx === null || !W || !synth.isReady()) return false;
    effectiveBpm = bpm;
    silentSteps = 0;
    stepCounter = 0;
    W.band_knob(3, Math.min(127, Math.max(0, bpm - 60)));
    applyVariationEnergy(part.startsWith('ARR') ? part : 'ARRA');

    const now = getAudio().currentTime;
    const anchorTime = startTimeSec ?? now;
    const stepSec = 60 / effectiveBpm / 4;

    isPlaying = true;
    lastAudioTime = anchorTime;
    stepAccumulator = stepSec;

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
    const dt = now - lastAudioTime;
    lastAudioTime = now;

    const stepSec = 60 / effectiveBpm / 4;
    stepAccumulator += dt;
    while (stepAccumulator >= stepSec) {
      const stepTime = now - stepAccumulator + stepSec;
      stepAccumulator -= stepSec;
      if (queuedChange && stepTime >= queuedChange.targetTime - 1e-9) {
        const { part, onEnd } = queuedChange;
        queuedChange = null;
        applyVariationEnergy(part);
        if (part.startsWith('END') && onEnd) {
          endingTimer = setTimeout(() => { stop(); onEnd(); }, (60 / effectiveBpm) * 4000);
        }
      }
      if (dj.isSolo() && stepCounter > 0 && (stepCounter % 16 === 0)) {
        dj.applyDjBar(W, true, Math.floor(stepCounter / 16));
      }
      silentSteps++;
      hatThisStep = false;
      kickThisStep = false;
      W.band_step();
      const beatStep = stepCounter % 16;
      if (!(getMuteMask() & FMAI_MUTE_DRUMS)) {
        // Steady pulse: kick on beats 1 and 3, hat on every beat
        if (beatStep % 8 === 0 && !kickThisStep) {
          out.drumHit(0, Math.round(100 * DRUM_VELOCITY[activeVariation]), 0, effectiveBpm);
        }
        // ARRC: "and" of beats 2 and 4; ARRD: every offbeat eighth
        const extraHat = activeVariation === 'ARRC' ? beatStep % 8 === 6
          : activeVariation === 'ARRD' && beatStep % 4 === 2;
        if ((beatStep % 4 === 0 || extraHat) && !hatThisStep) {
          out.drumHit(3, extraHat && activeVariation === 'ARRC' ? 40 : 48, 0, effectiveBpm);
        }
      }
      stepCounter++;

      if (settings.danzai.watchdog && silentSteps >= 16) {
        silentSteps = 0;
        W.band_knob(1, 127);
        W.band_knob(2, 72);
        if (dj.hasSeed()) dj.writeSeedToWasm(W, 0);
        fillStepsRemaining = 4;
      }
      if (fillStepsRemaining > 0 && --fillStepsRemaining === 0) {
        W.band_knob(2, settings.danzai.wild);
        W.band_knob(1, ENERGY[activeVariation]);
        W.band_knob(5, getScaledVary(activeVariation));
      }
    }
  }

  function stop() {
    isPlaying = false;
    clearInterval(timerId);
    clearTimeout(endingTimer);
    endingTimer = null;
    timerId = null;
    queuedChange = null;
    fillStepsRemaining = 0;
    out.cancelDrums();
    out.releasePad();
    out.releaseSounding();
    W?.band_play(0);
    synth.allNotesOff();
  }

  return {
    hasMidi: () => activeStyleIdx !== null,
    hasSection: (part) => activeStyleIdx !== null && /^(ARR[ABCD]|FIL[ABCD]|BRK[ABCD]|END[123])(?:_1)?$/i.test(part),
    selectAiStyle,
    clearAiStyle: () => { stop(); activeStyleIdx = null; },
    syncSettings,
    setSoloMode: (active) => dj.setSoloMode(W, isPlaying, stepCounter, active),
    scheduleChordProPhrase: (events32, vary = getScaledVary(activeVariation)) => dj.schedulePhrase(W, events32, vary),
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
    queueSectionAtTime: (part, targetTime, onEnd = null) => { queuedChange = { part, targetTime, onEnd }; return true; },
    setBpm: (bpm) => { effectiveBpm = bpm; W?.band_knob(3, Math.min(127, Math.max(0, bpm - 60))); },
    stop,
  };
}
