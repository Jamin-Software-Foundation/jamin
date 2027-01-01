// docs/audio-markov-runner.js
import {
  STEPS,
  STEMS,
  normalizeChordType,
  stopVoiceSmoothly,
  scheduleStemBarVoice
} from './audio-markov-voice.js';

const ALT_BANK_MAP = { ARRE: 'ARRA', ARRF: 'ARRB', ARRG: 'ARRC', ARRH: 'ARRD' };

export class AudioMarkovRunner {
  constructor(audioCtx, stemDestinations) {
    this.ctx = audioCtx;
    this.outputs = {
      drums:  stemDestinations?.drums  || audioCtx.destination,
      bass:   stemDestinations?.bass   || audioCtx.destination,
      chords: stemDestinations?.chords || audioCtx.destination
    };

    this.manifest = null;
    this.buffers = new Map();
    this.section = 'ARRA';
    this.rawSection = 'ARRA';
    this.isAltBank = false;
    this.wildness = 8;
    this.targetBpm = 120;
    this.chord = { root: 0, type: 'MAJ', bass: 0 };
    this.chordChangedMidBar = false;

    this.lastGlobalStep = 0;
    this.lastStepAudioTime = 0;

    this.state = {
      drums:  { entryIdx: 0, sliceCursor: -1, voice: null },
      bass:   { entryIdx: 0, voice: null },
      chords: { entryIdx: 0, voice: null }
    };
  }

  async loadJaiaBlob(jaiaBlob) {
    const fullBuf = await jaiaBlob.arrayBuffer();
    const magic = new TextDecoder().decode(new Uint8Array(fullBuf, 0, 8));
    if (magic !== 'JAIA0001') throw new Error('Invalid .jaia container header');

    const view = new DataView(fullBuf);
    const jsonLen = view.getUint32(8, true);
    const audioStart = 16 + jsonLen;

    this.manifest = JSON.parse(
      new TextDecoder().decode(new Uint8Array(fullBuf, 16, jsonLen))
    );
    this.targetBpm = this.manifest.bpm || 120;
    this.wildness = this.manifest.wildness ?? 8;
    this.buffers.clear();

    await Promise.all(
      this.manifest.audioEntries.map(async (entry) => {
        const slice = fullBuf.slice(
          audioStart + entry.byteOffset,
          audioStart + entry.byteOffset + entry.byteLength
        );
        const audioBuf = await this.ctx.decodeAudioData(slice);
        this.buffers.set(entry.id, { meta: entry, buffer: audioBuf });
      })
    );

    this.reset();
    return this.manifest;
  }

  setChord(type, root, bass = root) {
    const nextType = normalizeChordType(type);
    const nextRoot = ((root % 12) + 12) % 12;
    const nextBass = ((bass % 12) + 12) % 12;

    if (this.chord.type !== nextType || this.chord.root !== nextRoot || this.chord.bass !== nextBass) {
      this.chord = { type: nextType, root: nextRoot, bass: nextBass };
      this.chordChangedMidBar = true;

      if (this.manifest && this.lastStepAudioTime > 0) {
        const now = this.ctx.currentTime;
        const elapsed = now - this.lastStepAudioTime;
        const beatStep = this.lastGlobalStep % STEPS;
        if (elapsed >= 0 && elapsed < 0.110) {
          this.chordChangedMidBar = false;
          this._triggerHarmonicStemsNow(beatStep, now, elapsed);
        }
      }
    }
  }

  setVariation(sectionName) {
    const upper = String(sectionName || 'ARRA').toUpperCase();
    const nextAlt = Boolean(ALT_BANK_MAP[upper]);
    const baseSec = ALT_BANK_MAP[upper] || upper;

    if (this.manifest?.sections?.[upper] || this.manifest?.sections?.[baseSec] || /^(INT|END)[123]$/.test(upper)) {
      if (this.rawSection !== upper) {
        this.rawSection = upper;
        this.section = baseSec;
        this.isAltBank = nextAlt;
        this.state.drums.sliceCursor = -1;
        this.state.bass.entryIdx = nextAlt ? 1 : 0;
        this.state.chords.entryIdx = nextAlt ? 1 : 0;
      }
    }
  }

  setTempo(bpm) {
    this.targetBpm = Math.max(40, Math.min(240, bpm));
  }

  setWildness(val) {
    this.wildness = Math.max(0, Math.min(32, val));
  }

  reset() {
    const now = this.ctx.currentTime;
    for (const stem of STEMS) {
      stopVoiceSmoothly(this.ctx, this.state[stem].voice, now, 0.015);
      this.state[stem].entryIdx = 0;
      this.state[stem].voice = null;
    }
    this.state.drums.sliceCursor = -1;
    this.chordChangedMidBar = false;
    this.lastStepAudioTime = 0;
  }

