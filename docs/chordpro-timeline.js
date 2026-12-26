// docs/chordpro-timeline.js
import { parseChordSymbol } from './chordpro-chords.js';

const DIRECTIVE_RE = /^\{([^}:]+)(?::\s*(.*?))?\s*\}$/;
const TOKEN_RE = /\[([^\]]+)\]/g;

/**
 * Compiles an array of per-slide ChordPro notes into a beat-quantized playback timeline.
 * Each slide's chords occupy only that slide's duration; reaching the end of a slide
 * automatically advances to the next slide on the downbeat.
 */
export function compileChordProDeck(slideNotes = []) {
  const header = {
    title: '',
    artist: '',
    key: null,
    tempo: null,
    beatsPerBar: 4,
    beatUnit: 4,
    stylecode: null,
  };

  const events = [];
  const slideStartBeats = new Array(slideNotes.length).fill(null);
  const slideCursorBeats = [];
  const meterChanges = [{ beat: 0, beatsPerBar: 4, beatUnit: 4 }];
  let cursorBeat = 0;
  let hasExplicitStart = false;
  let startBeat = 0;
  let stopBeat = null;

  for (let slideIndex = 0; slideIndex < slideNotes.length; slideIndex++) {
    const raw = slideNotes[slideIndex] ?? '';
    let slideRecorded = false;
    slideCursorBeats.push(cursorBeat);

    const ensureSlideStart = () => {
      if (!slideRecorded) {
        slideStartBeats[slideIndex] = cursorBeat;
        slideRecorded = true;
      }
    };

    for (const rawLine of raw.split(/\r?\n/)) {
      const trimmed = rawLine.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;

      const dirMatch = trimmed.match(DIRECTIVE_RE);
      if (dirMatch) {
        const name = dirMatch[1].trim().toLowerCase();
        const val = (dirMatch[2] ?? '').trim();

        if ((name === 't' || name === 'title') && !header.title) header.title = val;
        else if (name === 'artist' && !header.artist) header.artist = val;
        else if (name === 'key' && !header.key) header.key = val;
        else if (name === 'tempo' && !header.tempo) header.tempo = Number(val) || null;
        else if (name === 'stylecode' && !header.stylecode) header.stylecode = Number(val) || null;
        else if (name === 'time') {
          const [num, den] = val.split('/').map(Number);
          if (num > 0 && den > 0) {
            header.beatsPerBar = num;
            header.beatUnit = den;
            meterChanges.push({ beat: cursorBeat, beatsPerBar: num, beatUnit: den });
          }
        } else if (name === 'start_accomp' && !hasExplicitStart) {
          hasExplicitStart = true;
          startBeat = cursorBeat;
        } else if (name === 'stop_accomp' && stopBeat === null) {
          stopBeat = cursorBeat;
        }
        continue;
      }

      // Extract [Chord], [Chord:beats], and [*Annotation] tokens in order
      TOKEN_RE.lastIndex = 0;
      let match;
      while ((match = TOKEN_RE.exec(rawLine)) !== null) {
        const token = match[1].trim();

        if (token.startsWith('*')) {
          const cmd = token.slice(1).toUpperCase();
          // Attach annotation to the chord at the current beat if one was just added,
          // otherwise create a zero-duration command event at cursorBeat.
          const lastEvt = events.at(-1);
          if (lastEvt && lastEvt.beat === cursorBeat && lastEvt.slideIndex === slideIndex) {
            lastEvt.commands.push(cmd);
          } else {
            ensureSlideStart();
            events.push({
              beat: cursorBeat,
              durationBeats: 0,
              slideIndex,
              chord: null,
              commands: [cmd],
            });
          }
          continue;
        }

        const [rawChord, rawBeats] = token.split(':');
        const parsedChord = parseChordSymbol(rawChord);
        if (!parsedChord) continue;

        // Default rule (Drongowski spec): 1 chord = 1 full measure unless ':beats' is specified
        const durationBeats = rawBeats !== undefined ? Math.max(0.25, Number(rawBeats) || header.beatsPerBar) : header.beatsPerBar;

        ensureSlideStart();
        events.push({
          beat: cursorBeat,
          durationBeats,
          slideIndex,
          chord: parsedChord,
          commands: [],
        });

        cursorBeat += durationBeats;
      }
    }

    // Snap end of each slide to a whole bar boundary so the next slide always starts on Beat 1
    const remainder = cursorBeat % header.beatsPerBar;
    if (remainder > 0.001) {
      cursorBeat += header.beatsPerBar - remainder;
    }
  }

  return {
    header,
    events,
    slideStartBeats,
    slideCursorBeats,
    meterChanges,
    startBeat,
    stopBeat: stopBeat ?? cursorBeat,
    totalBeats: cursorBeat,
  };
}
