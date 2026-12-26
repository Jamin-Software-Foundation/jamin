import { jsPDF } from './vendor/jspdf.bundle.js';
import { parseChordProSlide } from './chordpro-parser.js';
import { parseChordSymbol } from './chordpro-chords.js';
import { compileChordProDeck } from './chordpro-timeline.js';

function buildMeasures(timeline) {
  const changes = timeline.meterChanges;
  const end = timeline.totalBeats;
  if (!Number.isFinite(end)) throw new Error('Invalid song duration.');
  const measures = [];
  let beat = 0;
  let changeIndex = 0;
  do {
    while (changeIndex + 1 < changes.length && changes[changeIndex + 1].beat <= beat) changeIndex++;
    const meter = changes[changeIndex];
    if (!Number.isFinite(meter.beatsPerBar)) throw new Error('Invalid time signature.');
    const nextBar = (Math.floor(beat / meter.beatsPerBar + 1e-9) + 1) * meter.beatsPerBar;
    const nextChange = changes[changeIndex + 1]?.beat ?? Infinity;
    const next = end === 0 ? meter.beatsPerBar : Math.min(nextBar, nextChange, end);
    if (next <= beat) throw new Error('Invalid song timing.');
    measures.push({
      startBeat: beat,
      beats: next - beat,
      beatOffset: beat % meter.beatsPerBar,
      time: `${meter.beatsPerBar}/${meter.beatUnit}`,
      chords: [], lyrics: [], sections: [],
    });
    beat = next;
  } while (beat < end);
  return measures;
}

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
  const measures = buildMeasures(timeline);
  const measureForBeat = beat => measures.findLast(measure => measure.startBeat <= beat) ?? measures[0];

  for (const { parsed, slideIndex } of parsedSlides) {
    const slideEvents = timeline.events.filter(event => event.slideIndex === slideIndex && event.chord);
    let eventIndex = 0;
    let currentBeat = timeline.slideCursorBeats[slideIndex];

    for (const line of parsed.lines) {
      if (line.type === 'section') {
        measureForBeat(currentBeat).sections.push(line.text);
        continue;
      }
      if (!line.segments) continue;

      for (const segment of line.segments) {
        let chordEvent = null;
        if (segment.chord && parseChordSymbol(segment.chord)) {
          chordEvent = slideEvents[eventIndex++];
          const measure = measureForBeat(chordEvent.beat);
          measure.chords.push({
            beat: chordEvent.beat - measure.startBeat,
            symbol: segment.chord,
            durationBeats: chordEvent.durationBeats,
          });
          currentBeat = chordEvent.beat + chordEvent.durationBeats;
        }

        const lyric = segment.lyric?.trim();
        if (lyric) {
          const beat = chordEvent?.beat ?? slideEvents[eventIndex]?.beat ?? currentBeat;
          const measure = measureForBeat(beat);
          measure.lyrics.push({ beat: beat - measure.startBeat, text: lyric });
        }
      }
    }
  }

  return { meta, lines, measures };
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
    const startX = margin + 12;
    const endX = width - margin - 12;
    const chordFont = 'bold 23px sans-serif';
    let measureIndex = 0;
    let displayedMeter = sheet.meta.time;
    drawWrapped('Chord durations in beats', '20px sans-serif', 30);

    while (measureIndex < sheet.measures.length) {
      const measures = [sheet.measures[measureIndex++]];
      if (measureIndex < sheet.measures.length &&
          !sheet.measures[measureIndex].sections.length &&
          sheet.measures[measureIndex].time === measures[0].time) {
        measures.push(sheet.measures[measureIndex++]);
      }
      for (const section of measures[0].sections) {
        ensureSpace(38);
        drawWrapped(section, 'bold 26px sans-serif', 34);
      }
      if (measures[0].time !== displayedMeter) {
        drawWrapped(`Time: ${measures[0].time}`, '22px sans-serif', 30);
        displayedMeter = measures[0].time;
      }
      const totalBeats = measures.reduce((sum, measure) => sum + measure.beats, 0);
      const beatWidth = (endX - startX) / totalBeats;
      const rowStartBeat = measures[0].startBeat;
      const xAt = (measure, beat) => startX + (measure.startBeat - rowStartBeat + beat) * beatWidth;
      ctx.font = chordFont;
      const labels = measures.flatMap(measure => measure.chords.map(chord => {
        const text = `${chord.symbol} (${chord.durationBeats})`;
        const anchor = xAt(measure, chord.beat);
        const labelWidth = ctx.measureText(text).width;
        if (labelWidth > endX - startX) throw new Error(`Chord label is too long to print: ${chord.symbol}`);
        const x = Math.min(anchor, endX - labelWidth);
        return { text, anchor, x, labelWidth, lane: 0 };
      })).sort((a, b) => a.anchor - b.anchor);
      const laneEnds = [];
      for (const label of labels) {
        let lane = laneEnds.findIndex(end => end + 10 <= label.x);
        if (lane === -1) lane = laneEnds.length;
        label.lane = lane;
        laneEnds[lane] = label.x + label.labelWidth;
      }

      ctx.font = '24px sans-serif';
      const lyricItems = measures.flatMap(measure => measure.lyrics.map(item => ({
        ...item, x: xAt(measure, item.beat),
      })));
      const lyricLaneEnds = [];
      const fragments = [];
      let lastLyricLane = 0;
      for (const item of lyricItems) {
        let remaining = Array.from(item.text);
        let x = item.x;
        let minLane = lastLyricLane;
        while (remaining.length) {
          if (endX - x < 36) x = startX;
          let count = 0;
          while (count < remaining.length &&
            ctx.measureText(remaining.slice(0, count + 1).join('')).width <= endX - x) count++;
          if (!count) throw new Error('Lyric text is too wide to print.');
          if (count < remaining.length) {
            const lastSpace = remaining.slice(0, count).lastIndexOf(' ');
            if (lastSpace > 0) count = lastSpace + 1;
          }
          const text = remaining.splice(0, count).join('');
          const textWidth = ctx.measureText(text).width;
          let lane = minLane;
          while (lyricLaneEnds[lane] !== undefined && lyricLaneEnds[lane] + 8 > x) lane++;
          lyricLaneEnds[lane] = x + textWidth;
          fragments.push({ text, x, lane });
          lastLyricLane = lane;
          minLane = lane + 1;
          x = startX;
        }
      }

      const chartHeight = Math.max(1, laneEnds.length) * 28 + 35;
      ensureSpace(chartHeight + 28);
      const systemTop = y;
      ctx.font = chordFont;
      for (const label of labels) {
        ctx.fillText(label.text, label.x, systemTop + label.lane * 28);
      }
      const lineY = systemTop + Math.max(1, laneEnds.length) * 28 + 4;
      ctx.beginPath();
      ctx.strokeStyle = '#111';
      ctx.lineWidth = 2;
      ctx.moveTo(startX, lineY);
      ctx.lineTo(endX, lineY);
      for (const measure of measures) {
        const barX = xAt(measure, 0);
        ctx.moveTo(barX, lineY - 8);
        ctx.lineTo(barX, lineY + 8);
        const firstBeat = Math.ceil(measure.beatOffset - 1e-9) - measure.beatOffset;
        for (let beat = firstBeat; beat < measure.beats - 1e-9; beat++) {
          const x = xAt(measure, beat);
          ctx.moveTo(x, lineY - 3);
          ctx.lineTo(x, lineY + 3);
        }
      }
      ctx.moveTo(endX, lineY - 8);
      ctx.lineTo(endX, lineY + 8);
      for (const label of labels) {
        ctx.moveTo(label.anchor, lineY - 5);
        ctx.lineTo(label.anchor, lineY + 5);
      }
      ctx.stroke();

      ctx.font = '18px sans-serif';
      for (const measure of measures) {
        const firstBeat = Math.ceil(measure.beatOffset - 1e-9) - measure.beatOffset;
        for (let beat = firstBeat; beat < measure.beats - 1e-9; beat++) {
          ctx.fillText(String(Math.round(measure.beatOffset + beat) + 1), xAt(measure, beat), lineY + 9);
        }
      }
      y = systemTop + chartHeight;
      for (let lane = 0; lane < lyricLaneEnds.length; lane++) {
        ensureSpace(28);
        ctx.font = '24px sans-serif';
        for (const fragment of fragments.filter(item => item.lane === lane)) {
          ctx.fillText(fragment.text, fragment.x, y);
        }
        y += 28;
      }
      y += 20;
    }
  }
  // Flush the final canvas without adding a blank page to the PDF.
  if (page) pdf.addPage();
  pdf.addImage(canvas.toDataURL('image/jpeg', 0.94), 'JPEG', 0, 0,
    pdf.internal.pageSize.getWidth(), pdf.internal.pageSize.getHeight());
  return pdf.output('arraybuffer');
}
