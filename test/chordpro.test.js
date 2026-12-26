import test from 'node:test';
import assert from 'node:assert/strict';
import './node-browser-globals.js';
import { parseChordProSlide } from '../docs/chordpro-parser.js';
import { parseChordSymbol, toRelativeChord } from '../docs/chordpro-chords.js';
import { compileChordProDeck } from '../docs/chordpro-timeline.js';
import { buildChordProMidiBytes } from '../docs/chordpro-midi-export.js';
import { createChordProSequencer } from '../docs/chordpro-sequencer.js';
import { JSZip } from '../docs/vendor/pptx-viewer.bundle.js';
import { createBlankPptx } from '../docs/ppt-deck-builder.js';
import { renderNotesIntoSlides } from '../docs/ppt-slide-renderer.js';
import { parseTransposeSemitones, transposeChord, transposeParsedSlide } from '../docs/chord-transposer.js';
import { buildChordProPdf, buildChordProSheet } from '../docs/chordpro-pdf-export.js';


function readMidi(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  assert.equal(new TextDecoder().decode(bytes.slice(0, 4)), 'MThd');
  assert.equal(view.getUint32(4), 6);
  assert.equal(view.getUint16(8), 1);
  assert.equal(view.getUint16(10), 1);
  assert.equal(view.getUint16(12), 1920);
  assert.equal(new TextDecoder().decode(bytes.slice(14, 18)), 'MTrk');
  assert.equal(view.getUint32(18), bytes.length - 22);

  let pos = 22;
  let tick = 0;
  const readVarLen = () => {
    let value = 0;
    let byte;
    do {
      assert.ok(pos < bytes.length, 'truncated variable-length quantity');
      byte = bytes[pos++];
      value = (value << 7) | (byte & 0x7f);
    } while (byte & 0x80);
    return value;
  };
  const events = [];
  while (pos < bytes.length) {
    tick += readVarLen();
    const status = bytes[pos++];
    assert.ok(status === 0xff || status === 0xf0, `unexpected MIDI status ${status}`);
    const type = status === 0xff ? bytes[pos++] : null;
    const length = readVarLen();
    assert.ok(pos + length <= bytes.length, 'truncated MIDI event');
    events.push({ tick, status, type, data: [...bytes.slice(pos, pos + length)] });
    pos += length;
  }
  return events;
}

test('slide parser preserves lyrics, chords, annotations and display sections', () => {
  const parsed = parseChordProSlide([
    '{t: Song}', '{artist: Player}', '{key: Eb}', '{tempo: 96}', '{time: 3/4}',
    '# hidden', '{c: Chorus}', '{soc}', '[*mb][Eb:2]Hello [Bb7]world',
    '{eoc}', '{start_of_instrumental}', '[Cm][F7]', '{end_of_instrumental}',
  ].join('\n'));

  assert.deepEqual(parsed.meta, {
    title: 'Song', artist: 'Player', key: 'Eb', tempo: 96, time: '3/4', stylecode: null,
  });
  assert.deepEqual(parsed.lines[0], { type: 'section', text: 'Chorus', inChorus: false });
  assert.deepEqual(parsed.lines[1].segments, [
    { chord: 'Eb', annotations: ['mb'], lyric: 'Hello ' },
    { chord: 'Bb7', annotations: [], lyric: 'world' },
  ]);
  assert.equal(parsed.lines[1].inChorus, true);
  assert.equal(parsed.lines[2].inInstrumental, true);
  assert.deepEqual(parsed.lines[2].segments.map(segment => segment.chord), ['Cm', 'F7']);
});

