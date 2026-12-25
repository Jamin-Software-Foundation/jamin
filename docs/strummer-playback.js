// docs/strummer-playback.js
import { guitarChords, ARPEGGIO_SEQUENCES, resolveSixStringVoicing } from './guitar-voicing.js';

export function resolveVoicingForMask(mask, transpose) {
  const def = guitarChords[mask];
  return def ? resolveSixStringVoicing(def, transpose) : null;
}

export function performPatternStep(engine, voicing, isBarDownbeat = true, velocityOverride = null) {
  if (!voicing || !engine.playMode) return;
  const baseVel = Number.isInteger(velocityOverride) ? velocityOverride : null;
  const isArpMode = Boolean(ARPEGGIO_SEQUENCES[engine.playMode]);

  if (engine.playMode === 'STRUMSEQ') {
    if (!engine.clock.isRunning) {
      engine.clock.startClock(
        () => engine.getActiveVoicing(),
        () => engine.getNextActiveVoicing?.() || null
      );
    }
    return;
  }

  if (engine.playMode === 'BOOM_CHICK') {
    if (isBarDownbeat) {
      const bass = voicing.bassString;
      const alt = Math.min(5, bass + 1);
      const idx = (engine.boomChickToggle && voicing.strings.at(alt) !== null) ? alt : bass;
      engine.voice.pluckString(idx, voicing.strings.at(idx), baseVel ?? 102);
      engine.boomChickToggle = !engine.boomChickToggle;
    } else {
      engine.voice.strumChord(voicing, {
        direction: 'up',
        velocity: baseVel ?? 88,
        spreadMs: 30,
        subset: 'treble'
      });
    }
    return;
  }

  if (isArpMode) {
    const bank = ARPEGGIO_SEQUENCES[engine.playMode];
    const seq = bank.at(engine.currentVariation % bank.length);
    if (isBarDownbeat) {
      engine.arpStep = 1 % seq.length;
      engine.voice.pluckString(voicing.bassString, voicing.strings.at(voicing.bassString), baseVel ?? 100);
    } else {
      const token = seq.at(engine.arpStep % seq.length);
      const idx = token === 'bass' ? voicing.bassString : token;
      const validIdx = voicing.strings.at(idx) !== null ? idx : voicing.bassString;
      engine.voice.pluckString(validIdx, voicing.strings.at(validIdx), baseVel ?? 86);
      engine.arpStep = (engine.arpStep + 1) % seq.length;
    }
    return;
  }

  engine.voice.strumChord(voicing, {
    direction: isBarDownbeat ? 'down' : 'up',
    velocity: baseVel ?? (isBarDownbeat ? 102 : 88),
    spreadMs: 32,
    subset: isBarDownbeat ? 'all' : 'treble'
  });
}

export function applyExternalChord(engine, chordDef, { playVoice1 = true, playVoice2 = true, isBarDownbeat = true } = {}) {
  if (!chordDef) {
    engine.externalChordDef = null;
    engine.stop();
    return;
  }

  if (engine.clock.barStartTimeSec === null) engine.clock.syncBarStart();
  if (engine.externalChordDef) {
    engine.voice.releasePreviousStringsAfter((60 * 1000) / engine.clock.bpm);
  }

  engine.externalChordDef = chordDef;
  engine.boomChickToggle = false;
  engine.arpStep = 0;

  const voicing = engine.getActiveVoicing();
  if (!voicing) return;

  if (playVoice2) engine.voice.playPadChord(voicing);
  else engine.voice.stopPadChord();

  if (playVoice1) performPatternStep(engine, voicing, isBarDownbeat);
}

export function performManualStrum(engine, direction, velocityOverride = null) {
  const isArpMode = Boolean(ARPEGGIO_SEQUENCES[engine.playMode]);
  const baseVel = Number.isInteger(velocityOverride) ? velocityOverride : null;
  const padVel = baseVel !== null ? Math.max(28, Math.min(115, Math.round(baseVel * 0.65))) : null;

  if (!engine.autoHold && engine.currentFretMask === 0) {
    if (engine.onNoFretStrum(direction)) return engine.emitState();

    if (isArpMode && engine.lastValidVoicing) {
      engine.voice.playPadChord(engine.lastValidVoicing, false, padVel);
      engine.voice.strumChord(engine.lastValidVoicing, {
        direction,
        velocity: baseVel ?? (direction === 'down' ? 100 : 84),
        spreadMs: direction === 'down' ? 36 : 22,
        subset: direction === 'down' ? 'all' : 'top3'
      });
    } else {
      engine.committedChordMask = 0;
      engine.voice.stopPadChord();
      engine.voice.triggerGuitarNoise(direction, engine.lastValidVoicing, engine.clock.bpm, baseVel);
    }
    return engine.emitState();
  }

  const targetMask = engine.currentFretMask > 0 ? engine.currentFretMask : (engine.autoHold ? engine.pendingChordMask : 0);
  if (!targetMask || !guitarChords[targetMask]) {
    engine.voice.stopPadChord();
    engine.voice.triggerGuitarNoise(direction, engine.lastValidVoicing, engine.clock.bpm, baseVel);
    return engine.emitState();
  }

  const chordChanged = targetMask !== engine.committedChordMask;
  if (!chordChanged && engine.playMode === 'STRUMSEQ' && engine.autoStrum && engine.autoHold && engine.clock.isRunning) {
    return;
  }

  if (engine.clock.barStartTimeSec === null) engine.clock.syncBarStart();
  if (chordChanged) {
    if (engine.autoHold && engine.committedChordMask) {
      engine.voice.releasePreviousStringsAfter((60 * 1000) / engine.clock.bpm);
    }
    engine.committedChordMask = targetMask;
    engine.boomChickToggle = false;
    engine.arpStep = 0;
    engine.onChordCommit(guitarChords[targetMask]);
  }

  const voicing = engine.getCommittedVoicing();
  engine.voice.playPadChord(voicing, false, padVel);

  if (engine.playMode === 'STRUMSEQ') {
    if (engine.autoStrum) {
      if (engine.autoHold) {
        if (!engine.clock.isRunning) engine.syncClock();
      } else {
        if (!engine.externalClockLocked) engine.clock.syncBarStart(engine.clock.nowSec());
        engine.clock.startClock(() => engine.getCommittedVoicing());
      }
    } else {
      engine.voice.strumChord(voicing, {
        direction,
        velocity: baseVel ?? (direction === 'down' ? 105 : 92),
        spreadMs: direction === 'down' ? 36 : 28,
        subset: direction === 'down' ? 'all' : 'treble'
      });
    }
  } else {
    performPatternStep(engine, voicing, direction === 'down', baseVel);
  }

  engine.emitState();
}
