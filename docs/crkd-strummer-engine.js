// crkd-strummer-engine.js
import { guitarChords, ARPEGGIO_SEQUENCES, resolveSixStringVoicing } from './guitar-voicing.js';
import { DualGuitarVoice } from './dual-guitar-voice.js';
import { CRKDGamepadController, crkdProfile } from './crkd-gamepad.js';
import { StrumClockRunner } from './strum-clock-runner.js';
import { settings } from './settings.js';

export class CRKDStrummerEngine {
  constructor(options = {}) {
    this.externalChordDef = null;
    this.onStateChange = options.onStateChange || (() => {});
    this.onTrackMute = options.onTrackMute || (() => {});
    this.onChordCommit = options.onChordCommit || (() => {});
    this.onLogoPress = options.onLogoPress || (() => {});
    this.onStarPress = options.onStarPress || (() => {});
    this.onFillBreak = options.onFillBreak || (() => {});
    this.onRecallReg = options.onRecallReg || (() => {});
    this.onTranspose = options.onTranspose || (() => {});
    this.onOctave = options.onOctave || (() => {});
    this.onNoFretStrum = options.onNoFretStrum || (() => {});

    this.voice = new DualGuitarVoice(options.voices || null, (voiceKey, isMuted) => {
      const mixerKey = voiceKey === 'guitar' ? 'voice1' : 'voice2';
      this.onTrackMute(mixerKey, isMuted);
    });

    this.playMode = settings.guitarMode;
    this.autoStrum = settings.autoStrum;
    this.autoHold = settings.autoHold;
    this.voice.noiseMode = settings.guitarNoise;
    this.externalClockLocked = false;
    this.transpose = 0;
    this.trackMutes = { drums: false, bass: false, chords: false };

    this.currentFretMask = 0;
    this.pendingChordMask = 0;
    this.committedChordMask = 0;
    this.lastValidVoicing = resolveSixStringVoicing(Object.values(guitarChords).at(0), 0);
    this.boomChickToggle = false;
    this.arpStep = 0;
	this.currentVariation = 0;	

    this.clock = new StrumClockRunner(this.voice, () => this.emitState());
    this.gamepad = new CRKDGamepadController(options.profile || crkdProfile, {
      onLogoPress: (frets) => this.onLogoPress(frets),
      onStarPress: (frets) => this.onStarPress(frets),
      onFillBreak: (frets) => this.onFillBreak(frets),
      onRecallReg: (frets) => this.onRecallReg(frets),
      onTranspose: (d) => this.onTranspose(d),
      onOctave: (d) => this.onOctave(d),
      onTapTempo: () => { if (this.clock.registerTap()) { this.syncClock(); this.emitState(); } },
      onWhammyCommand: (mask) => {
        const command = Object.keys(settings.whammy).find(key => settings.whammy[key] === mask);
        this.executeWhammyCommand(mask === 0 ? 0 : Number(command || -1));
      },
      onFretChange: (mask) => this.handleFretChange(mask),
      onStrum: (dir) => this.handleStrum(dir),
      onStrumRelease: () => this.handleStrumRelease()
    });
  }

  setAudioContext(ctx) { if (ctx) this.clock.setAudioContext(ctx); }
  syncBarStart(tsSec) { this.clock.syncBarStart(tsSec); }
  setVariationIndex(varIdx) {this.currentVariation = Math.max(0, Math.min(7, Number(varIdx) || 0)); this.arpStep = 0; this.emitState();}
  
  stop() {
    this.externalChordDef = null;
    this.clock.stopClock();
    this.voice.muteAllStrings();
    this.voice.stopPadChord();
  }

  syncModeReverb() {
    if (!this.voice?.voices?.setVoiceReverb) return;
    const isDryRhythm = this.playMode === 'STRUMSEQ' || this.playMode === 'BOOM_CHICK';
    this.voice.voices.setVoiceReverb(0, isDryRhythm ? 8 : 38);
  }

  loadStrumSeqXML(xmlText, keepCurrentBpm = false) {
    const prevBpm = this.clock.bpm;
    if (this.clock.loadXML(xmlText)) {
      if (keepCurrentBpm) this.clock.bpm = prevBpm;
      this.syncClock();
      this.emitState();
    }
  }

  getCommittedVoicing() {
    const def = guitarChords[this.committedChordMask];
    if (!def) return null;
    this.lastValidVoicing = resolveSixStringVoicing(def, this.transpose);
    return this.lastValidVoicing;
  }

  getActiveVoicing() {
    if (this.externalChordDef) {
      this.lastValidVoicing = resolveSixStringVoicing(this.externalChordDef, this.transpose);
      return this.lastValidVoicing;
    }
    return this.getCommittedVoicing();
  }

