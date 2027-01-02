// docs/audio-markov-voice.js
export const STEPS = 16;
export const STEMS = Array.of('drums', 'bass', 'chords');
const QUALITIES = Array.of('MAJ', 'MIN', 'SUS4');
const ATTACK_SEC = 0.003;
const RELEASE_SEC = 0.020;

const SECTION_DYNAMICS = {
  INT1: 0.95,
  INT2: 0.85,
  INT3: 0.90,
  ARRA: 0.85,
  ARRB: 0.95,
  ARRC: 1.05,
  ARRD: 1.15,
  FILA: 1.05,
  FILB: 1.05,
  FILC: 1.10,
  FILD: 1.15,
  END1: 1.10,
  END2: 1.05,
  END3: 1.00
};

const VAR_BANK_INDEX = {
  ARRA: 0, FILA: 0, BRKA: 0, ARRE: 0,
  ARRB: 1, FILB: 1, BRKB: 1, ARRF: 1,
  ARRC: 2, FILC: 2, BRKC: 2, ARRG: 2,
  ARRD: 3, FILD: 3, BRKD: 3, ARRH: 3
};

export function normalizeChordType(rawType) {
  const t = String(rawType || 'MAJ').trim().toUpperCase();
  if (t === '' || t === 'M' || t === 'MAJOR') return 'MAJ';
  if (t === 'MINOR' || t === 'MIN' || rawType === 'm') return 'MIN';
  if (t === 'M7' || t === 'MAJOR7') return 'MAJ7';
  if (t === 'MINOR7' || rawType === 'm7') return 'MIN7';
  if (t === 'DOM7') return '7';
  if (t === 'SUS') return 'SUS4';
  return t;
}

export function stopVoiceSmoothly(ctx, voice, whenSec, releaseTail = RELEASE_SEC) {
  if (!voice) return;
  try {
    if (voice.env.gain.cancelAndHoldAtTime) {
      voice.env.gain.cancelAndHoldAtTime(whenSec);
    } else {
      voice.env.gain.cancelScheduledValues(whenSec);
      voice.env.gain.setValueAtTime(voice.env.gain.value, whenSec);
    }
    voice.env.gain.linearRampToValueAtTime(0, whenSec + releaseTail);
    voice.src.stop(whenSec + releaseTail + 0.01);
  } catch {}
}

