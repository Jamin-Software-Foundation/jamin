// docs/dual-guitar-voice.js

export function createControllerVoiceRouting(voice, clearMidiNotes) {
  let guitar = false, midi = false, band = false, split = false, padEnabled = true;

  function update() {
    const nextSplit = !band && guitar && midi;
    if (nextSplit !== split) clearMidiNotes();
    split = nextSplit;
    const nextPadEnabled = !band && !split;
    if (nextPadEnabled !== padEnabled) voice.setPadEnabled(nextPadEnabled);
    padEnabled = nextPadEnabled;
  }

  return {
    setGuitarConnected(value) { guitar = value; update(); },
    setMidiConnected(value) { midi = value; update(); },
    setBandMode(value) { band = value; update(); },
    getVoiceIndex() { return band || split ? 1 : null; }
  };
}

export class DualGuitarVoice {
  constructor(voicesApi = null, onVoiceMute = () => {}) {
    this.voices = voicesApi;
    this.onVoiceMute = onVoiceMute;
    this.mutes = { guitar: false, pad: false };

    this.activeStrings = Array.of(null, null, null, null, null, null);
    this.stringTimers = Array.of(null, null, null, null, null, null);
    this.stringRevisions = Array.of(0, 0, 0, 0, 0, 0);
    this.pendingStrums = new Set();
    this.chordReleaseTimers = new Set();
    this.activePadNotes = Array.of();
    this.currentPadKey = null;

    this.noiseMode = 'MUTED_SYNC'; // 'MUTED_SYNC' | 'DEDICATED_MIDI'
    this.noiseMidiNotes = { down: 84, up: 86 };
    this.padVelocity = 62;
    this.padEnabled = true;
  }

  setVoicesApi(voicesApi) { this.voices = voicesApi; }

  setPadEnabled(enabled) {
    if (!enabled) this.stopPadChord();
    this.padEnabled = enabled;
  }

  setVoiceMute(voiceKey, isMuted, notifyMixer = true) {
    if (voiceKey === 'pad' && !this.padEnabled) return;
    this.mutes[voiceKey] = isMuted;
    if (isMuted) {
      if (voiceKey === 'guitar') this.muteAllStrings();
      if (voiceKey === 'pad') this.stopPadChord();
    }
    if (notifyMixer) this.onVoiceMute(voiceKey, isMuted);
  }

  // --- Voice 1: Primary Guitar Single-String Pluck ---
  pluckString(stringIdx, midiNote, velocity, durationMs = 0) {
    if (!this.voices) return;

    clearTimeout(this.stringTimers[stringIdx]);
    this.stringTimers[stringIdx] = null;
    this.stringRevisions[stringIdx]++;
    const prevNote = this.activeStrings.at(stringIdx);
    if (prevNote !== null) {
      this.voices.noteOffVoice(0, prevNote);
      this.activeStrings[stringIdx] = null;
    }

    if (!this.mutes.guitar && midiNote !== null) {
      this.voices.noteOnVoice(0, midiNote, velocity);
      this.activeStrings[stringIdx] = midiNote;

      if (durationMs > 0) {
        this.stringTimers[stringIdx] = setTimeout(() => {
          this.stringTimers[stringIdx] = null;
          if (this.activeStrings.at(stringIdx) === midiNote) {
            this.voices.noteOffVoice(0, midiNote);
            this.activeStrings[stringIdx] = null;
          }
        }, durationMs);
      }
    }
  }

  muteAllStrings() {
    this.pendingStrums.forEach(clearTimeout);
    this.pendingStrums.clear();
    this.chordReleaseTimers.forEach(clearTimeout);
    this.chordReleaseTimers.clear();
    this.stringTimers.forEach((timer, idx) => {
      clearTimeout(timer);
      this.stringTimers[idx] = null;
    });
    if (!this.voices) return;
    this.activeStrings.forEach((note, idx) => {
      if (note !== null) {
        this.voices.noteOffVoice(0, note);
        this.activeStrings[idx] = null;
      }
    });
  }

