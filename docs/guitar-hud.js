// docs/guitar-hud.js
const noteNames = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

const MODE_COLORS = {
  STRUMSEQ:   { bg: '#2ea043', fg: '#fff', label: 'STRUMSEQ' },
  BOOM_CHICK: { bg: '#da3633', fg: '#fff', label: 'BOOM-CHICK' },
  ARP_YELLOW: { bg: '#d29922', fg: '#000', label: 'ARP: YELLOW' },
  ARP_BLUE:   { bg: '#1f6feb', fg: '#fff', label: 'ARP: BLUE' },
  ARP_ORANGE: { bg: '#db6d28', fg: '#fff', label: 'ARP: ORANGE' }
};

export function renderGuitarHud(state) {
  const modeEl = document.getElementById('hud-mode');
  const holdEl = document.getElementById('hud-hold');
  const noiseEl = document.getElementById('hud-noise');
  const chordEl = document.getElementById('hud-chord');
  if (!modeEl) return;

  const autoStrumEl = document.getElementById('hud-autostrum');
  if (autoStrumEl) {
    autoStrumEl.textContent = `STRUM: ${state.autoStrum ? 'AUTO' : 'MAN'}`;
    autoStrumEl.style.background = state.autoStrum ? '#2ea043' : '#313244';
    autoStrumEl.style.color = state.autoStrum ? '#fff' : '#a6adc8';
  }

  const theme = MODE_COLORS[state.playMode] || MODE_COLORS.STRUMSEQ;
  modeEl.textContent = theme.label;
  modeEl.style.background = theme.bg;
  modeEl.style.color = theme.fg;

  holdEl.textContent = `HOLD: ${state.autoHold ? 'ON' : 'OFF'}`;
  holdEl.style.background = state.autoHold ? '#2ea043' : '#313244';
  holdEl.style.color = state.autoHold ? '#fff' : '#a6adc8';

  noiseEl.textContent = `NOISE: ${state.noiseMode === 'MUTED_SYNC' ? 'SYNC' : 'FX'}`;

  if (state.chordDef) {
    const [qual, root, bass] = state.chordDef;
    const rName = noteNames[(root + state.transpose + 120) % 12];
    const bName = noteNames[(bass + state.transpose + 120) % 12];
    chordEl.textContent = `CHORD: ${rName} ${qual}${root === bass ? '' : `/${bName}`}`;
  } else {
    chordEl.textContent = 'CHORD: --';
  }
}
