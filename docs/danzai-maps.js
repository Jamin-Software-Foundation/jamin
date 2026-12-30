// docs/danzai-maps.js

export const DANZAI_STYLES = Array.of(
  { name: 'AI: Drum & Bass', idx: 0, bpm: 174 },
  { name: 'AI: Dubstep',     idx: 1, bpm: 140 },
  { name: 'AI: UK Garage',   idx: 2, bpm: 132 },
  { name: 'AI: Trap',        idx: 3, bpm: 140 },
  { name: 'AI: House',       idx: 4, bpm: 124 },
  { name: 'AI: Techno',      idx: 5, bpm: 130 },
  { name: 'AI: Trance',      idx: 6, bpm: 138 },
  { name: 'AI: Hard Dance',  idx: 7, bpm: 150 },
  { name: 'AI: Electro',     idx: 8, bpm: 128 },
  { name: 'AI: Experimental',idx: 9, bpm: 120 },
  { name: 'AI: Pop',         idx: 10, bpm: 118 },
  { name: 'AI: Downtempo',   idx: 11, bpm: 95 },
  { name: 'AI: Retro',       idx: 12, bpm: 110 }
);

// 0:kick, 1:snare, 2:clap, 3:hat, 4:ohat, 5:ride, 6:perc, 7:crash -> GM Ch 10 (index 9)
export const GM_DRUM_NOTES = Array.of(36, 38, 39, 42, 46, 51, 60, 49);

// Map DanZai's 12 bass & 10 synth families to General MIDI Program Changes (0-127)
export const GM_BASS_PROGRAMS = Array.of(38, 38, 39, 81, 87, 39, 38, 36, 38, 39, 34, 80);
export const GM_SYNTH_PROGRAMS = Array.of(89, 4, 62, 80, 48, 14, 81, 81, 61, 80);

// Allowed intervals (semitones above root) for each Jamin chord type
const CHORD_TONES = {
  Maj:  Array.of(0, 4, 7),
  Min:  Array.of(0, 3, 7),
  '7th':  Array.of(0, 4, 7, 10),
  Min7: Array.of(0, 3, 7, 10),
  Maj7: Array.of(0, 4, 7, 11),
  Min6: Array.of(0, 3, 7, 9),
  '6th':  Array.of(0, 4, 7, 9),
  '9th':  Array.of(0, 4, 7, 10, 2),
  Sus4: Array.of(0, 5, 7),
  Sus2: Array.of(0, 2, 7),
  Dim:  Array.of(0, 3, 6),
  Aug:  Array.of(0, 4, 8),
};

// Strictly confine AI pitch to the exact chord tones of Jamin's live chord
export function snapToChordTones(rawMidiNote, isBass, chord, octaveShift = 0) {
  const root = ((chord.root % 12) + 12) % 12;
  const bassRoot = ((chord.bass % 12) + 12) % 12;

  if (isBass) {
    const useFifth = (rawMidiNote % 12 === 7 || rawMidiNote % 12 === 2);
    const targetPc = useFifth ? (bassRoot + 7) % 12 : bassRoot;
    let bassNote = 36 + targetPc; // C2..B2
    if (bassNote > 48) bassNote -= 12;
    return bassNote + (octaveShift ? 12 : 0);
  }

  // Chords snap to the nearest allowed chord tone in the same octave
  const intervals = CHORD_TONES[chord.type] || CHORD_TONES.Maj;
  const allowedPcs = intervals.map(iv => (root + iv) % 12);
  const rawPc = rawMidiNote % 12;

  let bestPc = allowedPcs[0];
  let bestDist = 99;
  for (const pc of allowedPcs) {
    const dist = Math.min((pc - rawPc + 12) % 12, (rawPc - pc + 12) % 12);
    if (dist < bestDist) {
      bestDist = dist;
      bestPc = pc;
    }
  }

  const octave = Math.floor(rawMidiNote / 12);
  let snapped = octave * 12 + bestPc;
  if (snapped - rawMidiNote > 6) snapped -= 12;
  if (rawMidiNote - snapped > 6) snapped += 12;
  return Math.min(96, Math.max(48, snapped));
}

