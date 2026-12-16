import { settings, saveSettings, resetSettings, applyChordSettings, keyboardCodes, validKeyboardCode, defaultBandAppId, bandTextError } from './settings.js';
import { keyboardChordKeys, keyboardBassThirdKeys, keyboardBassFifthKeys } from './guitar-voicing.js';
import { listSoundFonts } from './soundfont-paths.js';

const notes = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const colors = ['Green', 'Red', 'Yellow', 'Blue', 'Orange'];
const maskName = mask => colors.filter((_, bit) => mask & (1 << bit)).join(' + ');
const whammyNames = {
  1: 'Strum sequence', 2: 'Boom chick', 4: 'Arpeggio yellow', 8: 'Arpeggio blue',
  16: 'Arpeggio orange', 3: 'Toggle hold', 5: 'Toggle auto strum', 12: 'Toggle noise',
  24: 'Toggle pad', 7: 'Mute drums', 14: 'Mute bass', 28: 'Mute chords',
  25: 'Mute guitar', 19: 'Mute pad', 31: 'Stop and reset'
};
const keyActions = {
  ArrowUp: 'Strum up', ArrowDown: 'Strum down', ArrowLeft: 'Previous variation',
  ArrowRight: 'Next variation', Insert: 'Switch variation bank', Enter: 'Start / end', Backspace: 'Fill',
  Escape: 'Stop', Delete: 'Strum sequence', Home: 'Boom chick', End: 'Arpeggio yellow',
  PageUp: 'Arpeggio blue', PageDown: 'Arpeggio orange',
  AltLeft: 'Registration modifier', AltRight: 'Registration modifier',
  ControlLeft: 'Track mute / higher registration modifier', ControlRight: 'Track mute / higher registration modifier',
  ShiftLeft: 'Strum/settings and higher registration modifier', ShiftRight: 'Strum/settings and higher registration modifier'
};
const keyNames = {
  BracketLeft: '[', BracketRight: ']', Semicolon: ';', Quote: "'", Backslash: '\\',
  Comma: ',', Period: '.', Slash: '/', Minus: '-', Equal: '=',
  ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
  IntlBackslash: 'ISO key left of Z', AltLeft: 'Left Alt', AltRight: 'Right Alt / AltGr',
  ControlLeft: 'Left Ctrl', ControlRight: 'Right Ctrl', ShiftLeft: 'Left Shift', ShiftRight: 'Right Shift',
  PageUp: 'Page Up', PageDown: 'Page Down'
};

export function keyboardKeyLabel(code) {
  const name = keyNames[code] || code.replace(/^Key/, '').replace(/^Digit/, '');
  const chord = keyboardChordKeys.find(([key]) => key === code);
  if (chord) return `${notes[chord[2]]}${chord[1] === 'Min' ? ' minor' : ' major'} chord (${name})`;
  const third = keyboardBassThirdKeys.indexOf(code), fifth = keyboardBassFifthKeys.indexOf(code);
  if (third !== -1 || fifth !== -1) {
    const column = third !== -1 ? third : fifth;
    const bass = (keyboardChordKeys[column][2] + (third !== -1 ? 4 : 7)) % 12;
    const bassAction = `${notes[bass]} bass: ${third !== -1 ? 'third' : 'fifth'}`;
    if (third === -1) return `${bassAction} (${name})`;
    const n = third + 1;
    const commands = [1, 2, 4, 8, 16, 3, 5, 12, 24, 31];
    const mutes = [7, 14, 28, 25, 19];
    const actions = [bassAction, `Shift: ${whammyNames[commands[n - 1]] || (n === 11 ? 'Tap tempo' : 'Break')}`,
      mutes[n - 1] && `Ctrl: ${whammyNames[mutes[n - 1]]}`,
      n <= 10 && `Alt: registration ${n}; Ctrl+Shift: registration ${n + 10}`].filter(Boolean);
    return `${actions.join('; ')} (${name})`;
  }
  return `${keyActions[code]} (${name})`;
}

