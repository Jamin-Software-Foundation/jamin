// docs/ppt-sequencer-bridge.js
import { createChordProSequencer } from './chordpro-sequencer.js';

export function createPptSequencerBridge({
  getAudio,
  arranger,
  pptPresenter,
  voices,
  strummer,
  keyInput,
  tempoInput,
  logger = () => {},
} = {}) {
  const seqPlayBtn = document.getElementById('ppt-seq-play-btn');
  const seqPlaySlideBtn = document.getElementById('ppt-seq-play-slide-btn');
  const seqLoopBtn = document.getElementById('ppt-seq-loop-btn');

  let playingFromSlide = false;
  let loopSlide = false;

  const chordProSeq = createChordProSequencer({
    getAudio,
    arranger,
    pptPresenter,
    voices,
    strummer,
    keyInput,
    tempoInput,
    logger,
    onStateChange: ({ isPlaying }) => {
      pptPresenter.setSuppressTransportReset(isPlaying);
      if (!isPlaying) playingFromSlide = false;

      if (seqPlayBtn) {
        seqPlayBtn.textContent = isPlaying && !playingFromSlide ? 'Stop Song' : 'Play Song';
        seqPlayBtn.classList.toggle('active', isPlaying && !playingFromSlide);
      }
      if (seqPlaySlideBtn) {
        seqPlaySlideBtn.textContent = isPlaying && playingFromSlide ? 'Stop Slide' : 'Play Slide';
        seqPlaySlideBtn.classList.toggle('active', isPlaying && playingFromSlide);
      }
    },
  });

  if (seqLoopBtn) {
    seqLoopBtn.addEventListener('click', () => {
      loopSlide = !loopSlide;
      seqLoopBtn.textContent = loopSlide ? 'Loop: On' : 'Loop: Off';
      seqLoopBtn.setAttribute('aria-pressed', String(loopSlide));
      seqLoopBtn.classList.toggle('active', loopSlide);
    });
  }

  if (seqPlayBtn) {
    seqPlayBtn.addEventListener('click', () => {
      if (chordProSeq.isPlaying()) return chordProSeq.stop();
      playingFromSlide = false;
      chordProSeq.start({ fromCurrentSlide: false });
    });
  }

  if (seqPlaySlideBtn) {
    seqPlaySlideBtn.addEventListener('click', () => {
      if (chordProSeq.isPlaying()) return chordProSeq.stop();
      playingFromSlide = true;
      chordProSeq.start({ fromCurrentSlide: true, loopSingleSlide: loopSlide });
    });
  }

  return chordProSeq;
}