test('PDF sheet combines all slides and carries timing defaults across time changes', () => {
  const sheet = buildChordProSheet([
    '{title: Song}\n{artist: Player}\n{time: 3/4}\n[C:1]Hello [G:0.5]world',
    '',
    '{comment: Chorus}\n[Am]Again\n{time: 6/8}\n[F:0]More',
    '[Dm]End',
  ], 'Deck name');
  assert.deepEqual(sheet.meta, { title: 'Song', artist: 'Player', key: '', tempo: null, time: '3/4' });
  assert.deepEqual(sheet.lines.filter(line => line.segments?.length).flatMap(line =>
    line.segments.filter(segment => segment.chord).map(segment =>
      [segment.chord, segment.durationBeats, segment.lyric])), [
    ['C', 1, 'Hello '], ['G', 0.5, 'world'], ['Am', 3, 'Again'],
    ['F', 6, 'More'], ['Dm', 6, 'End'],
  ]);
  assert.ok(sheet.lines.some(line => line.type === 'section' && line.text === 'Chorus'));
  assert.equal(buildChordProSheet(['Words only'], 'Deck name').meta.title, 'Deck name');
  assert.throws(() => buildChordProSheet(['', '{title: Empty}\n# comment']), /No ChordPro content/);
  const segments = buildChordProSheet(['[C:1][*MB][G:1]Words']).lines[0].segments;
  assert.deepEqual(segments.map(segment => [segment.chord, segment.annotations]), [
    ['C', []], ['G', ['MB']],
  ]);
  assert.deepEqual(sheet.measures.map(measure => measure.chords.map(({ beat, symbol, durationBeats }) =>
    [beat, symbol, durationBeats])), [
    [[0, 'C', 1], [1, 'G', 0.5]],
    [[0, 'Am', 3]],
    [[0, 'F', 6]],
    [[0, 'Dm', 6]],
  ]);
  assert.deepEqual(sheet.measures.map(({ startBeat, beats, time }) => [startBeat, beats, time]), [
    [0, 3, '3/4'], [3, 3, '3/4'], [6, 6, '6/8'], [12, 6, '6/8'],
  ]);
  const repeated = buildChordProSheet(['[C:2]Repeated', '[C:2]Repeated']);
  assert.deepEqual(repeated.measures.map(measure => measure.chords.map(chord => chord.symbol)), [['C'], ['C']]);
  const partial = buildChordProSheet(['{time:4/4}\n[C:1.5]A\n{time:3/4}\n[G:1]B']);
  assert.deepEqual(partial.measures.map(({ startBeat, beats, beatOffset, time }) =>
    [startBeat, beats, beatOffset, time]), [[0, 1.5, 0, '4/4'], [1.5, 1.5, 1.5, '3/4']]);
});

