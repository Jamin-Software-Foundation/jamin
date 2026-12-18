// docs/chordpro-midi-export.js
import { compileChordProDeck } from './chordpro-timeline.js';
import { parseChordProSlide } from './chordpro-parser.js';

const PPQ = 1920; // Yamaha arranger standard resolution (MidiFile.java)

const QUALITY_INTERVALS = {
  Maj: Array.of(0, 4, 7), '7th': Array.of(0, 4, 7, 10), Maj7: Array.of(0, 4, 7, 11),
  '6th': Array.of(0, 4, 7, 9), Maj9: Array.of(0, 4, 7, 11, 2), 'Maj7#11': Array.of(0, 4, 7, 11, 6),
  Min: Array.of(0, 3, 7), Min7: Array.of(0, 3, 7, 10), Min6: Array.of(0, 3, 7, 9),
  Min9: Array.of(0, 3, 7, 10, 2), MinMaj: Array.of(0, 3, 7, 11), MinMaj7: Array.of(0, 3, 7, 11),
  Min7b5: Array.of(0, 3, 6, 10), Dim: Array.of(0, 3, 6), Dim7: Array.of(0, 3, 6, 9),
  Aug: Array.of(0, 4, 8), Aug7: Array.of(0, 4, 8, 10), Sus2: Array.of(0, 2, 7),
  Sus4: Array.of(0, 5, 7), '7sus4': Array.of(0, 5, 7, 10), '7b9': Array.of(0, 4, 7, 10, 1),
  '7#9': Array.of(0, 4, 7, 10, 3), '7b5': Array.of(0, 4, 6, 10), '7#11': Array.of(0, 4, 7, 10, 6),
  5: Array.of(0, 7),
};

// Exact Yamaha chord type table from Drongowski's Song2mid.java
const DRONGOWSKI_CHORD_TYPE = {
  Maj: 0x00, '6th': 0x01, Maj7: 0x02, 'Maj7#11': 0x03, Maj9: 0x04,
  Aug: 0x07, Min: 0x08, Min6: 0x09, Min7: 0x0a, Min7b5: 0x0b,
  Min9: 0x0c, MinMaj: 0x0f, MinMaj7: 0x0f, Dim: 0x11, Dim7: 0x12,
  '7th': 0x13, '7sus4': 0x14, '7b5': 0x15, '7#11': 0x17, '7b9': 0x19,
  '7#9': 0x1b, Aug7: 0x1d, 5: 0x1f, Sus4: 0x20, Sus2: 0x21,
};

const SECTION_CODE = {
  IA: 0x00, IB: 0x01, IC: 0x02, ID: 0x03,
  MA: 0x08, MB: 0x09, MC: 0x0a, MD: 0x0b,
  FA: 0x10, FB: 0x11, FC: 0x12, FD: 0x13,
  BR: 0x18,
  EA: 0x20, EB: 0x21, EC: 0x22, ED: 0x23,
};

const XF_STEP = { C: 1, D: 2, E: 3, F: 4, G: 5, A: 6, B: 7 };

const KEY_TO_SF = {
  Cb: -7, Gb: -6, Db: -5, Ab: -4, Eb: -3, Bb: -2, F: -1,
  C: 0, G: 1, D: 2, A: 3, E: 4, B: 5, 'F#': 6, 'C#': 7,
  Abm: -7, Ebm: -6, Bbm: -5, Fm: -4, Cm: -3, Gm: -2, Dm: -1,
  Am: 0, Em: 1, Bm: 2, 'F#m': 3, 'C#m': 4, 'G#m': 5, 'D#m': 6, 'A#m': 7,
};