  triggerExternalPatternStep(isBarDownbeat = true) {
    const voicing = this.getActiveVoicing();
    if (!voicing || !this.playMode) return;

    const isArpMode = Boolean(ARPEGGIO_SEQUENCES[this.playMode]);

    if (this.playMode === 'STRUMSEQ') {
      if (!this.clock.isRunning) {
        this.clock.startClock(() => this.getActiveVoicing());
      }
    } else if (this.playMode === 'BOOM_CHICK') {
      if (isBarDownbeat) {
        const bass = voicing.bassString;
        const alt = Math.min(5, bass + 1);
        const idx = (this.boomChickToggle && voicing.strings.at(alt) !== null) ? alt : bass;
        this.voice.pluckString(idx, voicing.strings.at(idx), 102);
        this.boomChickToggle = !this.boomChickToggle;
      } else {
        this.voice.strumChord(voicing, { direction: 'up', velocity: 88, spreadMs: 30, subset: 'treble' });
      }
    } else if (isArpMode) {
      const bank = ARPEGGIO_SEQUENCES[this.playMode];
      const seq = bank.at(this.currentVariation % bank.length);
      if (isBarDownbeat) {
        this.arpStep = 1 % seq.length;
        this.voice.pluckString(voicing.bassString, voicing.strings.at(voicing.bassString), 100);
      } else {
        const token = seq.at(this.arpStep % seq.length);
        const idx = token === 'bass' ? voicing.bassString : token;
        const validIdx = voicing.strings.at(idx) !== null ? idx : voicing.bassString;
        this.voice.pluckString(validIdx, voicing.strings.at(validIdx), 86);
        this.arpStep = (this.arpStep + 1) % seq.length;
      }
    } else {
      this.voice.strumChord(voicing, {
        direction: isBarDownbeat ? 'down' : 'up',
        velocity: isBarDownbeat ? 102 : 88,
        spreadMs: 32,
        subset: isBarDownbeat ? 'all' : 'treble',
      });
    }
  }

  setExternalChord(chordDef, { playVoice1 = true, playVoice2 = true, isBarDownbeat = true } = {}) {
    if (!chordDef) {
      this.externalChordDef = null;
      this.stop();
      return;
    }

    if (this.clock.barStartTimeSec === null) this.clock.syncBarStart();
    if (this.externalChordDef) {
      this.voice.releasePreviousStringsAfter((60 * 1000) / this.clock.bpm);
    }

    this.externalChordDef = chordDef;
    this.boomChickToggle = false;
    this.arpStep = 0;

    const voicing = this.getActiveVoicing();
    if (!voicing) return;

    if (playVoice2) {
      this.voice.playPadChord(voicing);
    } else {
      this.voice.stopPadChord();
    }

    if (playVoice1) {
      this.triggerExternalPatternStep(isBarDownbeat);
    }
  }


  syncClock() {
    if (this.playMode === 'STRUMSEQ' && this.autoStrum && this.autoHold && this.committedChordMask > 0) {
      this.clock.startClock(() => this.getCommittedVoicing());
    } else {
      this.clock.stopClock();
    }
  }


  handleFretChange(mask) {
    this.currentFretMask = mask;
    if (mask > 0) {
      this.pendingChordMask = mask;
    } else if (!this.autoHold) {
      this.pendingChordMask = 0;
    }
    this.emitState();
  }

  handleStrumRelease() {
    if (!this.autoHold) {
      this.clock.stopClock();
      this.voice.muteAllStrings();
      this.voice.stopPadChord();
      this.emitState();
    }
  }

