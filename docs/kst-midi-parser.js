// kst-midi-parser.js
import { BasicMIDI } from './spessasynth/spessasynth_core.js';

export function detectAudioCoverage(loopAudioBuffers) {
  const coverage = { drums: new Set(), bass: new Set(), chords: new Set() };
  const letters = Array.of('A', 'B', 'C', 'D');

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

function extractKetronParamMix(kstBuffer) {
  const bytes = new Uint8Array(kstBuffer);
  const sig = [0x4b, 0x45, 0x54, 0x52, 0x2e, 0x20, 0x50, 0x41, 0x52, 0x41, 0x4d]; // "KETR. PARAM"
  let start = -1;
  for (let i = 0; i <= bytes.length - sig.length; i++) {
    if (sig.every((b, j) => bytes[i + j] === b)) { start = i; break; }
  }
  if (start === -1) return [];

  const events = [];
  const data = bytes.subarray(start);
  for (let offset = 24; offset < data.length - 320; offset++) {
    const block = data.subarray(offset, offset + 16);
    const nextBlock = data.subarray(offset + 16, offset + 32);
    const isVolBlock = block.every(v => v >= 20 && v <= 127) && block.some(v => v >= 60 && v <= 127);
    const matchesNext = block.every((v, ch) => v === nextBlock[ch]);
    if (isVolBlock && matchesNext) {
      for (let ch = 0; ch < 16; ch++) {
        events.push({ messageStatusByte: 0xb0 | ch, messageData: new Uint8Array([7, block[ch]]), relTick: 0 });
      }
      break;
    }
  }
  return events;
}

const getEvTick = ev => ev.ticks ?? ev.absoluteTicks ?? ev.tick ?? 0;
const getEvStatus = ev => ev.messageStatusByte ?? ev.statusByte ?? ev.status ?? 0;
const getEvData = ev => ev.messageData ?? ev.data ?? ev.bytes ?? null;

export function parseKstMidiBuffer(kstBuffer, logger = console.log) {
  const view = new DataView(kstBuffer);
  if (kstBuffer.byteLength < 14 || view.getUint32(0) !== 0x4d546864) return null;

  let midi;
  try { midi = BasicMIDI.fromArrayBuffer(kstBuffer); }
  catch (err) { logger(`KST MIDI parser error: ${err.message}`); return null; }

  const tpq = midi.timeDivision || 480;
  const allEvents = midi.tracks.flatMap(t => t.events).sort((a, b) => getEvTick(a) - getEvTick(b));
  const decoder = new TextDecoder('ascii');
  const markers = [];
  const mutedChannels = new Set();
  const channelPrograms = new Map();

  for (const ev of allEvents) {
    const status = getEvStatus(ev);
    const data = getEvData(ev);
    const bytes = data instanceof Uint8Array ? data : data ? new Uint8Array(data.buffer || data) : null;
    if (!bytes) continue;

    if (status === 0x06 || status === 0x01 || status === 0x03 || status === 0x07) {
      const text = decoder.decode(bytes).replace(/\0/g, '').trim();
      const muteMatch = text.match(/^JaminMute:([0-9,]*)$/i);
      if (muteMatch) {
        muteMatch[1].split(',').filter(Boolean).forEach(n => {
          const ch = Number(n) - 1;
          if (ch >= 0 && ch < 16) mutedChannels.add(ch);
        });
        continue;
      }
      const match = text.match(/^(ARR[A-D]|FIL[A-D]|BRK[A-D]|INT[1-3]|END[1-3])(?:_(MAJ|MIN|SEV|M|7))?$/i);
      if (match) {
        const part = match[1].toUpperCase();
        let q = (match[2] || 'MAJ').toUpperCase();
        if (q === 'M') q = match[2] === 'm' ? 'MIN' : 'MAJ';
        if (q === '7') q = 'SEV';
        markers.push({ name: `${part}_${q}`, part, tick: getEvTick(ev) });
      }
    } else if ((status & 0xf0) === 0xc0) {
      const ch = status & 0x0f;
      if (!channelPrograms.has(ch)) channelPrograms.set(ch, bytes[0]);
    } else if ((status & 0xf0) === 0x90 && bytes[1] > 0) {
      const ch = status & 0x0f;
      if (!channelPrograms.has(ch)) channelPrograms.set(ch, null);
    }
  }

  if (!markers.length) return null;

  const globalInitEvents = [...extractKetronParamMix(kstBuffer)];
  for (const ev of allEvents) {
    if (getEvTick(ev) >= markers[0].tick) break;
    const status = getEvStatus(ev) & 0xf0;
    if (status !== 0xc0 && status !== 0xb0) continue;
    const rawData = getEvData(ev);
    const data = rawData instanceof Uint8Array ? rawData : rawData ? new Uint8Array(rawData.buffer || rawData) : null;
    if (data) {
      globalInitEvents.push({ messageStatusByte: getEvStatus(ev), messageData: data, relTick: 0 });
    }
  }

  const sections = new Map();
  const claimedBoundaryOffs = new Set();
  const ticksPerBar = tpq * 4;
  const initWindowTicks = Math.max(1, Math.floor(tpq / 8));
  const lastTick = midi.lastVoiceEventTick ?? getEvTick(allEvents.at(-1));

  for (let i = 0; i < markers.length; i++) {
    const startTick = markers[i].tick;
    const endTick = i + 1 < markers.length ? markers[i + 1].tick : lastTick;
    const rawEvents = allEvents.filter(e => getEvTick(e) >= startTick && getEvTick(e) < endTick && !claimedBoundaryOffs.has(e));

    const initEvents = [];
    const playEvents = [];

    for (const ev of rawEvents) {
      const relTick = getEvTick(ev) - startTick;
      const status = getEvStatus(ev) & 0xf0;
      const rawData = getEvData(ev);
      const data = rawData instanceof Uint8Array ? rawData : rawData ? new Uint8Array(rawData.buffer || rawData) : null;
      if (!data) continue;

      const normEv = { messageStatusByte: getEvStatus(ev), messageData: data, relTick };
      if (relTick < initWindowTicks && (status === 0xc0 || status === 0xb0)) {
        initEvents.push(normEv);
      } else if (status === 0x80 || status === 0x90 || status === 0xb0 || status === 0xc0 || status === 0xe0) {
        playEvents.push(normEv);
      }
    }

    if (playEvents.length > 0) {
      const held = new Set();
      for (const ev of playEvents) {
        const status = ev.messageStatusByte & 0xf0, key = `${ev.messageStatusByte & 15}:${ev.messageData[0]}`;
        if (status === 0x90 && ev.messageData[1] > 0) held.add(key);
        else if (status === 0x80 || (status === 0x90 && ev.messageData[1] === 0)) held.delete(key);
      }
      for (const ev of allEvents) {
        if (getEvTick(ev) !== endTick || claimedBoundaryOffs.has(ev)) continue;
        const status = getEvStatus(ev), data = getEvData(ev);
        const key = `${status & 15}:${data?.[0]}`;
        if ((status & 0xf0) === 0x90 && data?.[1] > 0) {
          held.delete(key);
          continue;
        }
        if (((status & 0xf0) === 0x80 || ((status & 0xf0) === 0x90 && data?.[1] === 0)) && held.delete(key)) {
          playEvents.push({ messageStatusByte: status, messageData: data, relTick: endTick - startTick });
          claimedBoundaryOffs.add(ev);
        }
      }
      const bars = Math.max(1, Math.round(Math.max(ticksPerBar, endTick - startTick) / ticksPerBar));
      sections.set(markers[i].name, {
        name: markers[i].name, part: markers[i].part,
        lengthTicks: bars * ticksPerBar, bars, initEvents, playEvents
      });
    }
  }

  return { tpq, sections, globalInitEvents, mutedChannels, channelPrograms };
}
