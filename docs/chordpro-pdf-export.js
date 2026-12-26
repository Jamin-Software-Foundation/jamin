import { jsPDF } from './vendor/jspdf.bundle.js';
import { parseChordProSlide } from './chordpro-parser.js';

export function buildChordProSheet(slideNotes, fallbackTitle = 'Song') {
  const meta = { title: '', artist: '', key: '', tempo: null, time: '' };
  const lines = [];
  let beatsPerBar = 4;

  for (const raw of slideNotes) {
    if (!raw?.trim()) continue;
    const parsed = parseChordProSlide(raw, { includeDurations: true, beatsPerBar });
    for (const key of Object.keys(meta)) {
      if (!meta[key] && parsed.meta[key]) meta[key] = parsed.meta[key];
    }
    for (const line of raw.split(/\r?\n/)) {
      const match = line.trim().match(/^\{([^}:]+)(?::\s*(.*?))?\s*\}$/);
      if (match?.[1].trim().toLowerCase() === 'time') {
        const [numerator, denominator] = (match[2] ?? '').trim().split('/').map(Number);
        if (numerator > 0 && denominator > 0) beatsPerBar = numerator;
      }
    }
    if (lines.length && lines.at(-1).type !== 'blank') lines.push({ type: 'blank' });
    lines.push(...parsed.lines);
  }
  while (lines[0]?.type === 'blank') lines.shift();
  while (lines.at(-1)?.type === 'blank') lines.pop();
  if (!lines.some(line => line.type !== 'blank')) throw new Error('No ChordPro content found in presenter notes.');
  meta.title ||= fallbackTitle;
  return { meta, lines };
}

export function buildChordProPdf(slideNotes, { timed = false, title = 'Song' } = {}) {
  const sheet = buildChordProSheet(slideNotes, title);
  const pdf = new jsPDF({ unit: 'pt', format: 'a4', compress: true });
  const width = 1190;
  const height = 1684;
  const margin = 84;
  const contentWidth = width - 2 * margin;
  let canvas;
  let ctx;
  let y;
  let page = 0;

  function newPage() {
    if (canvas) {
      if (page) pdf.addPage();
      pdf.addImage(canvas.toDataURL('image/jpeg', 0.94), 'JPEG', 0, 0,
        pdf.internal.pageSize.getWidth(), pdf.internal.pageSize.getHeight());
      page++;
    }
    canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas is unavailable for PDF export.');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = '#111';
    ctx.textBaseline = 'top';
    y = margin;
  }

  function ensureSpace(space) {
    if (y + space > height - margin) newPage();
  }

  function drawWrapped(text, font, lineHeight) {
    ctx.font = font;
    let remaining = Array.from(text);
    while (remaining.length) {
      let end = 1;
      while (end < remaining.length && ctx.measureText(remaining.slice(0, end + 1).join('')).width <= contentWidth) end++;
      const part = remaining.splice(0, end).join('');
      ensureSpace(lineHeight);
      ctx.font = font;
      ctx.fillText(part, margin, y);
      y += lineHeight;
    }
  }

  newPage();
  drawWrapped(sheet.meta.title, 'bold 42px sans-serif', 52);
  const details = [
    sheet.meta.artist,
    sheet.meta.key && `Key: ${sheet.meta.key}`,
    sheet.meta.tempo && `${sheet.meta.tempo} BPM`,
    sheet.meta.time,
  ].filter(Boolean).join('  |  ');
  if (details) drawWrapped(details, '26px sans-serif', 34);
  y += 20;

  for (const line of sheet.lines) {
    if (line.type === 'blank') {
      y += 18;
      continue;
    }
    if (line.type === 'section') {
      ensureSpace(44);
      drawWrapped(line.text, 'bold 28px sans-serif', 38);
      continue;
    }

    let x = margin;
    let row = [];
    const flush = () => {
      if (!row.length) return;
      ensureSpace(76);
      for (const item of row) {
        ctx.font = 'bold 26px sans-serif';
        ctx.fillText(item.chord, item.x, y);
        ctx.font = '28px sans-serif';
        ctx.fillText(item.lyric, item.x, y + 32);
      }
      y += 76;
      x = margin;
      row = [];
    };

    for (const segment of line.segments) {
      const chordLabel = segment.chord
        ? `${segment.chord}${timed ? ` (${segment.durationBeats} ${segment.durationBeats === 1 ? 'beat' : 'beats'})` : ''}`
        : '';
      const chord = [...segment.annotations.map(annotation => `[*${annotation}]`), chordLabel]
        .filter(Boolean).join(' ');
      let lyric = Array.from(segment.lyric || '');
      let first = true;
      do {
        const label = first ? chord : '';
        ctx.font = 'bold 26px sans-serif';
        const chordWidth = ctx.measureText(label).width;
        if (chordWidth > contentWidth) throw new Error(`Chord label is too long to print: ${segment.chord}`);
        ctx.font = '28px sans-serif';
        let count = 0;
        while (count < lyric.length && ctx.measureText(lyric.slice(0, count + 1).join('')).width <= contentWidth) count++;
        if (!count && lyric.length) count = 1;
        const text = lyric.slice(0, count).join('');
        let itemWidth = Math.max(chordWidth + (label ? 8 : 0), ctx.measureText(text).width);
        if (x + itemWidth > width - margin && row.length) flush();
        if (itemWidth > contentWidth) itemWidth = contentWidth;
        row.push({ x, chord: label, lyric: text });
        x += itemWidth;
        lyric = lyric.slice(count);
        first = false;
        if (lyric.length) flush();
      } while (lyric.length);
    }
    flush();
  }
  // Flush the final canvas without adding a blank page to the PDF.
  if (page) pdf.addPage();
  pdf.addImage(canvas.toDataURL('image/jpeg', 0.94), 'JPEG', 0, 0,
    pdf.internal.pageSize.getWidth(), pdf.internal.pageSize.getHeight());
  return pdf.output('arraybuffer');
}