export function scheduleStemBarVoice({
  ctx,
  outputNode,
  manifest,
  item,
  stem,
  grainRef,
  section,
  chord,
  targetBpm,
  startBeatStep,
  whenSec,
  fineOffsetSec = 0,
  prevVoice = null
}) {
  if ((section === 'INT2' || section === 'INT3') && stem === 'bass') {
    stopVoiceSmoothly(ctx, prevVoice, whenSec, RELEASE_SEC);
    return null;
  }

  const { meta, buffer } = item;
  const sourceBpm = meta.sourceBpm || manifest.bpm || 120;
  const rate = targetBpm / sourceBpm;
  const exactSemis = 12 * Math.log2(rate);
  const semitoneShift = Math.round(exactSemis);
  let residualCents = -(exactSemis - semitoneShift) * 100;

  const singleBarSec = buffer.duration / Math.max(1, meta.sliceCount);
  const stepOffsetSec = ((singleBarSec / STEPS) * startBeatStep) + (fineOffsetSec * rate);
  const barMultiplier = (section === 'END1' && stem === 'drums') ? 2 : 1;
  const remainingBarSec = Math.max(0.05, (singleBarSec * barMultiplier) - stepOffsetSec);

  let sliceStartSec = 0;
  if (stem === 'drums') {
    const dSlice = grainRef.fixedSliceIdx ?? 0;
    sliceStartSec = dSlice * singleBarSec;
  } else if (stem === 'bass' || stem === 'chords') {
    const rules = manifest.slashChordRules || {};
    const rule = rules[chord.type] || rules.MAJ;

    const rawRoot = (((stem === 'bass'
      ? (chord.bass !== chord.root ? chord.bass : (chord.root + rule.bassOffset))
      : (chord.root + rule.chordOffset)) % 12) + 12) % 12;

    const qualName = stem === 'bass' ? rule.bassQual : rule.chordQual;
    const layout = manifest.stemLayouts?.[stem] || {};
    const qualList = layout.qualities || QUALITIES;
    const qualIdx = Math.max(0, qualList.indexOf(qualName));
    const compensatedKey = (((rawRoot - semitoneShift) % 12) + 12) % 12;

    const baseSlices = stem === 'bass' ? 24 : 36;
    const numVars = Math.max(1, meta.variations || Math.round(meta.sliceCount / baseSlices) || 1);
    const varIdx = (VAR_BANK_INDEX[section] ?? 0) % numVars;
    const varSliceOffset = varIdx * baseSlices;

    const activeSlotMap = meta.slotMaps?.[section] || meta.slotMap;
    if (activeSlotMap) {
      const slot = activeSlotMap[(compensatedKey * 3) + qualIdx] || { sliceIdx: 0, pitchShift: 0 };
      sliceStartSec = (varSliceOffset + slot.sliceIdx) * singleBarSec;
      residualCents += (slot.pitchShift * 100);
    } else {
      const sliceIndex = layout.keyOrder === 'quality-first'
        ? (qualIdx * 12) + compensatedKey
        : (compensatedKey * qualList.length) + qualIdx;
      sliceStartSec = (varSliceOffset + sliceIndex) * singleBarSec;
    }
  }

  const bufferOffset = sliceStartSec + stepOffsetSec;
  const dynScale = SECTION_DYNAMICS[section] || 1.0;
  const stemBalance = stem === 'drums' ? 1.15 : stem === 'bass' ? 1.05 : 0.70;
  const peakGain = (meta.gainNorm ?? 1.0) * stemBalance * dynScale;
  const playDur = remainingBarSec / rate;
  const relTail = section === 'END1' ? 0.080 : RELEASE_SEC;
  const isHarmonic = stem === 'bass' || stem === 'chords';

  stopVoiceSmoothly(ctx, prevVoice, whenSec, stem === 'drums' ? 0.045 : RELEASE_SEC);

  const src = ctx.createBufferSource();
  const env = ctx.createGain();

  src.buffer = buffer;
  src.playbackRate.value = rate;
  if (stem !== 'drums') {
    src.detune.value = residualCents;
  }

  const stopTime = whenSec + playDur + relTail;
  env.gain.setValueAtTime(0, whenSec);

  if (section === 'INT1' && isHarmonic) {
    const swellTarget = peakGain * 0.65;
    env.gain.linearRampToValueAtTime(swellTarget, Math.max(whenSec + ATTACK_SEC, whenSec + playDur - relTail));
    env.gain.linearRampToValueAtTime(0, stopTime);
  } else if (section === 'END1' && isHarmonic) {
    const holdEnd = whenSec + Math.min(playDur * 0.20, 0.25);
    const fadeOutEnd = whenSec + Math.min(playDur, 1.15);
    env.gain.linearRampToValueAtTime(peakGain, whenSec + ATTACK_SEC);
    env.gain.setValueAtTime(peakGain, Math.max(whenSec + ATTACK_SEC, holdEnd));
    env.gain.linearRampToValueAtTime(0, fadeOutEnd);
  } else {
    env.gain.linearRampToValueAtTime(peakGain, whenSec + ATTACK_SEC);
    env.gain.setValueAtTime(peakGain, Math.max(whenSec + ATTACK_SEC, whenSec + playDur - relTail));
    env.gain.linearRampToValueAtTime(0, stopTime);
  }

  src.connect(env).connect(outputNode);
  const readDur = Math.min(buffer.duration - bufferOffset, remainingBarSec + (relTail * rate));
  src.start(whenSec, bufferOffset, readDur);
  src.stop(stopTime + 0.01);

  return { src, env };
}
