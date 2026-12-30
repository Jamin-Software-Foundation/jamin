// docs/danzai-output.js
import { KETRON_CHANNELS } from './kst-midi-synth.js';
import { settings } from './settings.js';
import {
  GM_DRUM_NOTES,
  GM_BASS_PROGRAMS,
  GM_SYNTH_PROGRAMS,
  snapToChordTones,
  buildChordSeedVoicing
} from './danzai-maps.js';

export function createDanZaiOutput({ synth }) {
  const CH_DRUMS = KETRON_CHANNELS.DRUMS[1] ?? 9;
  const CH_BASS  = KETRON_CHANNELS.BASS[0] ?? 4;
  const CH_LEAD  = KETRON_CHANNELS.CHORDS[1] ?? 3;
  const CH_CHORD = KETRON_CHANNELS.CHORDS[0] ?? 2;
  const CH_PAD   = KETRON_CHANNELS.CHORDS[2] ?? 5; // Anti-gap sustain pad

  const programs = { bass: 33, lead: 81, chord: 89 };
  const soundingMap = new Map();
  const pendingDrums = new Set();
  const drumOffTimers = new Map();
  let fallbackBassTimer = null;
  let fallbackBassNote = null;
  let padNotes = Array.of();
  let fadeGain = 1;

  function applyChannelVolumes() {
    const scale = v => Math.max(0, Math.min(127, Math.round(v * fadeGain)));
    for (const ch of KETRON_CHANNELS.DRUMS) synth.controllerChange(ch, 7, scale(115));
    for (const ch of KETRON_CHANNELS.BASS) synth.controllerChange(ch, 7, scale(120));
    for (const ch of KETRON_CHANNELS.CHORDS) synth.controllerChange(ch, 7, scale(108));
  }

  function setMasterFade(ratio) {
    fadeGain = Math.max(0, Math.min(1, ratio));
    applyChannelVolumes();
  }

  function applyPrograms() {
    const ai = settings.danzai;
    synth.programChange(CH_DRUMS, ai.drumProgram >= 0 ? ai.drumProgram : 0);
    const bassProg = ai.bassProgram >= 0 ? ai.bassProgram : programs.bass;
    const leadProg = ai.leadProgram >= 0 ? ai.leadProgram : programs.lead;
    const chordProg = ai.chordProgram >= 0 ? ai.chordProgram : programs.chord;

    for (const ch of KETRON_CHANNELS.BASS) {
      synth.programChange(ch, bassProg);
      synth.controllerChange(ch, 74, 92);
    }
    synth.programChange(CH_LEAD, leadProg);
    synth.programChange(CH_PAD, ai.gapProgram ?? 89);
    for (const ch of KETRON_CHANNELS.CHORDS) {
      if (ch !== CH_LEAD && ch !== CH_PAD) synth.programChange(ch, chordProg);
    }
    applyChannelVolumes();
  }

  function setSlotFamily(slot, family) {
    if (slot === 1) programs.bass = GM_BASS_PROGRAMS[family] ?? 33;
    else if (slot === 2) programs.lead = GM_SYNTH_PROGRAMS[family] ?? 81;
    else if (slot === 3) programs.chord = GM_SYNTH_PROGRAMS[family] ?? 89;
    applyPrograms();
  }

  function releasePad() {
    for (const n of padNotes) synth.noteOff(CH_PAD, n);
    padNotes = Array.of();
  }

  function updatePad(isPlaying, liveChord, soloActive = false) {
    releasePad();
    if (!isPlaying || soloActive || !liveChord.hasBeenSet || !settings.danzai.fillGaps) return;
    padNotes = buildChordSeedVoicing(liveChord.type, liveChord.root, liveChord.bass);
    const vel = settings.danzai.gapVelocity ?? 54;
    for (const n of padNotes) synth.noteOn(CH_PAD, n, vel);
  }

  function releaseSounding() {
    if (fallbackBassTimer) {
      clearTimeout(fallbackBassTimer);
      fallbackBassTimer = null;
    }
    if (fallbackBassNote !== null) {
      synth.noteOff(CH_BASS, fallbackBassNote);
      fallbackBassNote = null;
    }
    for (const { ch, note } of soundingMap.values()) synth.noteOff(ch, note);
    soundingMap.clear();
  }

  function pulseFallbackBass(liveChord, effectiveBpm) {
    if (fallbackBassTimer) {
      clearTimeout(fallbackBassTimer);
      fallbackBassTimer = null;
    }
    if (fallbackBassNote !== null) {
      synth.noteOff(CH_BASS, fallbackBassNote);
      fallbackBassNote = null;
    }
    const octShift = settings.danzai.bassOctaveShift ?? 0;
    const note = snapToChordTones(36 + ((liveChord.bass ?? liveChord.root) % 12), true, liveChord, octShift);
    fallbackBassNote = note;
    synth.noteOn(CH_BASS, note, 102);
    const holdMs = Math.max(140, Math.round((60 / effectiveBpm) * 650));
    fallbackBassTimer = setTimeout(() => {
      if (fallbackBassNote !== null) {
        synth.noteOff(CH_BASS, fallbackBassNote);
        fallbackBassNote = null;
      }
      fallbackBassTimer = null;
    }, holdMs);
  }

  function drumHit(voice, velocity, late, effectiveBpm) {
    const note = GM_DRUM_NOTES[voice] ?? 36;
    const fire = () => {
      if (drumOffTimers.has(note)) {
        clearTimeout(drumOffTimers.get(note));
        synth.noteOff(CH_DRUMS, note);
      }
      synth.noteOn(CH_DRUMS, note, velocity);
      drumOffTimers.set(note, setTimeout(() => {
        drumOffTimers.delete(note);
        synth.noteOff(CH_DRUMS, note);
      }, 45));
    };
    if (late) {
      const timer = setTimeout(() => { pendingDrums.delete(timer); fire(); }, (60 / effectiveBpm / 4) * 500);
      pendingDrums.add(timer);
    }
    else fire();
  }

  function cancelDrums() {
    for (const timer of pendingDrums) clearTimeout(timer);
    pendingDrums.clear();
    for (const [note, timer] of drumOffTimers) {
      clearTimeout(timer);
      synth.noteOff(CH_DRUMS, note);
    }
    drumOffTimers.clear();
  }

  function noteOn(part, midiNote, velocity, liveChord, soloActive = false) {
    const isBass = part === 0;
    const ch = isBass ? CH_BASS : part === 1 ? CH_LEAD : CH_CHORD;
    const octShift = isBass ? (settings.danzai.bassOctaveShift ?? 0) : 0;
    const finalNote = soloActive ? (midiNote + (octShift ? 12 : 0)) : snapToChordTones(midiNote, isBass, liveChord, octShift);
    const finalVel = isBass ? Math.min(127, Math.max(96, Math.round(velocity * 1.3))) : velocity;
    const key = `${part}:${midiNote}`;
    const prev = soundingMap.get(key);
    if (prev) synth.noteOff(prev.ch, prev.note);
    soundingMap.set(key, { ch, note: finalNote, startedAt: performance.now() });
    synth.noteOn(ch, finalNote, finalVel);
  }

  function noteOff(part, midiNote) {
    const key = `${part}:${midiNote}`;
    const active = soundingMap.get(key);
    if (!active) return;
    soundingMap.delete(key);
    if (part === 0) {
      const elapsed = performance.now() - (active.startedAt || 0);
      const remaining = Math.max(0, 140 - elapsed);
      if (remaining > 10) {
        setTimeout(() => synth.noteOff(active.ch, active.note), remaining);
        return;
      }
    }
    synth.noteOff(active.ch, active.note);
  }

  function shape(part, tone, slide) {
    const ch = part === 0 ? CH_BASS : part === 1 ? CH_LEAD : CH_CHORD;
    synth.controllerChange(ch, 65, slide ? 127 : 0);
    if (tone > 0) {
      const minCutoff = part === 0 ? 72 : 40;
      synth.controllerChange(ch, 74, Math.min(127, minCutoff + tone * 5));
    }
  }

  function knob(which, value) {
    const ch = which === 0 ? CH_BASS : CH_CHORD;
    const scaled = which === 0 ? Math.min(127, Math.max(72, value)) : value;
    synth.controllerChange(ch, 74, scaled);
  }

  return {
    resetPrograms: () => { programs.bass = 33; programs.lead = 81; programs.chord = 89; setMasterFade(1); },
    setMasterFade,
    applyPrograms,
    setSlotFamily,
    updatePad,
    releasePad,
    releaseSounding,
    pulseFallbackBass,
    drumHit,
    cancelDrums,
    noteOn,
    noteOff,
    shape,
    knob,
  };
}
