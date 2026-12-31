// docs/danzai-jai-bridge.js
import { settings, loadSettings } from './settings.js';
import { getDiatonicDjChord } from './danzai-maps.js';
import { createDanZaiOutput } from './danzai-output.js';
import { createMarkovGridRunner } from './danzai-markov-runner.js';

const NOTE_NAMES = Array.of('C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B');

export function wrapDanZaiWithJai({ danzaiEngine, getAudio, synth, getBand = () => null }) {
  const out = createDanZaiOutput({ synth });
  const liveChord = { type: 'Maj', root: 0, bass: 0, hasBeenSet: false };
  const runner = createMarkovGridRunner({ out, liveChord, onActivity: () => {}, onBassHit: () => {} });

  let activeJai = null, isPlaying = false, soloActive = false, bpm = 120;
  let variation = 'ARRA', step = 0, lastT = 0, acc = 0, timer = null, fadeTimer = null;
  let phrase32 = null, lastChordSig = '';

  const getKeyIdx = () => Math.max(0, NOTE_NAMES.indexOf(document.getElementById('ctrl-key')?.value || 'C'));

  function applyChord(type, root, bass, showDjBadge = false) {
    const t = type || 'Maj';
    const r = ((root % 12) + 12) % 12;
    const b = ((bass % 12) + 12) % 12;
    const sig = `${t}:${r}:${b}`;
    if (sig === lastChordSig && liveChord.hasBeenSet) return;
    lastChordSig = sig;
    liveChord.type = t; liveChord.root = r; liveChord.bass = b; liveChord.hasBeenSet = true;
    if (isPlaying) { out.releaseSounding(); out.updatePad(true, liveChord, false); }
    if (showDjBadge) {
      const el = document.getElementById('out-chord');
      if (el) el.innerHTML = `${NOTE_NAMES[r]}<span style='margin-left:5px;font-size:14px'>${t === 'Maj' ? '' : t}</span><span style='margin-left:8px;font-size:12px;opacity:0.75'>AI DJ (${NOTE_NAMES[getKeyIdx()]})</span>`;
    }
  }

  function applyDjBar(barIdx) {
    if (!soloActive) return;
    const next = getDiatonicDjChord(getKeyIdx(), barIdx, settings.danzai.djProgression);
    applyChord(next.type, next.root, next.bass, true);
  }

  function stopMarkov() {
    isPlaying = false;
    clearInterval(timer); clearInterval(fadeTimer);
    timer = null; fadeTimer = null;
    out.cancelDrums(); out.releasePad(); out.releaseSounding();
    synth.allNotesOff(); out.setMasterFade(1);
  }

  function fadeOutEnding(cb) {
    clearInterval(fadeTimer);
    const totalMs = Math.max(800, (60 / bpm) * 8000);
    const startMs = performance.now();
    fadeTimer = setInterval(() => {
      const p = Math.min(1, (performance.now() - startMs) / totalMs);
      out.setMasterFade(Math.pow(1 - p, 1.6));
      if (p >= 1) { stopMarkov(); cb?.(); }
    }, 30);
  }

  function startMarkov(part = 'ARRA', targetBpm = 120) {
    stopMarkov();
    bpm = targetBpm; variation = part.startsWith('ARR') ? part.slice(0, 4) : 'ARRA';
    step = 0; lastT = getAudio().currentTime; acc = 60 / bpm / 4; isPlaying = true;
    out.setMasterFade(1); out.applyPrograms();
    if (soloActive) applyDjBar(0);
    else out.updatePad(true, liveChord, false);

    timer = setInterval(() => {
      if (!isPlaying) return;
      const now = getAudio().currentTime;
      acc += Math.max(0, now - lastT); lastT = now;
      const stepSec = 60 / bpm / 4;
      const phraseSteps = (settings.danzai.fillIntervalBars === 8 ? 8 : 4) * 16;

      while (acc >= stepSec) {
        acc -= stepSec;
        const beatStep = step % 16;
        if (soloActive && step > 0 && beatStep === 0) applyDjBar(Math.floor(step / 16));
        else if (!soloActive && phrase32?.[step & 31]) {
          const ev = phrase32[step & 31];
          applyChord(ev.type, ev.root, ev.bass, false);
        }
        const isFill = !fadeTimer && (settings.danzai.vary ?? 24) > 0 && (step % phraseSteps >= phraseSteps - 8);
        const muteMask = settings.danzai.muteMelody ? 8 : 0;
        runner.step({ variation, isFill, beatStep, effectiveBpm: bpm, muteMask });
        step++;
      }
    }, 4);
    return true;
  }

  return new Proxy(danzaiEngine, {
    get(target, prop) {
      if (prop === 'selectAiStyle') {
        return async (styleOrJai, rootDir, isSolo = false) => {
          stopMarkov(); soloActive = Boolean(isSolo); phrase32 = null; lastChordSig = '';
          const jai = typeof styleOrJai === 'object' ? styleOrJai : null;
          Object.assign(settings.danzai, loadSettings().danzai, jai?.preset || {});
          if (jai?.engine === 'markov-grid') {
            target.clearAiStyle();
            await synth.ensureReady(rootDir);
            activeJai = jai;
            runner.load(jai, getBand()?.active() ? 2654435761 : Date.now());
            out.resetPrograms(); out.applyPrograms();
            return;
          }
          activeJai = null; runner.clear();
          return target.selectAiStyle(jai ? (jai.fmaiStyleIdx ?? 0) : styleOrJai, rootDir, isSolo);
        };
      }
      if (prop === 'setSoloMode') return (active) => {
        soloActive = Boolean(active); lastChordSig = '';
        if (activeJai && soloActive) applyDjBar(Math.floor(step / 16));
        target.setSoloMode(active);
      };
      if (prop === 'scheduleChordProPhrase') return (events32) => {
        if (activeJai && !soloActive) phrase32 = events32;
        target.scheduleChordProPhrase(events32);
      };
      if (prop === 'releaseLiveChordMode') return () => { phrase32 = null; lastChordSig = ''; target.releaseLiveChordMode?.(); };
      if (prop === 'setChord') return (t, r, b) => { if (!soloActive && !phrase32) applyChord(t, r, b, false); target.setChord(t, r, b); };
      if (prop === 'hasMidi') return () => Boolean(activeJai) || target.hasMidi();
      if (prop === 'hasSection') return (p) => (activeJai ? /^(ARR[ABCD]|FIL[ABCD]|BRK[ABCD]|END[123])/i.test(p) : target.hasSection(p));
      if (prop === 'clearAiStyle') return () => { stopMarkov(); activeJai = null; phrase32 = null; runner.clear(); target.clearAiStyle(); };
      if (prop === 'syncSettings') return () => { out.applyPrograms(); if (isPlaying) soloActive ? applyDjBar(Math.floor(step / 16)) : out.updatePad(true, liveChord, false); target.syncSettings(); };
      if (prop === 'start') return (p, b) => (activeJai ? startMarkov(p, b) : target.start(p, b));
      if (prop === 'stop') return () => { stopMarkov(); target.stop(); };
      if (prop === 'setBpm') return (b) => { bpm = b; target.setBpm(b); };
      if (prop === 'playTransitionMidBar') return (f, r) => { if (activeJai && r?.startsWith('ARR')) variation = r.slice(0, 4); return activeJai ? true : target.playTransitionMidBar(f, r); };
      if (prop === 'queueSectionAtTime') return (p, t, cb) => { if (activeJai && p?.startsWith('ARR')) variation = p.slice(0, 4); if (activeJai && p?.startsWith('END')) fadeOutEnding(cb); return activeJai ? true : target.queueSectionAtTime(p, t, cb); };
      const val = target[prop];
      return typeof val === 'function' ? val.bind(target) : val;
    }
  });
}
