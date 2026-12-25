// docs/chordpro-sequencer.js
import { compileChordProDeck } from './chordpro-timeline.js';
import { parseTransposeSemitones, transposeChord } from './chord-transposer.js';

const INTRO_MAP = { IA: 0, IB: 1, IC: 2, ID: 2 };
const MAIN_MAP = { MA: 0, MB: 1, MC: 2, MD: 3, ME: 4, MF: 5, MG: 6, MH: 7 };
const FILL_MAP = { FA: 0, FB: 1, FC: 2, FD: 3 };
const END_MAP = { EA: 0, EB: 1, EC: 2, ED: 2 };

export function createChordProSequencer({
  getAudio,
  arranger,
  pptPresenter,
  voices,
  strummer,
  keyInput,
  tempoInput,
  logger = () => {},
  onStateChange = () => {},
  onPerformanceEvent = () => {},
} = {}) {
  let timerId = null;
  let isPlaying = false;
  let timeline = null;
  let startAudioTime = 0;
  let startOffsetBeats = 0;
  let initialEventIdx = 0;
  let nextEventIdx = 0;
  let loopEndBeat = null;
  let lastSlideTriggered = -1;
  let lastBeatTriggered = -1;
  let hasEnteredMainSection = false;

  function syncStrummerTranspose() {
    if (!strummer) return;
    // voices.js already applies global ctrl-key transpose via voice.transpose,
    // so keep strummer.transpose at 0 to avoid double-transposing Voice 1 & 2!
    strummer.transpose = 0;
  }

  function findNextChordAfter(eventIdx) {
    if (!timeline) return null;
    for (let i = eventIdx + 1; i < timeline.events.length; i++) {
      const candidate = timeline.events.at(i);
      if (candidate?.chord) return candidate.chord;
    }
    return null;
  }

  function triggerVoicesForChord(chord, isBarDownbeat = true, nextChord = null) {
    if (!voices || !strummer) return;
    const vList = voices.getState?.().voices || Array.of();
    const hasVoice1 = Boolean(vList.at(0)?.patch);
    const hasVoice2 = Boolean(vList.at(1)?.patch);
    if (!hasVoice1 && !hasVoice2) return;

    const ctx = getAudio();
    if (ctx && strummer.clock.audioCtx !== ctx) {
      strummer.setAudioContext(ctx);
    }

    syncStrummerTranspose();

    const nextChordDef = nextChord
      ? Array.of(nextChord.ketronType, nextChord.rootPitch, nextChord.bassPitch)
      : null;

    // Pass concert pitch (0..11) + strummer.transpose (ctrl-key) so global transpose shifts Voice 1 & 2
    strummer.setExternalChord(Array.of(chord.ketronType, chord.rootPitch, chord.bassPitch), {
      playVoice1: hasVoice1 && Boolean(strummer.playMode),
      playVoice2: hasVoice2,
      isBarDownbeat,
      nextChordDef,
    });
  }

  function applyCommand(cmd) {
    if (cmd in INTRO_MAP) {
      arranger.setIntroEnding(INTRO_MAP[cmd]);
    } else if (cmd in MAIN_MAP) {
      hasEnteredMainSection = true;
      arranger.setVariation(MAIN_MAP[cmd], 'chordpro');
    } else if (cmd in FILL_MAP) {
      arranger.playFill(FILL_MAP[cmd]);
    } else if (cmd === 'BR') {
      arranger.playBreak();
    } else if (cmd in END_MAP) {
      arranger.setIntroEnding(END_MAP[cmd]);
      if (arranger.getState().isPlaying && !arranger.getState().endingScheduled) {
        arranger.toggleStartEnd();
      }
    }
  }

  function executeEvent(evt) {
    const isNewSlide = evt.slideIndex !== lastSlideTriggered;
    if (isNewSlide) {
      lastSlideTriggered = evt.slideIndex;
      pptPresenter.goToSlide?.(evt.slideIndex);
    }

    const hasExplicitVariation = evt.commands.some(cmd => cmd in MAIN_MAP);

    if (isNewSlide && evt.slideIndex >= 1 && !hasEnteredMainSection && !hasExplicitVariation) {
      hasEnteredMainSection = true;
      arranger.setVariation(0, 'chordpro');
    }

    for (const cmd of evt.commands) {
      applyCommand(cmd);
    }

    if (evt.chord) {
      const isBarDownbeat = Math.abs(evt.beat % timeline.header.beatsPerBar) < 0.05;
      const upcomingChord = findNextChordAfter(nextEventIdx);
      arranger.changeChord(evt.chord.ketronType, evt.chord.rootPitch, evt.chord.bassPitch);
      triggerVoicesForChord(evt.chord, isBarDownbeat, upcomingChord);
    }
    onPerformanceEvent({
      slideIndex: evt.slideIndex,
      commands: evt.commands,
      chord: evt.chord,
      isBarDownbeat: Boolean(evt.chord && Math.abs(evt.beat % timeline.header.beatsPerBar) < 0.05),
    });
  }

  function stop() {
    if (timerId !== null) {
      clearInterval(timerId);
      timerId = null;
    }
    const wasPlaying = isPlaying;
    isPlaying = false;
    loopEndBeat = null;
    strummer?.setExternalChord?.(null);
    if (arranger.getState().isPlaying) {
      arranger.stopImmediate();
    }
    if (wasPlaying) onStateChange({ isPlaying: false, status: '' });
  }

  function start({ fromCurrentSlide = false, loopSingleSlide = false } = {}) {
    const audio = getAudio();
    if (!audio) return logger("Click 'ON' first before starting ChordPro playback.");

    timeline = compileChordProDeck(pptPresenter.getSlideNotes());
    if (!timeline.events.length) {
      return logger('No ChordPro chords found in slide presenter notes.');
    }

    if (isPlaying) stop();

    if (timeline.header.tempo) {
      arranger.setTempo?.(timeline.header.tempo);
    }

    const activeSlide = pptPresenter.getCurrentSlide?.() ?? 0;
    const hasSlideStart = timeline.slideStartBeats.at(activeSlide) !== null;
    startOffsetBeats = fromCurrentSlide && hasSlideStart
      ? timeline.slideStartBeats.at(activeSlide)
      : timeline.startBeat;

    initialEventIdx = timeline.events.findIndex(e => e.beat >= startOffsetBeats);
    if (initialEventIdx === -1) initialEventIdx = 0;
    nextEventIdx = initialEventIdx;

    loopEndBeat = null;
    if (fromCurrentSlide && loopSingleSlide && hasSlideStart) {
      const nextSlideStart = timeline.slideStartBeats
        .slice(activeSlide + 1)
        .find(b => b !== null && b > startOffsetBeats);
      loopEndBeat = nextSlideStart ?? timeline.stopBeat;
    }

    const firstEvt = timeline.events.at(nextEventIdx);
    if (firstEvt) {
      for (const cmd of firstEvt.commands) {
        if (cmd in INTRO_MAP) arranger.setIntroEnding(INTRO_MAP[cmd]);
      }
      if (firstEvt.chord) {
        arranger.changeChord(firstEvt.chord.ketronType, firstEvt.chord.rootPitch, firstEvt.chord.bassPitch);
      }
    }

    lastSlideTriggered = -1;
    lastBeatTriggered = -1;
    hasEnteredMainSection = false;
    isPlaying = true;
    startAudioTime = audio.currentTime + 0.03;

    onStateChange({ isPlaying: true, status: '' });

    if (!arranger.getState().isPlaying) {
      arranger.toggleStartEnd();
    }

    const rate = tempoInput ? Math.pow(2, parseInt(tempoInput.value || '0', 10) / 12) : 1;
    const baseTempo = arranger.getState().tempo || timeline.header.tempo || 120;
    const secPerBeat = (60 / baseTempo) / rate;

    const tick = () => {
      if (!isPlaying) return;
      const elapsedSec = Math.max(0, audio.currentTime - startAudioTime);
      let currentBeat = startOffsetBeats + elapsedSec / secPerBeat;

      if (loopEndBeat !== null && currentBeat >= loopEndBeat) {
        const loopLengthBeats = Math.max(timeline.header.beatsPerBar, loopEndBeat - startOffsetBeats);
        startAudioTime += loopLengthBeats * secPerBeat;
        currentBeat -= loopLengthBeats;
        nextEventIdx = initialEventIdx;
        lastBeatTriggered = -1;
      }

      let chordFiredThisTick = false;
      const maxBeatLimit = loopEndBeat ?? timeline.stopBeat;
      while (
        nextEventIdx < timeline.events.length &&
        timeline.events.at(nextEventIdx).beat < maxBeatLimit &&
        timeline.events.at(nextEventIdx).beat <= currentBeat + 0.03
      ) {
        const evt = timeline.events.at(nextEventIdx);
        if (evt.chord) chordFiredThisTick = true;
        executeEvent(evt);
        nextEventIdx++;
      }

      const wholeBeat = Math.floor(currentBeat + 0.03);
      const beatInBar = (wholeBeat % timeline.header.beatsPerBar) + 1;
      if (wholeBeat !== lastBeatTriggered) {
        lastBeatTriggered = wholeBeat;
        syncStrummerTranspose();
        if (!chordFiredThisTick && strummer?.playMode && strummer.playMode !== 'STRUMSEQ') {
          const hasVoice1 = Boolean(voices?.getState?.().voices?.at(0)?.patch);
          if (hasVoice1) {
            strummer.triggerExternalPatternStep?.(beatInBar === 1);
          }
        }
      }

      const bar = Math.floor(currentBeat / timeline.header.beatsPerBar) + 1;
      const activeEvt = timeline.events.at(Math.max(0, nextEventIdx - 1));
      const semitones = parseTransposeSemitones(keyInput?.value);
      const chordLabel = activeEvt?.chord?.symbol
        ? transposeChord(activeEvt.chord.symbol, semitones)
        : '--';
      onStateChange({ isPlaying: true, status: `Bar ${bar}:${beatInBar} • ${chordLabel}` });

      if (loopEndBeat === null && currentBeat >= timeline.stopBeat) {
        logger('Reached end of ChordPro sequence.');
        stop();
      }
    };

    tick();
    timerId = setInterval(tick, 20);
  }

  return {
    start,
    stop,
    toggle: opts => (isPlaying ? stop() : start(opts)),
    isPlaying: () => isPlaying,
  };
}
