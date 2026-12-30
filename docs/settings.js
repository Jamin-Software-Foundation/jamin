// docs/settings.js
import { guitarChords, keyboardChordKeys, keyboardBassThirdKeys, keyboardBassFifthKeys } from './guitar-voicing.js';

const storageKey = 'jamin-settings-v1';
export const defaultCC = { drums: 12, bass: 13, chords: 14, voice1: 16, voice2: 17, master: 15 };
export const defaultWhammy = { 1: 1, 2: 2, 4: 4, 8: 8, 16: 16, 3: 3, 5: 5, 12: 12, 24: 24, 7: 7, 14: 14, 28: 28, 25: 25, 19: 19, 31: 31 };
export const keyboardCodes = [...new Set([
  ...keyboardChordKeys.map(([code]) => code), ...keyboardBassThirdKeys, ...keyboardBassFifthKeys,
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Insert', 'Enter', 'Escape', 'Backspace',
  'Delete', 'Home', 'End', 'PageUp', 'PageDown',
  'AltLeft', 'AltRight', 'ControlLeft', 'ControlRight', 'ShiftLeft', 'ShiftRight'
])];

export const defaultBandAppId = 'jamin-software-foundation/jamin-band-v1';

const defaults = {
  tempo: 120, autoFill: true, guitarDevice: 'crkd', midiDevice: 'all', soundFont: '',
  keyboardVelocityMode: 'auto',
  importFormat: 'ogg', importOggQuality: 4,
  guitarMode: 'STRUMSEQ', autoStrum: true, autoHold: false, guitarNoise: 'MUTED_SYNC',
  cc: defaultCC, startCC: 23, programs: Array.from({ length: 16 }, (_, i) => i),
  chords: Object.fromEntries(Object.entries(guitarChords).filter(([mask]) => Number(mask) < 32)),
  band: { appId: defaultBandAppId, relayUrls: '', relayRedundancy: 5, turnUrl: '', turnUsername: '', turnCredential: '' },
  danzai: {
	drumProgram: 0,
	bassProgram: -1,
	chordProgram: -1,
	leadProgram: -1,
	muteMelody: true,
	fillGaps: true,
	gapProgram: 89,
	gapVelocity: 54,
	wild: 40,
	vary: 24,
	watchdog: true,
	djProgression: 'pop',
	fillIntervalBars: 4,
	bassOctaveShift: 0,
  },

  whammy: defaultWhammy, keys: Object.fromEntries(keyboardCodes.map(code => [code, code]))
};

function validNumber(value, min, max) {
  return Number.isInteger(value) && value >= min && value <= max;
}

export function validKeyboardCode(code) {
  return typeof code === 'string' && /^[A-Za-z][A-Za-z0-9]+$/.test(code) && !/^Meta(Left|Right)$/.test(code);
}

export function bandTextError(key, value) {
  if (typeof value !== 'string') return 'Enter a valid text value.';
  if (key === 'appId' && (!value || value.length > 200)) return 'Band room namespace must contain 1 to 200 characters.';
  if (key === 'relayUrls' && !parseRelayUrls(value)) return 'Enter Nostr relay URLs starting with ws:// or wss://, separated by commas or spaces.';
  if (['turnUrl', 'turnUsername', 'turnCredential'].includes(key) && value.length > 500) return 'TURN fields must not exceed 500 characters.';
  if (key === 'turnUrl' && value && !/^turns?:/i.test(value)) return 'TURN server URL must start with turn: or turns:.';
  return '';
}

