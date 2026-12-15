// neouke-ble.js
const CHORD_NOTE_MAP = {
  19: ['Maj', 11, 11], // 7
  20: ['Maj', 10, 10], // 7b
  127: ['Maj', 8, 8], // 6b
  15: ['Min', 9, 9],  // 6m
  16: ['Min', 9, 9],  // 6m
  17: ['Maj', 9, 9],  // 6
  13: ['Maj', 7, 7],  // 5
  12: ['Sus4', 7, 7], // 5sus
  14: ['Maj', 7, 11], // 5/7
  1:  ['Maj', 0, 0],  // 1
  0:  ['Sus4', 0, 0], // 1sus
  2:  ['Maj', 0, 4],  // 1/3
  10: ['Maj', 5, 5],  // 4
  9:  ['Maj', 5, 9],  // 4/6
  3:  ['Min', 2, 2],  // 2m
  4:  ['Min', 2, 2],  // 2m
  5:  ['Maj', 2, 2],  // 2
  11: ['Min', 5, 5],  // 4m
  6:  ['Min', 4, 4],  // 3m
  7:  ['Min', 4, 4],  // 3m
  8:  ['Maj', 4, 4],  // 3
  18: ['Maj', 6, 6]   // 5b
};

export function initNeoUke({ arranger, getRegs, logger, onDisconnect = () => {} }) {
  let neoukeDevice = null;
  let currentProject = 0;
  let generation = 0;

  async function setupDevice(device, request) {
    device.addEventListener('gattserverdisconnected', () => {
      if (neoukeDevice !== device) return;
      neoukeDevice = null;
      onDisconnect();
      logger(`Bluetooth device ${device.name || 'NeoUke'} disconnected.`);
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
        const notifier = await char.startNotifications();
        notifier.addEventListener('characteristicvaluechanged', (evt) => {
          if (request !== generation) return;
          const data = new Uint8Array(evt.target.value.buffer);
          const state = arranger.getState();

          // 7-byte SysEx: Variation / Fill or Registration Roller
          if (data.length === 7 && data.at(2) === 240 && data.at(6) === 247) {
            if (data.at(3) === 10) {
              if (data.at(4) === 1) arranger.nextVar();
              else if (data.at(4) === 0) arranger.playFill(Math.max(0, state.currentVariation));
            } else if ((data.at(3) === 2 || data.at(3) === 3) && !state.isPlaying) {
              const regs = getRegs();
              if (regs && !regs.isRecalling()) {
                currentProject = data.at(3) === 2
                  ? (currentProject + 1 > 20 ? 1 : currentProject + 1)
                  : Math.max(1, currentProject - 1);
                const regSelect = document.getElementById('reg-select');
                if (regSelect) regSelect.selectedIndex = currentProject - 1;
                regs.recall(currentProject);
              }
            }
          }
          // 13-byte SysEx: Start / Stop Arranger
          else if (data.length === 13 && data.at(2) === 240 && data.at(12) === 247) {
            arranger.toggleStartEnd();
          }
          // 11-byte Chord Key Press
          else if (data.length === 11 && data.at(8) === 144 && data.at(10) === 127) {
            const chord = CHORD_NOTE_MAP[data.at(9)];
            if (chord) {
              arranger.requestVariation();
              arranger.changeChord(chord.at(0), chord.at(1), chord.at(2));
            }
          }
        });
      }
    }
    if (request === generation) logger(`Connected to ${device.name || 'Sonicake NeoUke'}.`);
  }

  async function connect() {
    if (!navigator.bluetooth) { logger('Web Bluetooth is not supported in this browser.'); return false; }
    const request = ++generation;
    try {
      const device = await navigator.bluetooth.requestDevice({
        filters: [{ services: ['03b80e5a-ede8-4b33-a751-6ce34ec4c700'] }]
      });
      if (request !== generation) return false;
      neoukeDevice = device;
      await setupDevice(device, request);
      if (request !== generation) { device.gatt.disconnect(); return false; }
      return true;
    } catch (err) {
      if (request === generation) {
        neoukeDevice?.gatt?.disconnect();
        neoukeDevice = null;
        logger(`NeoUke connection failed: ${err.message}`);
      }
      return false;
    }
  }
  function disconnect() {
    generation++;
    const device = neoukeDevice;
    neoukeDevice = null;
    device?.gatt?.disconnect();
  }
  return { connect, disconnect };
}
