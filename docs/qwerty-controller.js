import { keyboardChordKeys, keyboardModifiers, keyboardBassThirdKeys, keyboardBassFifthKeys } from './guitar-voicing.js';
import { settings } from './settings.js';

const chordCodes = keyboardChordKeys.map(([code]) => code);
const arrows = { ArrowUp: 'up', ArrowDown: 'down' };
const modeKeys = { Delete: 1, Home: 2, End: 4, PageUp: 8, PageDown: 16 };
const directActions = { ArrowLeft: 'previous', ArrowRight: 'next', Insert: 'toggleBank', Enter: 'startEnd', Escape: 'stop', Backspace: 'fill' };
const numberCommands = Array.of(1, 2, 4, 8, 16, 3, 5, 12, 24, 31);
const muteCommands = Array.of(7, 14, 28, 25, 19);
const modifiers = Array.of('ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight', 'AltLeft', 'AltRight');
const columnFor = code => {
  const chord = chordCodes.indexOf(code);
  if (chord !== -1) return chord % 12;
  const third = keyboardBassThirdKeys.indexOf(code);
  return third !== -1 ? third : keyboardBassFifthKeys.indexOf(code);
};

export function isKeyboardPerformanceEvent(event) {
  if (!event || typeof event !== 'object') return false;
  switch (event.type) {
    case 'chord': return Number.isInteger(event.value) && (event.value === 0 || (event.value >= 32 && event.value < 32 + chordCodes.length * keyboardModifiers.length));
    case 'strum':
      return (event.value === 'up' || event.value === 'down') &&
        (event.velocity === undefined || (Number.isInteger(event.velocity) && event.velocity >= 1 && event.velocity <= 127));
    case 'release': case 'startEnd': case 'stop': case 'next': case 'previous': case 'toggleBank':
    case 'break': case 'fill': case 'tap': case 'transposeDown': case 'transposeUp':
    case 'octaveDown': case 'octaveUp': return true;
    case 'variation': return Number.isInteger(event.value) && event.value >= 0 && event.value < 8;
    case 'registration': return Number.isInteger(event.value) && event.value >= 1 && event.value <= 20;
    case 'command': return Number.isInteger(event.value) && event.value >= 0 && event.value <= 31;
    default: return false;
  }
}

export class QwertyController {
  constructor(handlers, target = document, blurTarget = globalThis.window) {
    this.handlers = handlers;
    this.target = target;
    this.blurTarget = blurTarget;
    this.enabled = false;
    this.held = new Set();
    this.pressedCodes = new Map();
    this.commandKeys = new Set();
    this.down = event => this.keyDown(event);
    this.up = event => this.keyUp(event);
    this.blur = () => this.clear();
  }

  setEnabled(enabled) {
    if (this.enabled === enabled) return;
    this.enabled = enabled;
    if (enabled) {
      this.target.addEventListener('keydown', this.down);
      this.target.addEventListener('keyup', this.up);
      this.blurTarget.addEventListener('blur', this.blur);
    } else {
      this.clear();
      this.target.removeEventListener('keydown', this.down);
      this.target.removeEventListener('keyup', this.up);
      this.blurTarget.removeEventListener('blur', this.blur);
    }
  }

  send(type, value, extra = {}) { this.handlers.onEvent({ type, value, ...extra }); }

  updateChord() {
    const codes = [...this.held];
    const column = columnFor(codes.filter(code => columnFor(code) !== -1).at(-1));
    if (column === -1) { this.send('chord', 0); return; }
    const major = this.held.has(chordCodes[column]);
    const minor = this.held.has(chordCodes[column + 12]);
    const third = this.held.has(keyboardBassThirdKeys[column]);
    const fifth = this.held.has(keyboardBassFifthKeys[column]);
    const lastChord = codes.filter(code => code === chordCodes[column] || code === chordCodes[column + 12]).at(-1);
    const useMinor = minor && (!major || lastChord === chordCodes[column + 12]);
    let chordIndex = column + (useMinor ? 12 : 0), variant = 0;
    if (major && minor) { chordIndex = column; variant = 3; }
    else if (third && fifth) { chordIndex = column; variant = 4; }
    else if (fifth && (major || minor)) variant = 6;
    else if (third && minor) { chordIndex = column + 12; variant = 5; }
    else if (third && major) { chordIndex = column; variant = 1; }
    else if (third) { chordIndex = column; variant = 2; }
    else if (fifth) { chordIndex = column; variant = 5; }
    this.send('chord', 32 + chordIndex * keyboardModifiers.length + variant);
  }

