// docs/danzai-trainer.js
import { parseKstMidiBuffer } from './kst-midi-parser.js';
import { readKstTempo } from './kshp-loader.js';
import { JAI_FORMAT, JAI_VERSION, defaultJaiPreset, saveJaiStyle } from './jai-format.js';

const NOTE_TO_DANZAI_DRUM = new Map(Array.of(
  Array.of(35, 0), Array.of(36, 0), Array.of(38, 1), Array.of(40, 1),
  Array.of(37, 2), Array.of(39, 2), Array.of(42, 3), Array.of(44, 3),
  Array.of(46, 4), Array.of(51, 5), Array.of(53, 5), Array.of(59, 5),
  Array.of(41, 6), Array.of(43, 6), Array.of(45, 6), Array.of(47, 6),
  Array.of(48, 6), Array.of(50, 6), Array.of(60, 6), Array.of(61, 6),
  Array.of(49, 7), Array.of(52, 7), Array.of(55, 7), Array.of(57, 7)
));

const PARTS = Array.of('ARRA', 'ARRB', 'ARRC', 'ARRD', 'FILA', 'FILB', 'FILC', 'FILD');

export async function pickLocalFolderKstFiles() {
  if (typeof window.showDirectoryPicker === 'function') {
    const dirHandle = await window.showDirectoryPicker({ mode: 'read' });
    const files = Array.of();
    async function walk(dir) {
      for await (const entry of dir.values()) {
        if (entry.kind === 'file' && /\.kst$/i.test(entry.name)) files.push(await entry.getFile());
        else if (entry.kind === 'directory') await walk(entry);
      }
    }
    await walk(dirHandle);
    return { folderName: dirHandle.name, files };
  }

  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.webkitdirectory = true;
    input.multiple = true;
    input.addEventListener('change', () => {
      const files = Array.from(input.files || Array.of()).filter(f => /\.kst$/i.test(f.name));
      if (!files.length) return reject(new Error('No .KST files found in selected folder.'));
      const folderName = files[0].webkitRelativePath?.split('/')[0] || 'Custom AI Style';
      resolve({ folderName, files });
    }, { once: true });
    input.click();
  });
}

function packStepGrid(stepArr, bars, prevArr = null, afterCounts = null) {
  return stepArr.map((obj, s) => Object.entries(obj).map(([key, c]) => {
    const p = Math.min(1, +(c.hits / bars).toFixed(3));
    const vel = Math.round(c.velSum / c.hits);
    const m = prevArr?.[s]?.[key];
    const den = afterCounts?.[s] || 0;
    const pAfter = m && den > 0 ? Math.min(1, +(m.hits / den).toFixed(3)) : p;
    if (!key.includes(':')) return { v: Number(key), p, pAfter, vel };
    const [n, d] = key.split(':').map(Number);
    return prevArr ? { n, d, p, pAfter, vel } : { n, d, p, vel };
  }));
}

