// docs/webhid-keyboard.js

const HID_USAGE_TO_CODE = {
  0x04: 'KeyA', 0x05: 'KeyB', 0x06: 'KeyC', 0x07: 'KeyD', 0x08: 'KeyE',
  0x09: 'KeyF', 0x0A: 'KeyG', 0x0B: 'KeyH', 0x0C: 'KeyI', 0x0D: 'KeyJ',
  0x0E: 'KeyK', 0x0F: 'KeyL', 0x10: 'KeyM', 0x11: 'KeyN', 0x12: 'KeyO',
  0x13: 'KeyP', 0x14: 'KeyQ', 0x15: 'KeyR', 0x16: 'KeyS', 0x17: 'KeyT',
  0x18: 'KeyU', 0x19: 'KeyV', 0x1A: 'KeyW', 0x1B: 'KeyX', 0x1C: 'KeyY',
  0x1D: 'KeyZ', 0x1E: 'Digit1', 0x1F: 'Digit2', 0x20: 'Digit3', 0x21: 'Digit4',
  0x22: 'Digit5', 0x23: 'Digit6', 0x24: 'Digit7', 0x25: 'Digit8', 0x26: 'Digit9',
  0x27: 'Digit0', 0x28: 'Enter', 0x29: 'Escape', 0x2A: 'Backspace', 0x2B: 'Tab',
  0x2C: 'Space', 0x2D: 'Minus', 0x2E: 'Equal', 0x2F: 'BracketLeft', 0x30: 'BracketRight',
  0x31: 'Backslash', 0x32: 'IntlHash', 0x33: 'Semicolon', 0x34: 'Quote',
  0x35: 'Backquote', 0x36: 'Comma', 0x37: 'Period', 0x38: 'Slash',
  0x3A: 'F1', 0x3B: 'F2', 0x3C: 'F3', 0x3D: 'F4', 0x3E: 'F5', 0x3F: 'F6',
  0x40: 'F7', 0x41: 'F8', 0x42: 'F9', 0x43: 'F10', 0x44: 'F11', 0x45: 'F12',
  0x49: 'Insert', 0x4A: 'Home', 0x4B: 'PageUp', 0x4C: 'Delete', 0x4D: 'End',
  0x4E: 'PageDown', 0x4F: 'ArrowRight', 0x50: 'ArrowLeft', 0x51: 'ArrowDown', 0x52: 'ArrowUp',
  0x64: 'IntlBackslash', 0xE0: 'ControlLeft', 0xE1: 'ShiftLeft', 0xE2: 'AltLeft',
  0xE4: 'ControlRight', 0xE5: 'ShiftRight', 0xE6: 'AltRight'
};

const ANALOG_FILTERS = Array.of(
  { usagePage: 0xFF54 },
  { usagePage: 0xFF55 },
  { usagePage: 0xFF60, usage: 0x0061 }
);

export function depthSpeedToMidiVelocity(dtMs) {
  if (!Number.isFinite(dtMs) || dtMs <= 4) return 127;
  if (dtMs >= 85) return 24;
  const norm = 1 - (dtMs - 4) / (85 - 4);
  return Math.round(24 + Math.pow(norm, 1.35) * (127 - 24));
}

export class WebHidKeyboardAdapter {
  constructor({ onAnalogVelocity = () => {}, onPressure = () => {}, onStatus = () => {} } = {}) {
    this.onAnalogVelocity = onAnalogVelocity;
    this.onPressure = onPressure;
    this.onStatus = onStatus;
    this.device = null;
    this.keyStates = new Map();
    this.handleReport = event => this.parseInputReport(event);
  }

  isSupported() {
    return Boolean(globalThis.navigator?.hid?.requestDevice);
  }

  isConnected() {
    return Boolean(this.device?.opened);
  }

  async connect() {
    if (!this.isSupported()) {
      this.onStatus('WebHID is not supported in this browser (use Chrome or Edge).');
      return false;
    }
    try {
      const devices = await globalThis.navigator.hid.requestDevice({ filters: ANALOG_FILTERS });
      const target = devices?.at(0);
      if (!target) return false;
      if (this.device) await this.disconnect();
      if (!target.opened) await target.open();
      this.device = target;
      this.device.addEventListener('inputreport', this.handleReport);
      this.onStatus(`HE Keyboard connected: ${target.productName || 'WebHID Device'}`);
      return true;
    } catch (error) {
      this.onStatus(`HE Keyboard connection failed: ${error.message}`);
      return false;
    }
  }

  async disconnect() {
    if (!this.device) return;
    this.device.removeEventListener('inputreport', this.handleReport);
    try { if (this.device.opened) await this.device.close(); } catch {}
    this.device = null;
    this.keyStates.clear();
    this.onStatus('HE Keyboard disconnected.');
  }

  getPendingVelocity(code) {
    return this.keyStates.get(code)?.velocity ?? null;
  }

  processKeyDepth(code, depthNorm, nowMs = performance.now()) {
    if (!code) return;
    let state = this.keyStates.get(code);
    if (!state) {
      state = { armedAt: null, active: false, velocity: null };
      this.keyStates.set(code, state);
    }

    if (depthNorm >= 0.08 && !state.active && state.armedAt === null) {
      state.armedAt = nowMs;
    }

    if (depthNorm >= 0.42 && !state.active) {
      const dt = state.armedAt !== null ? nowMs - state.armedAt : 20;
      state.active = true;
      state.velocity = depthSpeedToMidiVelocity(dt);
      this.onAnalogVelocity(code, state.velocity);
    } else if (state.active && depthNorm > 0.42) {
      const pressure = Math.round(((depthNorm - 0.42) / 0.58) * 127);
      this.onPressure(code, Math.max(0, Math.min(127, pressure)));
    } else if (depthNorm < 0.30 && (state.active || state.armedAt !== null)) {
      state.active = false;
      state.armedAt = null;
      state.velocity = null;
    }
  }

  parseInputReport(event) {
    const view = event.data;
    if (!view || view.byteLength < 3) return;
    const now = performance.now();
    const seen = new Set();

    for (let offset = 0; offset + 2 < view.byteLength; offset += 3) {
      const usage = view.getUint16(offset, false);
      const rawDepth = view.getUint8(offset + 2);
      if (usage === 0) break;
      const code = HID_USAGE_TO_CODE[usage & 0xFF];
      if (code) {
        seen.add(code);
        this.processKeyDepth(code, rawDepth / 255, now);
      }
    }

    for (const [code, state] of this.keyStates.entries()) {
      if (!seen.has(code) && (state.active || state.armedAt !== null)) {
        this.processKeyDepth(code, 0, now);
      }
    }
  }
}

const globalAdapter = new WebHidKeyboardAdapter();

export function getGlobalWebHidKeyboard() {
  return globalAdapter;
}

export async function connectGlobalWebHidKeyboard(onStatus) {
  if (onStatus) globalAdapter.onStatus = onStatus;
  return globalAdapter.connect();
}

export async function disconnectGlobalWebHidKeyboard(onStatus) {
  if (onStatus) globalAdapter.onStatus = onStatus;
  return globalAdapter.disconnect();
}
