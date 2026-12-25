// docs/band-performance.js
import { isKeyboardPerformanceEvent } from './qwerty-controller.js';
const STATE_KINDS = Array.of('voices', 'transport', 'mixer', 'rig', 'wam');

export function createBandPerformance({ guitar, midi, getState, send, report, applyLeaderState, applyChordProEvent = () => {}, applyLiberLiveEvent = () => {}, assetSync, onRemoteMidi = () => {} }) {
  let latestGuitar = Array.of(), latestKeyboardChord = 0, latestKeyboardStrum = null, latestKeyboardVelocity = null, stateQueues = {}, stateRevisions = {};
  let performanceQueue = Promise.resolve();
  const heldMidi = new Map();

  return {
    resetQueues() {
      stateQueues = Object.fromEntries(STATE_KINDS.map(k => Array.of(k, Promise.resolve())));
      stateRevisions = Object.fromEntries(STATE_KINDS.map(k => Array.of(k, 0)));
    },
    resetNotes() { latestGuitar = Array.of(); latestKeyboardChord = 0; latestKeyboardStrum = null; latestKeyboardVelocity = null; heldMidi.clear(); },
    async sendSnapshotTo(peerId, role, action, perfAction, getLeaderState) {
      const { leader } = getState();
      if (leader) {
        for (const kind of STATE_KINDS) {
          const v = await getLeaderState(kind);
          if (v) send(action, { type: 'state', kind, value: v }, { target: peerId });
          assetSync.sendInventory(kind, peerId);
        }
      }
      if (role === 'guitar' && latestGuitar.length) send(perfAction, { role: 'guitar', buttons: latestGuitar }, { target: peerId });
      if (role === 'guitar' && latestKeyboardChord) {
        send(perfAction, { role: 'guitar', keyboard: { type: 'chord', value: latestKeyboardChord } }, { target: peerId });
        if (latestKeyboardStrum) {
          const strumEvent = { type: 'strum', value: latestKeyboardStrum };
          if (Number.isInteger(latestKeyboardVelocity)) strumEvent.velocity = latestKeyboardVelocity;
          send(perfAction, { role: 'guitar', keyboard: strumEvent }, { target: peerId });
        }
      }
      if (role === 'midi') for (const [n, v] of heldMidi) send(perfAction, { role: 'midi', bytes: Array.of(v.status, n, v.velocity), device: v.device }, { target: peerId });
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
    async handlePerformance(data, peerId, ready, assignments, leaderPeer) {
      if (!ready || !data || typeof data !== 'object') return;
      if (data.role === 'chordpro') {
        if (peerId === leaderPeer && validateChordProEvent(data.event)) {
          performanceQueue = performanceQueue.then(async () => {
            if (getState().leaderPeer === peerId) await applyChordProEvent(data.event);
          }).catch(err => report(`Band ChordPro event failed: ${err.message}`));
          await performanceQueue;
        }
        return;
      }
      if (data.role === 'guitar' && data.liberLive) {
        if (assignments[peerId] !== 'guitar' || !validateLiberLiveEvent(data.liberLive)) return;
        performanceQueue = performanceQueue.then(() => assignments[peerId] === 'guitar' ? applyLiberLiveEvent(data.liberLive) : undefined)
          .catch(err => report(`Band LiberLive event failed: ${err.message}`));
        await performanceQueue;
        return;
      }
      if (assignments[peerId] !== data.role) return;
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
    sendGuitar(perfAction, buttons) { latestGuitar = buttons; latestKeyboardChord = 0; latestKeyboardStrum = null; latestKeyboardVelocity = null; send(perfAction, { role: 'guitar', buttons }); },
    sendKeyboard(perfAction, event) {
      if (!isKeyboardPerformanceEvent(event)) return;
      latestGuitar = Array.of();
      if (event.type === 'chord') latestKeyboardChord = event.value;
      if (event.type === 'strum') {
        latestKeyboardStrum = event.value;
        latestKeyboardVelocity = Number.isInteger(event.velocity) ? event.velocity : null;
      }
      if (event.type === 'release' || event.type === 'stop' || (event.type === 'command' && (event.value === 0 || event.value === 31))) {
        latestKeyboardStrum = null;
        latestKeyboardVelocity = null;
      }
      send(perfAction, { role: 'guitar', keyboard: event });
    },
    sendLiberLive(perfAction, event) {
      if (validateLiberLiveEvent(event)) send(perfAction, { role: 'guitar', liberLive: event });
    },
    sendChordPro(perfAction, event) {
      if (validateChordProEvent(event)) send(perfAction, { role: 'chordpro', event });
    },
    sendMidi(perfAction, status, note, velocity, device) {
      if ((status & 0xf0) === 0x90 && velocity > 0) heldMidi.set(note, { status, velocity, device });
      else if ((status & 0xf0) === 0x80 || ((status & 0xf0) === 0x90 && velocity === 0)) heldMidi.delete(note);
      send(perfAction, { role: 'midi', bytes: Array.of(status, note ?? 0, velocity ?? 0), device });
    }
  };
}

const CHORDPRO_COMMANDS = new Set(Array.of(
  'IA', 'IB', 'IC', 'ID', 'MA', 'MB', 'MC', 'MD', 'ME', 'MF', 'MG', 'MH',
  'FA', 'FB', 'FC', 'FD', 'BR', 'EA', 'EB', 'EC', 'ED'
));

function validateChordProEvent(event) {
  return Boolean(event && typeof event === 'object' &&
    Number.isInteger(event.slideIndex) && event.slideIndex >= 0 && event.slideIndex < 10000 &&
    Array.isArray(event.commands) && event.commands.length <= 16 &&
    event.commands.every(command => CHORDPRO_COMMANDS.has(command)) &&
    typeof event.isBarDownbeat === 'boolean' &&
    (event.chord === null || (event.chord && typeof event.chord === 'object' &&
      typeof event.chord.symbol === 'string' && event.chord.symbol.length <= 32 &&
      typeof event.chord.ketronType === 'string' && event.chord.ketronType.length <= 24 &&
      Number.isInteger(event.chord.rootPitch) && event.chord.rootPitch >= 0 && event.chord.rootPitch < 12 &&
      Number.isInteger(event.chord.bassPitch) && event.chord.bassPitch >= 0 && event.chord.bassPitch < 12)));
}

function validateLiberLiveEvent(event) {
  if (!event || typeof event !== 'object') return false;
  if (event.type === 'release') return true;
  if (event.type === 'keyboard') return isKeyboardPerformanceEvent(event.event);
  if (event.type === 'key') return Number.isInteger(event.semitone) && event.semitone >= 0 && event.semitone < 12;
  return event.type === 'chord' && (event.direction === 'up' || event.direction === 'down') &&
    Array.isArray(event.chord) && event.chord.length === 3 &&
    typeof event.chord[0] === 'string' && event.chord[0].length <= 24 &&
    event.chord.slice(1).every(value => Number.isInteger(value) && value >= 0 && value < 12);
}
