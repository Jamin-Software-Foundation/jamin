import { keyboardChordKeys, keyboardModifiers } from './guitar-voicing.js';
import { settings } from './settings.js';

const chordCodes = keyboardChordKeys.map(([code]) => code);
const arrows = { ArrowUp: 'up', ArrowDown: 'down' };
const extraCommands = { Comma: 'break', Period: 'fill', Slash: 'tap', Minus: 'transposeDown', Equal: 'transposeUp' };
const modeKeys = { Delete: 1, Home: 2, End: 4, PageUp: 8, PageDown: 16 };
const directActions = { ArrowLeft: 'previous', ArrowRight: 'next', Insert: 'toggleBank', Enter: 'startEnd', Escape: 'stop', Backspace: 'fill' };

export function isKeyboardPerformanceEvent(event) {
  if (!event || typeof event !== 'object') return false;
  switch (event.type) {
    case 'chord': return Number.isInteger(event.value) && (event.value === 0 || (event.value >= 32 && event.value < 32 + chordCodes.length * keyboardModifiers.length));
    case 'strum': return event.value === 'up' || event.value === 'down';
    case 'release': case 'startEnd': case 'stop': case 'next': case 'previous': case 'toggleBank':
    case 'break': case 'fill': case 'tap': case 'transposeDown': case 'transposeUp': return true;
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

  send(type, value) { this.handlers.onEvent({ type, value }); }

  updateChord() {
    const codes = [...this.held];
    const chord = codes.filter(code => chordCodes.includes(code)).at(-1);
    const modifier = codes.filter(code => keyboardModifiers.includes(code)).at(-1) || 'none';
    this.send('chord', chord ? 32 + chordCodes.indexOf(chord) * keyboardModifiers.length + keyboardModifiers.indexOf(modifier) : 0);
  }

  isAltGrActive(event) {
    return this.held.has('AltRight') || Boolean(event.getModifierState?.('AltGraph'));
  }

  keyDown(event) {
    const assigned = Object.values(settings.keys).includes(event.code);
    const physical = event.code === 'IntlHash' && !assigned ? 'Backslash' : event.code;
    const code = Object.keys(settings.keys).find(key => settings.keys[key] === physical) || (Object.hasOwn(settings.keys, physical) ? '' : physical);
    const altGr = code === 'AltRight' || this.isAltGrActive(event);
    if (event.isComposing || event.metaKey || (!altGr && (event.ctrlKey || event.altKey))) return;

    const target = event.target;
    if (target?.isContentEditable || target?.closest?.('input, textarea, select, [contenteditable="true"]')) return;
    if (event.repeat || this.held.has(code)) {
      if (this.held.has(code) || /^Digit[0-9]$/.test(code)) event.preventDefault();
      return;
    }
    if (code === 'Enter' && target?.closest?.('button, a, [role="button"]')) return;

    const digit = /^Digit([0-9])$/.exec(code);
    const shifted = this.held.has('ShiftLeft') || this.held.has('ShiftRight');
    const commandMode = this.held.has('KeyM');
    let handled = true;

    if (code === 'AltRight' || code === 'ShiftLeft' || code === 'ShiftRight') {
      this.held.add(code);
    } else if (chordCodes.includes(code) || keyboardModifiers.includes(code)) {
      this.held.add(code);
      this.updateChord();
    } else if (arrows[code]) {
      this.held.add(code);
      this.send('strum', arrows[code]);
    } else if (code === 'KeyM') {
      this.held.add(code);
    } else if (Object.hasOwn(modeKeys, code)) {
      this.held.add(code);
      this.send('command', modeKeys[code]);
    } else if (digit) {
      const number = Number(digit[1]) || 10;
      if (altGr) {
        if (commandMode) this.send('registration', number + (shifted ? 10 : 0));
        else if (number <= 8 && !shifted) this.send('variation', number - 1);
      } else if (commandMode && shifted) {
        if (number === 1) this.send('command', 31);
        else if (number === 2) this.send('tap');
      } else {
        this.send('command', number + (commandMode ? 20 : shifted ? 10 : 0));
      }
    } else if (commandMode && extraCommands[code]) {
      this.send(extraCommands[code]);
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
    if (!this.held.delete(code)) return;
    event.preventDefault();
    if (chordCodes.includes(code) || keyboardModifiers.includes(code)) this.updateChord();
    else if (arrows[code] && ![...this.held].some(key => arrows[key])) this.send('release');
  }

  clear() {
    this.held.clear();
    this.pressedCodes.clear();
    this.send('chord', 0);
    this.send('release');
    this.send('command', 0);
  }
}
