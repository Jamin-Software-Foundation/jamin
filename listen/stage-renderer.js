const CHORD_HUES = {
  C: 195, G: 35, D: 50, A: 15, E: 340, B: 310,
  'F#': 280, Gb: 280, Db: 260, 'C#': 260,
  Ab: 240, Eb: 220, Bb: 170, F: 145,
};

function chordToHue(chord) {
  const match = String(chord).match(/^([A-G][#b]?)(m|min|dim)?/i);
  if (!match) return 205;
  const baseHue = CHORD_HUES[match[1]] ?? 205;
  return match[2] ? (baseHue + 35) % 360 : baseHue;
}

function styleHueOffset(category) {
  const cat = String(category).toLowerCase();
  if (cat.includes('rock')) return -15;
  if (cat.includes('latin') || cat.includes('bossa')) return 25;
  if (cat.includes('blues') || cat.includes('jazz')) return 40;
  if (cat.includes('african') || cat.includes('funk')) return 15;
  return 0;
}

export function createStageRenderer(canvas, getAudioRootNode) {
  const ctx = canvas.getContext('2d');
  let state = {
    style: 'Free Jam',
    category: '',
    bpm: '120 BPM',
    key: 'C',
    chord: '--',
    variation: 'A',
    variationIndex: 0,
    playing: false,
    roles: [],
    extCount: 0,
    gesture: null,
  };

  let lastGestureId = 0;
  let ripples = [];
  let strumEnergy = 0;
  let currentHue = 205;
  let analyser = null;
  let freqData = null;

  function hookAudioAnalyser() {
    const rootNode = getAudioRootNode?.();
    if (!rootNode || analyser) return;
    try {
      analyser = rootNode.context.createAnalyser();
      analyser.fftSize = 128;
      freqData = new Uint8Array(analyser.frequencyBinCount);
      rootNode.connect(analyser);
    } catch {}
  }

  function drawPerformer(type, x, y, scale, activity, hue) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);

    const intensity = Math.min(1, 0.25 + activity);
    const grad = ctx.createLinearGradient(0, -190, 0, 24);
    grad.addColorStop(0, `hsla(${hue}, 90%, 68%, 0)`);
    grad.addColorStop(1, `hsla(${hue}, 90%, 62%, ${0.08 + intensity * 0.24})`);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(-20, -190);
    ctx.lineTo(20, -190);
    ctx.lineTo(64, 24);
    ctx.lineTo(-64, 24);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = `hsla(${hue}, 28%, 9%, 0.94)`;
    ctx.strokeStyle = `hsla(${hue}, 92%, 70%, ${0.35 + intensity * 0.65})`;
    ctx.lineWidth = 2;

    // Head & torso
    ctx.beginPath();
    ctx.arc(0, -82, 12, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.beginPath();
    ctx.roundRect(-16, -65, 32, 46, 10);
    ctx.fill();
    ctx.stroke();

    if (type === 'guitar') {
      ctx.save();
      ctx.rotate(-0.28 + Math.sin(activity * Math.PI) * 0.16);
      ctx.beginPath();
      ctx.ellipse(2, -38, 22, 13, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(22, -38);
      ctx.lineTo(60, -38);
      ctx.stroke();
      ctx.restore();
    } else if (type === 'midi') {
      ctx.beginPath();
      ctx.roundRect(-36, -36, 72, 9, 3);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-24, -27); ctx.lineTo(-28, 12);
      ctx.moveTo(24, -27); ctx.lineTo(28, 12);
      ctx.stroke();
    } else if (type === 'drums') {
      ctx.beginPath();
      ctx.arc(0, -24, 23, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-36, -54); ctx.lineTo(-18, -50);
      ctx.moveTo(18, -50); ctx.lineTo(36, -54);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.moveTo(18, -55); ctx.lineTo(18, 12);
      ctx.moveTo(12, -55); ctx.lineTo(24, -55);
      ctx.stroke();
    }

    ctx.restore();
  }

  function render(now) {
    requestAnimationFrame(render);
    hookAudioAnalyser();

    if (canvas.width !== window.innerWidth || canvas.height !== window.innerHeight) {
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
    }

    const w = canvas.width;
    const h = canvas.height;
    const varBoost = ((state.variationIndex || 0) % 4) * 0.12;
    const targetHue = (chordToHue(state.chord) + styleHueOffset(state.category) + 360) % 360;
    currentHue += (targetHue - currentHue) * 0.04;

    const bpm = parseFloat(state.bpm) || 120;
    const totalBeats = state.playing ? (now / 1000) * (bpm / 60) : 0;
    const beatPhase = totalBeats % 1;
    const isDownbeat = Math.floor(totalBeats) % 4 === 0;
    const beatPulse = state.playing ? Math.pow(1 - beatPhase, 3) * (isDownbeat ? 1.25 : 0.85) : 0;

    if (state.gesture && state.gesture.id !== lastGestureId) {
      lastGestureId = state.gesture.id;
      strumEnergy = 1.0;
      ripples.push({ r: 24, alpha: 0.9, hue: currentHue });
    }
    strumEnergy *= 0.92;

    // 1. Harmonic & Style Backdrop
    const bg = ctx.createRadialGradient(w * 0.5, h * 0.35, 30, w * 0.5, h * 0.5, Math.max(w, h) * 0.8);
    bg.addColorStop(0, `hsl(${currentHue}, ${52 + varBoost * 40}%, ${13 + beatPulse * 6 + strumEnergy * 7 + varBoost * 8}%)`);
    bg.addColorStop(1, `hsl(${(currentHue + 45) % 360}, 35%, 5%)`);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Stage horizon line
    const stageY = h * 0.84;
    ctx.strokeStyle = `hsla(${currentHue}, 80%, 65%, ${0.18 + varBoost * 0.3})`;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, stageY + 14);
    ctx.lineTo(w, stageY + 14);
    ctx.stroke();

    // 2. Audio-Reactive Light Spectrum Floor
    let audioEnergy = 0;
    if (analyser && freqData) {
      analyser.getByteFrequencyData(freqData);
      const bars = 36;
      const barW = w / bars;
      for (let i = 0; i < bars; i++) {
        const val = freqData[i] / 255;
        audioEnergy += val;
        const barH = val * (h * 0.24);
        ctx.fillStyle = `hsla(${(currentHue + i * 2) % 360}, 85%, 62%, ${0.14 + val * 0.38})`;
        ctx.fillRect(i * barW, h - barH, barW - 2, barH);
      }
      audioEnergy /= bars;
    }

    // 3. Expanding Strum & Downbeat Ripples
    ripples = ripples.filter(rp => rp.alpha > 0.02);
    for (const rp of ripples) {
      rp.r += 7.5;
      rp.alpha *= 0.94;
      ctx.strokeStyle = `hsla(${rp.hue}, 92%, 72%, ${rp.alpha})`;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(w * 0.5, stageY - 40, rp.r, 0, Math.PI * 2);
      ctx.stroke();
    }

    // 4. Band Silhouettes
    drawPerformer('drums', w * 0.5, stageY - 22, 0.95, Math.max(beatPulse, audioEnergy * 1.4), currentHue);

    if (state.roles?.includes('guitar')) {
      drawPerformer('guitar', w * 0.28, stageY, 1.05, Math.max(strumEnergy, audioEnergy), (currentHue + 25) % 360);
    }
    if (state.roles?.includes('midi')) {
      drawPerformer('midi', w * 0.72, stageY, 1.05, Math.max(beatPulse * 0.75, audioEnergy), (currentHue - 25 + 360) % 360);
    }
    for (let i = 0; i < (state.extCount || 0); i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const offset = side * (0.14 + Math.floor(i / 2) * 0.12);
      drawPerformer('ext', w * (0.5 + offset), stageY + 6, 0.95, Math.max(beatPulse * 0.6, audioEnergy * 1.2), (currentHue + 65) % 360);
    }
  }

  return {
    setState(next) {
      state = { ...state, ...next };
    },
    start() {
      requestAnimationFrame(render);
    },
  };
}
