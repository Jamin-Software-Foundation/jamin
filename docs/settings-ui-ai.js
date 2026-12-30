// docs/settings-ui-ai.js
import { settings } from './settings.js';
import { DJ_PROGRESSIONS } from './danzai-maps.js';

const GM_DRUM_KITS = Array.of(
  ['0', '1: Standard Kit'],
  ['8', '9: Room Kit'],
  ['16', '17: Power Kit'],
  ['24', '25: Electronic Kit'],
  ['25', '26: TR-808 / Analog Kit'],
  ['32', '33: Jazz Kit'],
  ['40', '41: Brush Kit'],
  ['48', '49: Orchestra Kit'],
  ['56', '57: SFX Kit']
);

const GM_PATCH_NAMES = Array.of(
  'Acoustic Grand Piano','Bright Acoustic Piano','Electric Grand Piano','Honky-tonk Piano','Electric Piano 1','Electric Piano 2','Harpsichord','Clavi',
  'Celesta','Glockenspiel','Music Box','Vibraphone','Marimba','Xylophone','Tubular Bells','Dulcimer',
  'Drawbar Organ','Percussive Organ','Rock Organ','Church Organ','Reed Organ','Accordion','Harmonica','Tango Accordion',
  'Acoustic Guitar (nylon)','Acoustic Guitar (steel)','Electric Guitar (jazz)','Electric Guitar (clean)','Electric Guitar (muted)','Overdriven Guitar','Distortion Guitar','Guitar Harmonics',
  'Acoustic Bass','Electric Bass (finger)','Electric Bass (pick)','Fretless Bass','Slap Bass 1','Slap Bass 2','Synth Bass 1','Synth Bass 2',
  'Violin','Viola','Cello','Contrabass','Tremolo Strings','Pizzicato Strings','Orchestral Harp','Timpani',
  'String Ensemble 1','String Ensemble 2','Synth Strings 1','Synth Strings 2','Choir Aahs','Voice Oohs','Synth Voice','Orchestra Hit',
  'Trumpet','Trombone','Tuba','Muted Trumpet','French Horn','Brass Section','Synth Brass 1','Synth Brass 2',
  'Soprano Sax','Alto Sax','Tenor Sax','Baritone Sax','Oboe','English Horn','Bassoon','Clarinet',
  'Piccolo','Flute','Recorder','Pan Flute','Blown Bottle','Shakuhachi','Whistle','Ocarina',
  'Lead 1 (square)','Lead 2 (sawtooth)','Lead 3 (calliope)','Lead 4 (chiff)','Lead 5 (charang)','Lead 6 (voice)','Lead 7 (fifths)','Lead 8 (bass + lead)',
  'Pad 1 (new age)','Pad 2 (warm)','Pad 3 (polysynth)','Pad 4 (choir)','Pad 5 (bowed)','Pad 6 (metallic)','Pad 7 (halo)','Pad 8 (sweep)',
  'FX 1 (rain)','FX 2 (soundtrack)','FX 3 (crystal)','FX 4 (atmosphere)','FX 5 (brightness)','FX 6 (goblins)','FX 7 (echoes)','FX 8 (sci-fi)',
  'Sitar','Banjo','Shamisen','Koto','Kalimba','Bag pipe','Fiddle','Shanai',
  'Tinkle Bell','Agogo','Steel Drums','Woodblock','Taiko Drum','Melodic Tom','Synth Drum','Reverse Cymbal',
  'Guitar Fret Noise','Breath Noise','Seashore','Bird Tweet','Telephone Ring','Helicopter','Applause','Gunshot'
);

export function mountAiSettingsTab({ panel, heading, field, number, select, save, onAiSettingsChange = () => {} }) {
  const ai = settings.danzai;
  const autoPatchChoices = [
    ['-1', 'AI Auto-Pick (by style)'],
    ...GM_PATCH_NAMES.map((name, i) => [String(i), `${i + 1}: ${name}`])
  ];
  const fixedPatchChoices = GM_PATCH_NAMES.map((name, i) => [String(i), `${i + 1}: ${name}`]);

  const checkbox = (label, key) => {
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = Boolean(ai[key]);
    input.addEventListener('change', () => {
      ai[key] = input.checked;
      onAiSettingsChange();
      save();
    });
    field(panel, label, input);
  };

  heading(panel, 'DanZai FM-AI Instruments');
  select(panel, 'Drum kit', GM_DRUM_KITS, String(ai.drumProgram ?? 0), v => { ai.drumProgram = Number(v); onAiSettingsChange(); });
  select(panel, 'Bass patch', autoPatchChoices, String(ai.bassProgram), v => { ai.bassProgram = Number(v); onAiSettingsChange(); });
  select(panel, 'Bass octave', [['0', 'Standard (C2–B2)'], ['1', '+1 Octave (C3–B3)']], String(ai.bassOctaveShift ?? 0), v => {
    ai.bassOctaveShift = Number(v);
    onAiSettingsChange();
  });
  select(panel, 'Chords patch', autoPatchChoices, String(ai.chordProgram), v => { ai.chordProgram = Number(v); onAiSettingsChange(); });
  select(panel, 'Melody patch', autoPatchChoices, String(ai.leadProgram), v => { ai.leadProgram = Number(v); onAiSettingsChange(); });
  checkbox('Mute AI lead melody (prevents solo clashes)', 'muteMelody');

  heading(panel, 'Anti-Gap Sustain Pad');
  checkbox('Fill harmonic gaps with sustain pad', 'fillGaps');
  select(panel, 'Gap sustain patch', fixedPatchChoices, String(ai.gapProgram), v => { ai.gapProgram = Number(v); onAiSettingsChange(); });
  number(panel, 'Gap pad velocity (1–127)', ai.gapVelocity, 1, 127, v => { ai.gapVelocity = v; onAiSettingsChange(); });

  heading(panel, 'Neural Network Behavior');
  const progChoices = Object.entries(DJ_PROGRESSIONS).map(([id, p]) => [id, p.label]);
  select(panel, 'Solo / DJ progression', progChoices, ai.djProgression || 'pop', v => { ai.djProgression = v; onAiSettingsChange(); });
  select(panel, 'Auto-fill phrase interval', [['4', 'Every 4 bars'], ['8', 'Every 8 bars']], String(ai.fillIntervalBars ?? 4), v => {
    ai.fillIntervalBars = Number(v);
    onAiSettingsChange();
  });
  number(panel, 'Creativity / WILD (0–127)', ai.wild, 0, 127, v => { ai.wild = v; onAiSettingsChange(); });
  number(panel, 'Chord variance / VARY (0–127)', ai.vary, 0, 127, v => { ai.vary = v; onAiSettingsChange(); });
  checkbox('1-bar silence watchdog (auto-recover drops)', 'watchdog');
}
