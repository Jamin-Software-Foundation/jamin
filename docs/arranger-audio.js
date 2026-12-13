// arranger-audio.js
const noteNames = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export function createArrangerAudio({ getAudio, ensureMixer, logger }) {
  let buffers = { drums: {}, bass: {}, chords: {} };
  let activeSources = [];

  function triggerNode(loopType, buffer, rate, startTime, fadeTime, offset = 0, loop = true) {
    const audio = getAudio(), src = audio.createBufferSource();
    src.gainNode = audio.createGain();
    src.connect(src.gainNode);
    src.buffer = buffer;
    src.loop = loop;
    src.playbackRate.setValueAtTime(rate, startTime);
    src.gainNode.connect(ensureMixer()[loopType]);
    src.gainNode.gain.setValueAtTime(0, startTime);
    src.start(startTime, offset);
    src.gainNode.gain.linearRampToValueAtTime(1, startTime + fadeTime);
    src.loopType = loopType;
    src.startTime = startTime;
    src.onended = () => {
      activeSources = activeSources.filter(n => n !== src);
      try { src.disconnect(); } catch {}
      try { src.gainNode.disconnect(); } catch {}
      src.buffer = null;
    };
    return src;
  }

  function startIntro(drumKey, key, rate, startTime, elapsed) {
    if (buffers.drums[drumKey]) {
      const b = buffers.drums[drumKey];
      activeSources.push(triggerNode('drums', b, rate, startTime, 0.1, (elapsed * rate) % b.duration));
    }
    if (buffers.bass[`0_BIN_MAJ_${key}`]) {
      const b = buffers.bass[`0_BIN_MAJ_${key}`];
      activeSources.push(triggerNode('bass', b, rate, startTime, 0.1, (elapsed * rate) % b.duration));
    }
    if (buffers.chords[`0_IN_MAJ_${key}`]) {
      const b = buffers.chords[`0_IN_MAJ_${key}`];
      activeSources.push(triggerNode('chords', b, rate, startTime, 0.1, (elapsed * rate) % b.duration));
    }
  }

  function stopAll(fadeTime = 0.3) {
    const audio = getAudio();
    const now = audio ? audio.currentTime : 0;
    activeSources.forEach(s => {
      try {
        if (audio && s.gainNode) {
          if (s.startTime > now) s.stop(now);
          else {
            s.gainNode.gain.cancelScheduledValues(now);
            s.gainNode.gain.setValueAtTime(s.gainNode.gain.value, now);
            s.gainNode.gain.linearRampToValueAtTime(0, now + fadeTime);
            s.stop(now + fadeTime);
          }
        } else s.stop();
      } catch {}
    });
    activeSources = [];
  }

  function scheduleEnding(endKey, rate, startTime, onEnded) {
    const now = getAudio().currentTime;
    const fadeTime = Math.min(0.02, Math.max(0, (startTime - now) / 2));
    activeSources.forEach(s => {
      try {
        if (s.startTime >= startTime) s.stop(now);
        else if (s.gainNode && fadeTime > 0) {
          const rampStart = Math.max(now, startTime - fadeTime);
          s.gainNode.gain.cancelScheduledValues(rampStart);
          s.gainNode.gain.setValueAtTime(s.gainNode.gain.value, rampStart);
          s.gainNode.gain.linearRampToValueAtTime(0, startTime);
          s.stop(startTime);
        } else s.stop(startTime);
      } catch {}
    });
    activeSources = [];

    const endBuf = buffers.drums[endKey];
    if (!endBuf) return false;
    const node = triggerNode('drums', endBuf, rate, startTime, 0.015, 0, false);
    activeSources.push(node);
    node.onended = onEnded;
    return true;
  }

  function playDrumFill(fillKey, targetKey, rate, barStartTime, barDuration) {
    const targetBuf = targetKey ? buffers.drums[targetKey] : null;
    const fillBuf = fillKey ? buffers.drums[fillKey] : null;
    if (!targetBuf || !fillBuf) return false;

    const now = getAudio().currentTime;
    const boundary = barStartTime + (Math.floor((now - barStartTime) / barDuration) + 1) * barDuration;
    const fadeTime = Math.min(0.02, Math.max(0.005, (boundary - now) / 2));

    activeSources.filter(s => s.loopType === 'drums').forEach(src => {
      if (src.startTime > now) src.stop(now);
      else {
        src.gainNode.gain.cancelScheduledValues(now);
        src.gainNode.gain.setValueAtTime(src.gainNode.gain.value, now);
        src.gainNode.gain.linearRampToValueAtTime(0, now + fadeTime);
        src.stop(now + fadeTime + 0.005);
      }
    });
    activeSources = activeSources.filter(s => s.loopType !== 'drums' || s.startTime <= now);

    const remaining = (boundary - now) * rate;
    const offset = (fillBuf.duration - remaining % fillBuf.duration) % fillBuf.duration;
    const fillNode = triggerNode('drums', fillBuf, rate, now, fadeTime, offset, false);
    const fillEndFade = Math.min(0.015, Math.max(0, (boundary - now) / 2));
    if (fillEndFade > 0) {
      fillNode.gainNode.gain.setValueAtTime(1, boundary - fillEndFade);
      fillNode.gainNode.gain.linearRampToValueAtTime(0, boundary);
    }
    fillNode.stop(boundary + 0.005);

    activeSources.push(fillNode);
    activeSources.push(triggerNode('drums', targetBuf, rate, boundary, 0.01, 0, true));
    logger(`Playing drum ${fillKey}.`);
    return true;
  }

  function switchVariationDrums(targetKey, fillKey, rate, barStartTime, barDuration) {
    const targetBuf = buffers.drums[targetKey];
    if (!targetBuf) return false;
    const fillBuf = fillKey ? buffers.drums[fillKey] : null;
    if (fillBuf) return playDrumFill(fillKey, targetKey, rate, barStartTime, barDuration);

    const now = getAudio().currentTime;
    const boundary = barStartTime + (Math.floor((now - barStartTime) / barDuration) + 1) * barDuration;
    const fadeTime = Math.min(0.02, Math.max(0.005, (boundary - now) / 2));

    activeSources.filter(s => s.loopType === 'drums').forEach(src => {
      if (src.startTime > now) src.stop(now);
      else {
        const rampStart = Math.max(now, boundary - fadeTime);
        src.gainNode.gain.cancelScheduledValues(rampStart);
        src.gainNode.gain.setValueAtTime(src.gainNode.gain.value, rampStart);
        src.gainNode.gain.linearRampToValueAtTime(0, boundary);
        src.stop(boundary + 0.005);
      }
    });
    activeSources = activeSources.filter(s => s.loopType !== 'drums' || s.startTime <= now);
    activeSources.push(triggerNode('drums', targetBuf, rate, boundary, 0.01, 0, true));
    return true;
  }

  function updateChordLoops(dType, tRoot, tBass, v, rate, barStartTime) {
    const now = getAudio().currentTime;
    const fadeTime = 0.04;
    const minor = dType === 'Min' || dType === 'Min7' || dType === 'Min6';

    activeSources = activeSources.map(old => {
      if (old.loopType === 'drums') return old;
      const idx = old.loopType === 'bass' ? tBass : tRoot;
      const k = old.loopType === 'bass'
        ? `${v}_B${minor ? 'MIN' : 'MAJ'}_${noteNames[idx]}`
        : `${v}_${dType === 'Sus2' || dType === 'Sus4' ? 'SUS' : dType.toUpperCase()}_${noteNames[idx]}`;
      const buf = buffers[old.loopType][k] || (old.loopType === 'chords' && ['6th', 'Min6', '7th', 'Min7'].includes(dType)
        ? buffers.chords[`${v}_${minor ? 'MIN' : 'MAJ'}_${noteNames[idx]}`] : null);
      if (!buf) return old;

      if (old.startTime > now) {
        try { old.stop(now); } catch {}
        return triggerNode(old.loopType, buf, rate, old.startTime, fadeTime, 0);
      }
      const offset = (((now - barStartTime) * rate) % buf.duration + buf.duration) % buf.duration;
      old.gainNode.gain.cancelScheduledValues(now);
      old.gainNode.gain.setValueAtTime(old.gainNode.gain.value, now);
      old.gainNode.gain.linearRampToValueAtTime(0, now + fadeTime);
      old.stop(now + fadeTime + 0.005);
      return triggerNode(old.loopType, buf, rate, now, fadeTime, offset);
    });
  }

  return {
    setBuffers: (b) => { buffers = b; },
    hasDrum: (k) => Boolean(buffers.drums[k]),
    startIntro,
    stopAll,
    scheduleEnding,
    playDrumFill,
    switchVariationDrums,
    updateChordLoops
  };
}
