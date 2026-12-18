// arranger-player.js
import { createArrangerAudio } from './arranger-audio.js';
import { settings } from './settings.js';

const noteNames = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const variations = ['ARRA', 'ARRB', 'ARRC', 'ARRD', 'ARRA_1', 'ARRB_1', 'ARRC_1', 'ARRD_1'];
const fills = ['FILA', 'FILB', 'FILC', 'FILD'], breaks = ['BRKA', 'BRKB', 'BRKC', 'BRKD'];
const intros = ['INT1', 'INT2', 'INT3'], endings = ['END1', 'END2', 'END3'];

export function createArrangerPlayer({ getAudio, ensureMixer, strummer, midiEngine, logger, onTransport = () => {}, onVariation = () => {} }) {
  const audioLoops = createArrangerAudio({ getAudio, ensureMixer, logger });
  let tempo = settings.tempo, isPlaying = false, endingScheduled = false;
  let barDuration = null, barStartTime = null, currentVariation = 0, altVariation = false;
  let introEnding = 2, currentDrumKey = null, beatCounter = null, soloActive = false;
  let currentChordRoot = 0, currentBassRoot = 0, currentChordType = 'Maj', variationRequested = false;
  let playbackId = 0;

  const tempoInput = document.getElementById('ctrl-tempo'), keyInput = document.getElementById('ctrl-key');
  const getRate = () => Math.pow(2, parseInt(tempoInput.value, 10) / 12);

  function getNextBarBoundary(now) {
    return barStartTime + (Math.floor((now - barStartTime) / barDuration) + 1) * barDuration;
  }

  function playDrumTransition(fillKey) {
    if (!isPlaying || endingScheduled) return;
    if (midiEngine?.hasMidi() && midiEngine.hasSection(fillKey)) {
      const returnPart = variations[Math.max(0, currentVariation)]?.slice(0, 4) || 'ARRA';
      midiEngine.playTransitionMidBar(fillKey, returnPart, barStartTime, barDuration);
    }
    audioLoops.playDrumFill(fillKey, currentDrumKey, getRate(), barStartTime, barDuration);
  }

  function startChannels(elapsed = 0, synchronize = false) {
    playbackId++;
    const audio = getAudio(), rate = getRate();
    const bpm = Math.ceil(tempo * rate);
    const keyIdx = (noteNames.indexOf(keyInput.value) - parseInt(tempoInput.value, 10) + 12) % 12;
    const now = audio.currentTime;

    barDuration = 4 * (60 / tempo) / rate;
    let startTime = now + 0.03;

    if (!synchronize && strummer.clock.isRunning && strummer.clock.barStartTimeSec !== null) {
      strummer.clock.bpm = bpm;
      const strumBarStart = strummer.clock.barStartTimeSec;
      const barsElapsed = Math.floor((now + 0.02 - strumBarStart) / barDuration) + 1;
      startTime = strumBarStart + Math.max(1, barsElapsed) * barDuration;
    } else {
      strummer.clock.bpm = bpm;
      strummer.syncBarStart(startTime - elapsed);
    }

    strummer.externalClockLocked = true;
    strummer.setVariationIndex?.(0);
    barStartTime = startTime - elapsed;
    currentVariation = -1;
    currentDrumKey = intros[introEnding];
    endingScheduled = false;

    audioLoops.startIntro(currentDrumKey, noteNames[keyIdx], rate, startTime, elapsed);

    if (midiEngine?.hasMidi()) {
      const introPart = intros[introEnding];
      midiEngine.setChord(soloActive ? 'Maj' : currentChordType, keyIdx + (soloActive ? 0 : currentChordRoot), keyIdx + (soloActive ? 0 : currentBassRoot));
      if (midiEngine.hasSection(introPart)) {
        midiEngine.start(introPart, bpm, startTime, elapsed, () => {
          if (isPlaying && !endingScheduled) {
            const targetPart = variations[Math.max(0, currentVariation)]?.slice(0, 4) || 'ARRA';
            midiEngine.playTransitionMidBar(targetPart, targetPart, barStartTime, barDuration);
          }
        });
      } else {
        midiEngine.start('ARRA', bpm, startTime, elapsed);
      }
    }

    beatCounter?.setBpm(bpm);
    beatCounter?.start(barStartTime);
  }

  function stopImmediate() {
    const wasPlaying = isPlaying;
    audioLoops.stopAll(0.3);
    endingScheduled = false;
    isPlaying = false;
    document.querySelector('#btn-play').innerHTML = 'START';
    beatCounter?.stop();
    midiEngine?.stop();
    strummer.externalClockLocked = false;
    strummer.stop();
    if (wasPlaying) onTransport();
  }

  function toggleStartEnd() {
    const audio = getAudio();
    if (!audio) return logger("Click 'ON' first.");
    if (isPlaying) {
      if (endingScheduled) return;
      endingScheduled = true;
      const startTime = getNextBarBoundary(audio.currentTime);
      const endPart = endings[introEnding];
      const hasAudioEnd = audioLoops.scheduleEnding(endPart, getRate(), startTime, () => setTimeout(stopImmediate));
	  
      if (!hasAudioEnd) {
        if (midiEngine?.hasMidi() && midiEngine.hasSection(endPart)) {
          midiEngine.queueSectionAtTime(endPart, startTime, () => setTimeout(stopImmediate));
          return;
        }
        return stopImmediate();
      }
      if (midiEngine?.hasMidi() && midiEngine.hasSection(endPart)) {
        midiEngine.queueSectionAtTime(endPart, startTime, () => midiEngine.stop());
      }

    } else {
      audio.resume();
      isPlaying = true;
      document.querySelector('#btn-play').innerHTML = 'END';
      startChannels();
      onTransport();
    }
  }

  function changeChord(type, root, bass) {
    const key = noteNames.indexOf(keyInput.value);
    document.getElementById('out-chord').innerHTML = noteNames[(key + root) % 12] + (root === bass ? '' : "/" + noteNames[(key + bass) % 12]) + "<span style='margin-left:5px;font-size:14px'>" + (type == "Maj" ? "" : type) + "</span>";
    const dType = soloActive ? 'Maj' : type, dRoot = soloActive ? 0 : root, dBass = soloActive ? 0 : bass;
    const tRoot = (key - parseInt(tempoInput.value, 10) + dRoot + 24) % 12;
    const tBass = (key - parseInt(tempoInput.value, 10) + dBass + 24) % 12;
    midiEngine?.setChord(dType, tRoot, tBass);

    if (currentChordType === type && currentChordRoot === root && currentBassRoot === bass && !variationRequested) return;
    currentChordType = type; currentChordRoot = root; currentBassRoot = bass;
    if (!isPlaying || endingScheduled) return;
    variationRequested = false;

    audioLoops.updateChordLoops(dType, tRoot, tBass, Math.max(0, currentVariation) % 4, getRate(), barStartTime);
  }

  function setVariation(varNo, source = 'direct') {
    currentVariation = varNo;
    altVariation = varNo >= 4;
    strummer.setVariationIndex?.(varNo);
    onVariation(varNo, source);

    document.querySelectorAll('.btn-var').forEach((b, i) => b.classList.toggle('active', i === currentVariation % 4));
    const altBtn = document.getElementById('btn-arr-x');
    if (altBtn) {
      altBtn.setAttribute('aria-pressed', String(altVariation));
      altBtn.textContent = altVariation ? 'VAR 5-8' : 'VAR 1-4';
    }

    const target = variations[varNo];
    const hasAudio = audioLoops.hasDrum(target);
    if (!isPlaying || endingScheduled || (!hasAudio && !midiEngine?.hasMidi())) return;

    const autoFill = Boolean(document.getElementById('auto-fill')?.checked);
    const fillKey = autoFill ? fills[varNo % 4] : null;
    const partPrefix = target.slice(0, 4);
    const boundary = getNextBarBoundary(getAudio().currentTime);

    if (midiEngine?.hasMidi()) {
      if (fillKey && midiEngine.hasSection(fillKey)) {
        midiEngine.playTransitionMidBar(fillKey, partPrefix, barStartTime, barDuration);
      } else {
        midiEngine.queueSectionAtTime(partPrefix, boundary);
      }
    }

    if (hasAudio && audioLoops.switchVariationDrums(target, fillKey, getRate(), barStartTime, barDuration)) {
      currentDrumKey = target;
    }
    variationRequested = true;
    changeChord(currentChordType, currentChordRoot, currentBassRoot);
  }

  return {
    setTempo(newTempo) {
      if (!newTempo || newTempo <= 0) return;
      tempo = newTempo;
      const effectiveBpm = Math.ceil(tempo * getRate());
      strummer.clock.bpm = effectiveBpm;
      midiEngine?.setBpm(effectiveBpm);
      beatCounter?.setBpm(effectiveBpm);
      const label = document.getElementById('style-tempo');
      if (label) label.textContent = `${effectiveBpm} BPM`;
    },
    setStyleData(newTempo, buffers) {
      tempo = newTempo;
      audioLoops.setBuffers(buffers);
      const effectiveBpm = Math.ceil(tempo * getRate());
      strummer.clock.bpm = effectiveBpm;
      midiEngine?.setBpm(effectiveBpm);
      beatCounter = new BeatCounterWidget('#beat-counter-display', getAudio(), { bpm: effectiveBpm, beatsPerBar: 4 });
    },
    toggleStartEnd, stopImmediate, changeChord, setVariation,
    restart: () => { stopImmediate(); isPlaying = true; document.querySelector('#btn-play').innerHTML = 'END'; startChannels(); onTransport(); },
    syncPlayback(playing, elapsed = 0) {
      if (isPlaying) stopImmediate();
      if (!playing) return;
      getAudio().resume().catch(error => logger(`Audio playback blocked: ${error.message}`));
      isPlaying = true;
      document.querySelector('#btn-play').innerHTML = 'END';
      startChannels(Math.max(0, elapsed), true);
    },
    getPlaybackPosition: () => isPlaying && barStartTime !== null ? Math.max(0, getAudio().currentTime - barStartTime) : 0,
    getPlaybackId: () => playbackId,
    requestVariation: () => { variationRequested = true; },
    setIntroEnding: (idx) => { introEnding = idx; },
    toggleSolo: () => { soloActive = !soloActive; return soloActive; },
    toggleAlt: () => {
      altVariation = !altVariation;
      const altBtn = document.getElementById('btn-arr-x');
      if (altBtn) {
        altBtn.setAttribute('aria-pressed', String(altVariation));
        altBtn.textContent = altVariation ? 'VAR 5-8' : 'VAR 1-4';
      }
      if (isPlaying) setVariation((Math.max(0, currentVariation) % 4) + (altVariation ? 4 : 0), 'direct');
    },
    nextVar: () => setVariation(((currentVariation + 1) % 4) + (altVariation ? 4 : 0), 'next'),
    prevVar: () => setVariation(((Math.max(0, currentVariation) + 3) % 4) + (altVariation ? 4 : 0), 'prev'),
    setVarLetter: (l) => setVariation(l + (altVariation ? 4 : 0), 'direct'),
    getState: () => ({ isPlaying, endingScheduled, tempo, introEnding, currentVariation, altVariation, soloActive, currentChordType, currentChordRoot, currentBassRoot }),
    playFill: (idx) => playDrumTransition(fills.at(idx % 4)),
    playBreak: (idx = Math.max(0, currentVariation)) => playDrumTransition(breaks.at(idx % 4)),
    applyState: (p) => { introEnding = p.introEnding ?? 2; soloActive = !!p.solo; altVariation = !!p.alt; }
  };
}
