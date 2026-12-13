// band-performance.js
import { isKeyboardPerformanceEvent } from './qwerty-controller.js';
const STATE_KINDS = ['voices', 'transport', 'mixer', 'rig'];

export function createBandPerformance({ guitar, midi, getState, send, report, applyLeaderState, assetSync, onRemoteMidi = () => {} }) {
  let latestGuitar = [], latestKeyboardChord = 0, latestKeyboardStrum = null, stateQueues = {}, stateRevisions = {};
  const heldMidi = new Map();

  return {
    resetQueues() {
      stateQueues = Object.fromEntries(STATE_KINDS.map(k => [k, Promise.resolve()]));
      stateRevisions = Object.fromEntries(STATE_KINDS.map(k => [k, 0]));
    },
    resetNotes() { latestGuitar = []; latestKeyboardChord = 0; latestKeyboardStrum = null; heldMidi.clear(); },
    sendSnapshotTo(peerId, role, action, perfAction, getLeaderState) {
      const { leader } = getState();
      if (leader) {
        for (const kind of STATE_KINDS) {
          const v = getLeaderState(kind);
          if (v) send(action, { type: 'state', kind, value: v }, { target: peerId });
          assetSync.sendInventory(kind, peerId);
        }
      }
      if (role === 'guitar' && latestGuitar.length) send(perfAction, { role: 'guitar', buttons: latestGuitar }, { target: peerId });
      if (role === 'guitar' && latestKeyboardChord) {
        send(perfAction, { role: 'guitar', keyboard: { type: 'chord', value: latestKeyboardChord } }, { target: peerId });
        if (latestKeyboardStrum) send(perfAction, { role: 'guitar', keyboard: { type: 'strum', value: latestKeyboardStrum } }, { target: peerId });
      }
      if (role === 'midi') for (const [n, v] of heldMidi) send(perfAction, { role: 'midi', bytes: [v.status, n, v.velocity], device: v.device }, { target: peerId });
    },
    handleState(joined, token, peerId, data) {
      if (!STATE_KINDS.includes(data.kind)) return;
      const receivedAt = Date.now(), rev = ++stateRevisions[data.kind];
      stateQueues[data.kind] = stateQueues[data.kind].then(async () => {
        const isCur = () => {
          const s = getState();
          return s.room === joined && s.leaderPeer === peerId && s.session === token && stateRevisions[data.kind] === rev;
        };
        if (isCur()) await applyLeaderState(data.kind, data.value, receivedAt, isCur);
      }).catch(err => { assetSync.requestAssets(err.missing); report(`Band ${data.kind} sync failed: ${err.message}`); });
    },
    handlePerformance(data, peerId, ready, assignments) {
      if (!ready || !data || assignments[peerId] !== data.role) return;
      if (data.role === 'guitar' && Array.isArray(data.buttons) && data.buttons.length <= 32 && data.buttons.every(b => typeof b === 'boolean')) {
        if (!data.buttons.length) { guitar.strummer.stop(); guitar.strummer.gamepad.reset(); return; }
        guitar.strummer.setAudioContext(guitar.getAudio()); guitar.strummer.gamepad.update({ buttons: data.buttons.map(pressed => ({ pressed })) });
      } else if (data.role === 'guitar' && isKeyboardPerformanceEvent(data.keyboard)) {
        guitar.applyKeyboardEvent(data.keyboard);
      } else if (data.role === 'midi' && Array.isArray(data.bytes) && data.bytes.length === 3 && data.bytes.every((v, i) => Number.isInteger(v) && v >= 0 && v <= (i ? 127 : 255)) && typeof data.device === 'string') {
        midi.routeMidi(...data.bytes, data.device.slice(0, 100));
        onRemoteMidi(...data.bytes);
      }
    },
    sendGuitar(perfAction, buttons) { latestGuitar = buttons; latestKeyboardChord = 0; latestKeyboardStrum = null; send(perfAction, { role: 'guitar', buttons }); },
    sendKeyboard(perfAction, event) {
      if (!isKeyboardPerformanceEvent(event)) return;
      latestGuitar = [];
      if (event.type === 'chord') latestKeyboardChord = event.value;
      if (event.type === 'strum') latestKeyboardStrum = event.value;
      if (event.type === 'release' || event.type === 'stop' || (event.type === 'command' && (event.value === 0 || event.value === 31))) latestKeyboardStrum = null;
      send(perfAction, { role: 'guitar', keyboard: event });
    },
    sendMidi(perfAction, status, note, velocity, device) {
      if ((status & 0xf0) === 0x90 && velocity > 0) heldMidi.set(note, { status, velocity, device });
      else if ((status & 0xf0) === 0x80 || ((status & 0xf0) === 0x90 && velocity === 0)) heldMidi.delete(note);
      send(perfAction, { role: 'midi', bytes: [status, note ?? 0, velocity ?? 0], device });
    }
  };
}
