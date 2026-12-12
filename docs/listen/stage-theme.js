// listen/stage-theme.js
export const CHORD_HUES = {
  C: 195, G: 35, D: 50, A: 15, E: 340, B: 310,
  'F#': 280, Gb: 280, Db: 260, 'C#': 260,
  Ab: 240, Eb: 220, Bb: 170, F: 145,
};

export const NOTE_INDEX = {
  C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4,
  F: 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11,
};

export function parseChord(chord) {
  const match = String(chord || '').match(/^([A-G][#b]?)(maj7|min|dim|sus|aug|m|7)?/i);
  if (!match) return { root: null, semitone: 0, isMinor: false, lane: 2 };
  const root = match[1][0].toUpperCase() + (match[1][1] || '');
  const semitone = NOTE_INDEX[root] ?? 0;
  const q = (match[2] || '').toLowerCase();
  const isMinor = q === 'm' || q === 'min' || q === 'dim';
  return { root, semitone, isMinor, lane: semitone % 5 };
}

export function chordToHue(chord) {
  const { root, isMinor } = parseChord(chord);
  if (!root) return 205;
  const baseHue = CHORD_HUES[root] ?? 205;
  return isMinor ? (baseHue + 35) % 360 : baseHue;
}

export function styleHueOffset(category) {
  const cat = String(category).toLowerCase();
  if (cat.includes('rock')) return -15;
  if (cat.includes('latin') || cat.includes('bossa')) return 25;
  if (cat.includes('blues') || cat.includes('jazz')) return 40;
  if (cat.includes('african') || cat.includes('funk')) return 15;
  return 0;
}
