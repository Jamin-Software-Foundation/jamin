// listen/stage-fx.js
export function createStageFx() {
  const sparks = [];
  const lightBeams = [];
  const floatingLabels = [];

  function addSparks(x, y, hue, count = 14, boost = 1) {
    for (let i = 0; i < count; i++) {
      const angle = -Math.PI * Math.random();
      const speed = (2.2 + Math.random() * 5.2) * boost;
      sparks.push({
        x, y,
        vx: Math.cos(angle) * speed + (Math.random() - 0.5) * 2.4,
        vy: Math.sin(angle) * speed - 1.8 * boost,
        alpha: 1,
        size: (2 + Math.random() * 2.5) * Math.min(1.4, boost),
        hue: (hue + (Math.random() - 0.5) * 35 + 360) % 360,
      });
    }
  }

  function addBeam(x, y, hue, width = 16, alpha = 0.85) {
    lightBeams.push({ x, y, hue, width, alpha });
  }

  function addLabel(label, x, y, hue, alpha = 1) {
    floatingLabels.push({ label, x, y, hue, alpha });
  }

  function hasLabels() {
    return floatingLabels.length > 0;
  }

  function renderBeams(ctx, stageY) {
    const beamTop = Math.max(50, stageY - 210);
    for (let i = lightBeams.length - 1; i >= 0; i--) {
      const bm = lightBeams[i];
      bm.alpha *= 0.9;
      bm.width *= 0.97;
      if (bm.alpha < 0.03) { lightBeams.splice(i, 1); continue; }
      const grad = ctx.createLinearGradient(0, bm.y, 0, beamTop);
      grad.addColorStop(0, `hsla(${bm.hue}, 95%, 68%, ${bm.alpha * 0.55})`);
      grad.addColorStop(1, `hsla(${bm.hue}, 95%, 68%, 0)`);
      ctx.fillStyle = grad;
      ctx.fillRect(bm.x - bm.width * 0.5, beamTop, bm.width, bm.y - beamTop);
    }
  }

  function renderForeground(ctx) {
    ctx.font = '700 18px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'center';
    for (let i = floatingLabels.length - 1; i >= 0; i--) {
      const fc = floatingLabels[i];
      fc.y -= 1.15;
      fc.alpha *= 0.965;
      if (fc.alpha < 0.03) { floatingLabels.splice(i, 1); continue; }
      ctx.fillStyle = `hsla(${fc.hue}, 95%, 75%, ${fc.alpha})`;
      ctx.fillText(fc.label, fc.x, fc.y);
    }

    for (let i = sparks.length - 1; i >= 0; i--) {
      const sp = sparks[i];
      sp.x += sp.vx;
      sp.y += sp.vy;
      sp.vy += 0.18;
      sp.alpha *= 0.93;
      if (sp.alpha < 0.03) { sparks.splice(i, 1); continue; }
      ctx.fillStyle = `hsla(${sp.hue}, 95%, 70%, ${sp.alpha})`;
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, sp.size, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  return { addSparks, addBeam, addLabel, hasLabels, renderBeams, renderForeground };
}
