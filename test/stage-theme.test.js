// test/stage-theme.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseChord, chordToHue, styleHueOffset, CHORD_HUES } from '../docs/listen/stage-theme.js';

test('parseChord extracts root, semitone, quality, and 5-lane index', () => {
  assert.deepEqual(parseChord('C'), { root: 'C', semitone: 0, isMinor: false, lane: 0 });
  assert.deepEqual(parseChord('Am'), { root: 'A', semitone: 9, isMinor: true, lane: 4 });
  assert.deepEqual(parseChord('F#m7'), { root: 'F#', semitone: 6, isMinor: true, lane: 1 });
  assert.deepEqual(parseChord('Bbmaj7'), { root: 'Bb', semitone: 10, isMinor: false, lane: 0 });
  assert.deepEqual(parseChord('Gdim'), { root: 'G', semitone: 7, isMinor: true, lane: 2 });
  assert.deepEqual(parseChord('Dsus4'), { root: 'D', semitone: 2, isMinor: false, lane: 2 });
});

test('parseChord falls back cleanly on empty or "--" input', () => {
  assert.deepEqual(parseChord('--'), { root: null, semitone: 0, isMinor: false, lane: 2 });
  assert.deepEqual(parseChord(''), { root: null, semitone: 0, isMinor: false, lane: 2 });
  assert.deepEqual(parseChord(null), { root: null, semitone: 0, isMinor: false, lane: 2 });
});

test('chordToHue maps major roots and shifts minor chords by +35 degrees', () => {
  assert.equal(chordToHue('C'), CHORD_HUES.C);
  assert.equal(chordToHue('Cm'), (CHORD_HUES.C + 35) % 360);
  assert.equal(chordToHue('E'), CHORD_HUES.E);
  assert.equal(chordToHue('Em'), (CHORD_HUES.E + 35) % 360); // wraps past 360
  assert.equal(chordToHue('--'), 205);
});

test('styleHueOffset returns category-specific hue shifts', () => {
  assert.equal(styleHueOffset('Classic Rock'), -15);
  assert.equal(styleHueOffset('Latin / Bossa'), 25);
  assert.equal(styleHueOffset('12/8 Blues'), 40);
  assert.equal(styleHueOffset('Afro Funk'), 15);
  assert.equal(styleHueOffset('Pop'), 0);
  assert.equal(styleHueOffset(''), 0);
});
