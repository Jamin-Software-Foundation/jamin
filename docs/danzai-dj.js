// docs/danzai-dj.js
import { settings } from './settings.js';
import { buildChordSeedVoicing, getDiatonicDjChord } from './danzai-maps.js';

const NOTE_NAMES = Array.of('C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B');

export function createDanZaiDjController({ out, liveChord }) {
  let soloActive = false;
  let seedMode = 'LIVE';
  let lastChordSig = '';
  const seedBuffer32 = new Array(32).fill(null);

  function getActiveSongKeyIndex() {
    const val = document.getElementById('ctrl-key')?.value || 'C';
    const idx = NOTE_NAMES.indexOf(val);
    return idx >= 0 ? idx : 0;
  }

  function writeSeedToWasm(W, loopSteps = 16) {
    if (!W) return;
    const buf = new Uint8Array(32 * 4);
    let prev = Array.of();
    for (let s = 0; s < 32; s++) {
      const notes = (seedBuffer32[s] || Array.of())
        .filter(n => n >= 36 && n <= 102)
        .sort((a, b) => a - b)
        .slice(0, 4);
      for (let v = 0; v < 4; v++) {
        const n = notes[v];
        const clamped = n === undefined ? undefined : Math.max(45, n);
        buf[s * 4 + v] = clamped === undefined ? 0 : prev[v] === clamped ? 1 : 2 + (clamped - 45);
      }
      prev = notes.map(n => Math.max(45, n));
    }
    new Uint8Array(W.memory.buffer, W.seed_buf(), 128).set(buf);
    W.band_set_seed(4, 1, loopSteps);
  }

  function updateDjDisplay() {
    const el = document.getElementById('out-chord');
    if (!el) return;
    const keyName = NOTE_NAMES[getActiveSongKeyIndex()] || 'C';
    const chordName = NOTE_NAMES[liveChord.root] || 'C';
    const suffix = liveChord.type === 'Maj' ? '' : liveChord.type;
    el.innerHTML = `${chordName}<span style='margin-left:5px;font-size:14px'>${suffix}</span><span style='margin-left:8px;font-size:12px;opacity:0.75'>AI DJ (${keyName})</span>`;
  }

  function seedLiveChord(W) {
    if (!W || seedMode !== 'LIVE' || !liveChord.hasBeenSet) return;
    const voicing = buildChordSeedVoicing(liveChord.type, liveChord.root, liveChord.bass);
    const phase = W.band_pos ? (W.band_pos() & 31) : 0;
    for (let offset = 0; offset < 32; offset++) seedBuffer32[(phase + offset) & 31] = voicing;
    writeSeedToWasm(W, 16);
  }

  function applyDjBar(W, isPlaying, barIdx) {
    if (!soloActive) return;
    const next = getDiatonicDjChord(getActiveSongKeyIndex(), barIdx, settings.danzai.djProgression);
    liveChord.type = next.type;
    liveChord.root = next.root;
    liveChord.bass = next.bass;
    liveChord.hasBeenSet = true;

    out.releaseSounding();
    out.updatePad(isPlaying, liveChord, false);
    updateDjDisplay();

    const voicing = buildChordSeedVoicing(liveChord.type, liveChord.root, liveChord.bass);
    const phase = W?.band_pos ? (W.band_pos() & 31) : 0;
    for (let offset = 0; offset < 32; offset++) seedBuffer32[(phase + offset) & 31] = voicing;
    writeSeedToWasm(W, 16);
  }

  return {
    isSolo: () => soloActive,
    hasSeed: () => Boolean(seedBuffer32[0]),
    reset: (isSolo = false) => {
      soloActive = Boolean(isSolo);
      seedMode = 'LIVE';
      lastChordSig = '';
      liveChord.hasBeenSet = false;
      seedBuffer32.fill(null);
    },
    releaseLiveMode: () => { seedMode = 'LIVE'; lastChordSig = ''; },
    writeSeedToWasm,
    seedLiveChord,
    applyDjBar,
    setSoloMode: (W, isPlaying, stepCounter, active) => {
      soloActive = Boolean(active);
      if (!W) return;
      if (soloActive) {
        applyDjBar(W, isPlaying, Math.floor(stepCounter / 16));
      } else if (isPlaying && liveChord.hasBeenSet) {
        out.releaseSounding();
        out.updatePad(true, liveChord, false);
        writeSeedToWasm(W, 16);
      }
    },
    schedulePhrase: (W, events32) => {
      if (!W || soloActive) return;
      seedMode = 'PHRASE';
      lastChordSig = '';
      for (let s = 0; s < 32; s++) {
        const ev = events32[s];
        seedBuffer32[s] = ev ? buildChordSeedVoicing(ev.type, ev.root, ev.bass) : null;
      }
      writeSeedToWasm(W, 16);
    },
    setLiveChord: (W, isPlaying, type, root, bass) => {
      if (soloActive) return;
      const sig = `${type}:${root}:${bass}`;
      if (sig === lastChordSig) return;
      lastChordSig = sig;

      liveChord.type = type || 'Maj';
      liveChord.root = ((root % 12) + 12) % 12;
      liveChord.bass = ((bass % 12) + 12) % 12;
      liveChord.hasBeenSet = true;

      if (isPlaying) {
        out.releaseSounding();
        out.updatePad(true, liveChord, false);
        seedLiveChord(W);
      }
    },
  };
}
