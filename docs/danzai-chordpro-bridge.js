// docs/danzai-chordpro-bridge.js
import { compileChordProDeck } from './chordpro-timeline.js';

export function createDanZaiChordProBridge({ getAudio, arranger, pptPresenter, tempoInput, danzaiEngine }) {
  let timerId = null;
  let timeline = null;
  let startAudioTime = 0;
  let startOffsetBeats = 0;
  let loopEndBeat = null;
  let lastTwoBarIdx = -1;

  function pushTwoBarLookahead(fromBeat) {
    if (!timeline || !danzaiEngine?.hasMidi()) return;
    if (loopEndBeat === null && fromBeat >= timeline.stopBeat - 0.05) return;

    const events32 = new Array(32).fill(null);
    const loopLen = loopEndBeat !== null
      ? Math.max(timeline.header.beatsPerBar, loopEndBeat - startOffsetBeats)
      : null;

    let lastValidChord = null;

    for (let step = 0; step < 32; step++) {
      let targetBeat = fromBeat + step * 0.25;
      if (loopLen !== null && targetBeat >= loopEndBeat) {
        targetBeat = startOffsetBeats + ((targetBeat - startOffsetBeats) % loopLen);
      } else if (loopLen === null && targetBeat >= timeline.stopBeat) {
        // Hold the final chord cleanly to the end of the 2-bar window
        if (lastValidChord) events32[step] = lastValidChord;
        continue;
      }

      let activeChord = null;
      for (let i = 0; i < timeline.events.length; i++) {
        const ev = timeline.events.at(i);
        if (ev.beat > targetBeat + 0.001) break;
        if (ev.chord) activeChord = ev.chord;
      }
      if (activeChord) {
        lastValidChord = {
          type: activeChord.ketronType,
          root: activeChord.rootPitch,
          bass: activeChord.bassPitch
        };
        events32[step] = lastValidChord;
      }
    }

    if (events32.some(Boolean)) {
      danzaiEngine.scheduleChordProPhrase(events32);
    }
  }

  function startLookahead({ fromCurrentSlide = false, loopSingleSlide = false } = {}) {
    stopLookahead();
    if (!danzaiEngine?.hasMidi()) return;

    timeline = compileChordProDeck(pptPresenter.getSlideNotes());
    if (!timeline.events.length) return;

    const activeSlide = pptPresenter.getCurrentSlide?.() ?? 0;
    const hasSlideStart = timeline.slideStartBeats.at(activeSlide) !== null;
    startOffsetBeats = fromCurrentSlide && hasSlideStart
      ? timeline.slideStartBeats.at(activeSlide)
      : timeline.startBeat;

    loopEndBeat = null;
    if (fromCurrentSlide && loopSingleSlide && hasSlideStart) {
      const nextSlideStart = timeline.slideStartBeats
        .slice(activeSlide + 1)
        .find(b => b !== null && b > startOffsetBeats);
      loopEndBeat = nextSlideStart ?? timeline.stopBeat;
    }

    lastTwoBarIdx = 0;
    startAudioTime = (getAudio()?.currentTime ?? 0) + 0.03;
    pushTwoBarLookahead(startOffsetBeats);

    const rate = tempoInput ? Math.pow(2, parseInt(tempoInput.value || '0', 10) / 12) : 1;
    const baseTempo = arranger.getState().tempo || timeline.header.tempo || 120;
    const secPerBeat = (60 / baseTempo) / rate;

    timerId = setInterval(() => {
      if (!timeline) return;
      const elapsedSec = Math.max(0, (getAudio()?.currentTime ?? 0) - startAudioTime);
      let currentBeat = startOffsetBeats + elapsedSec / secPerBeat;

      if (loopEndBeat === null && currentBeat >= timeline.stopBeat) {
        stopLookahead();
        return;
      }

      if (loopEndBeat !== null && currentBeat >= loopEndBeat) {
        const loopLen = Math.max(timeline.header.beatsPerBar, loopEndBeat - startOffsetBeats);
        startAudioTime += loopLen * secPerBeat;
        currentBeat -= loopLen;
        lastTwoBarIdx = -1;
      }

      const twoBarIdx = Math.floor(Math.max(0, currentBeat - startOffsetBeats) / 8);
      if (twoBarIdx !== lastTwoBarIdx) {
        lastTwoBarIdx = twoBarIdx;
        pushTwoBarLookahead(startOffsetBeats + twoBarIdx * 8);
      }
    }, 25);
  }

  function stopLookahead() {
    if (timerId !== null) {
      clearInterval(timerId);
      timerId = null;
    }
    timeline = null;
    lastTwoBarIdx = -1;
    danzaiEngine?.releaseLiveChordMode?.();
  }

  return { startLookahead, stopLookahead };
}