export function buildChordSeedVoicing(type, root, bass) {
  const r = ((root % 12) + 12) % 12;
  const b = ((bass % 12) + 12) % 12;
  const intervals = CHORD_TONES[type] || CHORD_TONES.Maj;
  const notes = Array.of(
    36 + b, // Bass register (C2..B2) so FM-AI actively drives part 0 (bass)
    60 + r + (intervals[1] ?? 4),
    60 + r + (intervals[2] ?? 7),
    intervals[3] !== undefined ? 60 + r + intervals[3] : 72 + r
  );
  return notes.sort((a, b) => a - b).slice(0, 4);
}

const NOTE_NAMES = Array.of('C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B');

export function formatAiKey(aiKey) {
  const root = NOTE_NAMES[aiKey % 12] ?? 'C';
  return aiKey >= 12 ? `${root}m` : root;
}

export function detectAiChordLabel(bassNote, chordNotes, aiKey = 0) {
  const pcs = [...chordNotes].map(n => n % 12);
  const rootPc = bassNote !== null ? (bassNote % 12) : (pcs[0] ?? (aiKey % 12));
  const rootName = NOTE_NAMES[rootPc] ?? 'C';

  if (!pcs.length) {
    return `${rootName}${aiKey >= 12 ? 'm' : ''}`;
  }

  const intervals = new Set(pcs.map(pc => (pc - rootPc + 12) % 12));
  const hasMin3 = intervals.has(3);
  const hasMaj3 = intervals.has(4);
  const hasDim5 = intervals.has(6) && !intervals.has(7);
  const hasMin7 = intervals.has(10);
  const hasMaj7 = intervals.has(11);

  let suffix = '';
  if (hasDim5 && hasMin3) suffix = 'dim';
  else if (hasMin3) suffix = hasMin7 ? 'm7' : 'm';
  else if (hasMaj3) suffix = hasMaj7 ? 'maj7' : (hasMin7 ? '7' : '');
  else if (intervals.has(5)) suffix = 'sus4';
  else if (intervals.has(2)) suffix = 'sus2';

  return `${rootName}${suffix}`;
}

export const DJ_PROGRESSIONS = {
  pop:    { label: 'I – V – vi – IV (Pop / Anthem)',      steps: [{ offset: 0, type: 'Maj' }, { offset: 7, type: 'Maj' }, { offset: 9, type: 'Min' }, { offset: 5, type: 'Maj' }] },
  andal:  { label: 'vi – IV – I – V (Minor Epic)',        steps: [{ offset: 9, type: 'Min' }, { offset: 5, type: 'Maj' }, { offset: 0, type: 'Maj' }, { offset: 7, type: 'Maj' }] },
  fifties:{ label: 'I – vi – IV – V (50s / Doo-Wop)',     steps: [{ offset: 0, type: 'Maj' }, { offset: 9, type: 'Min' }, { offset: 5, type: 'Maj' }, { offset: 7, type: 'Maj' }] },
  jazz:   { label: 'ii7 – V7 – Imaj7 – vi7 (Jazz Turnaround)', steps: [{ offset: 2, type: 'Min7' }, { offset: 7, type: '7th' }, { offset: 0, type: 'Maj7' }, { offset: 9, type: 'Min7' }] },
  blues:  { label: 'I7 – IV7 – I7 – V7 (Blues Groove)',   steps: [{ offset: 0, type: '7th' }, { offset: 5, type: '7th' }, { offset: 0, type: '7th' }, { offset: 7, type: '7th' }] },
  club:   { label: 'vi – vi – IV – V (Club / House)',     steps: [{ offset: 9, type: 'Min' }, { offset: 9, type: 'Min' }, { offset: 5, type: 'Maj' }, { offset: 7, type: 'Maj' }] },
  one:    { label: 'I – I – I – I (One-Chord Vamp)',      steps: [{ offset: 0, type: 'Maj' }] },
  onemin: { label: 'i – i – i – i (Minor Vamp)',          steps: [{ offset: 0, type: 'Min' }] },
};

export function getDiatonicDjChord(songKeyIdx, barIndex, progId = 'pop') {
  const keyRoot = ((Number(songKeyIdx) || 0) % 12 + 12) % 12;
  const prog = DJ_PROGRESSIONS[progId] || DJ_PROGRESSIONS.pop;
  const step = prog.steps[barIndex % prog.steps.length];
  const root = (keyRoot + step.offset) % 12;
  return { type: step.type, root, bass: root };
}


