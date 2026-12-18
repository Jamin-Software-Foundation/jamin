// docs/chordpro-parser.js

const DIRECTIVE_RE = /^\{([^}:]+)(?::\s*(.*?))?\s*\}$/;
const BRACKET_TOKEN_RE = /\[([^\]]+)\]/g;

export function parseChordProSlide(rawText) {
  const meta = {
    title: '',
    artist: '',
    key: '',
    tempo: null,
    time: '',
    stylecode: null,
  };

  const lines = [];
  let inChorus = false;
  let inInstrumental = false;

  for (const rawLine of String(rawText ?? '').split(/\r?\n/)) {
    const trimmed = rawLine.trim();

    if (trimmed.startsWith('#')) continue;

    const dirMatch = trimmed.match(DIRECTIVE_RE);
    if (dirMatch) {
      const name = dirMatch[1].trim().toLowerCase();
      const value = (dirMatch[2] ?? '').trim();

      if (name === 't' || name === 'title') meta.title = value;
      else if (name === 'artist') meta.artist = value;
      else if (name === 'key') meta.key = value;
      else if (name === 'tempo') meta.tempo = Number(value) || null;
      else if (name === 'time') meta.time = value;
      else if (name === 'stylecode') meta.stylecode = Number(value) || null;
      else if (name === 'soc' || name === 'start_of_chorus') inChorus = true;
      else if (name === 'eoc' || name === 'end_of_chorus') inChorus = false;
      else if (name === 'start_of_instrumental') inInstrumental = true;
      else if (name === 'end_of_instrumental') inInstrumental = false;
      else if ((name === 'c' || name === 'comment') && value) {
        lines.push({ type: 'section', text: value, inChorus });
      }
      continue;
    }

    if (!trimmed) {
      lines.push({ type: 'blank', segments: [], inChorus });
      continue;
    }

    const segments = [];
    let lastIndex = 0;
    let pendingChord = null;
    let pendingAnnotations = [];

    BRACKET_TOKEN_RE.lastIndex = 0;
    let match;
    while ((match = BRACKET_TOKEN_RE.exec(rawLine)) !== null) {
      const textBefore = rawLine.slice(lastIndex, match.index);
      if (textBefore.length > 0) {
        segments.push({
          chord: pendingChord,
          annotations: pendingAnnotations,
          lyric: textBefore,
        });
        pendingChord = null;
        pendingAnnotations = [];
      }

      const token = match[1].trim();
      if (token.startsWith('*')) {
        pendingAnnotations.push(token.slice(1));
      } else {
        const [chordName] = token.split(':');
        if (pendingChord !== null) {
          segments.push({
            chord: pendingChord,
            annotations: pendingAnnotations,
            lyric: inInstrumental ? ' — ' : ' ',
          });
          pendingAnnotations = [];
        }
        pendingChord = chordName.trim();
      }
      lastIndex = BRACKET_TOKEN_RE.lastIndex;
    }

    const trailingText = rawLine.slice(lastIndex);
    if (trailingText.length > 0 || pendingChord !== null || pendingAnnotations.length > 0) {
      segments.push({
        chord: pendingChord,
        annotations: pendingAnnotations,
        lyric: trailingText || (inInstrumental ? ' —' : ''),
      });
    }

    const hasLyrics = segments.some(s => s.lyric.trim().length > 0);
    lines.push({
      type: hasLyrics ? 'lyric' : 'chords-only',
      segments,
      inChorus,
      inInstrumental,
    });
  }

  return { meta, lines };
}
