// docs/liberlive-ble.js
const SERVICE_UUID = '000000ff-0000-1000-8000-00805f9b34fb';

// Maps LiberLive C1 touch pad bytes [b2, b3, b4] to Jamin [quality, rootOffset, bassOffset]
const CHORD_BYTE4_MAP = {
  1:   ['Min',  7, 7],   // 5m
  2:   ['Maj', 10, 10],  // 7b
  4:   ['Min',  9, 9],   // 6m
  8:   ['Maj',  7, 7],   // 5
  16:  ['Maj',  0, 0],   // 1
  32:  ['Maj',  5, 5],   // 4
  64:  ['Min',  2, 2],   // 2m
  128: ['Min',  4, 4]    // 3m
};

const CHORD_BYTE3_MAP = {
  1:   ['Maj',  2, 2],   // 2
  2:   ['Maj',  4, 4],   // 3
  4:   ['Maj',  6, 6],   // 5b
  8:   ['Maj',  9, 9],   // 6
  16:  ['Maj',  7, 11],  // 5/7
  32:  ['Maj',  0, 4],   // 1/3
  64:  ['Maj',  5, 9],   // 4/6
  128: ['Min',  5, 5]    // 4m
};

const CHORD_BYTE2_MAP = {
  8:   ['Maj', 11, 11],  // 7
  16:  ['Maj',  9, 9],   // 6
  32:  ['Sus4', 7, 7],   // 5sus
  64:  ['Sus4', 0, 0],   // 1sus
  128: ['Maj',  3, 3]    // 3b
};

// Maps LiberLive C1 key byte (data[1] = 0..6 for C, D, E, F, G, A, B) to semitone index
const LIBER_KEY_TO_SEMITONE = Array.of(0, 2, 4, 5, 7, 9, 11);
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

function resolveChord(data) {
  return CHORD_BYTE4_MAP[data.at(4)]
    || CHORD_BYTE3_MAP[data.at(3)]
    || CHORD_BYTE2_MAP[data.at(2)]
    || null;
}

