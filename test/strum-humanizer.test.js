// test/strum-humanizer.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { executeHumanizedStep } from '../docs/strum-humanizer.js';
import { resolveSixStringVoicing } from '../docs/guitar-voicing.js';
import { CRKDStrummerEngine } from '../docs/crkd-strummer-engine.js';

function mockAudioRuntime(t) {
  const worker = globalThis.Worker, parser = globalThis.DOMParser;
  t.after(() => { globalThis.Worker = worker; globalThis.DOMParser = parser; });
  globalThis.Worker = class { postMessage() {} };
  globalThis.DOMParser = class {
    parseFromString() { return { querySelector: () => ({ getAttribute: () => null }), querySelectorAll: () => [] }; }
  };
}

function createVoiceSpy() {
  const calls = [];
  return {
    calls,
    muteAllStrings: () => calls.push({ type: 'mute' }),
    pluckString: (strIdx, midi, vel) => calls.push({ type: 'pluck', strIdx, midi, vel }),
    strumChord: (voicing, opts) => calls.push({ type: 'strum', voicing, ...opts }),
    triggerGuitarNoise: (dir, voicing, bpm, vel) => calls.push({ type: 'noise', dir, voicing, bpm, vel })
  };
}

test('song-arc variations scale dynamics and spread from Verse (Var 1) to Final Chorus (Var 4)', () => {
  const cMaj = resolveSixStringVoicing(['Maj', 0, 0], 0);
  const noJitter = () => 0.5;
  const event = { articulation: 72, velocity: 100, begin: 1, end: 1 };

  const verseVoice = createVoiceSpy();
  executeHumanizedStep({
    voice: verseVoice, stepData: { shouldMutePrev: false, event },
    stepNum: 1, voicing: cMaj, bpm: 120, variation: 0, barIndex: 0, randomFn: noJitter
  });

  const finalChorusVoice = createVoiceSpy();
  executeHumanizedStep({
    voice: finalChorusVoice, stepData: { shouldMutePrev: false, event },
    stepNum: 1, voicing: cMaj, bpm: 120, variation: 3, barIndex: 0, randomFn: noJitter
  });

  const verseStrum = verseVoice.calls.at(0);
  const chorusStrum = finalChorusVoice.calls.at(0);

  assert.equal(verseStrum.type, 'strum');
  assert.equal(chorusStrum.type, 'strum');
  assert.ok(chorusStrum.velocity > verseStrum.velocity, `expected ${chorusStrum.velocity} > ${verseStrum.velocity}`);
  assert.ok(verseStrum.spreadMs > chorusStrum.spreadMs, `expected looser Verse spread (${verseStrum.spreadMs}ms) > Chorus (${chorusStrum.spreadMs}ms)`);
});

test('parallel groove variations 5-8 introduce alternating bass plucks and muted chucka upstrokes', () => {
  const cMaj = resolveSixStringVoicing(['Maj', 0, 0], 0);
  const noJitter = () => 0.5;
  const voice = createVoiceSpy();

  // Beat 1 downstroke (step 1) -> root bass pluck
  executeHumanizedStep({
    voice, stepData: { shouldMutePrev: false, event: { articulation: 72, velocity: 90, begin: 1, end: 1 } },
    stepNum: 1, voicing: cMaj, bpm: 120, variation: 4, barIndex: 0, randomFn: noJitter
  });

  // Beat 3 downstroke (step 9) -> alternating 5th string bass pluck
  executeHumanizedStep({
    voice, stepData: { shouldMutePrev: false, event: { articulation: 72, velocity: 90, begin: 9, end: 9 } },
    stepNum: 9, voicing: cMaj, bpm: 120, variation: 4, barIndex: 0, randomFn: noJitter
  });

  // Soft beat-2 upstroke (step 4, vel <= 55) -> percussive muted chucka noise
  executeHumanizedStep({
    voice, stepData: { shouldMutePrev: false, event: { articulation: 76, velocity: 45, begin: 4, end: 4 } },
    stepNum: 4, voicing: cMaj, bpm: 120, variation: 4, barIndex: 0, randomFn: noJitter
  });

  assert.equal(voice.calls.at(0).type, 'pluck');
  assert.equal(voice.calls.at(0).strIdx, cMaj.bassString);

  assert.equal(voice.calls.at(1).type, 'pluck');
  assert.equal(voice.calls.at(1).strIdx, cMaj.bassString + 1);

  assert.equal(voice.calls.at(2).type, 'noise');
  assert.equal(voice.calls.at(2).dir, 'up');
});

