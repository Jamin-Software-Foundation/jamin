// kst-midi-parser.js
import { BasicMIDI } from './spessasynth/spessasynth_core.js';

export function detectAudioCoverage(loopAudioBuffers) {
  const coverage = { drums: new Set(), bass: new Set(), chords: new Set() };
  const letters = ['A', 'B', 'C', 'D'];

  for (const [key, val] of Object.entries(loopAudioBuffers?.drums || {})) {
    if (val instanceof AudioBuffer) coverage.drums.add(key.toUpperCase());
  }
  for (const [key, val] of Object.entries(loopAudioBuffers?.bass || {})) {
    const v = Number(key.split('_')[0]);
    if (val instanceof AudioBuffer && Number.isInteger(v) && letters[v]) {
      coverage.bass.add(`ARR${letters[v]}`);
    }
  }
  for (const [key, val] of Object.entries(loopAudioBuffers?.chords || {})) {
    const v = Number(key.split('_')[0]);
    if (val instanceof AudioBuffer && Number.isInteger(v) && letters[v]) {
      coverage.chords.add(`ARR${letters[v]}`);
    }
  }
  return coverage;
}

function getEvTick(ev) {
  return ev.ticks ?? ev.absoluteTicks ?? ev.tick ?? 0;
}

function getEvStatus(ev) {
  return ev.messageStatusByte ?? ev.statusByte ?? ev.status ?? 0;
}

function getEvData(ev) {
  return ev.messageData ?? ev.data ?? ev.bytes ?? null;
}

export function parseKstMidiBuffer(kstBuffer, logger = console.log) {
  const view = new DataView(kstBuffer);
  if (kstBuffer.byteLength < 14 || view.getUint32(0) !== 0x4d546864) {
    logger('KST MIDI parser: no MThd header at byte 0.');
    return null;
  }

  let midi;
  try {
    midi = BasicMIDI.fromArrayBuffer(kstBuffer);
  } catch (err) {
    logger(`KST MIDI parser error: ${err.message}`);
    return null;
  }

  const tpq = midi.timeDivision || 480;
  const allEvents = midi.tracks.flatMap(t => t.events).sort((a, b) => getEvTick(a) - getEvTick(b));
  const decoder = new TextDecoder('ascii');
  const markers = [];
  const allTexts = [];

  for (const ev of allEvents) {
    const status = getEvStatus(ev);
    const data = getEvData(ev);
    if ((status === 0x06 || status === 0x01 || status === 0x03 || status === 0x07) && data) {
      const bytes = data instanceof Uint8Array ? data : new Uint8Array(data.buffer || data);
      const text = decoder.decode(bytes).replace(/\0/g, '').trim();
      if (text) allTexts.push(text);
      const match = text.match(/^(ARR[A-D]|FIL[A-D]|BRK[A-D]|INT[1-3]|END[1-3])(?:_(MAJ|MIN|SEV|M|7))?$/i);
      if (match) {
        const part = match[1].toUpperCase();
        let q = (match[2] || 'MAJ').toUpperCase();
        if (q === 'M') q = match[2] === 'm' ? 'MIN' : 'MAJ';
        if (q === '7') q = 'SEV';
        markers.push({ name: `${part}_${q}`, part, tick: getEvTick(ev) });
      }
    }
  }

  if (!markers.length) {
    const sampleKeys = allEvents[0] ? Object.keys(allEvents[0]).join(',') : 'no-events';
    logger(`KST MIDI parser: ${allEvents.length} events (keys: ${sampleKeys}). Texts: ${allTexts.slice(0, 15).join(' | ') || 'none'}`);
    return null;
  }

  const sections = new Map();
  const ticksPerBar = tpq * 4;
  const lastTick = midi.lastVoiceEventTick ?? getEvTick(allEvents.at(-1));

  for (let i = 0; i < markers.length; i++) {
    const startTick = markers[i].tick;
    const endTick = i + 1 < markers.length ? markers[i + 1].tick : lastTick;
    const rawEvents = allEvents.filter(e => getEvTick(e) >= startTick && getEvTick(e) < endTick);

    const initEvents = [];
    const playEvents = [];

    for (const ev of rawEvents) {
      const relTick = getEvTick(ev) - startTick;
      const status = getEvStatus(ev) & 0xf0;
      const rawData = getEvData(ev);
      const data = rawData instanceof Uint8Array ? rawData : rawData ? new Uint8Array(rawData.buffer || rawData) : null;
      if (!data) continue;

      const normEv = { messageStatusByte: getEvStatus(ev), messageData: data, relTick };
      if (relTick === 0 && (status === 0xc0 || status === 0xb0)) {
        initEvents.push(normEv);
      } else if (status === 0x80 || status === 0x90 || status === 0xb0 || status === 0xe0) {
        playEvents.push(normEv);
      }
    }

    if (playEvents.length > 0) {
      const bars = Math.max(1, Math.round(Math.max(ticksPerBar, endTick - startTick) / ticksPerBar));
      sections.set(markers[i].name, {
        name: markers[i].name,
        part: markers[i].part,
        lengthTicks: bars * ticksPerBar,
        bars,
        initEvents,
        playEvents
      });
    }
  }

  return { tpq, sections };
}
