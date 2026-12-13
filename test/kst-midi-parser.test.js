// test/kst-midi-parser.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { detectAudioCoverage, parseKstMidiBuffer } from '../docs/kst-midi-parser.js';

// Helper to build a valid SMF Type 0 MIDI buffer with Ketron section markers
function buildSyntheticKst(sectionsSpec, tpq = 480) {
  const trackBytes = [];
  const pushVarLen = (val) => {
    const bytes = [val & 0x7f];
    while ((val >>= 7)) bytes.unshift((val & 0x7f) | 0x80);
    trackBytes.push(...bytes);
  };

  // Header marker at tick 0: "Audya Style 1.0"
  const headerText = new TextEncoder().encode('Audya Style 1.0');
  pushVarLen(0);
  trackBytes.push(0xff, 0x01, headerText.length, ...headerText);

  let pendingDelta = tpq * 4; // Measure 2 start
  for (const sec of sectionsSpec) {
    const label = new TextEncoder().encode(sec.marker);
    pushVarLen(pendingDelta);
    trackBytes.push(0xff, 0x06, label.length, ...label);
    pendingDelta = 0;

    if (sec.withNotes) {
      // Program Change on Ch 5 (Bass = index 4)
      pushVarLen(0);
      trackBytes.push(0xc4, 33);
      // Note On C3 (48) on Ch 5
      pushVarLen(0);
      trackBytes.push(0x94, 48, 100);
      // Note Off C3 after 1 bar (tpq * 4)
      pushVarLen(tpq * 4);
      trackBytes.push(0x84, 48, 0);
    } else {
      // Empty 0-tick section (like DSCFUNK.KST's empty _MIN/_SEV markers)
      pendingDelta = 0;
    }
  }

  // End of Track
  pushVarLen(0);
  trackBytes.push(0xff, 0x2f, 0x00);

  const totalLen = 14 + 8 + trackBytes.length;
  const buf = new ArrayBuffer(totalLen);
  const view = new DataView(buf);
  const out = new Uint8Array(buf);

  // MThd chunk
  view.setUint32(0, 0x4d546864);
  view.setUint32(4, 6);
  view.setUint16(8, 0);
  view.setUint16(10, 1);
  view.setUint16(12, tpq);

  // MTrk chunk
  view.setUint32(14, 0x4d54726b);
  view.setUint32(18, trackBytes.length);
  out.set(trackBytes, 22);
  return buf;
}

function buildBoundaryKst(offFirst, zeroVelocity) {
  const bytes = [];
  const pushVar = value => {
    const encoded = [value & 0x7f];
    while ((value >>= 7)) encoded.unshift((value & 0x7f) | 0x80);
    bytes.push(...encoded);
  };
  const marker = (delta, text) => {
    const label = new TextEncoder().encode(text);
    pushVar(delta);
    bytes.push(0xff, 0x06, label.length, ...label);
  };
  marker(0, 'ARRA_MAJ');
  bytes.push(0, 0x94, 48, 100);
  marker(1920, 'ARRB_MAJ');
  const on = [0, 0x94, 48, 100];
  const off = [0, zeroVelocity ? 0x94 : 0x84, 48, 0];
  bytes.push(...(offFirst ? [...off, ...on] : [...on, ...off]));
  pushVar(480);
  bytes.push(0x84, 48, 0, 0, 0xff, 0x2f, 0);
  const buffer = new ArrayBuffer(22 + bytes.length);
  const view = new DataView(buffer);
  view.setUint32(0, 0x4d546864); view.setUint32(4, 6);
  view.setUint16(10, 1); view.setUint16(12, 480);
  view.setUint32(14, 0x4d54726b); view.setUint32(18, bytes.length);
  new Uint8Array(buffer).set(bytes, 22);
  return buffer;
}

test('parseKstMidiBuffer extracts non-empty Ketron sections and skips empty _MIN/_SEV markers', () => {
  const buf = buildSyntheticKst([
    { marker: 'ARRA_MAJ', withNotes: true },
    { marker: 'ARRA_MIN', withNotes: false },
    { marker: 'ARRA_SEV', withNotes: false },
    { marker: 'FILA_MAJ', withNotes: true },
    { marker: 'END1_MAJ', withNotes: true }
  ]);

  const parsed = parseKstMidiBuffer(buf, () => {});
  assert.ok(parsed, 'Expected parsed MIDI result');
  assert.equal(parsed.tpq, 480);
  assert.deepEqual([...parsed.sections.keys()], ['ARRA_MAJ', 'FILA_MAJ', 'END1_MAJ']);

  const arra = parsed.sections.get('ARRA_MAJ');
  assert.equal(arra.bars, 1);
  assert.equal(arra.initEvents.length, 1);
  assert.equal(arra.playEvents.length, 2);
});

test('parseKstMidiBuffer returns null for non-MIDI buffers', () => {
  const empty = new ArrayBuffer(32);
  assert.equal(parseKstMidiBuffer(empty, () => {}), null);
});

test('boundary note releases respect same-tick retrigger order', () => {
  for (const offFirst of [true, false]) {
    for (const zeroVelocity of [true, false]) {
      const { sections } = parseKstMidiBuffer(buildBoundaryKst(offFirst, zeroVelocity), () => {});
      const previous = sections.get('ARRA_MAJ').playEvents;
      const next = sections.get('ARRB_MAJ').playEvents;
      assert.equal(previous.filter(event => event.relTick === 1920).length, offFirst ? 1 : 0);
      assert.deepEqual(next.filter(event => event.relTick === 0).map(event => [...event.messageData]),
        offFirst ? [[48, 100]] : [[48, 100], [48, 0]]);
    }
  }
});

test('detectAudioCoverage maps AudioBuffer entries to Ketron variation prefixes', () => {
  // Stub global AudioBuffer for Node environment
  globalThis.AudioBuffer = class AudioBuffer {};
  const fakeBuf = new globalThis.AudioBuffer();

  const coverage = detectAudioCoverage({
    drums: { ARRA: fakeBuf, FILA: fakeBuf },
    bass: { '0_BMAJ_C': fakeBuf, '2_BMIN_A': fakeBuf },
    chords: { '1_MAJ_G': fakeBuf }
  });

  assert.deepEqual([...coverage.drums], ['ARRA', 'FILA']);
  assert.deepEqual([...coverage.bass], ['ARRA', 'ARRC']);
  assert.deepEqual([...coverage.chords], ['ARRB']);
});
