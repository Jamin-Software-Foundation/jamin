// docs/danzai-jai-transport.js
import { settings } from './settings.js';
import { getDiatonicDjChord } from './danzai-maps.js';

const NOTE_NAMES = Array.of('C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B');
const ALT_TO_BASE = { ARRE: 'ARRA', ARRF: 'ARRB', ARRG: 'ARRC', ARRH: 'ARRD' };
const INTRO_BARS = { INT1: 1, INT2: 2, INT3: 4 };
const ENDING_BARS = { END1: 2, END2: 2, END3: 4 };
export const toBaseMidi = (sec) => ALT_TO_BASE[sec] || sec;

export function createJaiTransport({ getAudio, out, synth, midiRunner, audioHost, liveChord, getActiveJai }) {
  let isPlaying = false, soloActive = false, bpm = 120;
  let variation = 'ARRA', introSection = null, introBarsLeft = 0, onIntroComplete = null;
  let pendingEnding = null, endingSection = null, endingTotalBars = 0, endingBarsLeft = 0, onEndingComplete = null;
  let step = 0, lastT = 0, acc = 0, timer = null;
  let phrase32 = null, lastChordSig = '';

  const isAudioMode = () => getActiveJai()?.engine === 'markov-audio';
  const getKeyIdx = () => Math.max(0, NOTE_NAMES.indexOf(document.getElementById('ctrl-key')?.value || 'C'));

  function applyChord(type, root, bass, showDjBadge = false) {
    const t = type || 'Maj';
    const r = ((root % 12) + 12) % 12;
    const b = ((bass % 12) + 12) % 12;
    const sig = `${t}:${r}:${b}`;
    if (sig === lastChordSig && liveChord.hasBeenSet) return;
    lastChordSig = sig;
    liveChord.type = t; liveChord.root = r; liveChord.bass = b; liveChord.hasBeenSet = true;

    if (isAudioMode()) {
      audioHost.getRunner()?.setChord(t, r, b);
    } else if (isPlaying) {
      out.releaseSounding();
      out.updatePad(true, liveChord, false);
    }

    if (showDjBadge) {
      const el = document.getElementById('out-chord');
      if (el) el.innerHTML = `${NOTE_NAMES[r]}<span style='margin-left:5px;font-size:14px'>${t === 'Maj' ? '' : t}</span><span style='margin-left:8px;font-size:12px;opacity:0.75'>AI DJ (${NOTE_NAMES[getKeyIdx()]})</span>`;
    }
  }

  function applyDjBar(barIdx) {
    if (!soloActive) return;
    const next = getDiatonicDjChord(getKeyIdx(), barIdx, settings.danzai.djProgression);
    applyChord(next.type, next.root, next.bass, true);
  }

  function stop() {
    isPlaying = false;
    clearInterval(timer);
    timer = null;
    introSection = null; introBarsLeft = 0; onIntroComplete = null;
    pendingEnding = null; endingSection = null; endingTotalBars = 0; endingBarsLeft = 0; onEndingComplete = null;
    out.cancelDrums(); out.releasePad(); out.releaseSounding();
    synth.allNotesOff(); out.setMasterFade(1);
    audioHost.reset();
  }

  function queueEnding(endPart, startTimeSec, cb) {
    pendingEnding = {
      section: endPart.toUpperCase(),
      timeSec: startTimeSec,
      cb
    };
  }

  function start(part = 'ARRA', targetBpm = 120, startTimeSec = 0, elapsedSec = 0, onIntroDone = null) {
    stop();
    bpm = targetBpm;
    const upperPart = String(part || 'ARRA').slice(0, 4).toUpperCase();
    if (/^INT[123]/.test(upperPart)) {
      introSection = upperPart;
      introBarsLeft = INTRO_BARS[upperPart] || 2;
      onIntroComplete = onIntroDone;
      variation = 'ARRA';
    } else {
      variation = /^ARR[A-H]/.test(upperPart) ? upperPart : 'ARRA';
    }

    const stepSec = 60 / bpm / 4;
    step = elapsedSec > 0 ? Math.floor(elapsedSec / stepSec) : 0;
    lastT = getAudio().currentTime;
    acc = stepSec;
    isPlaying = true;
    out.setMasterFade(1);
    audioHost.setFade(1);

    const aRunner = audioHost.getRunner();
    if (isAudioMode() && aRunner) {
      aRunner.setTempo(bpm);
      aRunner.setVariation(introSection || variation);
      aRunner.setWildness(settings.danzai.wild ?? 8);
    } else {
      out.applyPrograms();
    }

    if (soloActive) applyDjBar(0);
    else if (!isAudioMode()) out.updatePad(true, liveChord, false);

    timer = setInterval(() => {
      if (!isPlaying) return;
      const now = getAudio().currentTime;
      if (startTimeSec > 0 && now < startTimeSec - 0.015) { lastT = now; return; }
      acc += Math.max(0, now - lastT); lastT = now;
      const phraseSteps = (settings.danzai.fillIntervalBars === 8 ? 8 : 4) * 16;

      while (acc >= stepSec) {
        acc -= stepSec;
        const beatStep = step % 16;

        if (beatStep === 0) {
          if (pendingEnding && now >= pendingEnding.timeSec - 0.040) {
            endingSection = pendingEnding.section;
            endingTotalBars = ENDING_BARS[endingSection] || 2;
            endingBarsLeft = endingTotalBars;
            onEndingComplete = pendingEnding.cb;
            pendingEnding = null;
            introSection = null;
          } else if (endingSection) {
            endingBarsLeft--;
            if (endingBarsLeft <= 0) {
              const endCb = onEndingComplete;
              stop();
              endCb?.();
              return;
            }
          }

          if (step > 0 && introSection && !endingSection) {
            introBarsLeft--;
            if (introBarsLeft <= 0) {
              const doneCb = onIntroComplete;
              introSection = null; onIntroComplete = null;
              doneCb?.();
            }
          }
        }

        if (endingSection) {
          const totalSteps = endingTotalBars * 16;
          const remSteps = Math.max(0, ((endingBarsLeft - 1) * 16) + (15 - beatStep));
          const fadeGain = Math.pow(remSteps / totalSteps, 1.5);
          if (endingSection === 'END1') {
            // Keep END1 drum crash at 100% while fading bass & chords smoothly underneath
            audioHost.setHarmonicFade(fadeGain);
            if (endingBarsLeft === 1) out.setMasterFade(Math.pow((15 - beatStep) / 16, 1.5));
          } else {
            out.setMasterFade(fadeGain);
            audioHost.setFade(fadeGain);
          }
        }

        if (soloActive && step > 0 && beatStep === 0 && !endingSection) applyDjBar(Math.floor(step / 16));
        else if (!soloActive && phrase32?.[step & 31] && !endingSection) {
          const ev = phrase32[step & 31];
          applyChord(ev.type, ev.root, ev.bass, false);
        }

        const isFill = !introSection && !endingSection && (settings.danzai.vary ?? 24) > 0 && (step % phraseSteps >= phraseSteps - 8);

        if (isAudioMode() && aRunner) {
          if (!(endingSection === 'END1' && endingBarsLeft === 1)) {
            const baseLetter = toBaseMidi(variation).slice(3) || 'A';
            const activeSec = endingSection === 'END1'
              ? 'END1'
              : (introSection || (isFill ? `FIL${baseLetter}` : variation));
            aRunner.setVariation(activeSec);
            aRunner.setTempo(bpm);
            aRunner.setWildness(settings.danzai.wild ?? 8);
            aRunner.tick(step, now);
          }
        } else {
          const muteMask = settings.danzai.muteMelody ? 8 : 0;
          if (endingSection === 'END1') {
            if (endingBarsLeft === 2) {
              midiRunner.step({ variation: toBaseMidi(variation), isFill: true, beatStep, effectiveBpm: bpm, muteMask });
            } else if (beatStep === 0) {
              out.releaseSounding();
              out.updatePad(true, liveChord, false);
            }
          } else {
            midiRunner.step({ variation: toBaseMidi(variation), isFill, beatStep, effectiveBpm: bpm, muteMask });
          }
        }
        step++;
      }
    }, 4);
    return true;
  }

  return {
    start, stop, queueEnding,
    setBpm: (b) => { bpm = b; audioHost.getRunner()?.setTempo(b); },
    setVariation: (sec) => { if (/^ARR[A-H]/i.test(sec)) { introSection = null; variation = sec.slice(0, 4).toUpperCase(); } },
    setSoloMode: (a) => { soloActive = Boolean(a); lastChordSig = ''; if (getActiveJai() && soloActive) applyDjBar(Math.floor(step / 16)); },
    setPhrase32: (e) => { if (getActiveJai() && !soloActive) phrase32 = e; },
    releaseLiveChord: () => { phrase32 = null; lastChordSig = ''; },
    setChord: (t, r, b) => { if (!soloActive && !phrase32) applyChord(t, r, b, false); },
    clearSession: () => { phrase32 = null; lastChordSig = ''; },
    syncSettings: () => {
      if (isAudioMode()) audioHost.getRunner()?.setWildness(settings.danzai.wild ?? 8);
      else out.applyPrograms();
      if (isPlaying) soloActive ? applyDjBar(Math.floor(step / 16)) : (!isAudioMode() && out.updatePad(true, liveChord, false));
    }
  };
}