  handleStrum(direction) {
    const isArpMode = Boolean(ARPEGGIO_SEQUENCES[this.playMode]);

    if (!this.autoHold && this.currentFretMask === 0) {
      if (this.onNoFretStrum(direction)) {
        return this.emitState();
      }
      if (isArpMode && this.lastValidVoicing) {
        this.voice.playPadChord(this.lastValidVoicing);
        this.voice.strumChord(this.lastValidVoicing, {
          direction,
          velocity: direction === 'down' ? 100 : 84,
          spreadMs: direction === 'down' ? 36 : 22,
          subset: direction === 'down' ? 'all' : 'top3'
        });
      } else {
        this.committedChordMask = 0;
        this.voice.stopPadChord();
        this.voice.triggerGuitarNoise(direction, this.lastValidVoicing, this.clock.bpm);
      }
      return this.emitState();
    }

    const targetMask = this.currentFretMask > 0 ? this.currentFretMask : (this.autoHold ? this.pendingChordMask : 0);
    if (!targetMask || !guitarChords[targetMask]) {
      this.voice.stopPadChord();
      this.voice.triggerGuitarNoise(direction, this.lastValidVoicing, this.clock.bpm);
      return this.emitState();
    }

    const chordChanged = targetMask !== this.committedChordMask;
    if (!chordChanged && this.playMode === 'STRUMSEQ' && this.autoStrum && this.autoHold && this.clock.isRunning) {
      return;
    }

    if (this.clock.barStartTimeSec === null) this.clock.syncBarStart();
    if (chordChanged) {
      if (this.autoHold && this.committedChordMask) {
        this.voice.releasePreviousStringsAfter(1 * 60 * 1000 / this.clock.bpm);		// quarter note
      }
      this.committedChordMask = targetMask;
      this.boomChickToggle = false;
      this.arpStep = 0;
      this.onChordCommit(guitarChords[targetMask]);
    }

    const voicing = this.getCommittedVoicing();
    this.voice.playPadChord(voicing);

    if (this.playMode === 'STRUMSEQ') {
      if (this.autoStrum) {
        if (this.autoHold) {
          if (!this.clock.isRunning) {
            this.syncClock();
          }
        } else {
          if (!this.externalClockLocked) this.clock.syncBarStart(this.clock.nowSec());
          this.clock.startClock(() => this.getCommittedVoicing());
        }
      } else {
        this.voice.strumChord(voicing, {
          direction, velocity: direction === 'down' ? 105 : 92,
          spreadMs: direction === 'down' ? 36 : 28, subset: direction === 'down' ? 'all' : 'treble'
        });
      }
    } else if (this.playMode === 'BOOM_CHICK') {
      if (direction === 'down') {
        const bass = voicing.bassString;
        const alt = Math.min(5, bass + 1);
        const idx = (this.boomChickToggle && voicing.strings.at(alt) !== null) ? alt : bass;
        this.voice.pluckString(idx, voicing.strings.at(idx), 102);
        this.boomChickToggle = !this.boomChickToggle;
      } else {
        this.voice.strumChord(voicing, { direction: 'up', velocity: 88, spreadMs: 30, subset: 'treble' });
      }
    } else if (isArpMode) {
      const bank = ARPEGGIO_SEQUENCES[this.playMode];
      const seq = bank.at(this.currentVariation % bank.length);
      if (direction === 'down') {
        this.arpStep = 1 % seq.length;
        this.voice.pluckString(voicing.bassString, voicing.strings.at(voicing.bassString), 100);
      } else {
        const token = seq.at(this.arpStep % seq.length);
        const idx = token === 'bass' ? voicing.bassString : token;
        const validIdx = voicing.strings.at(idx) !== null ? idx : voicing.bassString;
        this.voice.pluckString(validIdx, voicing.strings.at(validIdx), 86);
        this.arpStep = (this.arpStep + 1) % seq.length;
      }
    }
    this.emitState();
  }

  executeWhammyCommand(mask) {
    const toggleTrack = (t) => { this.trackMutes[t] = !this.trackMutes[t]; this.onTrackMute(t, this.trackMutes[t]); };
    switch (mask) {
      case 0:
        this.clock.stopClock();
        this.voice.muteAllStrings();
        this.voice.stopPadChord();
        this.committedChordMask = 0;
        break;
      case 1:  // Whammy + Green -> Switch to STRUMSEQ and ensure autoStrum is active
        this.playMode = 'STRUMSEQ';
        this.autoStrum = true;
        break;
      case 2:  this.playMode = 'BOOM_CHICK'; break;
      case 4:  this.playMode = 'ARP_YELLOW'; break;
      case 8:  this.playMode = 'ARP_BLUE'; break;
      case 16: this.playMode = 'ARP_ORANGE'; break;
      case 3:
        this.autoHold = !this.autoHold;
        if (this.autoHold && this.currentFretMask > 0) {
          this.pendingChordMask = this.currentFretMask;
          if (!this.committedChordMask) this.committedChordMask = this.currentFretMask;
        }
        break;
      case 5:  this.autoStrum = !this.autoStrum; break;
      case 12: this.voice.noiseMode = this.voice.noiseMode === 'MUTED_SYNC' ? 'DEDICATED_MIDI' : 'MUTED_SYNC'; break;
      case 24: this.voice.setVoiceMute('pad', !this.voice.mutes.pad); break;
      case 7:  toggleTrack('drums'); break;
      case 14: toggleTrack('bass'); break;
      case 28: toggleTrack('chords'); break;
      case 25: this.voice.setVoiceMute('guitar', !this.voice.mutes.guitar); break;
      case 19: this.voice.setVoiceMute('pad', !this.voice.mutes.pad); break;
      case 31: this.stop(); this.autoHold = false; this.pendingChordMask = 0; this.committedChordMask = 0; this.clock.barStartTimeSec = null; break;
    }
    this.syncModeReverb();
    this.syncClock();
    this.emitState();
  }

  emitState() {
    const displayMask = this.committedChordMask || this.pendingChordMask;
    const chordDef = guitarChords[displayMask] || null;
    this.onStateChange({
	  arpVariation: (this.currentVariation % 8) + 1,		
      playMode: this.playMode, autoStrum: this.autoStrum, autoHold: this.autoHold, noiseMode: this.voice.noiseMode,
      bpm: this.clock.bpm, transpose: this.transpose, currentFretMask: this.currentFretMask,
      chordDef, voicing: chordDef ? resolveSixStringVoicing(chordDef, this.transpose) : null,
      seqStep: this.clock.seqStep, mutes: { ...this.trackMutes, ...this.voice.mutes }
    });
  }
}
