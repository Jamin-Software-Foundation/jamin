// listen/stage-performers.js
function drawLimb(ctx, x1, y1, x2, y2, width = 5) {
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
}

function drawSpotlight(ctx, hue, intensity) {
  const grad = ctx.createLinearGradient(0, -210, 0, 26);
  grad.addColorStop(0, `hsla(${hue}, 90%, 68%, 0)`);
  grad.addColorStop(1, `hsla(${hue}, 90%, 62%, ${0.07 + intensity * 0.22})`);
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.moveTo(-22, -210);
  ctx.lineTo(22, -210);
  ctx.lineTo(72, 26);
  ctx.lineTo(-72, 26);
  ctx.closePath();
  ctx.fill();
}

export function drawArticulatedPerformer(ctx, type, x, y, scale, activity, hue, { playing, totalBeats, strumEnergy, strumDirection, chordInfo }) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);

  const intensity = Math.min(1, 0.25 + activity);
  drawSpotlight(ctx, hue, intensity);

  ctx.fillStyle = `hsla(${hue}, 28%, 8%, 0.95)`;
  ctx.strokeStyle = `hsla(${hue}, 92%, 70%, ${0.38 + intensity * 0.62})`;
  ctx.lineWidth = 2;

  const bob = playing ? Math.abs(Math.sin(totalBeats * Math.PI)) * 3.5 : 0;

  if (type === 'drums') {
    const stickL = playing ? Math.sin(totalBeats * Math.PI * 2) * 14 : 0;
    const stickR = playing ? -Math.sin(totalBeats * Math.PI * 2) * 14 : 0;

    ctx.beginPath();
    ctx.arc(0, -84 + bob * 0.6, 11, 0, Math.PI * 2);
    ctx.fill(); ctx.stroke();

    ctx.beginPath();
    ctx.roundRect(-16, -68 + bob * 0.5, 32, 36, 9);
    ctx.fill(); ctx.stroke();

    drawLimb(ctx, -15, -60 + bob * 0.5, -24, -44 + stickL, 4.5);
    drawLimb(ctx, 15, -60 + bob * 0.5, 24, -44 + stickR, 4.5);
    drawLimb(ctx, -24, -44 + stickL, -10, -34 + stickL * 1.2, 2);
    drawLimb(ctx, 24, -44 + stickR, 10, -34 + stickR * 1.2, 2);

    const cymbalTilt = activity * 0.14;
    ctx.save(); ctx.translate(-34, -56); ctx.rotate(-cymbalTilt); drawLimb(ctx, -12, 0, 12, 3, 2.5); ctx.restore();
    ctx.save(); ctx.translate(34, -56); ctx.rotate(cymbalTilt); drawLimb(ctx, -12, 3, 12, 0, 2.5); ctx.restore();

    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.arc(0, -22, 22 + activity * 1.8, 0, Math.PI * 2);
    ctx.fill(); ctx.stroke();
  } else if (type === 'guitar') {
    ctx.rotate(playing ? Math.sin(totalBeats * Math.PI * 0.5) * 0.06 : 0);
    drawLimb(ctx, -8, -22, -14, 14, 5.5);
    drawLimb(ctx, 8, -22, 15, 14, 5.5);

    ctx.beginPath();
    ctx.roundRect(-15, -66 + bob, 30, 45, 9);
    ctx.fill(); ctx.stroke();

    ctx.beginPath();
    ctx.arc(0, -82 + bob, 11.5, 0, Math.PI * 2);
    ctx.fill(); ctx.stroke();

    const neckAngle = -0.32 - strumEnergy * 0.08;
    ctx.save();
    ctx.translate(2, -40 + bob);
    ctx.rotate(neckAngle);
    ctx.beginPath();
    ctx.ellipse(0, 0, 22, 13, 0, 0, Math.PI * 2);
    ctx.fill(); ctx.stroke();
    drawLimb(ctx, 20, 0, 62, 0, 4);
    ctx.restore();

    const fretPos = 26 + (chordInfo.semitone / 11) * 26;
    drawLimb(ctx, 14, -58 + bob, 2 + Math.cos(neckAngle) * fretPos, -40 + bob + Math.sin(neckAngle) * fretPos, 4.5);
    drawLimb(ctx, -14, -58 + bob, -2, -38 + bob + strumEnergy * 15 * strumDirection, 4.5);
  } else if (type === 'midi') {
    drawLimb(ctx, -8, -22, -11, 14, 5.5);
    drawLimb(ctx, 8, -22, 11, 14, 5.5);

    ctx.beginPath();
    ctx.roundRect(-15, -66 + bob, 30, 45, 9);
    ctx.fill(); ctx.stroke();

    ctx.beginPath();
    ctx.arc(0, -82 + bob, 11.5, 0, Math.PI * 2);
    ctx.fill(); ctx.stroke();

    drawLimb(ctx, -14, -58 + bob, -20, -37 + (playing ? Math.sin(totalBeats * Math.PI * 2) * 4 : 0), 4.5);
    drawLimb(ctx, 14, -58 + bob, 20, -37 + (playing ? Math.cos(totalBeats * Math.PI * 2) * 4 : 0), 4.5);

    ctx.beginPath();
    ctx.roundRect(-38, -36, 76, 8, 3);
    ctx.fill(); ctx.stroke();
    drawLimb(ctx, -24, -28, 22, 14, 2.5);
    drawLimb(ctx, 24, -28, -22, 14, 2.5);
  } else {
    drawLimb(ctx, -8, -22, -12, 14, 5.5);
    drawLimb(ctx, 8, -22, 12, 14, 5.5);
    ctx.beginPath();
    ctx.roundRect(-15, -66 + bob, 30, 45, 9);
    ctx.fill(); ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, -82 + bob, 11.5, 0, Math.PI * 2);
    ctx.fill(); ctx.stroke();
    drawLimb(ctx, 13, -58 + bob, 20, -48 + bob, 4.5);
    drawLimb(ctx, 21, -56, 21, 14, 2.5);
  }

  ctx.restore();
}