test('PDF exports include all slide text, distinguish timing, and paginate long songs', () => {
  const originalDocument = globalThis.document;
  const drawn = [];
  const positions = [];
  let pageIndex = 0;
  const context = {
    fillRect() {},
    fillText(text, x, y) { drawn.push(text); positions.push({ text, x, y, page: pageIndex }); },
    measureText(text) { return { width: Array.from(text).length * 14 }; },
    beginPath() {},
    moveTo() {},
    lineTo() {},
    stroke() {},
  };
  const jpeg = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAFA3PEY8MlBGQUZaVVBfeMiCeG5uePWvuZHI////////////////////////////////////////////////////2wBDAVVaWnhpeOuCguv/////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAT/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AIgAf//Z';
  globalThis.document = {
    createElement() { pageIndex++; return { getContext: () => context, toDataURL: () => jpeg }; },
  };
  try {
    const notes = ['{time: 4/4}\n[*IA][C:1]First [G:0.5]More [Am:2.5]Even more', '[F]Second'];
    const chordPdf = new Uint8Array(buildChordProPdf(notes));
    assert.equal(new TextDecoder().decode(chordPdf.slice(0, 5)), '%PDF-');
    assert.ok(drawn.includes('C') && drawn.some(text => text.trim() === 'First') && drawn.includes('Second'));
    assert.ok(!drawn.some(text => text.includes('[*')));
    drawn.length = 0;
    buildChordProPdf(notes, { timed: true });
    assert.ok(!drawn.includes('𝄞'));
    assert.ok(drawn.includes('C (1)') && drawn.includes('G (0.5)') && drawn.includes('F (4)'));
    assert.ok(!drawn.some(text => text.includes('[*')));
    const firstBeat = positions.find(item => item.text === 'C (1)');
    const secondBeat = positions.find(item => item.text === 'G (0.5)');
    const thirdBeat = positions.find(item => item.text === 'Am (2.5)');
    const nextBar = positions.find(item => item.text === 'F (4)');
    assert.equal(firstBeat.y, nextBar.y, 'multiple measures should share a line');
    assert.equal((thirdBeat.x - firstBeat.x) / (secondBeat.x - firstBeat.x), 1.5);
    assert.equal((nextBar.x - firstBeat.x) / (secondBeat.x - firstBeat.x), 4);
    drawn.length = 0;
    positions.length = 0;
    const lyric = 'A long line of lyrics '.repeat(24).trim();
    buildChordProPdf([`[C:3.75]one [G:0.25]${lyric}`], { timed: true });
    const rebuilt = positions.filter(item => lyric.includes(item.text) && item.text !== 'one')
      .map(item => item.text).join('');
    assert.equal(rebuilt, lyric, 'wrapping must not lose or compress lyric text');
    assert.ok(positions.filter(item => item.text && lyric.includes(item.text)).length > 1);
    drawn.length = 0;
    buildChordProPdf(['{time: 3/4}\n[C]First\n{time: 6/8}\n[F]Second'], { timed: true });
    assert.ok(drawn.includes('Time: 6/8'));
    drawn.length = 0;
    const longPdf = new Uint8Array(buildChordProPdf([
      Array.from({ length: 100 }, (_, i) => `[C:1]Line ${i}`).join('\n'),
    ]));
    const pages = new TextDecoder('latin1').decode(longPdf).match(/\/Type \/Page\b/g);
    assert.ok(pages.length > 1);
    assert.ok(drawn.includes('Line 99'));
    drawn.length = 0;
    positions.length = 0;
    const lengthyLead = new Uint8Array(buildChordProPdf([
      Array.from({ length: 100 }, (_, i) => `[C:1]Line ${i}`).join('\n'),
    ], { timed: true }));
    assert.ok(new TextDecoder('latin1').decode(lengthyLead).match(/\/Type \/Page\b/g).length > 1);
    assert.ok(drawn.includes('Line 99'));
    assert.ok(positions.find(item => item.text === 'Line 99').page > positions.find(item => item.text === 'Line 0').page);
  } finally {
    globalThis.document = originalDocument;
  }
});

test('chord symbols map accidentals, quality and slash bass to arranger pitches', () => {
  const chord = parseChordSymbol(' Ebm7b5/Gb ');
  assert.deepEqual(chord, { symbol: 'Ebm7b5/Gb', rootPitch: 3, bassPitch: 6, ketronType: 'Min7b5' });
  assert.deepEqual(toRelativeChord(chord, 'D'), { type: 'Min7b5', root: 1, bass: 4 });
  assert.equal(parseChordSymbol('H7'), null);
  assert.equal(parseChordSymbol('Cunknown').ketronType, 'Maj');
});

test('deck compilation schedules chords and commands, pads slides and respects markers', () => {
  const deck = compileChordProDeck([
    '{title: Song}\n{tempo: 100}\n{time: 3/4}\n[C:1]One [G:0.5]two\n{start_accomp}\n[*mb][Am:0.5]three',
    '# empty slide\nWords without chords',
    '{title: Ignored}\n[*FA][D7]Four\n{stop_accomp}\n[F:0]Five',
  ]);
  assert.equal(deck.header.title, 'Song');
  assert.equal(deck.header.tempo, 100);
  assert.equal(deck.header.beatsPerBar, 3);
  assert.deepEqual(deck.slideStartBeats, [0, null, 3]);
  assert.equal(deck.startBeat, 1.5);
  assert.equal(deck.stopBeat, 6);
  assert.equal(deck.totalBeats, 9);
  assert.deepEqual(deck.events.map(({ beat, durationBeats, slideIndex, chord, commands }) =>
    [beat, durationBeats, slideIndex, chord?.symbol ?? null, commands]), [
    [0, 1, 0, 'C', []],
    [1, 0.5, 0, 'G', []],
    [1.5, 0, 0, null, ['MB']],
    [1.5, 0.5, 0, 'Am', []],
    [3, 0, 2, null, ['FA']],
    [3, 3, 2, 'D7', []],
    [6, 3, 2, 'F', []],
  ]);
});

