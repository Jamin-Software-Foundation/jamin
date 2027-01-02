// docs/orinayo-trainer.js
import { buildJaiaPackage } from './realtracks-manifest.js';
import {
  ALL_SECTION_NAMES,
  createEmptySectionPools,
  assignDrumSections,
  finalizeSectionPools
} from './orinayo-sections.js';

const MAX_FILES_PER_STEM = 4;

function parseOrinAyoMeta(filename) {
  const dotIdx = filename.lastIndexOf('.');
  if (dotIdx < 0) return null;
  const ext = filename.slice(dotIdx + 1).toLowerCase();
  const stemMap = { drum: 'drums', bass: 'bass', chord: 'chords' };
  if (!stemMap[ext]) return null;

  const parts = filename.slice(0, dotIdx).split('_');
  const rawNums = parts.slice(1).map(s => (s.trim() === '' ? NaN : Number(s))).filter(n => Number.isFinite(n) && n >= 0);
  const bpm = rawNums[0] > 0 ? rawNums[0] : 116;

  if (ext === 'drum') {
    const sectionMs = rawNums.slice(1);
    return { filename, stem: 'drums', bpm, sliceCount: 1, variations: 1, sectionMs };
  }

  let variations = 1;
  if (ext === 'chord' && rawNums.length === 4) variations = Math.max(1, Math.round(rawNums[3]) || 1);
  if (ext === 'bass' && rawNums.length === 3) variations = Math.max(1, Math.round(rawNums[2]) || 1);
  if (rawNums.length === 6) variations = 4;

  const baseSlices = ext === 'bass' ? 24 : 36;
  return { filename, stem: stemMap[ext], bpm, sliceCount: baseSlices * variations, variations, sectionMs: new Array() };
}

async function collectOrinAyoFiles(dirHandle, out = new Array()) {
  for await (const entry of dirHandle.values()) {
    if (entry.kind === 'directory') {
      await collectOrinAyoFiles(entry, out);
    } else if (entry.kind === 'file') {
      const meta = parseOrinAyoMeta(entry.name);
      if (meta) {
        const file = await entry.getFile();
        out.push({ file, meta });
      }
    }
  }
  return out;
}

function measureWindowRms(pcm, startSample, endSample) {
  let sum = 0;
  const s0 = Math.max(0, startSample);
  const s1 = Math.min(pcm.length, endSample);
  for (let i = s0; i < s1; i++) sum += pcm[i] * pcm[i];
  return Math.sqrt(sum / Math.max(1, s1 - s0));
}

