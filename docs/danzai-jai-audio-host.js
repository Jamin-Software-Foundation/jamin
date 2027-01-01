// docs/danzai-jai-audio-host.js
import { AudioMarkovRunner } from './audio-markov-runner.js';
import { readAsset } from './imported-assets.js';
import { packJaiaBytes } from './jai-format.js';

const STEMS = Array.of('drums', 'bass', 'chords');

export function createJaiAudioHost({ getAudio, audioStemDestinations = null, getAudioStemDestinations = null }) {
  let runner = null;
  let fadeGains = null;
  let restoreTimer = null;

  function setFade(val) {
    if (!fadeGains) return;
    clearTimeout(restoreTimer);
    const now = getAudio().currentTime;
    for (const s of STEMS) {
      const g = fadeGains[s].gain;
      g.cancelScheduledValues(now);
      g.setTargetAtTime(val, now, 0.012);
    }
  }

  function setHarmonicFade(val) {
    if (!fadeGains) return;
    clearTimeout(restoreTimer);
    const now = getAudio().currentTime;
    for (const s of Array.of('bass', 'chords')) {
      const g = fadeGains[s].gain;
      g.cancelScheduledValues(now);
      g.setTargetAtTime(val, now, 0.012);
    }
  }

  function ensureRunner() {
    const ctx = getAudio();
    const dests = (typeof getAudioStemDestinations === 'function' ? getAudioStemDestinations() : null)
      || audioStemDestinations
      || {};

    if (!fadeGains) {
      fadeGains = {
        drums:  ctx.createGain(),
        bass:   ctx.createGain(),
        chords: ctx.createGain()
      };
      for (const s of STEMS) fadeGains[s].connect(dests[s] || ctx.destination);
    }

    if (!runner) runner = new AudioMarkovRunner(ctx, fadeGains);
    return runner;
  }

  async function loadJaiAudio(jai, liveChord) {
    const r = ensureRunner();
    let rawBuf = null;
    if (jai._assetHandle) {
      rawBuf = await readAsset(jai._assetHandle);
    } else if (jai._rawAudioBuffer) {
      const clean = { ...jai };
      delete clean._rawAudioBuffer;
      rawBuf = packJaiaBytes(clean, jai._rawAudioBuffer).buffer;
    }
    if (rawBuf) {
      await r.loadJaiaBlob(new Blob(Array.of(rawBuf)));
      r.setChord(liveChord.type, liveChord.root, liveChord.bass);
      console.log(`[Jamin Audio AI] Loaded ${jai.name} (${r.buffers.size} audio buffers)`);
    }
    return r;
  }

  function reset() {
    runner?.reset();
    clearTimeout(restoreTimer);
    restoreTimer = setTimeout(() => setFade(1), 60);
  }

  return {
    getRunner: () => runner,
    setFade,
    setHarmonicFade,
    loadJaiAudio,
    reset
  };
}