  releasePreviousStringsAfter(delayMs) {
    this.pendingStrums.forEach(clearTimeout);
    this.pendingStrums.clear();
    const previous = this.activeStrings.map((note, idx) => ({
      note, revision: this.stringRevisions[idx]
    }));
    const timer = setTimeout(() => {
      this.chordReleaseTimers.delete(timer);
      if (!this.voices) return;
      previous.forEach(({ note, revision }, idx) => {
        if (note === null || this.stringRevisions[idx] !== revision || this.activeStrings[idx] !== note) return;
        const reused = this.activeStrings.some((active, other) =>
          other !== idx && active === note && this.stringRevisions[other] !== previous[other].revision);
        clearTimeout(this.stringTimers[idx]);
        this.stringTimers[idx] = null;
        this.activeStrings[idx] = null;
        if (!reused) this.voices.noteOffVoice(0, note);
      });
    }, delayMs);
    this.chordReleaseTimers.add(timer);
  }

  // --- Voice 2: Soft Pad / String Legato Block Chords ---
  playPadChord(voicing, forceRetrigger = false, velocityOverride = null) {
    if (!this.voices || !voicing || !this.padEnabled) return;
    if (this.mutes.pad) {
      this.stopPadChord();
      return;
    }

    const notes = Array.from(new Set(voicing.strings.filter(n => n !== null)));
    const chordKey = notes.join(',');

    if (!forceRetrigger && chordKey === this.currentPadKey && this.activePadNotes.length > 0) {
      return;
    }

    const vel = Number.isInteger(velocityOverride) ? velocityOverride : this.padVelocity;
    this.stopPadChord();
    notes.forEach(midiNote => this.voices.noteOnVoice(1, midiNote, vel));
    this.activePadNotes = notes;
    this.currentPadKey = chordKey;
  }

  stopPadChord() {
    if (!this.voices) return;
    this.activePadNotes.forEach(midiNote => this.voices.noteOffVoice(1, midiNote));
    this.activePadNotes = Array.of();
    this.currentPadKey = null;
  }

  // --- Voice 1: Physical Strumming & No-Fret Guitar Noise ---
  strumChord(voicing, { direction = 'down', velocity = 95, spreadMs = 36, subset = 'all', staccatoMs = 0 } = {}) {
    if (!voicing) return;
    let indices = Array.of(0, 1, 2, 3, 4, 5).filter(i => voicing.strings.at(i) !== null);

    if (subset === 'treble' && indices.length > 4) indices = indices.slice(-4);
    if (subset === 'top3' && indices.length > 3) indices = indices.slice(-3);
    else if (subset === 'treble' && indices.length > 4) indices = indices.slice(-4);

    if (direction === 'up') {
      indices.reverse();
      if (subset !== 'top3' && indices.length > 4) indices = indices.slice(0, 4);
    }

    const stepMs = spreadMs / Math.max(1, indices.length - 1);
    indices.forEach((strIdx, order) => {
      const delay = order === 0 ? 0 : Math.max(1, order * stepMs + (Math.random() - 0.5) * 3);
      const vel = Math.min(127, Math.max(25, velocity - order * 4));
      if (delay === 0) {
        this.pluckString(strIdx, voicing.strings.at(strIdx), vel, staccatoMs);
      } else {
        const timer = setTimeout(() => {
          this.pendingStrums.delete(timer);
          this.pluckString(strIdx, voicing.strings.at(strIdx), vel, staccatoMs);
        }, delay);
        this.pendingStrums.add(timer);
      }
    });
  }

  triggerGuitarNoise(direction, fallbackVoicing, bpm, velocityOverride = null) {
    if (this.noiseMode === 'MUTED_SYNC') {
      const sixteenthMs = (60 / bpm / 4) * 1000;
      const dampMs = Math.max(28, Math.min(65, sixteenthMs * 0.45));
      const baseNoiseVel = Number.isInteger(velocityOverride)
        ? Math.max(25, Math.round(velocityOverride * 0.65))
        : (direction === 'down' ? 68 : 54);
      this.strumChord(fallbackVoicing, {
        direction, velocity: baseNoiseVel,
        spreadMs: 18, subset: 'all', staccatoMs: dampMs
      });
    } else {
      const fxNote = direction === 'down' ? this.noiseMidiNotes.down : this.noiseMidiNotes.up;
      this.pluckString(0, fxNote, Number.isInteger(velocityOverride) ? velocityOverride : 88, 180);
    }
  }
}
