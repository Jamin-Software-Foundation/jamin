// band-session.js
import { joinRoom, roles } from './trystero-nostr.min.js';
import { createBandAudioIO } from './band-audio-io.js';
import { createBandAssetSync, isSafeAssetPath, missingAssetPaths } from './band-asset-sync.js';
import { createBandUI } from './band-ui.js';
import { createBandPerformance } from './band-performance.js';
import { createBandProtocol } from './band-protocol.js';
import { bandRoomConfig } from './settings.js';

export { isSafeAssetPath, missingAssetPaths };

export function initBandSession({ getAudio, ensureMixer, getRootDir, broadcaster, guitar, midi, registrations, logger, syncRig = () => {}, setBandMode = () => {}, onLeaderLeave = () => {}, getLeaderState = () => null, applyLeaderState = async () => {}, applyChordProEvent = async () => {}, applyLiberLiveEvent = async () => {}, listBandAssets = async () => [], getBandAssetPaths = async () => [], findMissingAssets = async () => [], storeBandAsset = async () => {}, onAssetsReceived = async () => {}, joinRoomFn = joinRoom, rolePlugin = roles }) {
  const resolveAudio = getAudio || guitar.getAudio;	
  let room = null, self = null, leader = false, leaderPeer = null, assignments = {};
  let action, performanceAction, chatAction, fileAction, session = 0, ready = false;

  const report = msg => { ui.report(msg); logger(msg); };
  const send = (ch, data, opts) => ch.send(data, opts).catch(err => report(`Band send failed: ${err.message}`));
  const getState = () => ({ room, session, leader, leaderPeer, action, performanceAction, fileAction, getLeaderState });
  const render = () => ui.render({ active: Boolean(room), ready, peerId: self?.peerId, assignments, onRoleReset: () => perf.resetNotes() });

  const ui = createBandUI({ guitar, midi, broadcaster, syncRig, onLeaveClick: leave,
    onJoinClick: () => (!room ? join(crypto.randomUUID(), true) : leader && self && ui.shareInvite(self.roomId)),
    onRoleChange: role => (leader ? assign(self.peerId, role) : leaderPeer && send(action, { type: 'request', role }, { target: leaderPeer })),
    onSendChat: text => Boolean(room && (send(chatAction, text), true))
  });

  const bandAudioIO = createBandAudioIO({ getAudio: resolveAudio, ensureMixer, getRootDir, report });
  const assetSync = createBandAssetSync({ report, send, getContext: getState, listBandAssets, getBandAssetPaths, findMissingAssets, storeBandAsset, onAssetsReceived, registrations });
  const perf = createBandPerformance({ guitar, midi, getState, send, report, applyLeaderState, applyChordProEvent, applyLiberLiveEvent, assetSync,
    onRemoteMidi: (...bytes) => broadcaster?.recordMidiNote?.(...bytes) });
  const onControl = createBandProtocol({ ui, assetSync, perf, registrations, send, report, assign, getState, setLeaderPeer: p => { leaderPeer = p; }, setReady: r => { ready = r; }, setAssignments: a => { assignments = a; }, render });

  function assign(peerId, role) {
    if (role && !Object.hasOwn(ui.ROLE_NAMES, role)) return;
    if (role && Object.entries(assignments).some(([id, v]) => id !== peerId && v === role)) {
      return peerId === self?.peerId ? report(`${ui.ROLE_NAMES[role]} is already in use.`) : send(action, { type: 'denied', role }, { target: peerId });
    }
    if (role) assignments[peerId] = role; else delete assignments[peerId];
    render(); send(action, { type: 'assignments', assignments });
  }

  async function leave() {
    const oldRoom = room; if (!oldRoom) return;
    session++; room = null; setBandMode(false); guitar.setEnabled(false); guitar.setKeyboardEnabled?.(false); midi.disconnectMidi(); syncRig();
    guitar.strummer.stop(); guitar.strummer.gamepad.reset();
    await bandAudioIO.deactivate(); ui.resetAll(); assetSync.reset(); perf.resetNotes();
    assignments = {}; self = null; leaderPeer = null; leader = false; ready = false; render();
    const url = new URL(location.href), hash = new URLSearchParams(url.hash.slice(1));
    hash.delete('band'); url.hash = hash.toString(); history.replaceState(null, '', url);
    try { await oldRoom.leave(); } catch (err) { return report(`Could not leave band: ${err.message}`); }
    report('Left the band session.');
  }

  async function join(roomId, isLeader) {
    if (room || registrations.isRecalling()) return report(room ? '' : 'Wait for registration recall to finish before joining a band.');
    const token = ++session; perf.resetQueues();
    ui.setJoinButton('Joining...', true); report('Joining band room...'); guitar.setEnabled(false); guitar.setKeyboardEnabled?.(false); midi.disconnectMidi();
    try {
      const joined = joinRoomFn({ ...bandRoomConfig(), identity: 'local', use: [rolePlugin(isLeader ? { selfAsAdmin: true } : {})] }, roomId);
      if (isLeader) ensureMixer();
      room = joined; leader = isLeader; ready = isLeader; ui.setRoom(joined, roomId, isLeader); setBandMode(true); render();

      await bandAudioIO.activate(joined);
      action = joined.makeAction('band-control'); performanceAction = joined.makeAction('band-play');
      chatAction = joined.makeAction('band-chat'); fileAction = joined.makeAction('band-file');
      assetSync.attachFileChannel(joined, fileAction);
      joined.onError(err => report(`Band connection: ${err.message || err.code}`));
      action.onMessage((data, ctx) => onControl(data, ctx, joined, token));
      performanceAction.onMessage((data, { peerId }) => perf.handlePerformance(data, peerId, ready, assignments, leaderPeer));
      chatAction.onMessage((text, { peerId }) => ui.onChatReceived(peerId, text));
      joined.onPeerStream((remote, { peerId }) => ui.attachPeerAudio(peerId, remote));
      joined.onPeerJoin(({ peerId, roles: peerRoles }) => {
        bandAudioIO.onPeerJoin(peerId);
        if (leader) send(action, { type: 'snapshot', assignments, registration: registrations.getLastRecalled() }, { target: peerId });
        else if (peerRoles?.includes('admin')) { leaderPeer = peerId; report('Connected to band leader. Loading band settings...'); render(); }
        if (!leader && ready) send(action, { type: 'ready' }, { target: peerId });
        const mic = ui.getVoiceStream();
        if (mic) joined.addStream(mic, { target: peerId }).catch(err => report(`Microphone sharing failed: ${err.message}`));
        ui.line(`Member ${peerId.slice(0, 6)} joined.`);
      });
      joined.onPeerLeave(({ peerId }) => {
        bandAudioIO.onPeerLeave(peerId); assetSync.onPeerDisconnect(peerId); ui.removePeerAudio(peerId);
        if (assignments[peerId] === 'guitar') { guitar.strummer.stop(); guitar.strummer.gamepad.reset(); }
        if (assignments[peerId] === 'midi') midi.clearActiveNotes();
        if (leader) { delete assignments[peerId]; render(); send(action, { type: 'assignments', assignments }); }
        else if (peerId === leaderPeer) { leaderPeer = null; ready = false; assignments = {}; render(); onLeaderLeave(); report('Band leader disconnected; instrument roles are paused.'); }
        ui.line(`Member ${peerId.slice(0, 6)} left.`);
      });
      self = await joined.getSelf(); if (token !== session) return;
      ui.setJoinButton(leader ? 'Invite' : 'In band', !leader); render();
      report(leader ? 'Band room ready. Invite members and choose a role.' : 'Waiting for the band leader...'); window.showBrowser('band');
    } catch (err) {
      const msg = `Could not join band: ${err.message}`; if (room) await leave(); report(msg);
    } finally { if (token === session) ui.setJoinButton(room ? (leader ? 'Invite' : 'In band') : 'Join room', Boolean(room && !leader)); }
  }

  navigator?.serviceWorker?.addEventListener?.('message', e => { if (e.data?.source === 'jamin-notification' && room) window.showBrowser('band'); });
  const invited = new URLSearchParams(location.hash.slice(1)).get('band'); if (invited) join(invited, false);

  return {
    active: () => Boolean(room), isLeader: () => Boolean(room && leader),
    getLeaderLatencySec: () => leaderPeer ? bandAudioIO.getOneWayLatencySec(leaderPeer) : 0,
    publishState: async kind => {
      if (!room || !leader) return;
      const currentRoom = room, token = session;
      assetSync.bumpRevision(kind);
      assetSync.sendInventory(kind);
      try {
        const value = await getLeaderState(kind);
        if (value && room === currentRoom && session === token && leader) send(action, { type: 'state', kind, value });
      } catch (err) { report(`Could not publish band ${kind} state: ${err.message}`); }
    },
    hasGuitar: () => Boolean(room && Object.values(assignments).includes('guitar')), canPlayMidi: () => !room || ui.getCurrentRole() === 'midi',
    sendGuitar: buttons => { if (room && ui.getCurrentRole() === 'guitar') perf.sendGuitar(performanceAction, buttons); },
    sendKeyboard: event => { if (room && ui.getCurrentRole() === 'guitar') perf.sendKeyboard(performanceAction, event); },
    sendLiberLive: event => { if (room && ui.getCurrentRole() === 'guitar') perf.sendLiberLive(performanceAction, event); },
    sendChordProEvent: event => { if (room && leader) perf.sendChordPro(performanceAction, event); },
    sendMidi: (s, n, v, d) => { if (room && ui.getCurrentRole() === 'midi') perf.sendMidi(performanceAction, s, n, v, d); }
  };
}
