// listen/stage-highway.js
import { createStageFx } from './stage-fx.js';

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const IS_SHARP = [false, true, false, true, false, false, true, false, true, false, true, false];

export function createHighwayController() {
  const fx = createStageFx();
  const highwayNotes = [];
  const keyGlow = new Float32Array(12);
  let lastSpawnBeat = -1;
  let lastChord = '--';
  let pyroFlash = 0;

  function metrics(w, h, stageY) {
    const topY = stageY + 12;
    const botY = h;
    const hitY = botY - Math.max(44, (botY - topY) * 0.25);
    const topW = Math.min(w * 0.34, 230);
    const botW = Math.min(w * 0.86, 560);
    const hitT = Math.pow((hitY - topY) / Math.max(1, botY - topY), 1 / 1.35);
    const hitW = topW + (botW - topW) * hitT;
    return { topY, botY, hitY, topW, botW, hitT, hitW, cx: w * 0.5 };
  }

  function getLane(chordInfo) {
    return Number.isInteger(chordInfo.lane) ? chordInfo.lane : (chordInfo.semitone % 5);
  }

  function onBeat(playing, beatIndex, chordInfo) {
    if (playing && beatIndex !== lastSpawnBeat && chordInfo.root) {
      lastSpawnBeat = beatIndex;
      highwayNotes.push({ lane: getLane(chordInfo), progress: 0, shape: 'pulse' });
    }
  }

  function triggerStrum(w, h, stageY, chord, chordInfo, hue) {
    if (!chordInfo.root) return;
    const { hitY, hitW, cx } = metrics(w, h, stageY);
    const lane = getLane(chordInfo);
    const hitX = cx + (-0.8 + lane * 0.4) * (hitW * 0.5);
    keyGlow[chordInfo.semitone % 12] = 0.85;
    fx.addSparks(hitX, hitY, hue, 16);
    if (chord !== lastChord || !fx.hasLabels()) {
      lastChord = chord;
      fx.addLabel(chord, hitX, hitY - 18, hue);
    }
  }

  function triggerMidiNotes(notesInput, w, h, stageY) {
    const list = Array.isArray(notesInput) && notesInput.length ? notesInput : [notesInput];
    const { hitY, hitW, cx } = metrics(w, h, stageY);
    const keyW = hitW / 12;
    const barLeft = cx - hitW * 0.5;

    for (const rawNote of list) {
      if (!Number.isFinite(rawNote)) continue;
      const pc = ((Math.round(rawNote) % 12) + 12) % 12;
      const keyX = barLeft + (pc + 0.5) * keyW;
      const noteHue = (pc * 30 + 190) % 360;

      keyGlow[pc] = 1.0;
      highwayNotes.push({ lane: pc % 5, progress: 0.76, shape: 'diamond', hue: noteHue });
      fx.addBeam(keyX, hitY - 10, noteHue, Math.max(12, keyW * 0.75));
      fx.addSparks(keyX, hitY - 8, noteHue, 9, 0.85);
      fx.addLabel(NOTE_NAMES[pc], keyX, hitY - 22, noteHue, 0.95);
    }
  }

  function triggerFillBurst(label, w, h, stageY) {
    pyroFlash = 1.0;
    keyGlow.fill(0.95);
    const { hitY, hitW, cx } = metrics(w, h, stageY);
    for (let lane = 0; lane < 5; lane++) {
      fx.addSparks(cx + (-0.8 + lane * 0.4) * (hitW * 0.5), hitY, (40 + lane * 20) % 360, 18, 1.45);
    }
    fx.addLabel(label.toUpperCase(), cx, hitY - 28, 48);
  }

  function render(ctx, { w, h, stageY, playing, beatPhase, strumEnergy, chordInfo, hue }) {
    const { topY, botY, topW, botW, hitT, cx } = metrics(w, h, stageY);
    const project = (t, laneOffset) => {
      const persp = Math.pow(t, 1.35);
      const halfW = (topW + (botW - topW) * persp) * 0.5;
      return { x: cx + laneOffset * halfW, y: topY + (botY - topY) * persp, halfW, persp };
    };

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(cx - topW * 0.5, topY); ctx.lineTo(cx + topW * 0.5, topY);
    ctx.lineTo(cx + botW * 0.5, botY); ctx.lineTo(cx - botW * 0.5, botY);
    ctx.closePath();
    const deckGrad = ctx.createLinearGradient(0, topY, 0, botY);
    deckGrad.addColorStop(0, `hsla(${hue}, 30%, 6%, 0.45)`);
    deckGrad.addColorStop(1, `hsla(${hue}, 35%, ${9 + pyroFlash * 16}%, 0.92)`);
    ctx.fillStyle = deckGrad;
    ctx.fill();
    pyroFlash *= 0.92;

    fx.renderBeams(ctx, stageY);

    for (let i = 0; i <= 5; i++) {
      const norm = -1 + (i * 2) / 5;
      const p0 = project(0, norm), p1 = project(1, norm);
      ctx.strokeStyle = (i === 0 || i === 5) ? `hsla(${hue}, 85%, 68%, 0.55)` : 'rgba(255, 255, 255, 0.08)';
      ctx.lineWidth = (i === 0 || i === 5) ? 2 : 1;
      ctx.beginPath(); ctx.moveTo(p0.x, p0.y); ctx.lineTo(p1.x, p1.y); ctx.stroke();
    }

    if (playing) {
      for (let b = 0; b < 4; b++) {
        const t = (b + (1 - beatPhase)) / 4;
        const left = project(t, -1), right = project(t, 1);
        ctx.strokeStyle = `rgba(255, 255, 255, ${0.06 + t * 0.16})`;
        ctx.lineWidth = 1 + t * 1.5;
        ctx.beginPath(); ctx.moveTo(left.x, left.y); ctx.lineTo(right.x, right.y); ctx.stroke();
      }
    }

    const hitLeft = project(hitT, -1), hitRight = project(hitT, 1);
    const keyW = (hitRight.x - hitLeft.x) / 12;
    const keyTop = hitLeft.y - 11;
    ctx.font = '700 9px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';

    for (let pc = 0; pc < 12; pc++) {
      const glow = keyGlow[pc]; keyGlow[pc] *= 0.9;
      const isRoot = chordInfo.root && pc === (chordInfo.semitone % 12);
      const energy = Math.max(glow, isRoot ? 0.45 + strumEnergy * 0.4 : 0);
      const kx = hitLeft.x + pc * keyW + 1, kw = keyW - 2;
      const keyHue = isRoot ? hue : (pc * 30 + 190) % 360;

      ctx.fillStyle = energy > 0.05
        ? `hsla(${keyHue}, 90%, ${IS_SHARP[pc] ? 46 : 56}%, ${0.28 + energy * 0.7})`
        : (IS_SHARP[pc] ? 'rgba(12, 16, 24, 0.92)' : 'rgba(26, 33, 48, 0.88)');
      ctx.beginPath(); ctx.roundRect(kx, keyTop, kw, 22, 4); ctx.fill();
      ctx.strokeStyle = energy > 0.05 ? `hsla(${keyHue}, 95%, 75%, ${0.5 + energy * 0.5})` : 'rgba(255, 255, 255, 0.14)';
      ctx.lineWidth = energy > 0.2 ? 1.6 : 1; ctx.stroke();
      ctx.fillStyle = energy > 0.2 ? '#ffffff' : 'rgba(203, 213, 225, 0.6)';
      ctx.fillText(NOTE_NAMES[pc], kx + kw * 0.5, keyTop + 11.5);
    }

    for (let i = highwayNotes.length - 1; i >= 0; i--) {
      const note = highwayNotes[i];
      note.progress += playing ? 0.016 : 0.014;
      if (note.progress > 1.05) { highwayNotes.splice(i, 1); continue; }
      const pt = project(note.progress, -0.8 + note.lane * 0.4);
      const rx = pt.halfW * 0.16, ry = 4 + pt.persp * 6;
      const noteHue = note.hue ?? ((hue + note.lane * 12) % 360);

      if (note.shape === 'diamond') {
        ctx.fillStyle = `hsla(${noteHue}, 92%, 68%, 0.9)`;
        ctx.beginPath();
        ctx.moveTo(pt.x, pt.y - ry * 1.4); ctx.lineTo(pt.x + rx * 1.1, pt.y);
        ctx.lineTo(pt.x, pt.y + ry * 1.4); ctx.lineTo(pt.x - rx * 1.1, pt.y);
        ctx.closePath(); ctx.fill();
        ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1.4; ctx.stroke();
      } else {
        ctx.fillStyle = `hsla(${noteHue}, 90%, 66%, 0.85)`;
        ctx.beginPath(); ctx.roundRect(pt.x - rx, pt.y - ry * 0.55, rx * 2, ry * 1.1, ry * 0.5); ctx.fill();
        ctx.fillStyle = 'rgba(255, 255, 255, 0.75)';
        ctx.beginPath(); ctx.roundRect(pt.x - rx * 0.65, pt.y - ry * 0.25, rx * 1.3, ry * 0.5, ry * 0.25); ctx.fill();
      }
    }

    fx.renderForeground(ctx);
    ctx.restore();
  }

  return { onBeat, triggerStrum, triggerMidiNotes, triggerFillBurst, render };
}
