// docs/ppt-slide-renderer.js
import { buildSlideXml } from './ppt-xml-templates.js';
import { JSZip } from './vendor/pptx-viewer.bundle.js';
import {
  NS_DRAWINGML,
  NS_OFFICE_REL,
  NS_PRESENTATIONML,
  escapeXml,
} from './ppt-xml-templates.js';
import { parseChordProSlide } from './chordpro-parser.js';
import { transposeParsedSlide } from './chord-transposer.js';

function buildChordProSlideXml(parsed, mode = 'lyrics-chords') {
  const showChords = mode === 'lyrics-chords';
  const visibleLines = parsed.lines.filter(line => {
    if (line.type === 'blank') return true;
    if (!showChords && (line.type === 'chords-only' || line.inInstrumental)) return false;
    return true;
  });

  while (visibleLines.length && visibleLines[0].type === 'blank') visibleLines.shift();
  while (visibleLines.length && visibleLines.at(-1).type === 'blank') visibleLines.pop();

  const lineCount = Math.max(1, visibleLines.length);
  const lyricSz = lineCount > 10 ? 1800 : lineCount > 7 ? 2200 : 2600;
  const chordSz = Math.round(lyricSz * 0.85);

  const paragraphs = [];

  if (parsed.meta.title) {
    const metaSuffix = [
      parsed.meta.key ? `Key: ${parsed.meta.key}` : '',
      parsed.meta.tempo ? `${parsed.meta.tempo} BPM` : '',
    ].filter(Boolean).join(' • ');

    paragraphs.push(
      `<a:p><a:r><a:rPr lang="en-US" sz="${Math.round(lyricSz * 1.15)}" b="1"><a:solidFill><a:srgbClr val="F8FAFC"/></a:solidFill><a:latin typeface="Arial"/></a:rPr><a:t>${escapeXml(parsed.meta.title)}</a:t></a:r>` +
      (metaSuffix
        ? `<a:r><a:rPr lang="en-US" sz="${Math.round(lyricSz * 0.7)}"><a:solidFill><a:srgbClr val="94A3B8"/></a:solidFill><a:latin typeface="Consolas"/></a:rPr><a:t xml:space="preserve">   (${escapeXml(metaSuffix)})</a:t></a:r>`
        : '') +
      `<a:endParaRPr lang="en-US" sz="${Math.round(lyricSz * 1.15)}"/></a:p>`
    );
  }

  for (const line of visibleLines) {
    if (line.type === 'blank') {
      paragraphs.push(`<a:p><a:endParaRPr lang="en-US" sz="${Math.round(lyricSz * 0.5)}"/></a:p>`);
      continue;
    }

    if (line.type === 'section') {
      paragraphs.push(
        `<a:p><a:r><a:rPr lang="en-US" sz="${Math.round(lyricSz * 0.85)}" i="1"><a:solidFill><a:srgbClr val="FBBF24"/></a:solidFill><a:latin typeface="Arial"/></a:rPr><a:t>${escapeXml(line.text)}</a:t></a:r><a:endParaRPr lang="en-US" sz="${Math.round(lyricSz * 0.85)}"/></a:p>`
      );
      continue;
    }

    const prefix = line.inChorus ? '▎ ' : '';

    if (showChords) {
      let chordLine = prefix ? '  ' : '';
      let lyricLine = prefix;

      for (const seg of line.segments) {
        const chord = seg.chord ?? '';
        const lyric = seg.lyric ?? '';
        const width = Math.max(chord ? chord.length + 1 : 0, lyric.length);
        chordLine += chord.padEnd(width, ' ');
        lyricLine += lyric.padEnd(width, ' ');
      }

      if (chordLine.trim()) {
        paragraphs.push(
          `<a:p><a:pPr><a:spcAft><a:spcPts val="0"/></a:spcAft></a:pPr><a:r><a:rPr lang="en-US" sz="${chordSz}" b="1"><a:solidFill><a:srgbClr val="38BDF8"/></a:solidFill><a:latin typeface="Consolas"/></a:rPr><a:t xml:space="preserve">${escapeXml(chordLine.trimEnd())}</a:t></a:r><a:endParaRPr lang="en-US" sz="${chordSz}"/></a:p>`
        );
      }
      if (lyricLine.trim()) {
        paragraphs.push(
          `<a:p><a:pPr><a:spcAft><a:spcPts val="600"/></a:spcAft></a:pPr><a:r><a:rPr lang="en-US" sz="${lyricSz}"><a:solidFill><a:srgbClr val="F1F5F9"/></a:solidFill><a:latin typeface="Consolas"/></a:rPr><a:t xml:space="preserve">${escapeXml(lyricLine.trimEnd())}</a:t></a:r><a:endParaRPr lang="en-US" sz="${lyricSz}"/></a:p>`
        );
      }
    } else {
      const plainLyrics = prefix + line.segments.map(s => s.lyric ?? '').join('').trim();
      if (plainLyrics.trim()) {
        paragraphs.push(
          `<a:p><a:pPr><a:spcAft><a:spcPts val="800"/></a:spcAft></a:pPr><a:r><a:rPr lang="en-US" sz="${lyricSz}"><a:solidFill><a:srgbClr val="F8FAFC"/></a:solidFill><a:latin typeface="Arial"/></a:rPr><a:t>${escapeXml(plainLyrics)}</a:t></a:r><a:endParaRPr lang="en-US" sz="${lyricSz}"/></a:p>`
        );
      }
    }
  }

  if (!paragraphs.length) {
    paragraphs.push(`<a:p><a:endParaRPr lang="en-US" sz="${lyricSz}"/></a:p>`);
  }

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="${NS_DRAWINGML}"
       xmlns:r="${NS_OFFICE_REL}"
       xmlns:p="${NS_PRESENTATIONML}">
  <p:cSld>
    <p:bg>
      <p:bgPr>
        <a:solidFill><a:srgbClr val="0F172A"/></a:solidFill>
        <a:effectLst/>
      </p:bgPr>
    </p:bg>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>
      <p:sp>
        <p:nvSpPr>
          <p:cNvPr id="2" name="ChordPro Sheet"/>
          <p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr>
          <p:nvPr/>
        </p:nvSpPr>
        <p:spPr>
          <a:xfrm><a:off x="600000" y="420000"/><a:ext cx="10992000" cy="6018000"/></a:xfrm>
          <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
        </p:spPr>
        <p:txBody>
          <a:bodyPr wrap="square" anchor="t"/>
          <a:lstStyle/>
          ${paragraphs.join('\n          ')}
        </p:txBody>
      </p:sp>
    </p:spTree>
  </p:cSld>
  <p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>
</p:sld>`;
}

export async function renderNotesIntoSlides(buffer, notesArray, mode = 'lyrics-chords', transpose = 0) {
  const zip = await JSZip.loadAsync(buffer);

  for (let i = 0; i < notesArray.length; i++) {
    const slidePath = `ppt/slides/slide${i + 1}.xml`;
    const existingFile = zip.file(slidePath);
    if (!existingFile) continue;

    const rawNote = notesArray[i] ?? '';
    if (!rawNote.trim()) {
      // If this slide previously held a ChordPro Sheet, clear it back to a clean blank slide
      const existingXml = await existingFile.async('string');
      if (existingXml.includes('name="ChordPro Sheet"')) {
        zip.file(slidePath, buildSlideXml('', ''));
      }
      continue;
    }

    const parsed = transposeParsedSlide(parseChordProSlide(rawNote), transpose);
    zip.file(slidePath, buildChordProSlideXml(parsed, mode));
  }

  return await zip.generateAsync({ type: 'arraybuffer' });
}