test('turnaround bars play passing bass notes on step 16 and sus embellishments on held chords', () => {
  const gMaj = resolveSixStringVoicing(['Maj', 7, 7], 0);
  const forceTriggers = () => 0.01;
  const voice = createVoiceSpy();

  // Held chord on step 4 -> sus2/sus4 embellishment (+2 semitones on upper middle string)
  executeHumanizedStep({
    voice, stepData: { shouldMutePrev: false, event: { articulation: 74, velocity: 85, begin: 4, end: 6 } },
    stepNum: 4, voicing: gMaj, bpm: 120, variation: 2, barIndex: 3, randomFn: forceTriggers
  });

  const embellishedStrum = voice.calls.at(0);
  assert.equal(embellishedStrum.type, 'strum');
  assert.notDeepEqual(embellishedStrum.voicing.strings, gMaj.strings);

  // Step 16 on bar 4 (barIndex = 3) -> fallback passing bass note >= Low E2 (MIDI 40)
  executeHumanizedStep({
    voice, stepData: { shouldMutePrev: false, event: { articulation: 76, velocity: 70, begin: 16, end: 16 } },
    stepNum: 16, voicing: gMaj, bpm: 120, variation: 3, barIndex: 3, randomFn: forceTriggers
  });

  const passingPluck = voice.calls.at(1);
  assert.equal(passingPluck.type, 'pluck');
  assert.equal(passingPluck.strIdx, gMaj.bassString);
  assert.ok(passingPluck.midi >= 40 && passingPluck.midi < gMaj.strings.at(gMaj.bassString));
});

test('nextVoicing guides step-16 passing notes cleanly into upcoming chord roots', () => {
  const cMaj = resolveSixStringVoicing(['Maj', 0, 0], 0);   // Bass: A3 (48)
  const dMin = resolveSixStringVoicing(['Min', 2, 2], 0);   // Bass: D3 (50)
  const gMaj = resolveSixStringVoicing(['Maj', 7, 7], 0);   // Bass: G2 (43)
  const eMin = resolveSixStringVoicing(['Min', 4, 4], 0);   // Bass: E2 (40)
  const forceTriggers = () => 0.01;
  const voice = createVoiceSpy();

  // Case A: C (48) -> Dm (50) walks chromatically through C# (49)
  executeHumanizedStep({
    voice, stepData: { shouldMutePrev: false, event: { articulation: 76, velocity: 75, begin: 16, end: 16 } },
    stepNum: 16, voicing: cMaj, nextVoicing: dMin, bpm: 120, variation: 1, barIndex: 0, randomFn: forceTriggers
  });

  const walkUp = voice.calls.at(0);
  assert.equal(walkUp.type, 'pluck');
  assert.equal(walkUp.midi, 49);

  // Case B: G (43) -> Em (40) walks down through F# (42)
  executeHumanizedStep({
    voice, stepData: { shouldMutePrev: false, event: { articulation: 76, velocity: 75, begin: 16, end: 16 } },
    stepNum: 16, voicing: gMaj, nextVoicing: eMin, bpm: 120, variation: 1, barIndex: 0, randomFn: forceTriggers
  });

  const walkDown = voice.calls.at(1);
  assert.equal(walkDown.type, 'pluck');
  assert.equal(walkDown.midi, 42);
});

test('CRKDStrummerEngine forwards variation index and nextExternalChordDef', t => {
  mockAudioRuntime(t);
  const strummer = new CRKDStrummerEngine({
    voices: { noteOnVoice() {}, noteOffVoice() {} }
  });

  strummer.setVariationIndex(6);
  assert.equal(strummer.currentVariation, 6);
  assert.equal(strummer.clock.variation, 6);

  strummer.setExternalChord(['Maj', 0, 0], {
    playVoice1: false,
    playVoice2: false,
    nextChordDef: ['Min', 9, 9]
  });
  const nextVoicing = strummer.getNextActiveVoicing();
  assert.ok(nextVoicing);
  assert.equal(nextVoicing.strings.at(nextVoicing.bassString), 45); // A2 (45)
});
