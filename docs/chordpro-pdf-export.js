import { jsPDF } from './vendor/jspdf.bundle.js';
import { parseChordProSlide } from './chordpro-parser.js';
import { compileChordProDeck } from './chordpro-timeline.js';

export function buildChordProSheet(slideNotes, fallbackTitle = 'Song') {
  const meta = { title: '', artist: '', key: '', tempo: null, time: '' };
  const lines = [];
  const parsedSlides = [];
  let beatsPerBar = 4;

  for (let slideIndex = 0; slideIndex < slideNotes.length; slideIndex++) {
    const raw = slideNotes[slideIndex];
    if (!raw?.trim()) continue;
    const parsed = parseChordProSlide(raw, { includeDurations: true, beatsPerBar });
    parsedSlides.push({ parsed, slideIndex });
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

  const timeline = compileChordProDeck(slideNotes);
  const measureLength = timeline.header.beatsPerBar;
  const measures = Array.from(
    { length: Math.max(1, Math.ceil(timeline.totalBeats / measureLength)) },
    () => ({ chords: [], lyrics: [], sections: [] }),
  );
  const measureForBeat = beat => measures[Math.min(
    Math.floor(beat / measureLength),
    measures.length - 1,
  )];

  for (const { parsed, slideIndex } of parsedSlides) {
    const slideEvents = timeline.events.filter(event => event.slideIndex === slideIndex && event.chord);
    let eventIndex = 0;
    let currentBeat = timeline.slideStartBeats[slideIndex] ?? 0;

    for (const line of parsed.lines) {
      if (line.type === 'section') {
        measureForBeat(currentBeat).sections.push(line.text);
        continue;
      }
      if (!line.segments) continue;

      for (const segment of line.segments) {
        let chordEvent = null;
        if (segment.chord) {
          const matchingIndex = slideEvents.findIndex((event, index) =>
            index >= eventIndex && event.chord.symbol === segment.chord);
          if (matchingIndex !== -1) {
            chordEvent = slideEvents[matchingIndex];
            eventIndex = matchingIndex + 1;
            currentBeat = chordEvent.beat;
            measureForBeat(currentBeat).chords.push({
              beat: currentBeat % measureLength,
              symbol: segment.chord,
              durationBeats: chordEvent.durationBeats,
            });
          }
        }

        const lyric = segment.lyric?.trim();
        if (lyric) {
          const beat = chordEvent?.beat ?? slideEvents[eventIndex]?.beat ?? currentBeat;
          measureForBeat(beat).lyrics.push({ beat: beat % measureLength, text: lyric });
        }
      }
    }
  }

  return { meta, lines, measures, beatsPerBar: measureLength };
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

  if (!timed) {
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
        const chord = segment.chord ?? '';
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
  } else {
    const staffHeight = 56;
    const staffStartX = margin + 64;
    const staffEndX = width - margin;
    const beatWidth = (staffEndX - staffStartX) / sheet.beatsPerBar;
    const sectionHeight = measure => measure.sections.length * 24;
    const chordFont = 'bold 23px sans-serif';

    for (const measure of sheet.measures) {
      ctx.font = chordFont;
      const labels = measure.chords.map(chord => {
        const text = `${chord.symbol} · ${chord.durationBeats} ${chord.durationBeats === 1 ? 'beat' : 'beats'}`;
        const center = staffStartX + chord.beat * beatWidth;
        const labelWidth = ctx.measureText(text).width;
        return { chord, text, center, labelWidth, lane: 0 };
      }).sort((a, b) => a.center - b.center);
      const laneEnds = [];
      for (const label of labels) {
        const left = label.center - label.labelWidth / 2;
        let lane = laneEnds.findIndex(end => end + 10 <= left);
        if (lane === -1) lane = laneEnds.length;
        label.lane = lane;
        laneEnds[lane] = label.center + label.labelWidth / 2;
      }

      ctx.font = '24px sans-serif';
      const lyricItems = measure.lyrics
        .filter(item => item.text)
        .map(item => ({
          ...item,
          x: staffStartX + item.beat * beatWidth,
          width: ctx.measureText(item.text).width,
          lane: 0,
        }))
        .sort((a, b) => a.x - b.x);
      const lyricLaneEnds = [];
      for (const item of lyricItems) {
        let lane = lyricLaneEnds.findIndex(end => end + 8 <= item.x);
        if (lane === -1) lane = lyricLaneEnds.length;
        item.lane = lane;
        lyricLaneEnds[lane] = item.x + item.width;
      }
      const lyricHeight = Math.max(24, lyricLaneEnds.length * 28);
      const labelTop = sectionHeight(measure) + 16;
      const staffTopOffset = sectionHeight(measure) + 48 + laneEnds.length * 26;
      const lyricTopOffset = staffTopOffset + staffHeight + 18;
      const systemHeight = lyricTopOffset + lyricHeight + 20;
      ensureSpace(systemHeight);
      const systemTop = y;
      const staffTop = systemTop + staffTopOffset;

      ctx.font = 'bold 23px sans-serif';
      measure.sections.forEach((section, index) => {
        ctx.fillText(section, margin, systemTop + index * 24);
      });

      ctx.font = chordFont;
      for (const label of labels) {
        ctx.textAlign = 'center';
        ctx.fillText(label.text, label.center, systemTop + labelTop + label.lane * 26);
      }
      ctx.textAlign = 'left';

      ctx.font = '72px serif';
      ctx.fillText('𝄞', margin + 3, staffTop - 19);
      ctx.beginPath();
      ctx.strokeStyle = '#111';
      ctx.lineWidth = 2;
      for (let line = 0; line < 5; line++) {
        const lineY = staffTop + line * (staffHeight / 4);
        ctx.moveTo(staffStartX, lineY);
        ctx.lineTo(staffEndX, lineY);
      }
      for (const x of [staffStartX, staffEndX]) {
        ctx.moveTo(x, staffTop);
        ctx.lineTo(x, staffTop + staffHeight);
      }
      ctx.stroke();

      ctx.font = '24px sans-serif';
      for (const item of lyricItems) {
        const maxWidth = Math.max(1, staffEndX - item.x);
        ctx.fillText(item.text, item.x, systemTop + lyricTopOffset + item.lane * 28, maxWidth);
      }
      y = systemTop + systemHeight;
    }
  }
  // Flush the final canvas without adding a blank page to the PDF.
  if (page) pdf.addPage();
  pdf.addImage(canvas.toDataURL('image/jpeg', 0.94), 'JPEG', 0, 0,
    pdf.internal.pageSize.getWidth(), pdf.internal.pageSize.getHeight());
  return pdf.output('arraybuffer');
}
