// listen/stage-renderer.js
import { parseChord, chordToHue, styleHueOffset } from './stage-theme.js';
import { drawArticulatedPerformer } from './stage-performers.js';
import { createHighwayController } from './stage-highway.js';

export function createStageRenderer(canvas, getAnalyser) {
  const ctx = canvas.getContext('2d');
  const highway = createHighwayController();

  let state = {
    style: 'Free Jam', category: '', bpm: '120 BPM', key: 'C',
    chord: '--', variation: 'A', variationIndex: 0,
    playing: false, roles: [], extCount: 0, gesture: null,
  };

  let lastGestureId = 0;
  let strumEnergy = 0;
  let midiEnergy = 0;
  let strumDirection = 1;
  let currentHue = 205;
  let freqData = null;
  const ripples = [];

  function render(now) {
    requestAnimationFrame(render);

    if (canvas.width !== window.innerWidth || canvas.height !== window.innerHeight) {
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
    }

    const w = canvas.width;
    const h = canvas.height;
    const stageY = h * 0.72;
    const chordInfo = parseChord(state.chord);
    const varBoost = ((state.variationIndex || 0) % 4) * 0.12;
    const targetHue = (chordToHue(state.chord) + styleHueOffset(state.category) + 360) % 360;
    currentHue += (targetHue - currentHue) * 0.05;

    const bpm = parseFloat(state.bpm) || 120;
    const totalBeats = state.playing ? (now / 1000) * (bpm / 60) : 0;
    const beatIndex = Math.floor(totalBeats);
    const beatPhase = totalBeats % 1;
    const beatPulse = state.playing ? Math.pow(1 - beatPhase, 3) * (beatIndex % 4 === 0 ? 1.25 : 0.85) : 0;

    highway.onBeat(state.playing, beatIndex, chordInfo);

    if (state.gesture && state.gesture.id !== lastGestureId) {
      lastGestureId = state.gesture.id;
      const gType = state.gesture.type;

      if (gType === 'midi') {
        midiEnergy = 1.0;
        highway.triggerMidiNotes(state.gesture.notes ?? state.gesture.note, w, h, stageY);
      } else if (gType === 'fill' || gType === 'break') {
        ripples.push({ r: 30, alpha: 1, hue: 48 });
        highway.triggerFillBurst(gType === 'break' ? 'BREAK!' : 'FILL!', w, h, stageY);
      } else {
        strumEnergy = 1.0;
        strumDirection *= -1;
        ripples.push({ r: 22, alpha: 0.9, hue: currentHue });
        highway.triggerStrum(w, h, stageY, state.chord, chordInfo, currentHue);
      }
    }
    strumEnergy *= 0.91;
    midiEnergy *= 0.9;

    // 1. Harmonic & Style Backdrop
    const bg = ctx.createRadialGradient(w * 0.5, h * 0.3, 30, w * 0.5, h * 0.5, Math.max(w, h) * 0.85);
    bg.addColorStop(0, `hsl(${currentHue}, ${54 + varBoost * 40}%, ${13 + beatPulse * 6 + Math.max(strumEnergy, midiEnergy * 0.7) * 7 + varBoost * 8}%)`);
    bg.addColorStop(1, `hsl(${(currentHue + 45) % 360}, 35%, 5%)`);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // 2. Audio-Reactive Light Spectrum Bars
    let audioEnergy = 0;
    const analyser = getAnalyser?.();
    if (analyser) {
      if (!freqData || freqData.length !== analyser.frequencyBinCount) {
        freqData = new Uint8Array(analyser.frequencyBinCount);
      }
      analyser.getByteFrequencyData(freqData);
      const bars = 36;
      const barW = w / bars;
      for (let i = 0; i < bars; i++) {
        const val = freqData[i] / 255;
        audioEnergy += val;
        const barH = val * (h * 0.32);
        ctx.fillStyle = `hsla(${(currentHue + i * 2) % 360}, 88%, 64%, ${0.22 + val * 0.5})`;
        ctx.fillRect(i * barW, stageY + 12 - barH, barW - 2, barH);
      }
      audioEnergy /= bars;
    }

    // 3. Expanding Strum & Downbeat Ripples
    for (let i = ripples.length - 1; i >= 0; i--) {
      const rp = ripples[i];
      rp.r += 7.5; rp.alpha *= 0.94;
      if (rp.alpha < 0.02) { ripples.splice(i, 1); continue; }
      ctx.strokeStyle = `hsla(${rp.hue}, 92%, 72%, ${rp.alpha})`;
      ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.arc(w * 0.5, stageY - 46, rp.r, 0, Math.PI * 2); ctx.stroke();
    }

    // 4. Articulated Band Silhouettes
    const rig = { playing: state.playing, totalBeats, strumEnergy, strumDirection, chordInfo };
    drawArticulatedPerformer(ctx, 'drums', w * 0.5, stageY - 18, 0.95, Math.max(beatPulse, audioEnergy * 1.4), currentHue, rig);

    if (state.roles?.includes('guitar')) {
      drawArticulatedPerformer(ctx, 'guitar', w * 0.26, stageY, 1.05, Math.max(strumEnergy, audioEnergy), (currentHue + 25) % 360, rig);
    }
    if (state.roles?.includes('midi') || midiEnergy > 0.08) {
      drawArticulatedPerformer(ctx, 'midi', w * 0.74, stageY, 1.05, Math.max(midiEnergy, beatPulse * 0.75, audioEnergy), (currentHue - 25 + 360) % 360, rig);
    }
    for (let i = 0; i < (state.extCount || 0); i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const offset = side * (0.14 + Math.floor(i / 2) * 0.12);
      drawArticulatedPerformer(ctx, 'ext', w * (0.5 + offset), stageY + 4, 0.95, Math.max(beatPulse * 0.6, audioEnergy * 1.2), (currentHue + 65) % 360, rig);
    }

    // 5. Harmonic Perspective Chord Highway, 12-Key Keyboard Bar & Sparks
    highway.render(ctx, { w, h, stageY, playing: state.playing, beatPhase, strumEnergy, chordInfo, hue: currentHue });
  }

  return {
    setState(next) { state = { ...state, ...next }; },
    start() { requestAnimationFrame(render); },
  };
}
