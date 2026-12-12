// arranger-player.js
const noteNames = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const variations = ['ARRA', 'ARRB', 'ARRC', 'ARRD', 'ARRA_1', 'ARRB_1', 'ARRC_1', 'ARRD_1'];
const fills = ['FILA', 'FILB', 'FILC', 'FILD'], breaks = ['BRKA', 'BRKB', 'BRKC', 'BRKD'];
const intros = ['INT1', 'INT2', 'INT3'], endings = ['END1', 'END2', 'END3'];

export function createArrangerPlayer({ getAudio, ensureMixer, strummer, logger, onTransport = () => {}, onVariation = () => {} }) {
  let loopAudioBuffers = { drums: {}, bass: {}, chords: {} };
  let activeSources = [], tempo = 120, isPlaying = false, endingScheduled = false;
  let barDuration = null, barStartTime = null, currentVariation = 0, altVariation = false;
  let introEnding = 2, currentDrumKey = null, beatCounter = null, soloActive = false;
  let currentChordRoot = 0, currentBassRoot = 0, currentChordType = 'Maj', variationRequested = false;
  let playbackId = 0;

  const tempoInput = document.getElementById('ctrl-tempo'), keyInput = document.getElementById('ctrl-key');
  const getRate = () => Math.pow(2, parseInt(tempoInput.value, 10) / 12);

  function triggerLoopNode(loopType, buffer, rate, startTime, fadeTime, offset = 0, loop = true) {
    const audio = getAudio(), src = audio.createBufferSource();
    src.gainNode = audio.createGain(); src.connect(src.gainNode); src.buffer = buffer; src.loop = loop;
    src.playbackRate.setValueAtTime(rate, startTime); src.gainNode.connect(ensureMixer()[loopType]);
    src.gainNode.gain.setValueAtTime(0, startTime); src.start(startTime, offset);
    src.gainNode.gain.linearRampToValueAtTime(1, startTime + fadeTime);
    src.loopType = loopType; src.startTime = startTime;
    src.onended = () => {
      activeSources = activeSources.filter(n => n !== src);
      try { src.disconnect(); } catch {}
      try { src.gainNode.disconnect(); } catch {}
      src.buffer = null;
    };
    return src;
  }


  function playDrumTransition(fillKey) {
    if (!isPlaying || endingScheduled || !currentDrumKey) return;
    const targetBuf = loopAudioBuffers.drums[currentDrumKey];
    const fillBuf = loopAudioBuffers.drums[fillKey];
    if (!targetBuf || !fillBuf) return logger(`Missing drum asset: ${fillKey}`);

    const now = getAudio().currentTime;
    const boundary = barStartTime + (Math.floor((now - barStartTime) / barDuration) + 1) * barDuration;
    const rate = getRate();
    const fadeTime = Math.min(0.02, Math.max(0.005, (boundary - now) / 2));

    activeSources.filter(s => s.loopType === 'drums').forEach(src => {
      if (src.startTime > now) {
        src.stop(now);
      } else {
        src.gainNode.gain.cancelScheduledValues(now);
        src.gainNode.gain.setValueAtTime(src.gainNode.gain.value, now);
        src.gainNode.gain.linearRampToValueAtTime(0, now + fadeTime);
        src.stop(now + fadeTime + 0.005);
      }
    });
    activeSources = activeSources.filter(s => s.loopType !== 'drums' || s.startTime <= now);

    const remaining = (boundary - now) * rate;
    const offset = (fillBuf.duration - remaining % fillBuf.duration) % fillBuf.duration;
    const fillNode = triggerLoopNode('drums', fillBuf, rate, now, fadeTime, offset, false);
    const fillEndFade = Math.min(0.015, Math.max(0, (boundary - now) / 2));
    if (fillEndFade > 0) {
      fillNode.gainNode.gain.setValueAtTime(1, boundary - fillEndFade);
      fillNode.gainNode.gain.linearRampToValueAtTime(0, boundary);
    }
    fillNode.stop(boundary + 0.005);

    activeSources.push(fillNode);
    activeSources.push(triggerLoopNode('drums', targetBuf, rate, boundary, 0.01, 0, true));
    logger(`Playing drum ${fillKey}.`);
  }


  function startChannels(elapsed = 0, synchronize = false) {
    playbackId++;
    const audio = getAudio(), rate = getRate();
    const bpm = Math.ceil(tempo * rate);
    const keyIdx = (noteNames.indexOf(keyInput.value) - parseInt(tempoInput.value, 10) + 12) % 12;
    const key = noteNames[keyIdx];
    const now = audio.currentTime;

    barDuration = 4 * (60 / tempo) / rate;
    let startTime = now + 0.03;

    // If the guitar .strumseq loop is already running, snap the audio style's Beat 1
    // onto the exact next bar downbeat of the running strum clock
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

    if (loopAudioBuffers.drums[currentDrumKey]) {
      const buffer = loopAudioBuffers.drums[currentDrumKey];
      activeSources.push(triggerLoopNode('drums', buffer, rate, startTime, 0.1, elapsed * rate % buffer.duration));
    }
    if (loopAudioBuffers.bass[`0_BIN_MAJ_${key}`]) {
      const buffer = loopAudioBuffers.bass[`0_BIN_MAJ_${key}`];
      activeSources.push(triggerLoopNode('bass', buffer, rate, startTime, 0.1, elapsed * rate % buffer.duration));
    }
    if (loopAudioBuffers.chords[`0_IN_MAJ_${key}`]) {
      const buffer = loopAudioBuffers.chords[`0_IN_MAJ_${key}`];
      activeSources.push(triggerLoopNode('chords', buffer, rate, startTime, 0.1, elapsed * rate % buffer.duration));
    }

    beatCounter?.setBpm(bpm);
    beatCounter?.start(barStartTime);
  }

  function stopImmediate() {
    const wasPlaying = isPlaying;
    const audio = getAudio();
    const now = audio ? audio.currentTime : 0;
    const fadeTime = 0.3; // 300ms anti-pop fade-out

    activeSources.forEach(s => {
      try {
        if (audio && s.gainNode) {
          if (s.startTime > now) {
            s.stop(now);
          } else {
            s.gainNode.gain.cancelScheduledValues(now);
            s.gainNode.gain.setValueAtTime(s.gainNode.gain.value, now);
            s.gainNode.gain.linearRampToValueAtTime(0, now + fadeTime);
            s.stop(now + fadeTime);
          }
        } else {
          s.stop();
        }
      } catch {}
    });
    activeSources = [];
    endingScheduled = false;
    isPlaying = false;
    document.querySelector('#btn-play').innerHTML = 'START';
    beatCounter?.stop();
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
      const now = audio.currentTime;
      const startTime = barStartTime + (Math.floor((now - barStartTime) / barDuration) + 1) * barDuration;
      const fadeTime = Math.min(0.02, Math.max(0, (startTime - now) / 2));

      activeSources.forEach(s => {
        try {
          if (s.startTime >= startTime) {
            s.stop(now);
          } else if (s.gainNode && fadeTime > 0) {
            const rampStart = Math.max(now, startTime - fadeTime);
            s.gainNode.gain.cancelScheduledValues(rampStart);
            s.gainNode.gain.setValueAtTime(s.gainNode.gain.value, rampStart);
            s.gainNode.gain.linearRampToValueAtTime(0, startTime);
            s.stop(startTime);
          } else {
            s.stop(startTime);
          }
        } catch {}
      });
      activeSources = [];

      const endBuf = loopAudioBuffers.drums[endings[introEnding]];
      if (!endBuf) return stopImmediate();
      const node = triggerLoopNode('drums', endBuf, getRate(), startTime, 0.015, 0, false);
      activeSources.push(node);
      node.onended = () => setTimeout(stopImmediate);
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
    document.getElementById('out-chord').innerHTML = noteNames[(key + root) % 12] + (root === bass ? '' : "/" + noteNames[(key + bass) % 12]) + "<span style='margin-left:5px;font-size:14px'>" + (type == "Maj" ? "": type) + "</span>";
    if (currentChordType === type && currentChordRoot === root && currentBassRoot === bass && !variationRequested) return;
    currentChordType = type; currentChordRoot = root; currentBassRoot = bass;
    if (!isPlaying || endingScheduled) return;
    variationRequested = false;

    const dType = soloActive ? 'Maj' : type, dRoot = soloActive ? 0 : root, dBass = soloActive ? 0 : bass;
    const rate = getRate(), now = getAudio().currentTime, v = Math.max(0, currentVariation) % 4;
    const fadeTime = 0.04; // 40ms equal-power-like crossfade

    activeSources = activeSources.map(old => {
      if (old.loopType === 'drums') return old;
      const idx = (key - parseInt(tempoInput.value, 10) + (old.loopType === 'bass' ? dBass : dRoot) + 24) % 12;
      const minor = dType === 'Min' || dType === 'Min7' || dType === 'Min6';
      const k = old.loopType === 'bass'
        ? `${v}_B${minor ? 'MIN' : 'MAJ'}_${noteNames[idx]}`
        : `${v}_${dType === 'Sus2' || dType === 'Sus4' ? 'SUS' : dType.toUpperCase()}_${noteNames[idx]}`;
      const buf = loopAudioBuffers[old.loopType][k] || (old.loopType === 'chords' && ['6th', 'Min6', '7th', 'Min7'].includes(dType)
        ? loopAudioBuffers.chords[`${v}_${minor ? 'MIN' : 'MAJ'}_${noteNames[idx]}`] : null);
      if (!buf) return old;

      if (old.startTime > now) {
        try { old.stop(now); } catch {}
        return triggerLoopNode(old.loopType, buf, rate, old.startTime, fadeTime, 0);
      }

      const offset = ((now - barStartTime) * rate % buf.duration + buf.duration) % buf.duration;
      old.gainNode.gain.cancelScheduledValues(now);
      old.gainNode.gain.setValueAtTime(old.gainNode.gain.value, now);
      old.gainNode.gain.linearRampToValueAtTime(0, now + fadeTime);
      old.stop(now + fadeTime + 0.005);

      return triggerLoopNode(old.loopType, buf, rate, now, fadeTime, offset);
    });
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
    const targetBuf = loopAudioBuffers.drums[target];
    if (!isPlaying || endingScheduled || !targetBuf) return;

    const autoFill = Boolean(document.getElementById('auto-fill')?.checked);
    const fillKey = autoFill ? fills[varNo % 4] : null;
    const fillBuf = fillKey ? loopAudioBuffers.drums[fillKey] : null;

    const now = getAudio().currentTime;
    const boundary = barStartTime + (Math.floor((now - barStartTime) / barDuration) + 1) * barDuration;
    const rate = getRate();
    const fadeTime = Math.min(0.02, Math.max(0.005, (boundary - now) / 2));

    activeSources.filter(s => s.loopType === 'drums').forEach(src => {
      if (src.startTime > now) {
        src.stop(now);
      } else if (fillBuf) {
        src.gainNode.gain.cancelScheduledValues(now);
        src.gainNode.gain.setValueAtTime(src.gainNode.gain.value, now);
        src.gainNode.gain.linearRampToValueAtTime(0, now + fadeTime);
        src.stop(now + fadeTime + 0.005);
      } else {
        const rampStart = Math.max(now, boundary - fadeTime);
        src.gainNode.gain.cancelScheduledValues(rampStart);
        src.gainNode.gain.setValueAtTime(src.gainNode.gain.value, rampStart);
        src.gainNode.gain.linearRampToValueAtTime(0, boundary);
        src.stop(boundary + 0.005);
      }
    });
    activeSources = activeSources.filter(s => s.loopType !== 'drums' || s.startTime <= now);

    if (fillBuf) {
      const remaining = (boundary - now) * rate;
      const offset = (fillBuf.duration - remaining % fillBuf.duration) % fillBuf.duration;
      const fillNode = triggerLoopNode('drums', fillBuf, rate, now, fadeTime, offset, false);
      const fillEndFade = Math.min(0.015, Math.max(0, (boundary - now) / 2));
      if (fillEndFade > 0) {
        fillNode.gainNode.gain.setValueAtTime(1, boundary - fillEndFade);
        fillNode.gainNode.gain.linearRampToValueAtTime(0, boundary);
      }
      fillNode.stop(boundary + 0.005);
      activeSources.push(fillNode);
    }

    activeSources.push(triggerLoopNode('drums', targetBuf, rate, boundary, 0.01, 0, true));
    currentDrumKey = target;
    variationRequested = true;
    changeChord(currentChordType, currentChordRoot, currentBassRoot);
  }


  return {
    setStyleData(newTempo, buffers) {
      tempo = newTempo;
      loopAudioBuffers = buffers;
      const effectiveBpm = Math.ceil(tempo * getRate());
      strummer.clock.bpm = effectiveBpm;
      beatCounter = new BeatCounterWidget('#beat-counter-display', getAudio(), { bpm: effectiveBpm, beatsPerBar: 4 });
    },	  
    toggleStartEnd, stopImmediate, changeChord, setVariation,
    restart: () => { stopImmediate(); isPlaying = true; document.querySelector('#btn-play').innerHTML = 'END'; startChannels(); onTransport(); },
    syncPlayback(playing, elapsed = 0) {
      if (isPlaying) stopImmediate();
      if (!playing) return;
      const audio = getAudio();
      audio.resume().catch(error => logger(`Audio playback blocked: ${error.message}`));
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
    playBreak: () => playDrumTransition(breaks.at(Math.max(0, currentVariation) % 4)),	
    applyState: (p) => { introEnding = p.introEnding ?? 2; soloActive = !!p.solo; altVariation = !!p.alt; }
  };
}
