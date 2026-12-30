// docs/danzai-wasm.js
import { settings } from './settings.js';

const ARRA_DRUM_VOICES = new Set([0, 1, 2, 3]); // kick, snare, clap, closed hat
export const DRUM_VELOCITY = { ARRA: 0.85, ARRB: 0.9, ARRC: 0.95, ARRD: 1 };

export async function loadDanZaiWasm({ synth, out, liveChord, logger, getState, onActivity, onBassHit }) {
  const env = {
    fill_rect() {},
    drum_hit: (v, vel, late) => {
      onActivity();
      const { activeVariation, effectiveBpm } = getState();
      if (activeVariation === 'ARRA' && !ARRA_DRUM_VOICES.has(v)) return;
      if (v === 0) onActivity('kick');
      if (v === 3 || v === 4) onActivity('hat');
      const scaled = Math.max(1, Math.min(127, Math.round(vel * DRUM_VELOCITY[activeVariation])));
      out.drumHit(v, scaled, late, effectiveBpm);
    },
    note_on: (part, note, vel) => {
      if (part === 1 && settings.danzai.muteMelody) return;
      onActivity();
      if (part === 0) onBassHit();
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
  const W = (await WebAssembly.instantiate(bytes, { env })).instance.exports;
  logger?.('DanZai FM-AI WASM neural network loaded.');
  return W;
}