test('MIDI export writes timed Yamaha controls, metadata and chord-associated lyrics', () => {
  const events = readMidi(buildChordProMidiBytes([
    '{title: Song}\n{artist: Player}\n{tempo: 120}\n{time: 4/4}\n{key: Eb}\n{stylecode: 258}\n[*IA][C:2]Hello [G7:2]world',
    '{soc}\n[*MB][Am]Again\n{eoc}\n{stop_accomp}',
  ]));
  const meta = type => events.filter(event => event.status === 0xff && event.type === type);
  const sysEx = prefix => events.filter(event =>
    event.status === 0xf0 && prefix.every((byte, i) => event.data[i] === byte));
  const text = event => new TextDecoder().decode(new Uint8Array(event.data));

  assert.equal(text(meta(0x03)[0]), 'Song');
  assert.equal(text(meta(0x01)[0]), 'Player');
  assert.deepEqual(meta(0x51)[0].data, [0x07, 0xa1, 0x20]);
  assert.deepEqual(meta(0x58)[0].data, [4, 2, 24, 8]);
  assert.deepEqual(meta(0x59)[0].data, [0xfd, 0]);
  assert.deepEqual(sysEx([0x43, 0x73, 0x01, 0x51])[0].data.slice(-3), [2, 2, 0xf7]);
  assert.deepEqual(sysEx([0x43, 0x60, 0x7a]).map(event => event.tick), [7680]);
  assert.deepEqual(sysEx([0x43, 0x7e, 0x00]).map(event => [event.tick, event.data[3]]), [
    [7680, 0x00], [15360, 0x09],
  ]);
  assert.deepEqual(sysEx([0x43, 0x7e, 0x02]).map(event => [event.tick, ...event.data.slice(3, 6)]), [
    [7680, 0x31, 0x00, 0x31], [11520, 0x35, 0x13, 0x35], [15360, 0x36, 0x08, 0x36],
  ]);
  assert.deepEqual(meta(0x05).filter(event => event.data.length > 1).map(event => [event.tick, text(event)]), [
    [7680, ' Hello '], [11520, ' world '], [15360, ' Again '],
  ]);
  assert.ok(meta(0x05).some(event => event.data[0] === 0x0d));
  assert.ok(meta(0x05).some(event => event.data[0] === 0x0a));
  assert.deepEqual(sysEx([0x43, 0x60, 0x7d]).map(event => event.tick), [30720]);
  assert.deepEqual(meta(0x2f).map(event => event.tick), [30720]);
});

test('MIDI export uses fallback metadata and respects beat unit when calculating ticks', () => {
  const events = readMidi(buildChordProMidiBytes(['{time: 6/8}\n[F#m/A:2]Words'], {
    fallbackTempo: 90, fallbackKey: 'Dm',
  }));
  const meta = type => events.find(event => event.status === 0xff && event.type === type);
  assert.deepEqual(meta(0x51).data, [0x0a, 0x2c, 0x2b]);
  assert.deepEqual(meta(0x58).data, [6, 3, 24, 8]);
  assert.deepEqual(meta(0x59).data, [0xff, 1]);
  const chord = events.find(event => event.status === 0xf0 && event.data[2] === 0x02);
  assert.equal(chord.tick, 5760);
  assert.deepEqual(chord.data.slice(3, 6), [0x44, 0x08, 0x36]);
});

test('MIDI export includes chords outside accompaniment markers', () => {
  const events = readMidi(buildChordProMidiBytes([
    '[C]Before\n{start_accomp}\n[G]During\n{stop_accomp}\n[Am]After',
  ]));
  const chords = events.filter(event =>
    event.status === 0xf0 && event.data[0] === 0x43 && event.data[1] === 0x7e && event.data[2] === 0x02);
  assert.deepEqual(chords.map(event => event.tick), [7680, 15360, 23040]);
  const start = events.find(event => event.status === 0xf0 && event.data[1] === 0x60 && event.data[2] === 0x7a);
  const stop = events.find(event => event.status === 0xf0 && event.data[1] === 0x60 && event.data[2] === 0x7d);
  assert.equal(start.tick, 7680);
  assert.equal(stop.tick, 30720);
});

