// docs/settings-ui-sections.js
import { settings, applyChordSettings, keyboardCodes, validKeyboardCode, defaultBandAppId, bandTextError } from './settings.js';
import { keyboardChordKeys, keyboardBassThirdKeys, keyboardBassFifthKeys } from './guitar-voicing.js';
import { connectGlobalWebHidKeyboard, disconnectGlobalWebHidKeyboard, getGlobalWebHidKeyboard } from './webhid-keyboard.js';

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
  ArrowUp: 'Strum up / Shift: Voice 1 octave up', ArrowDown: 'Strum down / Shift: Voice 1 octave down', ArrowLeft: 'Previous variation',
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
    const commands = Array.of(1, 2, 4, 8, 16, 3, 5, 12, 24, 31);
    const mutes = Array.of(7, 14, 28, 25, 19);

    const actions = [bassAction, `Shift: ${whammyNames[commands[n - 1]] || (n === 11 ? 'Tap tempo' : 'Break')}`,
      mutes[n - 1] && `Ctrl: ${whammyNames[mutes[n - 1]]}`,
      n <= 10 && `Alt: registration ${n}; Ctrl+Shift: registration ${n + 10}`].filter(Boolean);
    return `${actions.join('; ')} (${name})`;
  }
  return `${keyActions[code]} (${name})`;
}

export function mountExtraSettingsTabs({ panels, status, save, heading, field, number, select, bandConfig, onGuitarDeviceChange, onGuitarDefaultsChange }) {
  select(panels.Guitar, 'Guitar device', [['crkd', 'CRKD Guitar'], ['neouke', 'Sonicake NeoUke'], ['liberlive', 'LiberLive C1']], settings.guitarDevice, value => {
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
  const maskChoices = Array.from({ length: 31 }, (_, i) => [
    String(i + 1), `${maskName(i + 1)}${i + 1 === 10 || i + 1 === 20 ? ' (reserved for octave)' : ''}`
  ]);
  const maskInputs = {};
  for (const [command, label] of Object.entries(whammyNames)) {
    maskInputs[command] = select(panels.Guitar, label, maskChoices, String(settings.whammy[command]), value => {
      const old = settings.whammy[command], other = Object.keys(settings.whammy).find(key => key !== command && settings.whammy[key] === Number(value));
      if (other) { settings.whammy[other] = old; maskInputs[other].value = String(old); }
      settings.whammy[command] = Number(value);
    });
  }

  heading(panels.Keyboard, 'Dynamic velocity curve');
  const velocitySelect = select(
    panels.Keyboard,
    'Velocity mode',
    [
      ['auto', 'Auto (Style & Voice)'],
      ['fixed', 'Fixed (100)'],
      ['webhid', 'HE Keyboard (WebHID)']
    ],
    settings.keyboardVelocityMode,
    value => { settings.keyboardVelocityMode = value; }
  );

  const hidBtn = document.createElement('button');
  hidBtn.style.width = "min(100%, 260px)";
  hidBtn.type = 'button';
  const updateHidButton = () => {
    hidBtn.textContent = getGlobalWebHidKeyboard().isConnected()
      ? 'Disconnect HE Keyboard'
      : 'Connect HE Keyboard (WebHID)';
  };
  updateHidButton();
  hidBtn.addEventListener('click', async () => {
    const adapter = getGlobalWebHidKeyboard();
    if (adapter.isConnected()) {
      await disconnectGlobalWebHidKeyboard(msg => { status.textContent = msg; });
      updateHidButton();
      return;
    }
    const connected = await connectGlobalWebHidKeyboard(msg => { status.textContent = msg; });
    updateHidButton();
    if (connected) {
      settings.keyboardVelocityMode = 'webhid';
      velocitySelect.value = 'webhid';
      save();
    }
  });
  field(panels.Keyboard, 'Hall effect hardware', hidBtn);

  heading(panels.Keyboard, 'Performance keys');
  const help = document.createElement('p');
  help.textContent = 'Labels show each action and its default key. Focus a field and press a key to reassign it. Existing combinations use the assigned modifier and command keys.';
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
  text('Nostr relay URLs (blank = built-in list)', 'relayUrls', 'wss://https://example.com, wss://…');
  number(panels.Band, 'Relays used when no URLs are set', settings.band.relayRedundancy, 1, 30, n => { settings.band.relayRedundancy = n; });
  text('TURN server URL (optional)', 'turnUrl', 'turn:https://example.com');
  text('TURN username', 'turnUsername', 'Optional');
  text('TURN credential', 'turnCredential', 'Optional', 'password');
  bandConfig.hidden = false; panels.Band.appendChild(bandConfig);
}

