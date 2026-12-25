// docs/chord-transposer.js
const SHARP_SCALE = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLAT_SCALE  = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const FLAT_KEYS   = new Set(['F', 'Bb', 'Eb', 'Ab', 'Db', 'Gb', 'Dm', 'Gm', 'Cm', 'Fm', 'Bbm', 'Ebm']);

const NOTE_TO_INDEX = {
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

export function parseTransposeSemitones(ctrlKeyValue) {
  if (ctrlKeyValue == null || ctrlKeyValue === '') return 0;
  const num = Number(ctrlKeyValue);
  if (!Number.isNaN(num)) return num;
  const idx = NOTE_TO_INDEX[String(ctrlKeyValue).trim()];
  if (idx === undefined) return 0;
  return idx > 6 ? idx - 12 : idx;
}

function shiftPitch(root, semitones, preferFlats = false) {
  const idx = NOTE_TO_INDEX[root];
  if (idx === undefined) return root;
  const wrapped = ((idx + semitones) % 12 + 12) % 12;
  return (preferFlats ? FLAT_SCALE : SHARP_SCALE)[wrapped];
}

export function transposeChord(chord, semitones = 0, preferFlats = false) {
  if (!chord || !semitones) return chord;
  return chord.replace(/^([A-G][#b]?)(.*?)(?:\/([A-G][#b]?))?$/, (_, root, quality, bass) => {
    const newRoot = shiftPitch(root, semitones, preferFlats);
    const newBass = bass ? `/${shiftPitch(bass, semitones, preferFlats)}` : '';
    return `${newRoot}${quality}${newBass}`;
  });
}

export function transposeParsedSlide(parsed, semitones = 0) {
  if (!semitones) return parsed;
  const flatTargetKey = parsed.meta.key ? transposeChord(parsed.meta.key, semitones, true) : '';
  const sharpTargetKey = parsed.meta.key ? transposeChord(parsed.meta.key, semitones) : '';
  const targetKey = FLAT_KEYS.has(flatTargetKey) ? flatTargetKey : sharpTargetKey;
  const preferFlats = FLAT_KEYS.has(targetKey);

  return {
    ...parsed,
    meta: {
      ...parsed.meta,
      key: targetKey || parsed.meta.key,
    },
    lines: parsed.lines.map(line => {
      if (!line.segments) return line;
      return {
        ...line,
        segments: line.segments.map(seg => ({
          ...seg,
          chord: seg.chord ? transposeChord(seg.chord, semitones, preferFlats) : seg.chord,
        })),
      };
    }),
  };
}