export function initLiberLive({ arranger, strummer, getAudio = () => null, getRegs, logger, onBandEvent = () => {}, onDisconnect = () => {} }) {
  let liberDevice = null;
  let generation = 0;
  let lastSyncedKey = null;

  function syncSongKey(keyByte) {
    const semitone = LIBER_KEY_TO_SEMITONE[keyByte];
    if (semitone === undefined || semitone === lastSyncedKey) return;
    lastSyncedKey = semitone;

    const keyInput = document.getElementById('ctrl-key');
    const targetName = NOTE_NAMES.at(semitone);
    onBandEvent({ type: 'key', semitone });
    if (keyInput && keyInput.value !== targetName) {
      keyInput.value = targetName;
      keyInput.dispatchEvent(new Event('change'));
    } else if (strummer) {
      strummer.transpose = semitone;
      strummer.emitState();
    }
  }

  async function setupDevice(device, request) {
    device.addEventListener('gattserverdisconnected', () => {
      if (liberDevice !== device) return;
      liberDevice = null;
      lastSyncedKey = null;
      strummer?.stop();
      onDisconnect();
      logger(`Bluetooth device ${device.name || 'LiberLive C1'} disconnected.`);
    });

    const server = await device.gatt.connect();
    if (request !== generation) { device.gatt.disconnect(); return; }
    const services = await server.getPrimaryServices();

    for (const service of services) {
      if (request !== generation) return;
      const characteristics = await service.getCharacteristics();

      for (const char of characteristics) {
        if (request !== generation) return;
        if (!char.properties.notify) continue;

        let haveFired = false;
        const notifier = await char.startNotifications();

        notifier.addEventListener('characteristicvaluechanged', (evt) => {
          if (request !== generation) return;
          const data = new Uint8Array(evt.target.value.buffer);
          if (data.length < 6) return;

          const state = arranger.getState();
          const paddleByte = data.at(5);

          // Reset edge trigger and release non-held guitar/pad voices when paddle returns to neutral
          if (paddleByte === 0) {
            if (haveFired) {
              haveFired = false;
              if (strummer && !strummer.autoHold) {
                strummer.stop();
                onBandEvent({ type: 'release' });
              }
            }
            // Song key / capo sync while paddle is neutral (bytes 0..6 = C..B)
            if (data.at(1) <= 6) {
              syncSongKey(data.at(1));
            }
          }

          const chord = resolveChord(data);

          // Tempo Pad registration recall (1–7) when stopped and paddle is neutral
          if (data.at(1) >= 16 && !state.isPlaying && paddleByte === 0) {
            const regIndex = [2, 4, 8, 16, 32, 64, 128].indexOf(data.at(4));
            if (regIndex !== -1) {
              const slot = regIndex + 1;
              const regs = getRegs();
              if (regs && !regs.isRecalling()) {
                const regSelect = document.getElementById('reg-select');
                if (regSelect) regSelect.selectedIndex = slot - 1;
                onBandEvent({ type: 'keyboard', event: { type: 'registration', value: slot } });
                regs.recall(slot);
              }
            }
            return;
          }

          let paddleMoved = false;
          let action = null;
          let direction = 'down';

          // Paddle A + B: Start / Stop Arranger
          if (paddleByte === 15) {
            paddleMoved = true;
            if (data.at(10) < 48 || data.at(10) > 58) action = 'startStop';
          }
          // Paddle A: Strum Up/Down (with chord) or Prev/Next Variation (without chord)
          else if (paddleByte === 12) {
            paddleMoved = true;
            if (data.at(9) < 48) { action = chord ? 'strum' : 'prevVar'; direction = 'up'; }
            else if (data.at(9) > 58) { action = chord ? 'strum' : 'nextVar'; direction = 'down'; }
          }
          // Paddle B: Strum Up/Down (with chord) or Break/Fill (without chord)
          else if (paddleByte === 3) {
            paddleMoved = true;
            if (data.at(10) < 48) { action = chord ? 'strum' : 'break'; direction = 'up'; }
            else if (data.at(10) > 58) { action = chord ? 'strum' : 'fill'; direction = 'down'; }
          }

          if (paddleMoved && !haveFired && action) {
            haveFired = true;
            if (action === 'startStop') {
              onBandEvent({ type: 'keyboard', event: { type: 'startEnd' } });
              arranger.toggleStartEnd();
            } else if (action === 'prevVar') {
              onBandEvent({ type: 'keyboard', event: { type: 'previous' } });
              arranger.prevVar();
            } else if (action === 'nextVar') {
              onBandEvent({ type: 'keyboard', event: { type: 'next' } });
              arranger.nextVar();
            } else if (action === 'break') {
              onBandEvent({ type: 'keyboard', event: { type: 'break' } });
              arranger.playBreak();
            } else if (action === 'fill') {
              onBandEvent({ type: 'keyboard', event: { type: 'fill' } });
              arranger.playFill(Math.max(0, state.currentVariation));
            } else if (action === 'strum' && chord) {
              onBandEvent({ type: 'chord', chord, direction });
              const ctx = getAudio();
              if (ctx && strummer && strummer.clock.audioCtx !== ctx) strummer.setAudioContext(ctx);
              arranger.requestVariation();
              arranger.changeChord(chord.at(0), chord.at(1), chord.at(2));
              strummer?.setExternalChord(chord, {
                playVoice1: true,
                playVoice2: true,
                isBarDownbeat: direction === 'down'
              });
            }
          }
        });
      }
    }

    if (request === generation) logger(`Connected to ${device.name || 'LiberLive C1'}.`);
  }

  async function connect() {
    if (!navigator.bluetooth) {
      logger('Web Bluetooth is not supported in this browser.');
      return false;
    }
    const request = ++generation;
    try {
      const device = await navigator.bluetooth.requestDevice({
        filters: [{ services: [SERVICE_UUID] }]
      });
      if (request !== generation) return false;
      liberDevice = device;
      await setupDevice(device, request);
      if (request !== generation) { device.gatt.disconnect(); return false; }
      return true;
    } catch (err) {
      if (request === generation) {
        liberDevice?.gatt?.disconnect();
        liberDevice = null;
        logger(`LiberLive C1 connection failed: ${err.message}`);
      }
      return false;
    }
  }

  function disconnect() {
    generation++;
    lastSyncedKey = null;
    strummer?.stop();
    const device = liberDevice;
    liberDevice = null;
    device?.gatt?.disconnect();
  }

  return { connect, disconnect };
}
