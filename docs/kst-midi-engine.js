// kst-midi-engine.js
import {
  mapJaminChordType,
  retriggerHeldNotes,
  sendControlOrProgramEvent,
  transposeNote
} from './kst-midi-harmony.js';
import { detectAudioCoverage, parseKstMidiBuffer } from './kst-midi-parser.js';
import { createKstMidiSynth } from './kst-midi-synth.js';

export function createKstMidiEngine({ getAudio, ensureMixer, logger }) {
  const synth = createKstMidiSynth({ getAudio, ensureMixer, logger });

  let sections = new Map();
  let globalInitEvents = [];
  let tpq = 480;
  let audioCoverage = { drums: new Set(), bass: new Set(), chords: new Set() };
  let mutedChannels = new Set();
  let channelPrograms = new Map();

  let isPlaying = false;
  let activePart = 'ARRA';
  let currentChordType = 'MAJ';
  let currentChordRoot = 0;
  let currentBassRoot = 0;
  let effectiveBpm = 120;

  let currentTick = 0;
  let lastAudioTime = 0;
  let timerId = null;
  let onSectionEnded = null;
  let queuedChange = null;

  async function loadKstMidi(kstBuffer, loopAudioBuffers, rootDirJson) {
    stop();
    sections.clear();
    globalInitEvents = [];
    mutedChannels.clear();
    channelPrograms.clear();
    audioCoverage = detectAudioCoverage(loopAudioBuffers);

    const parsed = parseKstMidiBuffer(kstBuffer, logger);
    if (!parsed) return { hasMidi: false, mode: 'AUDIO_ONLY' };

    tpq = parsed.tpq;
    sections = parsed.sections;
    globalInitEvents = parsed.globalInitEvents || [];
    mutedChannels = new Set(parsed.mutedChannels);
    channelPrograms = new Map(parsed.channelPrograms);
    await synth.ensureReady(rootDirJson);

    const hasAnyAudio = audioCoverage.drums.size > 0 || audioCoverage.bass.size > 0 || audioCoverage.chords.size > 0;
    updateStemGates('ARRA');
    return {
      hasMidi: true,
      mode: hasAnyAudio ? 'HYBRID_AUDIO_MIDI' : 'MIDI_ONLY',
      sections: [...sections.keys()],
      mutedChannels: [...mutedChannels],
      channelPrograms
    };
  }

  function setMutedChannels(channelsIterable) {
    mutedChannels = new Set(channelsIterable);
    if (isPlaying) synth.allNotesOff();
  }

  function updateStemGates(part) {
    const p = part.toUpperCase();
    synth.setStemMutes({
      drumMuted: audioCoverage.drums.has(p),
      bassMuted: audioCoverage.bass.has(p),
      chordMuted: audioCoverage.chords.has(p)
    });
  }

  function getCurrentSection() {
    const fallback = currentChordType.startsWith('MIN') || currentChordType === 'DIM'
      ? 'MIN'
      : currentChordType === 'SEV' ? 'SEV' : 'MAJ';
    return sections.get(`${activePart}_${currentChordType}`)
      || sections.get(`${activePart}_${fallback}`)
      || sections.get(`${activePart}_MAJ`)
      || sections.values().next().value
      || null;
  }

  function applySectionInit(sec) {
    if (!sec) return;
    for (const ev of globalInitEvents) sendControlOrProgramEvent(synth, ev);
    for (const ev of sec.initEvents) sendControlOrProgramEvent(synth, ev);
  }

  function switchImmediate(part, barPhaseTicks = 0, onEndCallback = null) {
    activePart = part.toUpperCase();
    onSectionEnded = onEndCallback;
    queuedChange = null;
    synth.allNotesOff();
    updateStemGates(activePart);
    const sec = getCurrentSection();
    if (!sec) return false;
    applySectionInit(sec);
    currentTick = ((barPhaseTicks % sec.lengthTicks) + sec.lengthTicks) % sec.lengthTicks;
    return true;
  }

  function start(part = 'ARRA', bpm = 120, startTimeSec = null, elapsedSec = 0, onEndCallback = null) {
    if (!sections.size || !synth.isReady()) return false;
    effectiveBpm = bpm;
    switchImmediate(part, elapsedSec * (effectiveBpm / 60) * tpq, onEndCallback);
    isPlaying = true;
    lastAudioTime = startTimeSec ?? getAudio().currentTime;
    clearInterval(timerId);
    timerId = setInterval(tickLoop, 6);
    return true;
  }

  function playTransitionMidBar(fillPart, returnPart, barStartTime, barDuration) {
    if (!sections.size || !isPlaying) return false;
    const now = getAudio().currentTime;
    const barDurationTicks = tpq * 4;
    const phaseTicks = ((Math.max(0, now - barStartTime) / barDuration) * barDurationTicks) % barDurationTicks;
    const fillSec = sections.get(`${fillPart.toUpperCase()}_${currentChordType}`) || sections.get(`${fillPart.toUpperCase()}_MAJ`);
    if (!fillSec) return false;
    const startOffsetTicks = Math.max(0, fillSec.lengthTicks - barDurationTicks) + phaseTicks;
    return switchImmediate(fillPart, startOffsetTicks, () => {
      if (isPlaying) switchImmediate(returnPart, 0, null);
    });
  }

  function queueSectionAtTime(part, targetAudioTime, onEndCallback = null) {
    if (!sections.size || !isPlaying) return false;
    queuedChange = { targetTime: targetAudioTime, part: part.toUpperCase(), onEnd: onEndCallback };
    return true;
  }

  function setChord(type, transposedRoot, transposedBass) {
    const mappedType = mapJaminChordType(type);
    const r = ((transposedRoot % 12) + 12) % 12;
    const b = ((transposedBass % 12) + 12) % 12;
    const bassChanged = mappedType !== currentChordType || b !== currentBassRoot;
    const chordsChanged = mappedType !== currentChordType || r !== currentChordRoot;
    currentChordType = mappedType;
    currentChordRoot = r;
    currentBassRoot = b;
    if (!isPlaying || (!bassChanged && !chordsChanged)) return;

    synth.releaseStems(bassChanged, chordsChanged);
    const sec = getCurrentSection();
    if (!sec) return;
    currentTick %= sec.lengthTicks;
    if (getAudio().currentTime < lastAudioTime) return;

    retriggerHeldNotes(synth, sec, currentTick, mutedChannels, {
      bassChanged,
      chordsChanged,
      chordType: currentChordType,
      chordRoot: currentChordRoot,
      bassRoot: currentBassRoot
    });
  }

  function stop() {
    isPlaying = false;
    clearInterval(timerId);
    timerId = null;
    onSectionEnded = null;
    queuedChange = null;
    synth.allNotesOff();
  }

  function tickLoop() {
    if (!isPlaying) return;
    const now = getAudio().currentTime;
    if (now < lastAudioTime) return;
    const dt = now - lastAudioTime;
    lastAudioTime = now;

    if (queuedChange && now >= queuedChange.targetTime) {
      const { part, onEnd } = queuedChange;
      switchImmediate(part, 0, onEnd);
    }

    const sec = getCurrentSection();
    if (!sec) return;

    const prevTick = currentTick;
    const nextTick = prevTick + dt * (effectiveBpm / 60) * tpq;

    if (nextTick >= sec.lengthTicks) {
      processRange(sec, prevTick, sec.lengthTicks, true);
      if (onSectionEnded) {
        const cb = onSectionEnded;
        onSectionEnded = null;
        currentTick = 0;
        cb();
        return;
      }
      currentTick = nextTick % sec.lengthTicks;
      processRange(sec, 0, currentTick);
    } else {
      processRange(sec, prevTick, nextTick);
      currentTick = nextTick;
    }
  }

  function processRange(sec, startTick, endTick, includeEnd = false) {
    const adaptFromMajor = sec.name.endsWith('_MAJ') && currentChordType !== 'MAJ';
    for (const ev of sec.playEvents) {
      const status = ev.messageStatusByte & 0xf0;
      const release = status === 0x80 || (status === 0x90 && ev.messageData[1] === 0);
      if (ev.relTick < startTick || ev.relTick > endTick || (ev.relTick === endTick && (!includeEnd || !release))) continue;
      const ch = ev.messageStatusByte & 0x0f;
      if (mutedChannels.has(ch)) continue;

      if (status === 0x90 && ev.messageData[1] > 0) {
        synth.noteOn(ch, transposeNote(ev.messageData[0], ch, adaptFromMajor, currentChordType, currentChordRoot, currentBassRoot), ev.messageData[1]);
      } else if (release) {
        synth.noteOff(ch, transposeNote(ev.messageData[0], ch, adaptFromMajor, currentChordType, currentChordRoot, currentBassRoot));
      } else if (status === 0xb0 || status === 0xc0) {
        sendControlOrProgramEvent(synth, ev);
      } else if (status === 0xe0) {
        synth.pitchWheel(ch, (ev.messageData[1] << 7) | ev.messageData[0]);
      }
    }
  }

  return {
    synth,
    hasMidi: () => sections.size > 0,
    hasSection: part => Array.of('MAJ', 'MIN', 'SEV').some(q => sections.has(`${part.toUpperCase()}_${q}`)),
    loadKstMidi,
    setMutedChannels,
    getChannelInfo: () => ({ mutedChannels: [...mutedChannels], channelPrograms }),
    start,
    playTransitionMidBar,
    queueSectionAtTime,
    setChord,
    setBpm: bpm => { effectiveBpm = bpm; },
    stop
  };
}
