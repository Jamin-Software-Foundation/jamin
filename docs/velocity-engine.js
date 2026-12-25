// docs/velocity-engine.js

const SECTION_ENERGY = {
  INT1: 72, INT2: 82, INT3: 90,
  ARRA: 74, ARRB: 86, ARRC: 98, ARRD: 110,
  FILA: 84, FILB: 92, FILC: 102, FILD: 114,
  BRKA: 68, BRKB: 74, BRKC: 80, BRKD: 86,
  END1: 88, END2: 78, END3: 65,
  IDLE: 88
};

const GROOVE_TEMPLATES = {
  straight: [
    1.12, 0.85, 0.92, 0.85,
    1.04, 0.85, 0.92, 0.85,
    1.08, 0.85, 0.92, 0.85,
    1.02, 0.85, 0.94, 0.88
  ],
  backbeat: [
    1.06, 0.84, 0.90, 0.86,
    1.15, 0.84, 0.92, 0.86,
    1.04, 0.84, 0.90, 0.86,
    1.15, 0.84, 0.95, 0.90
  ],
  swing: [
    1.10, 0.82, 0.88, 0.96,
    1.12, 0.82, 0.88, 0.96,
    1.08, 0.82, 0.88, 0.96,
    1.12, 0.82, 0.88, 0.98
  ],
  latin: [
    1.12, 0.86, 0.90, 1.08,
    0.88, 0.86, 1.06, 0.86,
    0.90, 0.86, 1.08, 0.86,
    1.05, 0.86, 0.94, 0.90
  ]
};

const INSTRUMENT_PROFILES = {
  piano:     { min: 45, max: 122, curve: 1.15, jitter: 4 },
  chromatic: { min: 50, max: 118, curve: 1.05, jitter: 3 },
  organ:     { min: 76, max: 112, curve: 0.70, jitter: 2 },
  guitar:    { min: 48, max: 120, curve: 1.10, jitter: 5 },
  bass:      { min: 78, max: 118, curve: 0.85, jitter: 3 },
  strings:   { min: 56, max: 102, curve: 0.90, jitter: 3 },
  brass:     { min: 62, max: 124, curve: 1.20, jitter: 4 },
  synthLead: { min: 68, max: 120, curve: 1.00, jitter: 3 },
  synthPad:  { min: 52, max: 96,  curve: 0.85, jitter: 2 }
};

export function getInstrumentCategory(gmProgram = 0, bank = 0) {
  if (bank === 128) return 'chromatic';
  if (gmProgram <= 7)  return 'piano';
  if (gmProgram <= 15) return 'chromatic';
  if (gmProgram <= 23) return 'organ';
  if (gmProgram <= 31) return 'guitar';
  if (gmProgram <= 39) return 'bass';
  if (gmProgram <= 55) return 'strings';
  if (gmProgram <= 79) return 'brass';
  if (gmProgram <= 87) return 'synthLead';
  return 'synthPad';
}

export function inferGrooveFromStyle(styleName = '') {
  const name = styleName.toLowerCase();
  if (/swing|jazz|blues|shuffle|bigband/.test(name)) return 'swing';
  if (/bossa|latin|salsa|samba|rumba|cha/.test(name)) return 'latin';
  if (/funk|soul|pop|rock|disco|rnb/.test(name)) return 'backbeat';
  return 'straight';
}

export function computeDynamicVelocity({
  mode = 'auto',
  analogVelocity = null,
  direction = 'down',
  isArrangerPlaying = false,
  section = 'ARRA',
  barPhase = 0,
  styleName = '',
  gmProgram = 24, // Default acoustic guitar
  bank = 0,
  randomFn = Math.random
} = {}) {
  if (mode === 'webhid' && Number.isInteger(analogVelocity)) {
    return Math.max(1, Math.min(127, analogVelocity));
  }
  if (mode === 'fixed') {
    return direction === 'up' ? 92 : 100;
  }

  const category = getInstrumentCategory(gmProgram, bank);
  const profile = INSTRUMENT_PROFILES[category] || INSTRUMENT_PROFILES.guitar;

  let vel = isArrangerPlaying
    ? (SECTION_ENERGY[section] ?? 88)
    : SECTION_ENERGY.IDLE;

  if (direction === 'up') vel -= 8;

  if (isArrangerPlaying) {
    const grooveKey = inferGrooveFromStyle(styleName);
    const template = GROOVE_TEMPLATES[grooveKey];
    const stepIndex = Math.floor(((barPhase % 1 + 1) % 1) * template.length);
    vel *= template[stepIndex] ?? 1.0;

    if (String(section).startsWith('FIL')) {
      vel += ((barPhase % 1 + 1) % 1) * 16;
    }
  }

  vel += (randomFn() * 2 - 1) * profile.jitter;

  const normalized = Math.max(0, Math.min(1, vel / 127));
  const curved = Math.pow(normalized, profile.curve);
  const finalVel = Math.round(profile.min + curved * (profile.max - profile.min));

  return Math.max(1, Math.min(127, finalVel));
}