test('live playback schedules slide changes and arranger commands against the audio clock', () => {
  const audio = { currentTime: 0 };
  const calls = [];
  const state = { isPlaying: false, tempo: 120 };
  const arranger = {
    getState: () => state,
    setTempo: tempo => { state.tempo = tempo; calls.push(['tempo', tempo]); },
    setIntroEnding: index => calls.push(['introEnding', index]),
    setVariation: (index, source) => calls.push(['variation', index, source]),
    playFill: index => calls.push(['fill', index]),
    playBreak: () => calls.push(['break']),
    changeChord: (...chord) => calls.push(['chord', ...chord]),
    toggleStartEnd: () => { state.isPlaying = true; calls.push(['start']); },
    stopImmediate: () => { state.isPlaying = false; calls.push(['stop']); },
  };
  const presenter = {
    getSlideNotes: () => ['{tempo: 120}\n[*IA][C:4]One', '[*MB][G:4]Two'],
    getCurrentSlide: () => 0,
    goToSlide: index => calls.push(['slide', index]),
  };
  const states = [];
  const performanceEvents = [];
  const originalSetInterval = globalThis.setInterval;
  const originalClearInterval = globalThis.clearInterval;
  let tick;
  globalThis.setInterval = fn => { tick = fn; return 42; };
  globalThis.clearInterval = () => {};
  try {
    const sequencer = createChordProSequencer({
      getAudio: () => audio, arranger, pptPresenter: presenter,
      onStateChange: state => states.push(state.isPlaying),
      onPerformanceEvent: event => performanceEvents.push(event),
    });
    sequencer.start();
    assert.equal(sequencer.isPlaying(), true);
    assert.deepEqual(calls.filter(call => call[0] === 'slide'), [['slide', 0]]);
    audio.currentTime = 2.03;
    tick();
    assert.deepEqual(calls.filter(call => call[0] === 'slide'), [['slide', 0], ['slide', 1]]);
    assert.deepEqual(calls.filter(call => call[0] === 'variation'), [['variation', 1, 'chordpro']]);
    assert.deepEqual(calls.filter(call => call[0] === 'chord').at(-1), ['chord', 'Maj', 7, 7]);
    assert.deepEqual(performanceEvents.map(event => [event.slideIndex, event.commands, event.chord?.symbol, event.isBarDownbeat]), [
      [0, ['IA'], undefined, false], [0, [], 'C', true],
      [1, ['MB'], undefined, false], [1, [], 'G', true],
    ]);
    audio.currentTime = 4.03;
    tick();
    assert.equal(sequencer.isPlaying(), false);
    assert.deepEqual(states.filter((value, index) => index === 0 || value !== states[index - 1]), [true, false]);
    assert.deepEqual(calls.at(-1), ['stop']);
  } finally {
    globalThis.setInterval = originalSetInterval;
    globalThis.clearInterval = originalClearInterval;
  }
});

test('looping the current slide repeats its chords without advancing to the next slide', () => {
  const audio = { currentTime: 0 };
  const slides = [];
  const chords = [];
  const state = { isPlaying: false, tempo: 120 };
  const arranger = {
    getState: () => state,
    changeChord: (...chord) => chords.push(chord),
    setVariation: () => {},
    toggleStartEnd: () => { state.isPlaying = true; },
    stopImmediate: () => { state.isPlaying = false; },
  };
  const presenter = {
    getSlideNotes: () => ['[C]One', '[G]Two', '[Am]Three'],
    getCurrentSlide: () => 1,
    goToSlide: index => slides.push(index),
  };
  const originalSetInterval = globalThis.setInterval;
  const originalClearInterval = globalThis.clearInterval;
  let tick;
  globalThis.setInterval = fn => { tick = fn; return 42; };
  globalThis.clearInterval = () => {};
  try {
    const sequencer = createChordProSequencer({ getAudio: () => audio, arranger, pptPresenter: presenter });
    sequencer.start({ fromCurrentSlide: true, loopSingleSlide: true });
    audio.currentTime = 2.03;
    tick();
    assert.equal(sequencer.isPlaying(), true);
    assert.deepEqual(slides, [1]);
    assert.deepEqual(chords, [
      ['Maj', 7, 7], ['Maj', 7, 7], ['Maj', 7, 7],
    ]);
    sequencer.stop();
    assert.equal(state.isPlaying, false);
  } finally {
    globalThis.setInterval = originalSetInterval;
    globalThis.clearInterval = originalClearInterval;
  }
});

