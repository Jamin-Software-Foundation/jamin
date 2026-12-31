// kst-midi-harmony.js
import { KETRON_CHANNELS } from './kst-midi-synth.js';

const SCALE_TABLES = {
  MAJ:  Array.of(0, 2, 4, 5, 7, 9, 11),
  MIN:  Array.of(0, 2, 3, 5, 7, 8, 10),
  SEV:  Array.of(0, 2, 4, 5, 7, 9, 10),
  MIN7: Array.of(0, 2, 3, 5, 7, 9, 10),
  MAJ7: Array.of(0, 2, 4, 5, 7, 9, 11),
  MIN6: Array.of(0, 2, 3, 5, 7, 9, 10),
  DIM:  Array.of(0, 2, 3, 5, 6, 8, 9),
  SUS4: Array.of(0, 2, 5, 5, 7, 9, 10),
  AUG:  Array.of(0, 2, 4, 6, 8, 9, 11)
};

export function mapJaminChordType(type) {
  const t = String(type || '').toLowerCase();
  if (t === 'min6') return 'MIN6';
  if (t === 'min7') return 'MIN7';
  if (t === 'maj7') return 'MAJ7';
  if (t === 'dim' || t === 'dim7') return 'DIM';
  if (t === 'sus4' || t === 'sus') return 'SUS4';
  if (t === 'aug') return 'AUG';
  if (t === 'min' || t === 'm') return 'MIN';
  if (t === '7th' || t === '9th' || t === '7') return 'SEV';
  return 'MAJ';
}

export function sendControlOrProgramEvent(synth, ev) {
  const status = ev.messageStatusByte & 0xf0;
  const ch = ev.messageStatusByte & 0x0f;
  if (status === 0xc0) {
    synth.programChange(ch, ev.messageData[0]);
  } else if (status === 0xb0) {
    const cc = ev.messageData[0];
    if ((cc === 0 || cc === 32) && !KETRON_CHANNELS.DRUMS.includes(ch)) return;
    synth.controllerChange(ch, cc, ev.messageData[1]);
  }
}

export function transposeNote(midiNote, ch, adaptFromMajor, chordType, chordRoot, bassRoot) {
  if (KETRON_CHANNELS.DRUMS.includes(ch)) return midiNote;
  let pitchClass = midiNote % 12;
  const octave = Math.floor(midiNote / 12);

  if (adaptFromMajor) {
    const deg = SCALE_TABLES.MAJ.indexOf(pitchClass);
    const targetScale = SCALE_TABLES[chordType] || SCALE_TABLES.MAJ;
    if (deg !== -1) pitchClass = targetScale[deg];
  }

  const isBass = KETRON_CHANNELS.BASS.includes(ch);
  const shift = isBass ? bassRoot : chordRoot;
  let transposed = octave * 12 + pitchClass + shift;

  if (isBass) {
    while (transposed > 55) transposed -= 12;
    while (transposed < 28) transposed += 12;
  } else if (transposed > 88) {
    transposed -= 12;
  }
  return Math.min(127, Math.max(0, transposed));
}

export function retriggerHeldNotes(synth, sec, currentTick, mutedChannels, state) {
  const { bassChanged, chordsChanged, chordType, chordRoot, bassRoot } = state;
  const held = new Map();

  for (const ev of sec.playEvents) {
    if (ev.relTick >= currentTick) break;
    const status = ev.messageStatusByte & 0xf0;
    const ch = ev.messageStatusByte & 0x0f;
    const bass = KETRON_CHANNELS.BASS.includes(ch);
    if (KETRON_CHANNELS.DRUMS.includes(ch) || mutedChannels.has(ch)
      || !(bass ? bassChanged : chordsChanged)) continue;

    const key = `${ch}:${ev.messageData[0]}`;
    if (status === 0x90 && ev.messageData[1] > 0) {
      if (!held.has(key)) held.set(key, []);
      held.get(key).push(ev);
    } else if (status === 0x80 || (status === 0x90 && ev.messageData[1] === 0)) {
      held.get(key)?.shift();
    }
  }

  const adaptFromMajor = sec.name.endsWith('_MAJ') && chordType !== 'MAJ';
  for (const events of held.values()) {
    for (const ev of events) {
      const ch = ev.messageStatusByte & 0x0f;
      const note = transposeNote(ev.messageData[0], ch, adaptFromMajor, chordType, chordRoot, bassRoot);
      synth.noteOn(ch, note, ev.messageData[1]);
    }
  }
}