  keyDown(event) {
    const assigned = Object.values(settings.keys).includes(event.code);
    const physical = event.code === 'IntlHash' && !assigned ? 'Backslash' : event.code;
    const code = Object.keys(settings.keys).find(key => settings.keys[key] === physical) || (Object.hasOwn(settings.keys, physical) ? '' : physical);
    if (event.isComposing || event.metaKey) return;

    const target = event.target;
    if (target?.isContentEditable || target?.closest?.('input, textarea, select, [contenteditable="true"]')) return;
    if (event.repeat || this.pressedCodes.has(event.code) || this.held.has(code)) {
      if (this.pressedCodes.has(event.code) || this.held.has(code)) event.preventDefault();
      return;
    }
    if (code === 'Enter' && target?.closest?.('button, a, [role="button"]')) return;

    const shifted = this.held.has('ShiftLeft') || this.held.has('ShiftRight');
    const controlled = this.held.has('ControlLeft') || this.held.has('ControlRight');
    const alt = this.held.has('AltLeft') || this.held.has('AltRight');
    const numberIndex = keyboardBassThirdKeys.indexOf(code);
    let handled = true;

    if (modifiers.includes(code)) {
      this.held.add(code);
    } else if (numberIndex !== -1 && (shifted || controlled || alt)) {
      this.commandKeys.add(event.code);
      this.pressedCodes.set(event.code, code);
      const number = numberIndex + 1;
      if (shifted && controlled && !alt && number <= 10) this.send('registration', number + 10);
      else if (!shifted && !controlled && alt && number <= 10) this.send('registration', number);
      else if (controlled && !shifted && !alt && muteCommands[number - 1]) this.send('command', muteCommands[number - 1]);
      else if (shifted && !controlled && !alt) {
        if (numberCommands[number - 1]) this.send('command', numberCommands[number - 1]);
        else this.send(number === 11 ? 'tap' : 'break');
      }
    } else if (columnFor(code) !== -1) {
      this.held.add(code);
      this.updateChord();
    } else if (arrows[code] && shifted && !controlled && !alt) {
      this.commandKeys.add(event.code);
      this.pressedCodes.set(event.code, code);
      this.send(code === 'ArrowUp' ? 'octaveUp' : 'octaveDown');
    } else if (arrows[code]) {
      this.held.add(code);
      const analogVel = this.handlers.getAnalogVelocity?.(event.code);
      this.send('strum', arrows[code], Number.isInteger(analogVel) ? { velocity: analogVel } : {});
    } else if (Object.hasOwn(modeKeys, code)) {
      this.held.add(code);
      this.send('command', modeKeys[code]);
    } else if (Object.hasOwn(directActions, code)) {
      if (code === 'ArrowLeft' || code === 'ArrowRight' || code === 'Insert' || code === 'Backspace') this.held.add(code);
      this.send(directActions[code]);
    } else {
      handled = false;
    }
    if (handled) {
      if (this.held.has(code)) this.pressedCodes.set(event.code, code);
      event.preventDefault();
    }
  }

  keyUp(event) {
    const code = this.pressedCodes.get(event.code);
    this.pressedCodes.delete(event.code);
    if (this.commandKeys.delete(event.code)) { event.preventDefault(); return; }
    if (!this.held.delete(code)) return;
    event.preventDefault();
    if (columnFor(code) !== -1) this.updateChord();
    else if (arrows[code] && ![...this.held].some(key => arrows[key])) this.send('release');
  }

  clear() {
    this.held.clear();
    this.pressedCodes.clear();
    this.commandKeys.clear();
    this.send('chord', 0);
    this.send('release');
    this.send('command', 0);
  }
}
