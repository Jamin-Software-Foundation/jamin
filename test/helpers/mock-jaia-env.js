// test/helpers/mock-jaia-env.js
import { createEmptySectionPools, assignDrumSections, finalizeSectionPools } from '../../docs/orinayo-sections.js';
import { buildJaiaPackage } from '../../docs/realtracks-manifest.js';

export function createMockAudioContext(sampleRate = 44100) {
  const startedSources = new Array();
  const gainEvents = new Array();

  function makeGainParam(ownerLabel) {
    const param = {
      value: 1,
      cancelScheduledValues(t) { gainEvents.push({ type: 'cancel', owner: ownerLabel, t }); },
      cancelAndHoldAtTime(t) { gainEvents.push({ type: 'hold', owner: ownerLabel, t }); },
      setValueAtTime(v, t) { param.value = v; gainEvents.push({ type: 'set', owner: ownerLabel, v, t }); },
      linearRampToValueAtTime(v, t) { param.value = v; gainEvents.push({ type: 'linear', owner: ownerLabel, v, t }); },
      setTargetAtTime(v, t, tc) { param.value = v; gainEvents.push({ type: 'target', owner: ownerLabel, v, t, tc }); }
    };
    return param;
  }

  return {
    currentTime: 0,
    sampleRate,
    destination: { id: 'destination' },
    startedSources,
    gainEvents,
    createGain() {
      const node = {
        gain: makeGainParam('gain'),
        connectedTo: null,
        connect(dest) { node.connectedTo = dest; return dest; }
      };
      return node;
    },
    createBufferSource() {
      const src = {
        buffer: null,
        playbackRate: { value: 1 },
        detune: { value: 0 },
        connectedTo: null,
        started: null,
        stopped: null,
        connect(dest) { src.connectedTo = dest; return dest; },
        start(when, offset, dur) {
          src.started = { when, offset, dur, rate: src.playbackRate.value, detune: src.detune.value };
          startedSources.push(src);
        },
        stop(when) { src.stopped = when; }
      };
      return src;
    },
    async decodeAudioData(arrayBuf) {
      const view = new DataView(arrayBuf);
      const durationSec = arrayBuf.byteLength >= 4 ? view.getFloat32(0, true) : 2.0;
      const length = Math.max(1, Math.round(durationSec * sampleRate));
      return {
        duration: durationSec,
        length,
        sampleRate,
        numberOfChannels: 2,
        getChannelData: () => new Float32Array(length)
      };
    }
  };
}

function makeMockAudioBytes(durationSec) {
  const buf = new ArrayBuffer(16);
  new DataView(buf).setFloat32(0, durationSec, true);
  return buf;
}

export function buildSampleJaiaBundle(styleName = 'AI: Desert Groove') {
  const bpm = 120;
  const pools = createEmptySectionPools();
  const rmsList = Array.of(0.04, 0.14, 0.14, 0.16, 0.16, 0.18);
  assignDrumSections({
    sectionPools: pools,
    entryId: 'drums_oa00',
    sectionMs: Array.of(4000, 4000, 2000),
    barDurSec: 2.0,
    totalBars: 6,
    rmsList
  });

  for (const idx of Array.of(0, 1)) {
    const bId = `bass_oa0${idx}`;
    const cId = `chords_oa0${idx}`;
    for (const sec of Object.keys(pools)) {
      pools[sec].bass.push({ entryId: bId, rms: 0.11 + idx * 0.03 });
      pools[sec].chords.push({ entryId: cId, rms: 0.10 + idx * 0.03 });
    }
  }
  finalizeSectionPools(pools);

  const drumChunk = makeMockAudioBytes(12.0);
  const bass0 = makeMockAudioBytes(48.0);
  const bass1 = makeMockAudioBytes(48.0);
  const chord0 = makeMockAudioBytes(72.0);
  const chord1 = makeMockAudioBytes(72.0);
  const chunks = Array.of(drumChunk, bass0, bass1, chord0, chord1);

  let off = 0;
  const makeEntry = (id, stem, sliceCount, buf) => {
    const entry = {
      id, stem, sourceBpm: 120, gainNorm: 1.0,
      byteOffset: off, byteLength: buf.byteLength, sliceCount, loopDurationMs: 2000
    };
    off += buf.byteLength;
    return entry;
  };

  const entries = Array.of(
    makeEntry('drums_oa00', 'drums', 6, drumChunk),
    makeEntry('bass_oa00', 'bass', 24, bass0),
    makeEntry('bass_oa01', 'bass', 24, bass1),
    makeEntry('chords_oa00', 'chords', 36, chord0),
    makeEntry('chords_oa01', 'chords', 36, chord1)
  );

  return buildJaiaPackage(styleName, bpm, entries, pools, chunks, off);
}