test('chord transposer shifts roots, slash basses, keys, and enharmonics', () => {
  assert.equal(parseTransposeSemitones('0'), 0);
  assert.equal(parseTransposeSemitones('2'), 2);
  assert.equal(parseTransposeSemitones('-3'), -3);
  assert.equal(parseTransposeSemitones('Bb'), -2);
  assert.equal(parseTransposeSemitones('D'), 2);

  assert.equal(transposeChord('C', 2), 'D');
  assert.equal(transposeChord('G7/B', 2), 'A7/C#');
  assert.equal(transposeChord('C/E', 3, true), 'Eb/G');
  assert.equal(transposeChord('Am7', -2), 'Gm7');

  const parsed = parseChordProSlide('{key: C}\n[C]Hello [F/A]world [G7]now');
  const transposed = transposeParsedSlide(parsed, 3); // Transposes to Eb (flat key)
  assert.equal(transposed.meta.key, 'Eb');
  assert.deepEqual(
    transposed.lines[0].segments.map(s => s.chord),
    ['Eb', 'Ab/C', 'Bb7']
  );
});

test('renderNotesIntoSlides renders transposed chords without mutating source notes', async () => {
  const blankBuffer = await createBlankPptx({ title: 'Test', slideCount: 1 });
  const notes = ['{title: Grace}\n{key: G}\n[G]Amazing [C/G]grace [D7]sound'];
  const renderedBuffer = await renderNotesIntoSlides(blankBuffer, notes, 'lyrics-chords', 2);

  const zip = await JSZip.loadAsync(renderedBuffer);
  const slideXml = await zip.file('ppt/slides/slide1.xml').async('string');

  assert.ok(slideXml.includes('Key: A'));
  assert.ok(slideXml.includes('A '));
  assert.ok(slideXml.includes('D/A'));
  assert.ok(slideXml.includes('E7'));
  // Original notes array remains untouched
  assert.equal(notes[0], '{title: Grace}\n{key: G}\n[G]Amazing [C/G]grace [D7]sound');
});

test('sequencer reports transposed chord symbols in status while sending concert pitch to arranger', () => {
  const audio = { currentTime: 0 };
  const chordsSent = [];
  const statuses = [];
  const state = { isPlaying: false, tempo: 120 };
  const arranger = {
    getState: () => state,
    setTempo: tempo => { state.tempo = tempo; },
    changeChord: (...chord) => chordsSent.push(chord),
    setVariation: () => {},
    toggleStartEnd: () => { state.isPlaying = true; },
    stopImmediate: () => { state.isPlaying = false; },
  };
  const presenter = {
    getSlideNotes: () => ['{tempo: 120}\n[C:4]One [G7:4]Two'],
    getCurrentSlide: () => 0,
    goToSlide: () => {},
  };
  const keyInput = { value: '2' }; // +2 semitones (C -> D, G7 -> A7)

  const originalSetInterval = globalThis.setInterval;
  const originalClearInterval = globalThis.clearInterval;
  let tick;
  globalThis.setInterval = fn => { tick = fn; return 42; };
  globalThis.clearInterval = () => {};
  try {
    const sequencer = createChordProSequencer({
      getAudio: () => audio,
      arranger,
      pptPresenter: presenter,
      keyInput,
      onStateChange: s => statuses.push(s.status),
    });
    sequencer.start();
    assert.equal(statuses.at(-1), 'Bar 1:1 • D');
    // Arranger still receives concert pitch C (rootPitch 0) because global ctrl-key shifts audio
    assert.deepEqual(chordsSent.at(-1), ['Maj', 0, 0]);

    audio.currentTime = 2.03;
    tick();
    assert.equal(statuses.at(-1), 'Bar 2:1 • A7');
    assert.deepEqual(chordsSent.at(-1), ['7th', 7, 7]);
  } finally {
    globalThis.setInterval = originalSetInterval;
    globalThis.clearInterval = originalClearInterval;
  }
});