export async function trainJaiFromKstFiles({ name, files, onProgress = () => {} }) {
  if (!files.length) throw new Error('No .KST files found in the selected folder.');

  const grids = Object.fromEntries(PARTS.map(p => Array.of(p, {
    barCount: 0,
    drums: Array.from({ length: 16 }, () => ({})),
    bass: Array.from({ length: 16 }, () => ({})),
    chord: Array.from({ length: 16 }, () => ({})),
    lead: Array.from({ length: 16 }, () => ({})),
    prevDrums: Array.from({ length: 16 }, () => ({})),
    prevBass: Array.from({ length: 16 }, () => ({})),
    afterHits: { drums: new Array(16).fill(0), bass: new Array(16).fill(0) }
  })));

  const progCounts = { bass: new Map(), chord: new Map(), lead: new Map() };
  const tempos = Array.of();
  let parsedCount = 0;

  for (let i = 0; i < files.length; i++) {
    onProgress(i + 1, files.length, files[i].name);
    let buf, parsed;
    try { buf = await files[i].arrayBuffer(); parsed = parseKstMidiBuffer(buf, () => {}); } catch { continue; }
    if (!parsed) continue;
    parsedCount++;

    const t = readKstTempo(buf);
    if (t >= 40 && t <= 240) tempos.push(t);

    const stepTicks = parsed.tpq / 4;
    const melodicCh = Array.from(parsed.channelPrograms.keys())
      .filter(ch => ch !== 4 && ch !== 8 && ch !== 9 && !parsed.mutedChannels.has(ch))
      .sort((a, b) => a - b);
    const leadCh = melodicCh.length > 1 ? melodicCh.at(-1) : -1;

    for (const [ch, prog] of parsed.channelPrograms.entries()) {
      if (prog === null || prog === undefined || parsed.mutedChannels.has(ch)) continue;
      if (ch === 4) progCounts.bass.set(prog, (progCounts.bass.get(prog) || 0) + 1);
      else if (ch === leadCh) progCounts.lead.set(prog, (progCounts.lead.get(prog) || 0) + 1);
      else if (ch !== 8 && ch !== 9) progCounts.chord.set(prog, (progCounts.chord.get(prog) || 0) + 1);
    }

    for (const part of PARTS) {
      const sec = parsed.sections.get(`${part}_MAJ`) || parsed.sections.get(part);
      if (!sec) continue;
      const g = grids[part];
      g.barCount += sec.bars;
      const stepDrums = Array.from({ length: 16 }, () => Array.of());
      const stepBass = Array.from({ length: 16 }, () => Array.of());
      const open = new Map();

      for (const ev of sec.playEvents) {
        const status = ev.messageStatusByte & 0xf0, ch = ev.messageStatusByte & 0x0f;
        if (parsed.mutedChannels.has(ch)) continue;
        const note = ev.messageData[0], vel = ev.messageData[1], key = `${ch}:${note}`;

        if (status === 0x90 && vel > 0) open.set(key, { start: ev.relTick, vel, ch, note });
        else if (status === 0x80 || (status === 0x90 && vel === 0)) {
          const st = open.get(key);
          if (!st) continue;
          open.delete(key);
          const step = Math.floor(st.start / stepTicks) % 16;
          const dur = Math.max(1, Math.min(16, Math.round((ev.relTick - st.start) / stepTicks)));

          if (ch === 8 || ch === 9) {
            const dv = NOTE_TO_DANZAI_DRUM.get(st.note);
            if (dv === undefined) continue;
            const c = g.drums[step][dv] ||= { hits: 0, velSum: 0 };
            c.hits++; c.velSum += st.vel;
            stepDrums[step].push(dv);
          } else {
            const bucket = ch === 4 ? g.bass[step] : ch === leadCh ? g.lead[step] : g.chord[step];
            const tok = `${st.note}:${dur}`;
            const c = bucket[tok] ||= { hits: 0, velSum: 0 };
            c.hits++; c.velSum += st.vel;
            if (ch === 4) stepBass[step].push(tok);
          }
        }
      }

      for (let s = 0; s < 16; s++) {
        const prev = (s + 15) % 16;
        if (stepDrums[prev].length) {
          g.afterHits.drums[s] += sec.bars;
          for (const dv of stepDrums[s]) (g.prevDrums[s][dv] ||= { hits: 0 }).hits++;
        }
        if (stepBass[prev].length) {
          g.afterHits.bass[s] += sec.bars;
          for (const tok of stepBass[s]) (g.prevBass[s][tok] ||= { hits: 0 }).hits++;
        }
      }
    }
  }

  if (!parsedCount) throw new Error('No valid MIDI style sections found in the selected .KST files.');
  for (const part of PARTS.slice(1)) {
    if (grids[part].barCount === 0) grids[part] = structuredClone(grids.ARRA);
  }

  const compact = Object.fromEntries(PARTS.map(part => {
    const g = grids[part], bars = Math.max(1, g.barCount);
    return Array.of(part, {
      drums: packStepGrid(g.drums, bars, g.prevDrums, g.afterHits.drums),
      bass: packStepGrid(g.bass, bars, g.prevBass, g.afterHits.bass),
      chord: packStepGrid(g.chord, bars),
      lead: packStepGrid(g.lead, bars),
    });
  }));

  const topProg = (map, fb) => Array.from(map.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] ?? fb;
  tempos.sort((a, b) => a - b);
  const bpm = tempos.length ? tempos[Math.floor(tempos.length / 2)] : 120;
  const preset = defaultJaiPreset();
  preset.bassProgram = topProg(progCounts.bass, 33);
  preset.chordProgram = topProg(progCounts.chord, 89);
  preset.leadProgram = topProg(progCounts.lead, 81);
  preset.muteMelody = false;

  return saveJaiStyle({
    format: JAI_FORMAT, version: JAI_VERSION, engine: 'markov-grid', fmaiStyleIdx: null,
    name: `AI: ${name.replace(/^AI:\s*/i, '').trim()}`, bpm, trainedFrom: parsedCount, preset, grids: compact
  });
}
