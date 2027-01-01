// docs/audio-markov-dsp.js
export const STEPS = 16;

export function parseOrinAyoFilename(filename) {
  const dotIdx = filename.lastIndexOf('.');
  if (dotIdx < 0) return null;
  const ext = filename.slice(dotIdx + 1).toLowerCase();
  const stemMap = { drum: 'drums', bass: 'bass', chord: 'chords' };
  if (!stemMap[ext]) return null;

  const parts = filename.slice(0, dotIdx).split('_');
  const bpm = parseFloat(parts[1]) || 116;

  if (ext === 'drum') {
    const sectionMs = parts.slice(2).map(Number).filter(n => Number.isFinite(n) && n > 400);
    return { filename, stem: 'drums', bpm, sliceCount: 1, sectionMs };
  }

  const sliceCount = ext === 'bass' ? 24 : 36;
  return { filename, stem: stemMap[ext], bpm, sliceCount, sectionMs: new Array() };
}

export function analyzePcmWindow(pcm, sr, startSec, durSec, stepDurSec) {
  const numSteps = Math.max(1, Math.round(durSec / stepDurSec));
  const stepSamples = Math.floor(stepDurSec * sr);
  const baseSample = Math.floor(startSec * sr);
  const steps = new Array();

  for (let i = 0; i < numSteps; i++) {
    const sStart = baseSample + (i * stepSamples);
    const sEnd = Math.min(sStart + stepSamples, pcm.length);
    let sumSq = 0, peak = 0, zcrCount = 0;

    for (let j = sStart; j < sEnd; j++) {
      const v = pcm[j];
      sumSq += v * v;
      const absV = Math.abs(v);
      if (absV > peak) peak = absV;
      if (j > sStart && ((pcm[j - 1] >= 0 && v < 0) || (pcm[j - 1] < 0 && v >= 0))) {
        zcrCount++;
      }
    }

    const len = Math.max(1, sEnd - sStart);
    const rms = Math.sqrt(sumSq / len);
    const crest = rms > 0.0005 ? Math.min(peak / rms, 10) / 10 : 0;
    const zcr = zcrCount / len;
    const isActive = rms > 0.015 ? 1 : 0;

    steps.push({
      beatStep: i % STEPS,
      offsetSec: +(startSec + (i * stepDurSec)).toFixed(5),
      stepDurSec: +stepDurSec.toFixed(5),
      rms,
      crest,
      zcr,
      isActive
    });
  }
  return steps;
}

export function buildStemMarkovGrid(fileAnalyses) {
  const activeCounts = new Float32Array(STEPS);
  const transCounts = Array.from({ length: STEPS }, () => new Float32Array(STEPS));
  const grainPool = Array.from({ length: STEPS }, () => new Array());

  for (const item of fileAnalyses) {
    const total = item.steps.length;
    for (let i = 0; i < total; i++) {
      const cur = item.steps[i];
      const s = cur.beatStep;
      const poolItem = { entryId: item.entryId, step: s, rms: cur.rms, zcr: cur.zcr };
      if (cur.offsetSec !== undefined) {
        poolItem.offsetSec = cur.offsetSec;
        poolItem.stepDurSec = cur.stepDurSec;
      }
      grainPool[s].push(poolItem);
      if (cur.isActive) activeCounts[s]++;

      const nextSeq = (s + 1) % STEPS;
      transCounts[s][nextSeq] += 2.0;

      for (let target = 0; target < STEPS; target++) {
        if (target === nextSeq) continue;
        const cand = item.steps.find(st => st.beatStep === ((target + STEPS - 1) % STEPS));
        if (!cand) continue;
        const dist = Math.abs(cur.rms - cand.rms) * 2 + Math.abs(cur.crest - cand.crest);
        if (dist < 0.25 && cur.isActive === (item.steps.find(st => st.beatStep === target)?.isActive ?? 1)) {
          transCounts[s][target] += (0.25 - dist);
        }
      }
    }
  }

  const totalSteps = Math.max(1, fileAnalyses.reduce((acc, f) => acc + (f.steps.length / STEPS), 0));
  const p = Array.from(activeCounts, c => +Math.min(1, c / totalSteps).toFixed(3));
  const pAfter = transCounts.map(row => {
    const sum = row.reduce((a, b) => a + b, 0) || 1;
    return Array.from(row, v => +(v / sum).toFixed(4));
  });

  return { p, pAfter, grainPool };
}