export async function trainOrinAyoFolder(customStyleName = '') {
  const dirHandle = await window.showDirectoryPicker();
  const rawName = (customStyleName && customStyleName.trim())
    ? customStyleName.trim()
    : (dirHandle.name || 'OrinAyo Style');
  const styleName = /^AI:\s*/i.test(rawName) ? rawName : `AI: ${rawName}`;

  const discovered = await collectOrinAyoFiles(dirHandle);
  if (!discovered.length) {
    throw new Error('No OrinAyo .drum, .bass, or .chord files found.');
  }

  const allBpms = discovered.map(d => d.meta.bpm).sort((a, b) => a - b);
  const medianBpm = allBpms[Math.floor(allBpms.length / 2)] || 116;

  const selectedFiles = new Array();
  for (const targetStem of Array.of('drums', 'bass', 'chords')) {
    const matches = discovered
      .filter(d => d.meta.stem === targetStem && d.meta.bpm >= medianBpm * 0.75 && d.meta.bpm <= medianBpm * 1.25)
      .sort((a, b) => Math.abs(a.meta.bpm - medianBpm) - Math.abs(b.meta.bpm - medianBpm))
      .slice(0, MAX_FILES_PER_STEM);
    selectedFiles.push(...matches);
  }

  const audioCtx = new AudioContext();
  const audioEntries = new Array();
  const rawChunks = new Array();
  const sectionPools = createEmptySectionPools();
  let byteOffset = 0;

  for (let i = 0; i < selectedFiles.length; i++) {
    const { file, meta } = selectedFiles[i];
    const rawBuf = await file.arrayBuffer();
    const decoded = await audioCtx.decodeAudioData(rawBuf.slice(0));
    const pcm = decoded.getChannelData(0);
    const sr = decoded.sampleRate;
    const entryId = `${meta.stem}_oa${String(i).padStart(2, '0')}`;
    const barDurSec = (60 / meta.bpm) * 4;

    if (meta.stem === 'drums') {
      const totalBars = Math.max(1, Math.round(decoded.duration / barDurSec));
      const barSamples = Math.floor(barDurSec * sr);
      const rmsList = new Array();
      for (let b = 0; b < totalBars; b++) {
        rmsList.push(measureWindowRms(pcm, b * barSamples, (b + 1) * barSamples));
      }
      const activeRms = rmsList.filter(r => r > 0.015);
      const avgRms = activeRms.length ? activeRms.reduce((a, b) => a + b, 0) / activeRms.length : 0.12;
      const gainNorm = +Math.min(2.5, Math.max(0.4, 0.12 / Math.max(avgRms, 0.01))).toFixed(3);

      audioEntries.push({
        id: entryId,
        stem: 'drums',
        sourceName: meta.filename,
        sourceBpm: meta.bpm,
        gainNorm,
        byteOffset,
        byteLength: rawBuf.byteLength,
        sliceCount: totalBars,
        loopDurationMs: +(barDurSec * 1000).toFixed(3)
      });
      rawChunks.push(rawBuf);
      byteOffset += rawBuf.byteLength;

      assignDrumSections({ sectionPools, entryId, sectionMs: meta.sectionMs, barDurSec, totalBars, rmsList });
      console.log('[OrinAyo Drum Parsed]', meta.filename, 'bpm=', meta.bpm, 'sectionMs=', meta.sectionMs,
        'INT1=', sectionPools.INT1.drums.map(d => d.sliceIdx),
        'ARRA=', sectionPools.ARRA.drums.map(d => d.sliceIdx),
        'ARRB=', sectionPools.ARRB.drums.map(d => d.sliceIdx),
        'END1=', sectionPools.END1.drums.map(d => d.sliceIdx));
    } else {
      const sliceSamples = Math.floor(pcm.length / meta.sliceCount);
      const sliceRms = measureWindowRms(pcm, 0, sliceSamples);
      const gainNorm = +Math.min(2.5, Math.max(0.4, 0.12 / Math.max(sliceRms, 0.01))).toFixed(3);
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
        variations: meta.variations,
        loopDurationMs: +singleLoopMs.toFixed(3)
      });
      rawChunks.push(rawBuf);
      byteOffset += rawBuf.byteLength;

      const ref = { entryId, rms: sliceRms };
      for (const sec of ALL_SECTION_NAMES) sectionPools[sec][meta.stem].push(ref);
    }
  }

  finalizeSectionPools(sectionPools);
  await audioCtx.close();

  const pkg = buildJaiaPackage(styleName, medianBpm, audioEntries, sectionPools, rawChunks, byteOffset);
  pkg.manifest.stemLayouts = {
    drums:  { keys: 1,  qualities: Array.of('NONE'), keyOrder: 'quality-first' },
    bass:   { keys: 12, qualities: Array.of('MAJ', 'MIN'), keyOrder: 'quality-first' },
    chords: { keys: 12, qualities: Array.of('MAJ', 'MIN', 'SUS4'), keyOrder: 'quality-first' }
  };

  const jsonBytes = new TextEncoder().encode(JSON.stringify(pkg.manifest));
  const header = new ArrayBuffer(16);
  new TextEncoder().encodeInto('JAIA0001', new Uint8Array(header, 0, 8));
  const view = new DataView(header);
  view.setUint32(8, jsonBytes.byteLength, true);
  view.setUint32(12, byteOffset, true);
  pkg.blob = new Blob(Array.of(header, jsonBytes, ...rawChunks), { type: 'application/octet-stream' });

  return pkg;
}