function encodeChordNote(noteStr) {
  const m = String(noteStr ?? '').match(/^([A-G])([#b]?)/);
  if (!m) return 0x31;
  const step = XF_STEP[m.at(1)] || 1;
  const acc = m.at(2) === '#' ? 0x40 : m.at(2) === 'b' ? 0x20 : 0x30;
  return acc | step;
}

function encodeSmfSysEx(rawSysExBytes) {
  // In SMF tracks, F0 is followed by variable-length payload length (including trailing F7)
  const payload = rawSysExBytes.slice(1);
  return Array.of(0xf0, ...encodeVarLen(payload.length), ...payload);
}

function encodeChordSysEx(chord) {
  const match = String(chord.symbol ?? '').match(/^([A-G][#b]?)(.*?)(?:\/([A-G][#b]?))?$/);
  const cn = encodeChordNote(match?.at(1) || 'C');
  const ct = DRONGOWSKI_CHORD_TYPE[chord.ketronType] ?? 0x00;
  const bn = match?.at(3) ? encodeChordNote(match.at(3)) : cn;
  return encodeSmfSysEx(Array.of(0xf0, 0x43, 0x7e, 0x02, cn, ct, bn, 0x7f, 0xf7));
}

function encodeVarLen(value) {
  let v = Math.max(0, Math.round(value));
  const bytes = Array.of(v & 0x7f);
  while ((v >>= 7) > 0) bytes.unshift((v & 0x7f) | 0x80);
  return bytes;
}

function encodeMeta(typeByte, dataBytes) {
  return Array.of(0xff, typeByte, ...encodeVarLen(dataBytes.length), ...dataBytes);
}

function encodeTextMeta(typeByte, text) {
  return encodeMeta(typeByte, Array.from(new TextEncoder().encode(String(text ?? ''))));
}

function buildChordNotes(chord) {
  const intervals = QUALITY_INTERVALS[chord.ketronType] || QUALITY_INTERVALS.Maj;
  const notes = Array.of(48 + chord.bassPitch);
  for (const iv of intervals) notes.push(60 + ((chord.rootPitch + iv) % 12));
  return Array.from(new Set(notes));
}

function extractLyricMetaByChord(slideNotes) {
  const entries = Array.of();
  for (const raw of slideNotes) {
    const parsed = parseChordProSlide(raw);
    let pendingPageBreak = false;
    for (const line of parsed.lines) {
      if (line.inChorus && entries.length > 0 && !pendingPageBreak) {
        pendingPageBreak = true;
      }
      if (line.type !== 'lyric' && line.type !== 'chords-only') continue;
      let lineFirstIdx = -1;
      for (const seg of line.segments) {
        if (!seg.chord) continue;
        if (lineFirstIdx === -1) lineFirstIdx = entries.length;
        const clean = (seg.lyric ?? '').replace(/\s+/g, ' ').trim();
        entries.push({
          text: line.inInstrumental ? '-------- ' : (clean ? ` ${clean} ` : ''),
          lineBreakAfter: false,
          pageBreakBefore: pendingPageBreak,
        });
        pendingPageBreak = false;
      }
      if (entries.length > 0 && lineFirstIdx !== -1) {
        entries.at(-1).lineBreakAfter = true;
      }
    }
  }
  return entries;
}

export function buildChordProMidiBytes(slideNotes = Array.of(), { fallbackTempo = 120, fallbackKey = 'C' } = {}) {
  const timeline = compileChordProDeck(slideNotes);
  const lyricsByChord = extractLyricMetaByChord(slideNotes);

  const bpm = timeline.header.tempo || fallbackTempo || 120;
  const beatsPerBar = timeline.header.beatsPerBar || 4;
  const beatUnit = timeline.header.beatUnit || 4;
  const keyStr = timeline.header.key || fallbackKey || 'C';

  const ticksPerDivision = (PPQ * 4) / beatUnit;
  const ticksPerBar = beatsPerBar * ticksPerDivision;
  const setupOffsetBeats = beatsPerBar;
  const startTick = Math.round(setupOffsetBeats * ticksPerDivision);
  const finalTick = Math.round((setupOffsetBeats + timeline.stopBeat) * ticksPerDivision) + ticksPerBar;

  const events = Array.of();

  // 1. Mandatory Drongowski / Yamaha boilerplate at tick 0
  events.push({ tick: 0, order: 0, bytes: encodeSmfSysEx(Array.of(0xf0, 0x7e, 0x7f, 0x09, 0x01, 0xf7)) }); // GM Reset
  events.push({ tick: 0, order: 1, bytes: encodeSmfSysEx(Array.of(0xf0, 0x43, 0x10, 0x4c, 0x00, 0x00, 0x7e, 0x00, 0xf7)) }); // XG On
  events.push({ tick: 0, order: 2, bytes: encodeMeta(0x7f, Array.of(0x43, 0x7b, 0x00, 0x58, 0x46, 0x30, 0x32, 0x00, 0x00)) }); // XF Version ID

  if (timeline.header.title) {
    events.push({ tick: 0, order: 3, bytes: encodeTextMeta(0x03, timeline.header.title) });
  }
  if (timeline.header.artist) {
    events.push({ tick: 0, order: 4, bytes: encodeTextMeta(0x01, timeline.header.artist) });
  }

  const usPerQuarter = Math.round(60_000_000 / bpm);
  events.push({
    tick: 0, order: 5,
    bytes: Array.of(0xff, 0x51, 0x03, (usPerQuarter >> 16) & 0xff, (usPerQuarter >> 8) & 0xff, usPerQuarter & 0xff),
  });
  events.push({
    tick: 0, order: 6,
    bytes: Array.of(0xff, 0x58, 0x04, beatsPerBar, Math.round(Math.log2(beatUnit)), 24, 8),
  });
  const sf = KEY_TO_SF[keyStr] ?? 0;
  const mi = /m$/i.test(keyStr) ? 1 : 0;
  events.push({ tick: 0, order: 7, bytes: Array.of(0xff, 0x59, 0x02, sf & 0xff, mi) });

  if (timeline.header.stylecode) {
    const code = timeline.header.stylecode;
    events.push({
      tick: 0, order: 8,
      bytes: encodeSmfSysEx(Array.of(0xf0, 0x43, 0x73, 0x01, 0x51, 0x05, 0x00, 0x03, 0x04, 0x00, 0x00, (code >> 7) & 0x7f, code & 0x7f, 0xf7)),
    });
  }

  // Accomp Start at Measure 2 (F0 43 60 7A F7)
  events.push({ tick: startTick, order: 1, bytes: encodeSmfSysEx(Array.of(0xf0, 0x43, 0x60, 0x7a, 0xf7)) });

  // 2. Chords, Section Control SysEx, Lyrics, Line/Page Breaks & Guide Notes
  let chordCounter = 0;
  for (const evt of timeline.events) {
    const tick = Math.round((setupOffsetBeats + evt.beat) * ticksPerDivision);

    for (const cmd of evt.commands) {
      if (cmd in SECTION_CODE) {
        events.push({
          tick, order: 2,
          bytes: encodeSmfSysEx(Array.of(0xf0, 0x43, 0x7e, 0x00, SECTION_CODE[cmd], 0x7f, 0xf7)),
        });
      }
    }

    if (evt.chord) {
      events.push({ tick, order: 3, bytes: encodeChordSysEx(evt.chord) });

      const lyricMeta = lyricsByChord.at(chordCounter);
      if (lyricMeta) {
        if (lyricMeta.pageBreakBefore) {
          events.push({ tick: tick + ticksPerDivision, order: 4, bytes: encodeMeta(0x05, Array.of(0x0a)) });
        }
        if (lyricMeta.text) {
          events.push({ tick, order: 5, bytes: encodeTextMeta(0x05, lyricMeta.text) });
        }
        if (lyricMeta.lineBreakAfter) {
          events.push({ tick: tick + ticksPerDivision, order: 6, bytes: encodeMeta(0x05, Array.of(0x0d)) });
        }
      }
      chordCounter++;
    }
  }

  // Accomp Stop (F0 43 60 7D F7) & End of Track
  events.push({ tick: finalTick, order: 8, bytes: encodeSmfSysEx(Array.of(0xf0, 0x43, 0x60, 0x7d, 0xf7)) });
  events.push({ tick: finalTick, order: 9, bytes: Array.of(0xff, 0x2f, 0x00) });

  events.sort((a, b) => a.tick - b.tick || a.order - b.order);

  const trackBytes = Array.of();
  let prevTick = 0;
  for (const ev of events) {
    const delta = Math.max(0, ev.tick - prevTick);
    prevTick = ev.tick;
    trackBytes.push(...encodeVarLen(delta), ...ev.bytes);
  }

  const len = trackBytes.length;
  const header = Array.of(
    0x4d, 0x54, 0x68, 0x64, // "MThd"
    0x00, 0x00, 0x00, 0x06, // header len = 6
    0x00, 0x01,             // Format 1 (1 track, matching MidiSystem.write(seq, 1, file))
    0x00, 0x01,             // 1 track
    (PPQ >> 8) & 0xff, PPQ & 0xff,
    0x4d, 0x54, 0x72, 0x6b, // "MTrk"
    (len >> 24) & 0xff, (len >> 16) & 0xff, (len >> 8) & 0xff, len & 0xff
  );

  return new Uint8Array(Array.of(...header, ...trackBytes));
}
