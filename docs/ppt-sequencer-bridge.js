// docs/ppt-sequencer-bridge.js
import { createChordProSequencer } from './chordpro-sequencer.js';
import { createPptVideoRecorder } from './ppt-video-export.js';
import { createDanZaiChordProBridge } from './danzai-chordpro-bridge.js';

export function createPptSequencerBridge({
  getAudio,
  arranger,
  pptPresenter,
  voices,
  strummer,
  keyInput,
  tempoInput,
  createRecordingDestination,
  getBand = () => null,
  danzaiEngine = null,
  logger = () => {},
} = {}) {
  const seqPlayBtn = document.getElementById('ppt-seq-play-btn');
  const videoBtn = document.getElementById('ppt-video-btn');
  const seqPlaySlideBtn = document.getElementById('ppt-seq-play-slide-btn');
  const seqLoopBtn = document.getElementById('ppt-seq-loop-btn');

  let playingFromSlide = false;
  let loopSlide = false;
  let videoRecorder = null;

  const danzaiBridge = createDanZaiChordProBridge({
    getAudio,
    arranger,
    pptPresenter,
    tempoInput,
    danzaiEngine
  });

  const chordProSeq = createChordProSequencer({
    getAudio,
    arranger,
    pptPresenter,
    voices,
    strummer,
    keyInput,
    tempoInput,
    logger,
    onPerformanceEvent: event => getBand()?.sendChordProEvent(event),
    onStateChange: ({ isPlaying }) => {
      pptPresenter.setSuppressTransportReset(isPlaying);
      if (!isPlaying) {
        playingFromSlide = false;
        danzaiBridge.stopLookahead();
      }

      if (seqPlayBtn) {
        seqPlayBtn.textContent = isPlaying && !playingFromSlide ? 'Stop Song' : 'Play Song';
        seqPlayBtn.classList.toggle('active', isPlaying && !playingFromSlide);
      }
      if (seqPlaySlideBtn) {
        seqPlaySlideBtn.textContent = isPlaying && playingFromSlide ? 'Stop Slide' : 'Play Slide';
        seqPlaySlideBtn.classList.toggle('active', isPlaying && playingFromSlide);
      }
      if (!isPlaying) videoRecorder?.onPlaybackStopped();
    },
  });

  if (videoBtn) {
    videoRecorder = createPptVideoRecorder({
      button: videoBtn,
      canvas: document.getElementById('ppt-presenter-canvas'),
      getAudio,
      createRecordingDestination,
      getDeckName: () => pptPresenter.getDeckName(),
      canRecord: () => pptPresenter.isLoaded(),
      goToFirstSlide: () => pptPresenter.goToSlide(0),
      onRecordingStateChange: active => pptPresenter.setVideoCaptureActive(active),
      beforeStart: () => {
        if (getBand()?.active() && !getBand().isLeader()) {
          throw new Error('Only the band leader can create a PPT song video.');
        }
        if (chordProSeq.isPlaying()) chordProSeq.stop();
        if (arranger.getState().isPlaying) arranger.stopImmediate();
      },
      startSong: () => {
        playingFromSlide = false;
        danzaiBridge.startLookahead({ fromCurrentSlide: false });
        chordProSeq.start({ fromCurrentSlide: false });
        return chordProSeq.isPlaying();
      },
      stopSong: () => chordProSeq.stop(),
      logger,
    });
  }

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
      if (getBand()?.active() && !getBand().isLeader()) return logger('Only the band leader can start ChordPro playback.');
      if (chordProSeq.isPlaying()) return chordProSeq.stop();
      playingFromSlide = false;
      danzaiBridge.startLookahead({ fromCurrentSlide: false });
      chordProSeq.start({ fromCurrentSlide: false });
    });
  }

  if (seqPlaySlideBtn) {
    seqPlaySlideBtn.addEventListener('click', () => {
      if (getBand()?.active() && !getBand().isLeader()) return logger('Only the band leader can start ChordPro playback.');
      if (chordProSeq.isPlaying()) return chordProSeq.stop();
      playingFromSlide = true;
      danzaiBridge.startLookahead({ fromCurrentSlide: true, loopSingleSlide: loopSlide });
      chordProSeq.start({ fromCurrentSlide: true, loopSingleSlide: loopSlide });
    });
  }

  return chordProSeq;
}
