// docs/audio-markov-trainer.js
import {
  STEPS,
  parseOrinAyoFilename,
  analyzePcmWindow,
  buildStemMarkovGrid
} from './audio-markov-dsp.js';

const MAX_FILES_PER_STEM = 4;

async function collectOrinAyoFiles(dirHandle, out = new Array()) {
  for await (const entry of dirHandle.values()) {
    if (entry.kind === 'directory') {
      await collectOrinAyoFiles(entry, out);
    } else if (entry.kind === 'file') {
      const meta = parseOrinAyoFilename(entry.name);
      if (meta) {
        const file = await entry.getFile();
        out.push({ file, meta });
      }
    }
  }
  return out;
}

export async function trainAudioStyleFromFolder(styleName = 'Custom Audio Style') {
  const dirHandle = await window.showDirectoryPicker();
  const discovered = await collectOrinAyoFiles(dirHandle);
  if (!discovered.length) throw new Error('No .drum, .bass, or .chord files found.');

  const allBpms = discovered.map(d => d.meta.bpm).sort((a, b) => a - b);
  const medianBpm = allBpms[Math.floor(allBpms.length / 2)] || 116;

  const validFiles = discovered
    .filter(d => d.meta.bpm >= medianBpm * 0.75 && d.meta.bpm <= medianBpm * 1.25)
    .sort((a, b) => Math.abs(a.meta.bpm - medianBpm) - Math.abs(b.meta.bpm - medianBpm));

  const stemCounts = { drums: 0, bass: 0, chords: 0 };
  const selectedFiles = validFiles.filter(d => {
    if (stemCounts[d.meta.stem] >= MAX_FILES_PER_STEM) return false;
    stemCounts[d.meta.stem]++;
    return true;
  });

  const audioCtx = new AudioContext();
  const audioBuffers = new Array();
  const audioEntries = new Array();
  const byStem = { drums: new Array(), bass: new Array(), chords: new Array() };
  const drumFills = new Array();
  let byteOffset = 0;

  for (let i = 0; i < selectedFiles.length; i++) {
    const { file, meta } = selectedFiles[i];
    const rawBuf = await file.arrayBuffer();
    const decoded = await audioCtx.decodeAudioData(rawBuf.slice(0));
    const pcm = decoded.getChannelData(0);
    const sr = decoded.sampleRate;
    const entryId = `${meta.stem}_${String(i).padStart(2, '0')}`;
    const stepDurSec = (60 / meta.bpm) / 4;
    const barDurSec = stepDurSec * STEPS;

    let mainSteps = new Array();
    if (meta.stem === 'drums' && meta.sectionMs.length > 1) {
      let cursorSec = 0;
      const sections = new Array();
      for (const ms of meta.sectionMs) {
        const durSec = ms / 1000;
        if (cursorSec + durSec <= decoded.duration + 0.05) {
          sections.push({ startSec: cursorSec, durSec: Math.min(durSec, decoded.duration - cursorSec) });
        }
        cursorSec += durSec;
      }
      sections.sort((a, b) => b.durSec - a.durSec);
      const mainSec = sections[0];
      mainSteps = analyzePcmWindow(pcm, sr, mainSec.startSec, mainSec.durSec, stepDurSec);

      for (let k = 1; k < sections.length; k++) {
        if (sections[k].durSec <= barDurSec * 1.25) {
          const fillSteps = analyzePcmWindow(pcm, sr, sections[k].startSec, sections[k].durSec, stepDurSec);
          drumFills.push({ entryId, meta, steps: fillSteps, avgRms: 0.15, avgZcr: 0.12 });
        }
      }
    } else {
      const singleLoopSec = decoded.duration / meta.sliceCount;
      const actualStepSec = singleLoopSec / STEPS;
      mainSteps = analyzePcmWindow(pcm, sr, 0, singleLoopSec, actualStepSec);
      if (meta.stem !== 'drums') {
        mainSteps.forEach(st => { delete st.offsetSec; delete st.stepDurSec; });
      }
    }

    const activeSteps = mainSteps.filter(s => s.isActive);
    const activeRms = activeSteps.length
      ? activeSteps.reduce((sum, s) => sum + s.rms, 0) / activeSteps.length
      : 0.12;
    const gainNorm = +Math.min(2.5, Math.max(0.35, 0.12 / Math.max(activeRms, 0.01))).toFixed(3);
    const singleLoopMs = ((decoded.length / meta.sliceCount) / sr) * 1000;

    audioEntries.push({
      id: entryId,
      stem: meta.stem,
      sourceName: meta.filename,
      sourceBpm: meta.bpm,
      gainNorm,
      byteOffset,
      byteLength: rawBuf.byteLength,
      sliceCount: meta.sliceCount,
      loopDurationMs: +singleLoopMs.toFixed(3)
    });

    audioBuffers.push(rawBuf);
    byteOffset += rawBuf.byteLength;

    const avgRms = mainSteps.reduce((a, b) => a + b.rms, 0) / Math.max(1, mainSteps.length);
    const avgZcr = mainSteps.reduce((a, b) => a + b.zcr, 0) / Math.max(1, mainSteps.length);
    byStem[meta.stem].push({ entryId, meta, steps: mainSteps, avgRms, avgZcr });
  }

  const buildSection = (filterFn, isFillSec = false) => {
    const pick = (arr) => {
      const filtered = arr.filter(filterFn);
      return buildStemMarkovGrid(filtered.length ? filtered : arr);
    };
    return {
      drums: isFillSec && drumFills.length ? buildStemMarkovGrid(drumFills) : pick(byStem.drums),
      bass: pick(byStem.bass),
      chords: pick(byStem.chords)
    };
  };

  const manifest = {
    format: 'jamin-ai-style',
    version: 2,
    engine: 'markov-audio',
    name: styleName,
    bpm: medianBpm,
    stepsPerLoop: STEPS,
    wildness: 8,
    djProgression: 'Pop',
    fillGaps: true,
    stemLayouts: {
      drums:  { keys: 1,  qualities: Array.of('NONE') },
      bass:   { keys: 12, qualities: Array.of('MAJ', 'MIN') },
      chords: { keys: 12, qualities: Array.of('MAJ', 'MIN', 'SUS4') }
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
    sections: {
      ARRA: buildSection(item => item.avgRms <= 0.18, false),
      ARRB: buildSection(() => true, false),
      ARRC: buildSection(item => item.avgRms > 0.14, false),
      ARRD: buildSection(item => item.avgRms > 0.16, false),
      FILA: buildSection(item => item.avgZcr > 0.08, true),
      FILB: buildSection(item => item.avgZcr > 0.08, true),
      FILC: buildSection(item => item.avgZcr > 0.08, true),
      FILD: buildSection(item => item.avgZcr > 0.08, true)
    }
  };

  const jsonBytes = new TextEncoder().encode(JSON.stringify(manifest));
  const header = new ArrayBuffer(16);
  new TextEncoder().encodeInto('JAIA0001', new Uint8Array(header, 0, 8));
  const view = new DataView(header);
  view.setUint32(8, jsonBytes.byteLength, true);
  view.setUint32(12, byteOffset, true);

  await audioCtx.close();
  const payload = Array.of(header, jsonBytes, ...audioBuffers);
  return {
    manifest,
    blob: new Blob(payload, { type: 'application/octet-stream' })
  };
}
