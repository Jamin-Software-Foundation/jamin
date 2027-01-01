// docs/danzai-jai-bridge.js
import { settings, loadSettings } from './settings.js';
import { createDanZaiOutput } from './danzai-output.js';
import { createMarkovGridRunner } from './danzai-markov-runner.js';
import { createJaiAudioHost } from './danzai-jai-audio-host.js';
import { createJaiTransport } from './danzai-jai-transport.js';

export function wrapDanZaiWithJai({
  danzaiEngine,
  getAudio,
  synth,
  getBand = () => null,
  audioStemDestinations = null,
  getAudioStemDestinations = null
}) {
  const out = createDanZaiOutput({ synth });
  const liveChord = { type: 'Maj', root: 0, bass: 0, hasBeenSet: false };
  const midiRunner = createMarkovGridRunner({ out, liveChord, onActivity: () => {}, onBassHit: () => {} });
  const audioHost = createJaiAudioHost({ getAudio, audioStemDestinations, getAudioStemDestinations });

  let activeJai = null;
  const transport = createJaiTransport({
    getAudio, out, synth, midiRunner, audioHost, liveChord,
    getActiveJai: () => activeJai
  });

  return new Proxy(danzaiEngine, {
    get(target, prop) {
      if (prop === 'selectAiStyle') {
        return async (styleOrJai, rootDir, isSolo = false) => {
          transport.stop();
          transport.setSoloMode(isSolo);
          transport.clearSession();
          const jai = typeof styleOrJai === 'object' ? (styleOrJai?.jai || styleOrJai) : null;
          Object.assign(settings.danzai, loadSettings().danzai, jai?.preset || {});

          if (jai?.engine === 'markov-audio') {
            target.clearAiStyle();
            activeJai = jai;
            await audioHost.loadJaiAudio(jai, liveChord);
            return;
          }
          if (jai?.engine === 'markov-grid') {
            target.clearAiStyle();
            await synth.ensureReady(rootDir);
            activeJai = jai;
            midiRunner.load(jai, getBand()?.active() ? 2654435761 : Date.now());
            out.resetPrograms(); out.applyPrograms();
            return;
          }
          activeJai = null; midiRunner.clear();
          return target.selectAiStyle(jai ? (jai.fmaiStyleIdx ?? 0) : styleOrJai, rootDir, isSolo);
        };
      }
      if (prop === 'setSoloMode') return (a) => { transport.setSoloMode(a); target.setSoloMode(a); };
      if (prop === 'scheduleChordProPhrase') return (e) => { transport.setPhrase32(e); target.scheduleChordProPhrase(e); };
      if (prop === 'releaseLiveChordMode') return () => { transport.releaseLiveChord(); target.releaseLiveChordMode?.(); };
      if (prop === 'setChord') return (t, r, b) => { transport.setChord(t, r, b); target.setChord(t, r, b); };
      if (prop === 'hasMidi') return () => Boolean(activeJai) || target.hasMidi();
      if (prop === 'hasSection') return (p) => (activeJai ? /^(ARR[A-H]|FIL[ABCD]|BRK[ABCD]|INT[123]|END[123])/i.test(p) : target.hasSection(p));
      if (prop === 'clearAiStyle') return () => { transport.stop(); activeJai = null; transport.clearSession(); midiRunner.clear(); target.clearAiStyle(); };
      if (prop === 'syncSettings') return () => { transport.syncSettings(); target.syncSettings(); };
      if (prop === 'start') return (p, b, st, el, cb) => (activeJai ? transport.start(p, b, st, el, cb) : target.start(p, b, st, el, cb));
      if (prop === 'stop') return () => { transport.stop(); target.stop(); };
      if (prop === 'setBpm') return (b) => { transport.setBpm(b); target.setBpm(b); };
      if (prop === 'playTransitionMidBar') return (f, r) => { if (activeJai) transport.setVariation(r); return activeJai ? true : target.playTransitionMidBar(f, r); };
      if (prop === 'queueSectionAtTime') return (p, t, cb) => { if (activeJai) { transport.setVariation(p); if (/^END/i.test(p)) transport.queueEnding(p, t, cb); } return activeJai ? true : target.queueSectionAtTime(p, t, cb); };
      const val = target[prop];
      return typeof val === 'function' ? val.bind(target) : val;
    }
  });
}
