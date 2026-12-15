// kst-midi-worklet.js
import { SoundBankLoader, SpessaSynthProcessor } from './spessasynth/spessasynth_core.js';

const DRUM_CHS = new Set([8, 9]);
const BASS_CHS = new Set([4]);

class KetronStemWorkletProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.synths = null; // [drums, bass, chords]

    this.port.onmessage = async (event) => {
      const msg = event.data;
      if (msg.type === 'init') {
        try {
          const bank = SoundBankLoader.fromArrayBuffer(msg.sf2Buffer);
          const synths = [0, 1, 2].map(() => {
            const s = new SpessaSynthProcessor(sampleRate);
            s.soundBankManager.addSoundBank(bank, 'gm');
            s.setSystemParameter('autoAllocateVoices', true);
            return s;
          });
          await Promise.all(synths.map(s => s.ready));
          this.synths = synths;
          this.port.postMessage({ type: 'ready' });
        } catch (error) {
          this.port.postMessage({ type: 'error', message: error.message });
        }
        return;
      }

      if (!this.synths) return;
	  
      if (msg.type === 'allNotesOff') {
        for (const s of this.synths) s.stopAll(true);
        return;
      }
      if (msg.type === 'releaseStems') {
        if (msg.bass) this.synths[1].stopAll(false);
        if (msg.chords) this.synths[2].stopAll(false);
        return;
      }

      const idx = DRUM_CHS.has(msg.ch) ? 0 : BASS_CHS.has(msg.ch) ? 1 : 2;
      const target = this.synths[idx];
      if (msg.type === 'noteOn') target.noteOn(msg.ch, msg.note, msg.vel);
      else if (msg.type === 'noteOff') target.noteOff(msg.ch, msg.note);
      else if (msg.type === 'cc') target.controllerChange(msg.ch, msg.cc, msg.val);
      else if (msg.type === 'prog') target.programChange(msg.ch, msg.prog);
      else if (msg.type === 'pitch') target.pitchWheel(msg.ch, msg.bend);
    };
  }

  process(inputs, outputs) {
    if (!this.synths) return true;
    for (let i = 0; i < 3; i++) {
      const out = outputs[i];
      if (!out || out.length < 2) continue;
      out[0].fill(0);
      out[1].fill(0);
      this.synths[i].process(out[0], out[1], 0, out[0].length);
    }
    return true;
  }
}

registerProcessor('ketron-stem-worklet', KetronStemWorkletProcessor);