  _getActiveSecData() {
    return this.manifest.sections[this.rawSection]
      || this.manifest.sections[this.section]
      || this.manifest.sections.ARRA;
  }

  _getEffectiveDrumPool(barChoices) {
    if (!barChoices || barChoices.length <= 1) return barChoices;
    if (this.manifest.sections[this.rawSection]?.drums?.grainPool?.[0]?.length) {
      return barChoices;
    }
    const uniqueDrumIds = Array.from(new Set(barChoices.map(g => g.entryId)));
    if (uniqueDrumIds.length >= 2) {
      const midFile = Math.ceil(uniqueDrumIds.length / 2);
      const allowedIds = new Set(
        this.isAltBank ? uniqueDrumIds.slice(midFile) : uniqueDrumIds.slice(0, midFile)
      );
      const filtered = barChoices.filter(g => allowedIds.has(g.entryId));
      if (filtered.length) return filtered;
    }
    const mid = Math.ceil(barChoices.length / 2);
    return this.isAltBank ? barChoices.slice(mid) : barChoices.slice(0, mid);
  }

  _triggerHarmonicStemsNow(beatStep, nowSec, elapsedInStepSec) {
    const secData = this._getActiveSecData();
    if (!secData) return;

    for (const stem of Array.of('bass', 'chords')) {
      const barChoices = secData[stem]?.grainPool?.[0] || Array.of();
      if (!barChoices.length) continue;

      const uniqueIds = Array.from(new Set(barChoices.map(g => g.entryId)));
      const targetId = uniqueIds[this.state[stem].entryIdx % uniqueIds.length];
      const chosen = barChoices.find(g => g.entryId === targetId) || barChoices[0];
      const item = this.buffers.get(chosen.entryId);
      if (!item) continue;

      this.state[stem].voice = scheduleStemBarVoice({
        ctx: this.ctx,
        outputNode: this.outputs[stem],
        manifest: this.manifest,
        item,
        stem,
        grainRef: chosen,
        section: this.rawSection,
        chord: this.chord,
        targetBpm: this.targetBpm,
        startBeatStep: beatStep,
        whenSec: nowSec,
        fineOffsetSec: elapsedInStepSec,
        prevVoice: this.state[stem].voice
      });
    }
  }

  tick(globalStepIndex, scheduleTimeSec) {
    if (!this.manifest) return;
    this.lastGlobalStep = globalStepIndex;
    this.lastStepAudioTime = scheduleTimeSec;

    const secData = this._getActiveSecData();
    if (!secData) return;

    const beatStep = globalStepIndex % STEPS;
    const isBarStart = beatStep === 0;
    const isBeatBoundary = (beatStep % 4) === 0;

    if (!isBarStart && !(isBeatBoundary && this.chordChangedMidBar)) return;

    const wasMidBarChordChange = !isBarStart && this.chordChangedMidBar;
    if (isBarStart || wasMidBarChordChange) this.chordChangedMidBar = false;

    const effectiveWild = Math.min(32, this.wildness + (this.isAltBank ? 6 : 0));

    for (const stem of STEMS) {
      if (wasMidBarChordChange && stem === 'drums') continue;

      const barChoices = secData[stem]?.grainPool?.[0] || Array.of();
      if (!barChoices.length) continue;

      let chosen = barChoices[0];
      if (stem === 'drums') {
        const drumPool = this._getEffectiveDrumPool(barChoices);
        if (isBarStart) {
          this.state.drums.sliceCursor = (this.state.drums.sliceCursor + 1) % drumPool.length;
        }
        chosen = drumPool[this.state.drums.sliceCursor % drumPool.length];
      } else {
        const uniqueIds = Array.from(new Set(barChoices.map(g => g.entryId)));
        if (isBarStart && uniqueIds.length > 1) {
          const curIdx = this.state[stem].entryIdx % uniqueIds.length;
          const switchProb = Math.min(0.85, (effectiveWild / 32) * 0.85);
          this.state[stem].entryIdx = Math.random() < switchProb
            ? (curIdx + 1 + Math.floor(Math.random() * (uniqueIds.length - 1))) % uniqueIds.length
            : curIdx;
        }
        const targetId = uniqueIds[this.state[stem].entryIdx % uniqueIds.length];
        chosen = barChoices.find(g => g.entryId === targetId) || barChoices[0];
      }

      const item = this.buffers.get(chosen.entryId);
      if (!item) continue;

      this.state[stem].voice = scheduleStemBarVoice({
        ctx: this.ctx,
        outputNode: this.outputs[stem],
        manifest: this.manifest,
        item,
        stem,
        grainRef: chosen,
        section: this.rawSection,
        chord: this.chord,
        targetBpm: this.targetBpm,
        startBeatStep: beatStep,
        whenSec: scheduleTimeSec,
        fineOffsetSec: 0,
        prevVoice: this.state[stem].voice
      });
    }
  }
}