export function loadSettings(storage) {
  const result = structuredClone(defaults);
  let saved;
  try { saved = JSON.parse((storage ?? globalThis.localStorage)?.getItem(storageKey) || '{}'); }
  catch (error) { console.error('Could not load settings:', error); return result; }
  if (!saved || typeof saved !== 'object') return result;
  if (validNumber(saved.tempo, 20, 300)) result.tempo = saved.tempo;
  if (typeof saved.autoFill === 'boolean') result.autoFill = saved.autoFill;
  if (['auto', 'fixed', 'webhid'].includes(saved.keyboardVelocityMode)) result.keyboardVelocityMode = saved.keyboardVelocityMode;
  if (['wav', 'flac', 'ogg'].includes(saved.importFormat)) result.importFormat = saved.importFormat;
  if (validNumber(saved.importOggQuality, -1, 10)) result.importOggQuality = saved.importOggQuality;
  if (['crkd', 'neouke', 'liberlive'].includes(saved.guitarDevice)) result.guitarDevice = saved.guitarDevice;

  if (typeof saved.danzai?.djProgression === 'string') result.danzai.djProgression = saved.danzai.djProgression;
  if ([4, 8].includes(saved.danzai?.fillIntervalBars)) result.danzai.fillIntervalBars = saved.danzai.fillIntervalBars;
  if ([0, 1].includes(saved.danzai?.bassOctaveShift)) result.danzai.bassOctaveShift = saved.danzai.bassOctaveShift;

  if (typeof saved.midiDevice === 'string') result.midiDevice = saved.midiDevice;
  if (typeof saved.soundFont === 'string') result.soundFont = saved.soundFont;
  if (['STRUMSEQ', 'BOOM_CHICK', 'ARP_YELLOW', 'ARP_BLUE', 'ARP_ORANGE'].includes(saved.guitarMode)) result.guitarMode = saved.guitarMode;
  if (typeof saved.autoStrum === 'boolean') result.autoStrum = saved.autoStrum;
  if (typeof saved.autoHold === 'boolean') result.autoHold = saved.autoHold;
  if (['MUTED_SYNC', 'DEDICATED_MIDI'].includes(saved.guitarNoise)) result.guitarNoise = saved.guitarNoise;
  if (validNumber(saved.startCC, 0, 127)) result.startCC = saved.startCC;
  const tracks = Object.keys(result.cc);
  if (tracks.every(key => validNumber(saved.cc?.[key], 0, 127)) &&
      new Set([...tracks.map(key => saved.cc[key]), result.startCC]).size === tracks.length + 1) result.cc = saved.cc;
  else if (Object.values(result.cc).includes(result.startCC)) result.startCC = defaults.startCC;
  if (Array.isArray(saved.programs) && saved.programs.length === 16 && saved.programs.every(n => validNumber(n, 0, 127)) && new Set(saved.programs).size === 16) result.programs = saved.programs;
  for (const mask of Object.keys(result.chords)) {
    const chord = saved.chords?.[mask];
    if (Array.isArray(chord) && ['Maj', 'Min', 'Sus2', 'Sus4', '6th', 'Min6', '7th', 'Min7', '9th', 'Dim'].includes(chord[0]) && validNumber(chord[1], 0, 11) && validNumber(chord[2], 0, 11)) result.chords[mask] = chord;
  }
  const masks = Object.keys(defaultWhammy);
  if (masks.every(mask => validNumber(saved.whammy?.[mask], 1, 31)) && new Set(masks.map(mask => saved.whammy[mask])).size === masks.length) result.whammy = saved.whammy;
  if (saved.keys && typeof saved.keys === 'object') {
    const existing = keyboardCodes.filter(code => Object.hasOwn(saved.keys, code));
    const assigned = new Set(existing.map(code => saved.keys[code]));
    if (existing.every(code => validKeyboardCode(saved.keys[code])) && assigned.size === existing.length) {
      const missing = keyboardCodes.filter(code => !existing.includes(code));
      for (const code of missing) {
        const physical = !assigned.has(code) ? code : keyboardCodes.find(candidate => !assigned.has(candidate) && !missing.includes(candidate));
        if (!physical) break;
        saved.keys[code] = physical;
        assigned.add(physical);
      }
      if (keyboardCodes.every(code => validKeyboardCode(saved.keys[code])) && assigned.size === keyboardCodes.length) {
        result.keys = Object.fromEntries(keyboardCodes.map(code => [code, saved.keys[code]]));
      }
    }
  }
  const band = saved.band;
  if (band && typeof band === 'object') {
    for (const key of ['appId', 'relayUrls', 'turnUrl', 'turnUsername', 'turnCredential']) {
      const value = typeof band[key] === 'string' ? band[key].trim() : band[key];
      if (!bandTextError(key, value)) result.band[key] = value;
    }
    if (validNumber(band.relayRedundancy, 1, 30)) result.band.relayRedundancy = band.relayRedundancy;
  }
  if (saved.danzai && typeof saved.danzai === 'object') 
  {
	for (const key of ['drumProgram', 'bassProgram', 'chordProgram', 'leadProgram']) {
	  if (validNumber(saved.danzai[key], -1, 127)) result.danzai[key] = saved.danzai[key];
	}

    if (validNumber(saved.danzai.gapProgram, 0, 127)) result.danzai.gapProgram = saved.danzai.gapProgram;
    if (validNumber(saved.danzai.gapVelocity, 1, 127)) result.danzai.gapVelocity = saved.danzai.gapVelocity;
    if (validNumber(saved.danzai.wild, 0, 127)) result.danzai.wild = saved.danzai.wild;
    if (validNumber(saved.danzai.vary, 0, 127)) result.danzai.vary = saved.danzai.vary;
    for (const key of ['muteMelody', 'fillGaps', 'watchdog']) {
      if (typeof saved.danzai[key] === 'boolean') result.danzai[key] = saved.danzai[key];
    }
  }
  return result;
}

export function parseRelayUrls(text) {
  const urls = String(text).split(/[\s,]+/).filter(Boolean);
  return urls.every(url => /^wss?:\/\/[^\s]+$/i.test(url)) ? urls : null;
}

export function bandRoomConfig(source = settings) {
  const band = source.band, config = { appId: band.appId };
  const urls = parseRelayUrls(band.relayUrls) || [];
  if (urls.length) config.relayConfig = { urls };
  else if (band.relayRedundancy !== 5) config.relayConfig = { redundancy: band.relayRedundancy };
  if (band.turnUrl) config.turnConfig = [{ urls: band.turnUrl, username: band.turnUsername, credential: band.turnCredential }];
  return config;
}

export const settings = loadSettings();
export function saveSettings() {
  try { globalThis.localStorage.setItem(storageKey, JSON.stringify(settings)); return true; }
  catch (error) { console.error('Could not save settings:', error); return false; }
}

export function resetSettings() {
  try { globalThis.localStorage.removeItem(storageKey); return true; }
  catch (error) { console.error('Could not reset settings:', error); return false; }
}

export function routeProgramChange(program, arranger) {
  if (!arranger.getState().isPlaying) return;
  const index = settings.programs.indexOf(program);
  if (index < 0) return;
  if (index < 8) arranger.setVariation(index);
  else if (index < 12) arranger.playFill(index - 8);
  else arranger.playBreak(index - 12);
}

export function applyChordSettings() {
  for (const [mask, chord] of Object.entries(settings.chords)) guitarChords[mask] = [...chord];
}
