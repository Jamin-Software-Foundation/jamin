// docs/danzai-markov-runner.js
import { settings } from './settings.js';

export function createMarkovGridRunner({ out, liveChord, onActivity, onBassHit }) {
  let grids = null, rng = 1, prevDrum = false, prevBass = false;
  const timers = Array.of();

  const rand = () => ((rng = (rng * 1664525 + 1013904223) >>> 0) / 4294967296);
  const clearTimers = () => {
    while (timers.length) {
      const t = timers.pop();
      clearTimeout(t.id);
      out.noteOff(t.part, t.note);
    }
  };

  function playNotes(partId, list, stepSec, wild, useMarkov) {
    let hit = false;
    for (const item of list) {
      const base = useMarkov && item.pAfter !== undefined ? item.pAfter : item.p;
      const prob = base >= 0.8 ? base : Math.min(1, base * (0.7 + wild * 0.8));
      if (rand() > prob) continue;
      hit = true;
      onActivity();
      if (partId === 0) onBassHit();
      out.noteOn(partId, item.n, item.vel, liveChord, false);
      const id = setTimeout(() => out.noteOff(partId, item.n), Math.max(40, item.d * stepSec * 1000 - 12));
      timers.push({ id, part: partId, note: item.n });
    }
    return hit;
  }

  return {
    load(jaiObj, seed = Date.now()) {
      clearTimers();
      grids = jaiObj?.grids || null;
      rng = (seed >>> 0) || 1;
      prevDrum = false; prevBass = false;
    },
    clear() { clearTimers(); grids = null; },
    isActive: () => Boolean(grids),
    step({ variation, isFill, beatStep, effectiveBpm, muteMask }) {
      if (!grids) return;
      const g = grids[isFill ? `FIL${variation.slice(3)}` : variation] || grids.ARRA;
      if (!g) return;
      const stepSec = 60 / effectiveBpm / 4;
      const wild = (settings.danzai.wild ?? 20) / 32;

      if (!(muteMask & 1)) {
        let hit = false;
        for (const d of g.drums[beatStep] || Array.of()) {
          const base = prevDrum && d.pAfter !== undefined ? d.pAfter : d.p;
          const prob = base >= 0.8 ? base : Math.min(1, base * (0.7 + wild * 0.8));
          if (rand() <= prob) {
            hit = true;
            onActivity(d.v === 0 ? 'kick' : (d.v === 3 || d.v === 4) ? 'hat' : undefined);
            out.drumHit(d.v, d.vel, 0, effectiveBpm);
          }
        }
        prevDrum = hit;
      }

      if (!(muteMask & 2)) prevBass = playNotes(0, g.bass[beatStep] || Array.of(), stepSec, wild, prevBass);
      playNotes(2, g.chord[beatStep] || Array.of(), stepSec, wild, false);
      if (!(muteMask & 8) && !settings.danzai.muteMelody) {
        playNotes(1, g.lead[beatStep] || Array.of(), stepSec, wild, false);
      }
    }
  };
}
