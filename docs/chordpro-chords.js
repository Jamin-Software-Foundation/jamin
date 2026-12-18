// docs/chordpro-chords.js
const NOTE_TO_SEMITONE = {
  C: 0, 'B#': 0,
  'C#': 1, Db: 1,
  D: 2,
  'D#': 3, Eb: 3,
  E: 4, Fb: 4,
  F: 5, 'E#': 5,
  'F#': 6, Gb: 6,
  G: 7,
  'G#': 8, Ab: 8,
  A: 9,
  'A#': 10, Bb: 10,
  B: 11, Cb: 11,
};

// Maps ChordPro / Yamaha chord suffixes to Jamin's exact audio-loop & MIDI chord types
const QUALITY_MAP = [
  [/^(?:minMaj7|mMaj7|mM7)/i, 'MinMaj7'],
  [/^(?:minMaj|mMaj)/i, 'MinMaj'],
  [/^(?:maj7#11|M7#11)/, 'Maj7#11'],
  [/^(?:maj9|M9)/, 'Maj9'],
  [/^(?:maj7|M7|Δ7?)/, 'Maj7'],
  [/^(?:maj6|6\/9|69)/i, '6th'],
  [/^(?:maj|M)?6/, '6th'],
  [/^(?:m7b5|min7b5|ø7?)/i, 'Min7b5'],
  [/^(?:min9|m9)/i, 'Min9'],
  [/^(?:min7|m7|-7)/i, 'Min7'],
  [/^(?:min6|m6)/i, 'Min6'],
  [/^(?:min|m|-)(?!aj)/i, 'Min'],
  [/^(?:dim7|o7)/i, 'Dim7'],
  [/^(?:dim|o)/i, 'Dim'],
  [/^(?:aug7|\+7|7aug|7\+)/i, 'Aug7'],
  [/^(?:aug|\+)/i, 'Aug'],
  [/^(?:7sus4|7sus)/i, '7sus4'],
  [/^(?:sus4|sus)/i, 'Sus4'],
  [/^sus2/i, 'Sus2'],
  [/^(?:7b9|7-9)/i, '7b9'],
  [/^(?:7#9|7\+9)/i, '7#9'],
  [/^(?:7b5|7-5)/i, '7b5'],
  [/^(?:7#11|7\+11)/i, '7#11'],
  [/^(?:9|11|13|7)/, '7th'],
  [/^5$/, '5'],
  [/^$/, 'Maj'],
];

export function parseChordSymbol(symbol) {
  const cleaned = String(symbol ?? '').trim();
  const match = cleaned.match(/^([A-G][#b]?)(.*?)(?:\/([A-G][#b]?))?$/);
  if (!match) return null;

  const [, rootStr, rawQuality, bassStr] = match;
  const rootPitch = NOTE_TO_SEMITONE[rootStr];
  if (rootPitch === undefined) return null;

  const bassPitch = bassStr ? (NOTE_TO_SEMITONE[bassStr] ?? rootPitch) : rootPitch;

  let ketronType = 'Maj';
  for (const [regex, mapped] of QUALITY_MAP) {
    if (regex.test(rawQuality.trim())) {
      ketronType = mapped;
      break;
    }
  }

  return { symbol: cleaned, rootPitch, bassPitch, ketronType };
}

export function toRelativeChord(parsedChord, arrangerKeyName = 'C') {
  const keyPitch = NOTE_TO_SEMITONE[arrangerKeyName] ?? 0;
  return {
    type: parsedChord.ketronType,
    root: (parsedChord.rootPitch - keyPitch + 12) % 12,
    bass: (parsedChord.bassPitch - keyPitch + 12) % 12,
  };
}
