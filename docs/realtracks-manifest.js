// docs/realtracks-manifest.js
const STEPS = 16;
const QUALITIES = Array.of('MAJ', 'MIN', 'SUS4');

export function buildJaiaPackage(styleName, detectedBpm, audioEntries, sectionPools, wavChunks, totalAudioBytes) {
  const sections = {};
  for (const [secName, pools] of Object.entries(sectionPools)) {
    sections[secName] = {};
    for (const stem of Array.of('drums', 'bass', 'chords')) {
      const grainPool = Array.from({ length: STEPS }, (_, step) =>
        pools[stem].map(item => ({
          entryId: item.entryId,
          step,
          rms: item.rms,
          fixedSliceIdx: item.sliceIdx
        }))
      );
      const p = Array.from({ length: STEPS }, () => 1.0);
      const pAfter = Array.from({ length: STEPS }, (_, s) =>
        Array.from({ length: STEPS }, (__, t) => (t === (s + 1) % STEPS ? 1.0 : 0))
      );
      sections[secName][stem] = { p, pAfter, grainPool };
    }
  }

  const manifest = {
    format: 'jamin-ai-style',
    version: 2,
    engine: 'markov-audio',
    name: styleName,
    bpm: detectedBpm,
    stepsPerLoop: STEPS,
    wildness: 8,
    djProgression: 'Pop',
    fillGaps: true,
    stemLayouts: {
      drums:  { keys: 1,  qualities: Array.of('NONE'), keyOrder: 'quality-first' },
      bass:   { keys: 12, qualities: Array.of('MAJ', 'MIN'), keyOrder: 'quality-first' },
      chords: { keys: 12, qualities: Array.of('MAJ', 'MIN', 'SUS4'), keyOrder: 'quality-first' }
    },
    slashChordRules: {
      MAJ:  { chordOffset: 0, chordQual: 'MAJ',  bassOffset: 0, bassQual: 'MAJ' },
      MIN:  { chordOffset: 0, chordQual: 'MIN',  bassOffset: 0, bassQual: 'MIN' },
      SUS4: { chordOffset: 0, chordQual: 'SUS4', bassOffset: 0, bassQual: 'MAJ' },
      SUS2: { chordOffset: 7, chordQual: 'SUS4', bassOffset: 0, bassQual: 'MAJ' },
      '7':  { chordOffset: 0, chordQual: 'SUS4', bassOffset: 0, bassQual: 'MAJ' },
      MAJ7: { chordOffset: 4, chordQual: 'MIN',  bassOffset: 0, bassQual: 'MAJ' },
      MIN7: { chordOffset: 3, chordQual: 'MAJ',  bassOffset: 0, bassQual: 'MIN' },
      '6':  { chordOffset: 9, chordQual: 'MIN',  bassOffset: 0, bassQual: 'MAJ' },
      MIN6: { chordOffset: 0, chordQual: 'MIN',  bassOffset: 0, bassQual: 'MIN' },
      '9':  { chordOffset: 7, chordQual: 'MIN',  bassOffset: 0, bassQual: 'MAJ' },
      DIM:  { chordOffset: 3, chordQual: 'MIN',  bassOffset: 0, bassQual: 'MIN' },
      AUG:  { chordOffset: 0, chordQual: 'MAJ',  bassOffset: 0, bassQual: 'MAJ' }
    },
    audioEntries,
    sections
  };

  const jsonBytes = new TextEncoder().encode(JSON.stringify(manifest));
  const header = new ArrayBuffer(16);
  new TextEncoder().encodeInto('JAIA0001', new Uint8Array(header, 0, 8));
  const view = new DataView(header);
  view.setUint32(8, jsonBytes.byteLength, true);
  view.setUint32(12, totalAudioBytes, true);

  return {
    manifest,
    blob: new Blob(Array.of(header, jsonBytes, ...wavChunks), { type: 'application/octet-stream' })
  };
}
