// docs/settings-ui.js
import { settings, saveSettings, resetSettings } from './settings.js';
import { listSoundFonts } from './soundfont-paths.js';
import { mountExtraSettingsTabs, keyboardKeyLabel } from './settings-ui-sections.js';
import { mountAiSettingsTab } from './settings-ui-ai.js';
import { mountWamEffectsTab, mountWamInstrumentsTab } from './wam-ui.js';

export { keyboardKeyLabel };

export function createSettingsUI({ onGuitarDeviceChange = () => {}, onGuitarDefaultsChange = () => {}, onTempoChange = () => {}, onAiSettingsChange = () => {}, getWamRack, getRootDir, voices, logger }) {
  const root = document.getElementById('settings-browser');
  const midiSelect = document.getElementById('midi-input-select');
  const bandConfig = document.getElementById('band-config');
  root.replaceChildren();

  const tabs = document.createElement('div');
  tabs.className = 'settings-tabs';
  tabs.setAttribute('role', 'tablist');
  const content = document.createElement('div');
  content.className = 'settings-content';
  const status = document.createElement('p');
  status.setAttribute('role', 'status');
  const reset = document.createElement('button');
  reset.type = 'button'; reset.textContent = 'Reset to defaults';
  reset.addEventListener('click', () => {
    if (!globalThis.confirm('Reset all settings to system defaults? Trystero peer settings will be reset; the MoQ relay URL and tokens will be kept.')) return;
    if (resetSettings()) globalThis.location.reload();
    else { status.textContent = 'Settings could not be reset on this device.'; logger(status.textContent); }
  });
  root.append(tabs, status, content, reset);

  const panels = {};
  const buttons = {};
  for (const name of Array.of('General', 'MIDI', 'Guitar', 'Keyboard', 'Band', 'AI', 'WAM FX', 'WAM Inst')) {
    const button = document.createElement('button');
    button.type = 'button'; button.textContent = name; button.setAttribute('role', 'tab');
    const panel = document.createElement('section');
    panel.id = `settings-${name.toLowerCase().replace(/\s+/g, '-')}`; panel.setAttribute('role', 'tabpanel');
    button.setAttribute('aria-controls', panel.id);
    button.style.width = '72px';
    button.addEventListener('click', () => show(name));
    tabs.appendChild(button); content.appendChild(panel);
    panels[name] = panel; buttons[name] = button;
  }  

  function show(name) {
    for (const key of Object.keys(panels)) {
      panels[key].hidden = key !== name;
      buttons[key].setAttribute('aria-selected', String(key === name));
    }
  }
  function save() {
    status.textContent = saveSettings() ? 'Settings saved on this device.' : 'Settings could not be saved on this device.';
    if (status.textContent.startsWith('Settings could not')) logger(status.textContent);
  }
  function heading(panel, text) {
    const h = document.createElement('h3'); h.textContent = text; panel.appendChild(h);
  }
  function field(panel, label, input) {
    const row = document.createElement('label');
    row.className = 'settings-field';
    const title = document.createElement('span'); title.textContent = label;
    row.append(title, input); panel.appendChild(row); return input;
  }
  function number(panel, label, value, min, max, update) {
    const input = document.createElement('input');
    input.type = 'number'; input.min = min; input.max = max; input.step = 1; input.value = value;
    input.dataset.accepted = value;
    input.addEventListener('change', () => {
      const n = Number(input.value);
      if (!input.value || !Number.isInteger(n) || n < min || n > max) {
        input.value = input.dataset.accepted; status.textContent = `Enter a whole number from ${min} to ${max}.`; return;
      }
      input.dataset.accepted = n; update(n); save();
    });
    return field(panel, label, input);
  }
  function setNumber(input, value) { input.value = value; input.dataset.accepted = value; }
  function select(panel, label, choices, value, update) {
    const input = document.createElement('select');
    for (const pair of choices) input.add(new Option(pair[1], pair[0]));
    input.value = value;
    input.addEventListener('change', () => { update(input.value); save(); });
    return field(panel, label, input);
  }

  number(panels.General, 'Default tempo (BPM; used when a style has no tempo)', settings.tempo, 20, 300, n => { settings.tempo = n; onTempoChange(n); });
  const autoFill = document.createElement('input'); autoFill.type = 'checkbox'; autoFill.checked = settings.autoFill;
  document.getElementById('auto-fill').checked = settings.autoFill;
  autoFill.addEventListener('change', () => { settings.autoFill = autoFill.checked; document.getElementById('auto-fill').checked = autoFill.checked; save(); });
  document.getElementById('auto-fill').addEventListener('change', e => { autoFill.checked = e.target.checked; settings.autoFill = autoFill.checked; save(); });
  field(panels.General, 'Arranger auto-fill', autoFill);

  heading(panels.General, 'Imports');
  select(panels.General, 'Imported WAV format', Array.of(Array.of('ogg', 'OGG Vorbis'), Array.of('flac', 'FLAC'), Array.of('wav', 'Keep WAV')), settings.importFormat, value => {
    settings.importFormat = value;
    oggQuality.disabled = value !== 'ogg';
  });
  const oggQuality = number(panels.General, 'OGG quality (-1 to 10)', settings.importOggQuality, -1, 10, value => { settings.importOggQuality = value; });
  oggQuality.disabled = settings.importFormat !== 'ogg';

  field(panels.MIDI, 'MIDI input device', midiSelect);
  const soundFont = select(panels.MIDI, 'KST style SoundFont', Array.of(Array.of('', 'General MIDI (automatic)')), settings.soundFont, value => { settings.soundFont = value; });
  heading(panels.MIDI, 'Generic mixer CC (0–127)');
  const ccInputs = {};
  let startInput;
  for (const entry of Object.entries(settings.cc)) {
    const track = entry[0], cc = entry[1];
    ccInputs[track] = number(panels.MIDI, track, cc, 0, 127, n => {
      const old = settings.cc[track], other = Object.keys(settings.cc).find(key => key !== track && settings.cc[key] === n);
      if (other) { settings.cc[other] = old; setNumber(ccInputs[other], old); }
      if (settings.startCC === n) { settings.startCC = old; setNumber(startInput, old); }
      settings.cc[track] = n;
    });
  }
  startInput = number(panels.MIDI, 'Start / stop CC (value 127)', settings.startCC, 0, 127, n => {
    const other = Object.keys(settings.cc).find(key => key !== track && settings.cc[key] === n);
    if (other) { settings.cc[other] = settings.startCC; setNumber(ccInputs[other], settings.startCC); }
    settings.startCC = n;
  });
  heading(panels.MIDI, 'Program changes (1–128)');
  const programInputs = new Array();
  settings.programs.forEach((value, i) => {
    const label = i < 8 ? `Variation ${i + 1}` : i < 12 ? `Fill ${'ABCD'[i - 8]}` : `Break ${'ABCD'[i - 12]}`;
    programInputs.push(number(panels.MIDI, label, value + 1, 1, 128, n => {
      const old = settings.programs[i], other = settings.programs.indexOf(n - 1);
      if (other !== -1 && other !== i) { settings.programs[other] = old; setNumber(programInputs[other], old + 1); }
      settings.programs[i] = n - 1;
    }));
  });

  mountExtraSettingsTabs({ panels, status, save, heading, field, number, select, bandConfig, onGuitarDeviceChange, onGuitarDefaultsChange });
  mountAiSettingsTab({ panel: panels.AI, heading, field, number, select, save, onAiSettingsChange });
  const wamFxTab = getWamRack ? mountWamEffectsTab({ panel: panels['WAM FX'], getWamRack, getRootDir, logger }) : null;
  const wamInstTab = getWamRack ? mountWamInstrumentsTab({ panel: panels['WAM Inst'], getWamRack, getRootDir, voices, logger }) : null;
  show('General');

  return {
    refreshWams: () => { wamFxTab?.refresh(); wamInstTab?.refresh(); },
    updateSoundFonts(rootDir) {
      const entries = listSoundFonts(rootDir?.list?.VOICES);
      soundFont.replaceChildren(new Option('General MIDI (automatic)', ''));
      for (const item of entries) soundFont.add(new Option(item.path, item.path));
      if (settings.soundFont && !entries.some(item => item.path === settings.soundFont)) {
        const found = entries.some(item => item.entry.name === settings.soundFont);
        soundFont.add(new Option(`${settings.soundFont}${found ? '' : ' (not found)'}`, settings.soundFont));
      }
      soundFont.value = settings.soundFont;
    }
  };
}