export function createSettingsUI({ onGuitarDeviceChange = () => {}, onGuitarDefaultsChange = () => {}, onTempoChange = () => {}, logger }) {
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
  for (const name of ['General', 'MIDI', 'Guitar', 'Keyboard', 'Band']) {
    const button = document.createElement('button');
    button.type = 'button'; button.textContent = name; button.setAttribute('role', 'tab');
    const panel = document.createElement('section');
    panel.id = `settings-${name.toLowerCase()}`; panel.setAttribute('role', 'tabpanel');
    button.setAttribute('aria-controls', panel.id);
	button.style.width = "100px";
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
    for (const [v, text] of choices) input.add(new Option(text, v));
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
  select(panels.General, 'Imported WAV format', [['ogg', 'OGG Vorbis'], ['flac', 'FLAC'], ['wav', 'Keep WAV']], settings.importFormat, value => {
    settings.importFormat = value;
    oggQuality.disabled = value !== 'ogg';
  });
  const oggQuality = number(panels.General, 'OGG quality (-1 to 10)', settings.importOggQuality, -1, 10, value => { settings.importOggQuality = value; });
  oggQuality.disabled = settings.importFormat !== 'ogg';

  field(panels.MIDI, 'MIDI input device', midiSelect);
  const soundFont = select(panels.MIDI, 'KST style SoundFont', [['', 'General MIDI (automatic)']], settings.soundFont, value => { settings.soundFont = value; });
  heading(panels.MIDI, 'Generic mixer CC (0–127)');
  const ccInputs = {};
  let startInput;
  for (const [track, cc] of Object.entries(settings.cc)) ccInputs[track] = number(panels.MIDI, track, cc, 0, 127, n => {
    const old = settings.cc[track], other = Object.keys(settings.cc).find(key => key !== track && settings.cc[key] === n);
    if (other) { settings.cc[other] = old; setNumber(ccInputs[other], old); }
    if (settings.startCC === n) { settings.startCC = old; setNumber(startInput, old); }
    settings.cc[track] = n;
  });
  startInput = number(panels.MIDI, 'Start / stop CC (value 127)', settings.startCC, 0, 127, n => {
    const other = Object.keys(settings.cc).find(key => settings.cc[key] === n);
    if (other) { settings.cc[other] = settings.startCC; setNumber(ccInputs[other], settings.startCC); }
    settings.startCC = n;
  });
  heading(panels.MIDI, 'Program changes (1–128)');
  const programInputs = [];
  settings.programs.forEach((value, i) => {
    const label = i < 8 ? `Variation ${i + 1}` : i < 12 ? `Fill ${'ABCD'[i - 8]}` : `Break ${'ABCD'[i - 12]}`;
    programInputs.push(number(panels.MIDI, label, value + 1, 1, 128, n => {
      const old = settings.programs[i], other = settings.programs.indexOf(n - 1);
      if (other !== -1 && other !== i) { settings.programs[other] = old; setNumber(programInputs[other], old + 1); }
      settings.programs[i] = n - 1;
    }));
  });

  select(panels.Guitar, 'Guitar device', [['crkd', 'CRKD Guitar'], ['neouke', 'Sonicake NeoUke']], settings.guitarDevice, value => {
    onGuitarDeviceChange(); settings.guitarDevice = value;
  });
  select(panels.Guitar, 'Default play mode', [['STRUMSEQ', 'Strum sequence'], ['BOOM_CHICK', 'Boom chick'], ['ARP_YELLOW', 'Arpeggio yellow'], ['ARP_BLUE', 'Arpeggio blue'], ['ARP_ORANGE', 'Arpeggio orange']], settings.guitarMode, value => {
    settings.guitarMode = value; onGuitarDefaultsChange();
  });
  select(panels.Guitar, 'Default guitar noise', [['MUTED_SYNC', 'Synchronized'], ['DEDICATED_MIDI', 'Dedicated MIDI']], settings.guitarNoise, value => {
    settings.guitarNoise = value; onGuitarDefaultsChange();
  });
  for (const [key, label] of [['autoStrum', 'Default auto strum'], ['autoHold', 'Default auto hold']]) {
    const input = document.createElement('input'); input.type = 'checkbox'; input.checked = settings[key];
    input.addEventListener('change', () => { settings[key] = input.checked; onGuitarDefaultsChange(); save(); });
    field(panels.Guitar, label, input);
  }
  heading(panels.Guitar, 'Fret chord mappings');
  const chordTypes = ['Maj', 'Min', 'Sus2', 'Sus4', '6th', 'Min6', '7th', 'Min7', '9th', 'Dim'];
  for (const [mask, chord] of Object.entries(settings.chords)) {
    const group = document.createElement('fieldset');
    const legend = document.createElement('legend'); legend.textContent = maskName(Number(mask)); group.appendChild(legend);
    for (const [index, title, choices] of [[0, 'Type', chordTypes], [1, 'Root', notes], [2, 'Bass', notes]]) {
      select(group, title, choices.map((v, i) => [String(index ? i : v), v]), String(chord[index]), value => {
        settings.chords[mask][index] = index ? Number(value) : value; applyChordSettings();
      });
    }
    panels.Guitar.appendChild(group);
  }
  heading(panels.Guitar, 'Whammy + fret commands');
  const maskChoices = Array.from({ length: 31 }, (_, i) => [String(i + 1), maskName(i + 1)]);
  const maskInputs = {};
  for (const [command, label] of Object.entries(whammyNames)) {
    maskInputs[command] = select(panels.Guitar, label, maskChoices, String(settings.whammy[command]), value => {
      const old = settings.whammy[command], other = Object.keys(settings.whammy).find(key => key !== command && settings.whammy[key] === Number(value));
      if (other) { settings.whammy[other] = old; maskInputs[other].value = String(old); }
      settings.whammy[command] = Number(value);
    });
  }
  heading(panels.Keyboard, 'Performance keys');
  const help = document.createElement('p'); help.textContent = 'Labels show each action and its default key. Focus a field and press a key to reassign it. Existing combinations use the assigned modifier and command keys.';
  panels.Keyboard.appendChild(help);
  const keyInputs = {};
  for (const code of keyboardCodes) {
    const input = document.createElement('input'); input.type = 'text'; input.readOnly = true; input.value = settings.keys[code];
    input.addEventListener('keydown', event => {
      if (event.code === 'Tab') return;
      event.preventDefault(); event.stopPropagation();
      if (!validKeyboardCode(event.code)) { status.textContent = 'This key cannot be used for performance controls.'; return; }
      const old = settings.keys[code], other = keyboardCodes.find(key => key !== code && settings.keys[key] === event.code);
      if (other) { settings.keys[other] = old; keyInputs[other].value = old; }
      settings.keys[code] = event.code; input.value = event.code; save();
    });
    keyInputs[code] = field(panels.Keyboard, keyboardKeyLabel(code), input);
  }
  heading(panels.Band, 'Peer connection (applies the next time you join a band)');
  const text = (label, key, placeholder, type = 'text') => {
    const input = document.createElement('input');
    input.type = type; input.value = settings.band[key]; input.placeholder = placeholder; input.autocomplete = 'off';
    input.addEventListener('change', () => {
      const value = input.value.trim();
      const error = bandTextError(key, value);
      if (error) { input.value = settings.band[key]; status.textContent = error; return; }
      settings.band[key] = value; input.value = value; save();
    });
    return field(panels.Band, label, input);
  };
  text('Room namespace (peers must match)', 'appId', defaultBandAppId);
  text('Nostr relay URLs (blank = built-in list)', 'relayUrls', 'wss://relay.example.com, wss://…');
  number(panels.Band, 'Relays used when no URLs are set', settings.band.relayRedundancy, 1, 30, n => { settings.band.relayRedundancy = n; });
  text('TURN server URL (optional)', 'turnUrl', 'turn:turn.example.com:3478');
  text('TURN username', 'turnUsername', 'Optional');
  text('TURN credential', 'turnCredential', 'Optional', 'password');
  bandConfig.hidden = false; panels.Band.appendChild(bandConfig);
  show('General');

  return {
    updateSoundFonts(rootDir) {
      const entries = listSoundFonts(rootDir?.list?.VOICES);
      soundFont.replaceChildren(new Option('General MIDI (automatic)', ''));
      for (const { path } of entries) soundFont.add(new Option(path, path));
      if (settings.soundFont && !entries.some(({ path }) => path === settings.soundFont)) {
        const found = entries.some(({ entry }) => entry.name === settings.soundFont);
        soundFont.add(new Option(`${settings.soundFont}${found ? '' : ' (not found)'}`, settings.soundFont));
      }
      soundFont.value = settings.soundFont;
    }
  };
}
