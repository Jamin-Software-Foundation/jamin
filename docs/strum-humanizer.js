// docs/strum-humanizer.js

const STAGE_PROFILES = [
  // Stage 0 (Var 1 & 5 - Verse): Intimate, restrained, looser strum
  { velScale: 0.76, spreadOffset: 12, ghostProb: 0.06, embellishmentProb: 0.05, passingProb: 0.15 },
  // Stage 1 (Var 2 & 6 - Chorus): Open, driving, punchier strum
  { velScale: 1.04, spreadOffset: -6, ghostProb: 0.18, embellishmentProb: 0.12, passingProb: 0.25 },
  // Stage 2 (Var 3 & 7 - Bridge): Expressive, color tones & sus flicks
  { velScale: 0.94, spreadOffset: 4,  ghostProb: 0.24, embellishmentProb: 0.35, passingProb: 0.35 },
  // Stage 3 (Var 4 & 8 - Final Chorus): Anthemic, bold accents & turnarounds
  { velScale: 1.12, spreadOffset: -8, ghostProb: 0.28, embellishmentProb: 0.22, passingProb: 0.55 }
];

function humanizeVelocity(rawVel, velScale, jitterRange = 6, randomFn = Math.random) {
  const jitter = Math.floor(randomFn() * (jitterRange * 2 + 1)) - jitterRange;
  return Math.max(22, Math.min(127, Math.round(rawVel * velScale + jitter)));
}

function createEmbellishedVoicing(voicing) {
  const strings = [...voicing.strings];
  for (let s = 4; s >= 2; s--) {
    if (strings[s] !== null) {
      strings[s] += 2;
      return { strings, bassString: voicing.bassString };
    }
  }
  return voicing;
}

function resolveApproachMidi(currentBassMidi, targetBassMidi) {
  const diff = targetBassMidi - currentBassMidi;
  if (diff === 0) return Math.max(40, currentBassMidi - 2);
  if (Math.abs(diff) === 1) return currentBassMidi;
  if (Math.abs(diff) === 2) {
    return currentBassMidi + Math.sign(diff);
  }
  const step = diff > 0 ? -2 : 2;
  return Math.max(40, targetBassMidi + step);
}

function playPassingBassNote(voice, voicing, vel, barIndex, nextVoicing = null, randomFn = Math.random) {
  const bassIdx = voicing.bassString;
  const rootMidi = voicing.strings.at(bassIdx);
  if (rootMidi === null) return;

  if (nextVoicing) {
    const nextBassMidi = nextVoicing.strings.at(nextVoicing.bassString);
    if (nextBassMidi !== null) {
      const approachMidi = resolveApproachMidi(rootMidi, nextBassMidi);
      voice.pluckString(bassIdx, approachMidi, Math.max(44, vel - 8));
      return;
    }
  }

  const altIdx = Math.min(5, bassIdx + 1);
  const altMidi = voicing.strings.at(altIdx);
  if (altMidi !== null && barIndex % 2 === 0) {
    voice.pluckString(altIdx, altMidi, Math.max(40, vel - 12));
    return;
  }

  const offset = randomFn() < 0.65 ? -2 : -1;
  voice.pluckString(bassIdx, Math.max(40, rootMidi + offset), Math.max(42, vel - 10));
}

export function executeHumanizedStep({
  voice,
  stepData,
  stepNum,
  voicing,
  nextVoicing = null,
  bpm,
  variation = 0,
  barIndex = 0,
  randomFn = Math.random
}) {
  const { shouldMutePrev, event } = stepData;
  if (shouldMutePrev) voice.muteAllStrings();
  if (!voicing) return;

  const stage = variation % 4;
  const isAltGroove = variation >= 4;
  const profile = STAGE_PROFILES[stage];
  const isTurnaroundBar = (barIndex % 4) === 3;

  // 1. Subtle ghost brush on empty off-beats
  if (!event) {
    const ghostChance = isTurnaroundBar ? profile.ghostProb * 1.4 : profile.ghostProb;
    if (stepNum % 2 === 0 && stepNum !== 16 && randomFn() < ghostChance) {
      const ghostVel = humanizeVelocity(34, profile.velScale, 4, randomFn);
      if (isAltGroove) voice.triggerGuitarNoise('up', voicing, bpm, ghostVel);
      else voice.strumChord(voicing, { direction: 'up', velocity: ghostVel, spreadMs: 22, subset: 'top3' });
    }
    return;
  }

  const vel = humanizeVelocity(event.velocity, profile.velScale, 6, randomFn);
  const heldSteps = (event.end - event.begin) + 1;

  // 2. Bar-end turnaround or chord-change bass walk on step 16
  const hasUpcomingChordChange = Boolean(nextVoicing);
  if (stepNum === 16 && (hasUpcomingChordChange || isTurnaroundBar || stage >= 2) && randomFn() < profile.passingProb) {
    playPassingBassNote(voice, voicing, vel, barIndex, nextVoicing, randomFn);
    return;
  }

  // 3. Sus2/Sus4 color hammer-on on sustained strums
  const activeVoicing = (heldSteps >= 2 && stepNum > 1 && randomFn() < profile.embellishmentProb)
    ? createEmbellishedVoicing(voicing)
    : voicing;

  // 4. Execute XML articulation with variation-aware dynamics
  switch (event.articulation) {
    case 72: {
      const useBassPluck = (isAltGroove && (stepNum === 1 || stepNum === 9 || vel < 78)) ||
                           (stage === 0 && stepNum === 9 && vel < 80);
      if (useBassPluck) {
        const alt = Math.min(5, activeVoicing.bassString + 1);
        const strIdx = (isAltGroove && stepNum >= 9 && activeVoicing.strings.at(alt) !== null) ? alt : activeVoicing.bassString;
        voice.pluckString(strIdx, activeVoicing.strings.at(strIdx), Math.min(127, vel + 6));
        break;
      }
      const subset = stage === 0 && vel < 85 ? 'treble' : 'all';
      const spreadMs = Math.max(16, (isAltGroove ? 26 : 36) + profile.spreadOffset);
      voice.strumChord(activeVoicing, { direction: 'down', velocity: vel, spreadMs, subset });
      break;
    }
    case 74: {
      const subset = vel < 55 ? 'top3' : 'treble';
      const spreadMs = Math.max(14, (isAltGroove ? 20 : 26) + Math.round(profile.spreadOffset * 0.6));
      voice.strumChord(activeVoicing, { direction: 'down', velocity: vel, spreadMs, subset });
      break;
    }
    case 76: {
      if (isAltGroove && event.velocity <= 55 && stepNum % 4 === 0) {
        voice.triggerGuitarNoise('up', activeVoicing, bpm, vel);
        break;
      }
      const subset = vel < 60 ? 'top3' : 'treble';
      const spreadMs = Math.max(14, (isAltGroove ? 22 : 28) + Math.round(profile.spreadOffset * 0.6));
      voice.strumChord(activeVoicing, { direction: 'up', velocity: vel, spreadMs, subset });
      break;
    }
    case 77:
    case 79:
      voice.triggerGuitarNoise(event.articulation === 77 ? 'down' : 'up', activeVoicing, bpm, vel);
      break;
    default:
      if (event.articulation >= 81 && event.articulation <= 86) {
        const strIdx = event.articulation - 81;
        if (activeVoicing.strings.at(strIdx) !== null) {
          voice.pluckString(strIdx, activeVoicing.strings.at(strIdx), vel);
        }
      }
  }
}
