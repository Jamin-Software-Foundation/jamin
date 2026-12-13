import test from 'node:test';
import assert from 'node:assert/strict';
import { DualGuitarVoice } from '../docs/dual-guitar-voice.js';

test('band mode releases the guitar pad and never plays or mutes the MIDI voice', () => {
  const calls = [];
  const api = {
    noteOnVoice: (...args) => calls.push(['on', ...args]),
    noteOffVoice: (...args) => calls.push(['off', ...args])
  };
  const guitar = new DualGuitarVoice(api, (...args) => calls.push(['mute', ...args]));
  const chord = { strings: [60, 64, 67, null, null, null] };
  guitar.playPadChord(chord);
  guitar.setPadEnabled(false);
  assert.equal(calls.filter(call => call[0] === 'off' && call[1] === 1).length, 3);
  calls.length = 0;
  guitar.playPadChord(chord);
  guitar.setVoiceMute('pad', true);
  guitar.pluckString(0, 60, 100);
  assert.deepEqual(calls, [['on', 0, 60, 100]]);
  guitar.setPadEnabled(true);
  guitar.playPadChord(chord);
  assert.equal(calls.filter(call => call[0] === 'on' && call[1] === 1).length, 3);
});
