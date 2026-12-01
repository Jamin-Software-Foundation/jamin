import { joinRoom, roles } from './trystero-nostr.min.js';
import { createBandAudio } from './band-audio.js';

const APP_ID = 'jamin-software-foundation/jamin-band-v1';
const ROLE_NAMES = { guitar: 'Guitar', midi: 'MIDI keyboard' };
const STATE_KINDS = ['voices', 'transport', 'mixer', 'rig'];
const MAX_ASSET_BYTES = 256 * 1024 ** 2;
const ASSET_ROOTS = ['VOICES', 'USER_MODELING', 'USER_STYLE', 'USER_IR'];

export function isSafeAssetPath(path) {
  if (typeof path !== 'string' || !path || path.length > 400 || path.includes('\\') || path.startsWith('/')) return false;
  const parts = path.split('/');
  return parts.length > 1 && ASSET_ROOTS.includes(parts[0]) && parts.every(part => part && part !== '.' && part !== '..');
}

export function missingAssetPaths(missing) {
  return (missing || []).map(item => /^Voice \d+: (.+)$/.exec(item)?.[1]).filter(Boolean).map(path => `VOICES/${path}`);
}

function chatNeedsAttention() {
  if (typeof document === 'undefined') return false;
  const panel = document.getElementById('band-browser');
  const visible = panel && !panel.hidden && panel.style?.display !== 'none';
  return document.hidden === true || document.hasFocus?.() === false || !visible;
}

async function showChatNotification(sender, text) {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted' || typeof navigator === 'undefined' || !navigator.serviceWorker) return;
  try {
    const registration = await navigator.serviceWorker.ready;
    await registration.showNotification(`Jamin band chat: ${sender}`, {
      body: text, tag: 'jamin-band-chat', renotify: true, icon: './icon-512x512.png', data: { type: 'band-chat' }
    });
  } catch { /* notifications are best-effort */ }
}

function requestNotificationPermission() {
  if (typeof Notification !== 'undefined' && Notification.permission === 'default') Notification.requestPermission().catch(() => {});
}

export function initBandSession({ guitar, midi, registrations, logger, getAudioMaster = () => guitar.getAudio().destination, syncRig = () => {}, setBandMode = () => {}, onLeaderLeave = () => {}, getLeaderState = () => null, applyLeaderState = async () => {}, listBandAssets = async () => [], getBandAssetPaths = async () => [], findMissingAssets = async () => [], storeBandAsset = async () => {}, onAssetsReceived = async () => {}, joinRoomFn = joinRoom, rolePlugin = roles }) {
  const $ = id => document.getElementById(id);
  const button = $('btn-band'), roleSelect = $('band-role'), status = $('band-status');
  const messages = $('band-messages'), micButton = $('band-mic'), inputButton = $('band-input-enable');
  let room = null, self = null, leader = false, leaderPeer = null, assignments = {};
  let action, performanceAction, chatAction, fileAction, voiceStream = null;
  let requestedAssets = new Set(), servingPeers = new Map(), lastRegistration = null, receivedAssets = 0;
  let assetWrites = Promise.resolve(), assetFinishes = Promise.resolve(), assetSequence = 0, inventoryRevisions = {};
  const assetAcks = new Map();
  let session = 0, currentRole = '', lastGuitarOwner = null, lastMidiOwner = null;
  let ready = false;
  let latestGuitar = [];
  const heldMidi = new Map();
  const voiceElements = new Map();
  let stateQueues = {}, stateRevisions = {};

  function report(message) { status.textContent = message; logger(message); }
  const bandAudio = createBandAudio({
    getAudio: guitar.getAudio, getMaster: getAudioMaster, report,
    onInputStopped: () => { inputButton.textContent = 'Enable external input'; },
    container: $('band-audio'), localContainer: $('band-local-audio'), deviceSelect: $('band-input')
  });
  function send(channel, data, options) {
    channel.send(data, options).catch(error => report(`Band send failed: ${error.message}`));
  }
  function line(text) {
    const item = document.createElement('div');
    item.textContent = text;
    messages.appendChild(item);
    messages.scrollTop = messages.scrollHeight;
  }
  function render() {
    const active = Boolean(room);
    $('btn-reg-save').disabled = $('btn-reg-recall').disabled = active;
    $('reg-select').disabled = active;
    $('band-leave').disabled = !active;
    $('band-message').disabled = !active;
    $('band-chat').querySelector('button').disabled = !active;
    micButton.disabled = !active;
    inputButton.disabled = !active;
    $('band-local-audio').hidden = !active;
    $('band-input').disabled = !active;
    $('band-sound').disabled = !active;
    roleSelect.disabled = !active || !ready;
    const mine = self ? assignments[self.peerId] || '' : '';
    if (mine !== currentRole) {
      guitar.setEnabled(false);
      midi.disconnectMidi();
      latestGuitar = [];
      heldMidi.clear();
      currentRole = mine;
      syncRig();
    }
    roleSelect.value = mine;
    for (const option of roleSelect.options) {
      option.disabled = Boolean(option.value && Object.entries(assignments).some(([id, role]) => id !== self?.peerId && role === option.value));
    }
    $('btn-guitar').disabled = active && mine !== 'guitar';
    $('btn-midi-init').disabled = active && mine !== 'midi';
    const guitarOwner = Object.keys(assignments).find(id => assignments[id] === 'guitar') || null;
    const midiOwner = Object.keys(assignments).find(id => assignments[id] === 'midi') || null;
    if (lastGuitarOwner && lastGuitarOwner !== guitarOwner && lastGuitarOwner !== self?.peerId) {
      guitar.strummer.stop();
      guitar.strummer.gamepad.reset();
    }
    if (lastMidiOwner && lastMidiOwner !== midiOwner && lastMidiOwner !== self?.peerId) midi.clearActiveNotes();
    lastGuitarOwner = guitarOwner;
    lastMidiOwner = midiOwner;
    syncRig();
    $('band-members').textContent = Object.entries(assignments).map(([id, role]) =>
      `${id === self?.peerId ? 'You' : `Member ${id.slice(0, 6)}`}: ${ROLE_NAMES[role]}`
    ).join(' | ') || 'No instruments assigned.';
  }
  function assign(peerId, role) {
    if (role && !Object.hasOwn(ROLE_NAMES, role)) return;
    if (role && Object.entries(assignments).some(([id, value]) => id !== peerId && value === role)) {
      if (peerId === self?.peerId) report(`${ROLE_NAMES[role]} is already in use.`);
      else send(action, { type: 'denied', role }, { target: peerId });
      return;
    }
    if (role) assignments[peerId] = role;
    else delete assignments[peerId];
    render();
    send(action, { type: 'assignments', assignments });
  }
  function requestAssets(paths) {
    const wanted = [...new Set(paths || [])].filter(path => isSafeAssetPath(path) && !requestedAssets.has(path));
    if (!wanted.length || leader || !leaderPeer || !action) return;
    wanted.forEach(path => requestedAssets.add(path));
    report(`Requesting ${wanted.length} missing asset(s) from the band leader...`);
    for (let i = 0; i < wanted.length; i += 50) send(action, { type: 'need', paths: wanted.slice(i, i + 50) }, { target: leaderPeer });
  }
  function sendInventory(kind, peerId) {
    if (kind !== 'transport' && kind !== 'rig') return;
    const joined = room;
    const revision = inventoryRevisions[kind] || 0;
    Promise.resolve().then(() => getBandAssetPaths(kind)).then(paths => {
      if (room !== joined || !leader || revision !== (inventoryRevisions[kind] || 0)) return;
      const safe = [...new Set(paths)].filter(isSafeAssetPath);
      for (let i = 0; i < safe.length; i += 50) {
        send(action, { type: 'asset-inventory', paths: safe.slice(i, i + 50) }, peerId ? { target: peerId } : undefined);
      }
    }).catch(error => report(`Could not list band assets: ${error.message}`));
  }
  function queueAssets(peerId, paths) {
    const joined = room;
    const previous = servingPeers.get(peerId) || Promise.resolve();
    const next = previous.then(() => {
      if (room === joined && leader) return serveAssets(peerId, paths);
    }).catch(error => report(`Asset transfer failed: ${error.message}`));
    servingPeers.set(peerId, next);
    next.finally(() => { if (servingPeers.get(peerId) === next) servingPeers.delete(peerId); });
  }
  async function serveAssets(peerId, paths) {
    const joined = room;
    const unavailable = [];
    for (const root of paths) {
      if (room !== joined) return;
      if (!isSafeAssetPath(root)) { unavailable.push(String(root).slice(0, 400)); continue; }
      try {
        const files = await listBandAssets(root);
        if (!files.length) throw new Error('Asset not found.');
        for (const file of files) {
          if (room !== joined) return;
          const result = await file.read();
          const data = new Uint8Array(result.data || result);
          if (data.byteLength > MAX_ASSET_BYTES) throw new Error(`${file.path} is too large.`);
          const id = String(++assetSequence);
          let timer;
          const acknowledgement = new Promise((resolve, reject) => {
            assetAcks.set(id, { peerId, resolve, reject });
          });
          acknowledgement.catch(() => {});
          try {
            await fileAction.send(data, { target: peerId, metadata: { root, path: file.path, id, audio: result.audio } });
            timer = setTimeout(() => assetAcks.get(id)?.reject(new Error(`Timed out saving ${file.path}.`)), 30000);
            await acknowledgement;
          } finally {
            clearTimeout(timer);
            assetAcks.delete(id);
          }
        }
      } catch (error) {
        unavailable.push(root);
        report(`Asset transfer failed for ${root}: ${error.message}`);
      }
    }
    if (room === joined) send(action, { type: 'assets-done', unavailable }, { target: peerId });
  }
  async function finishAssets(joined, token, unavailable) {
    await assetWrites;
    if (room !== joined || session !== token) return;
    if (Array.isArray(unavailable) && unavailable.length) report(`Band leader does not have: ${unavailable.slice(0, 5).join(', ')}`);
    if (!receivedAssets) return;
    receivedAssets = 0;
    try {
      await onAssetsReceived();
      if (room !== joined || session !== token) return;
      if (lastRegistration) await registrations.applyRegistration(lastRegistration);
    } catch (error) { report(`Could not load received assets: ${error.message}`); }
    if (room === joined && session === token) send(action, { type: 'ready' });
  }
  async function leave() {
    const oldRoom = room;
    if (!oldRoom) return;
    session++;
    room = null;
    setBandMode(false);
    guitar.setEnabled(false);
    midi.disconnectMidi();
    syncRig();
    guitar.strummer.stop();
    guitar.strummer.gamepad.reset();
    bandAudio.leave();
    if (voiceStream) { voiceStream.getTracks().forEach(track => track.stop()); voiceStream = null; }
    for (const audio of voiceElements.values()) audio.remove();
    voiceElements.clear();
    requestedAssets = new Set(); servingPeers = new Map(); lastRegistration = null; receivedAssets = 0;
    assetWrites = Promise.resolve(); assetFinishes = Promise.resolve(); inventoryRevisions = {};
    for (const ack of assetAcks.values()) ack.reject(new Error('Band session ended.'));
    assetAcks.clear();
    assignments = {}; self = null; leaderPeer = null; leader = false; currentRole = ''; ready = false;
    latestGuitar = []; heldMidi.clear();
    button.textContent = 'Join room';
    button.disabled = false;
    micButton.textContent = 'Enable voice microphone';
    inputButton.textContent = 'Enable external input';
    render();
    const url = new URL(location.href);
    const hash = new URLSearchParams(url.hash.slice(1));
    hash.delete('band');
    url.hash = hash.toString();
    history.replaceState(null, '', url);
    try { await oldRoom.leave(); } catch (error) { report(`Could not leave band: ${error.message}`); return; }
    report('Left the band session.');
  }
  async function join(roomId, isLeader) {
    if (room) return;
    if (registrations.isRecalling()) return report('Wait for registration recall to finish before joining a band.');
    const token = ++session;
    stateQueues = Object.fromEntries(STATE_KINDS.map(kind => [kind, Promise.resolve()]));
    stateRevisions = Object.fromEntries(STATE_KINDS.map(kind => [kind, 0]));
    button.disabled = true;
    report('Joining band room...');
    guitar.setEnabled(false);
    midi.disconnectMidi();
    try {
      const joined = joinRoomFn({ appId: APP_ID, identity: 'none', use: [rolePlugin(isLeader ? { selfAsAdmin: true } : {})] }, roomId);
      room = joined;
      bandAudio.join(joined);
      leader = isLeader;
      ready = isLeader;
      setBandMode(true);
      render();
      action = joined.makeAction('band-control');
      performanceAction = joined.makeAction('band-play');
      chatAction = joined.makeAction('band-chat');
      fileAction = joined.makeAction('band-file');
      fileAction.onReceive?.(({ peerId, metadata, byteLength }) =>
        !leader && peerId === leaderPeer && byteLength <= MAX_ASSET_BYTES &&
        requestedAssets.has(metadata?.root) && isSafeAssetPath(metadata?.path) &&
        (metadata.path === metadata.root || metadata.path.startsWith(`${metadata.root}/`)) &&
        typeof metadata.id === 'string');
      fileAction.onMessage((data, { peerId, metadata }) => {
        if (leader || peerId !== leaderPeer || !(data instanceof Uint8Array) || data.byteLength > MAX_ASSET_BYTES || !isSafeAssetPath(metadata?.path)) return;
        if (!requestedAssets.has(metadata.root) || (metadata.path !== metadata.root && !metadata.path.startsWith(`${metadata.root}/`)) || typeof metadata.id !== 'string') return;
        assetWrites = assetWrites.then(async () => {
          if (room !== joined || peerId !== leaderPeer) return;
          try {
            await storeBandAsset(metadata.path, data, metadata.audio);
            receivedAssets++;
            send(action, { type: 'asset-stored', id: metadata.id }, { target: peerId });
          } catch (error) {
            report(`Could not store ${metadata.path}: ${error.message}`);
            send(action, { type: 'asset-stored', id: metadata.id, error: error.message }, { target: peerId });
          }
        });
        return assetWrites;
      });
      joined.onError(error => report(`Band connection: ${error.message || error.code}`));
      action.onMessage(async (data, context) => {
        if (!data || typeof data !== 'object') return;
        if (data.type === 'ready') {
          if (leader) {
            for (const kind of STATE_KINDS) {
              const value = getLeaderState(kind);
              if (value) send(action, { type: 'state', kind, value }, { target: context.peerId });
              sendInventory(kind, context.peerId);
            }
          }
          if (currentRole === 'guitar' && latestGuitar.length) send(performanceAction, { role: 'guitar', buttons: latestGuitar }, { target: context.peerId });
          if (currentRole === 'midi') {
            for (const [note, value] of heldMidi) send(performanceAction, { role: 'midi', bytes: [value.status, note, value.velocity], device: value.device }, { target: context.peerId });
          }
        }
        if (leader && data.type === 'asset-stored' && typeof data.id === 'string') {
          const ack = assetAcks.get(data.id);
          if (ack?.peerId === context.peerId) {
            if (data.error) ack.reject(new Error(String(data.error).slice(0, 400)));
            else ack.resolve();
          }
        }
        if (leader && data.type === 'need' && Array.isArray(data.paths)) queueAssets(context.peerId, data.paths.slice(0, 50));
        if (leader && data.type === 'request' && typeof data.role === 'string') assign(context.peerId, data.role);
        if (!leader && context.roles?.includes('admin')) {
          leaderPeer = context.peerId;
          if (data.type === 'assets-done') {
            assetFinishes = assetFinishes.then(() => finishAssets(joined, token, data.unavailable));
            await assetFinishes;
          }
          if (data.type === 'asset-inventory' && Array.isArray(data.paths)) {
            const paths = data.paths.slice(0, 50).filter(isSafeAssetPath);
            try {
              const missing = await findMissingAssets(paths);
              if (room === joined && leaderPeer === context.peerId && session === token) requestAssets(missing);
            } catch (error) { report(`Could not check band assets: ${error.message}`); }
          }
          if (data.type === 'state' && STATE_KINDS.includes(data.kind)) {
            const receivedAt = Date.now();
            const revision = ++stateRevisions[data.kind];
            stateQueues[data.kind] = stateQueues[data.kind].then(async () => {
              if (room !== joined || leaderPeer !== context.peerId) return;
              const isCurrent = () => room === joined && leaderPeer === context.peerId && session === token && stateRevisions[data.kind] === revision;
              if (!isCurrent()) return;
              if (data.kind === 'transport') await bandAudio.waitForLatency(context.peerId);
              if (!isCurrent()) return;
              await applyLeaderState(data.kind, data.value, receivedAt, isCurrent, bandAudio.oneWayLatency(context.peerId));
            }).catch(error => { requestAssets(error.missing); report(`Band ${data.kind} sync failed: ${error.message}`); });
          }
          if ((data.type === 'assignments' || data.type === 'snapshot') && data.assignments && typeof data.assignments === 'object') {
            assignments = Object.fromEntries(Object.entries(data.assignments).filter(([, role]) => Object.hasOwn(ROLE_NAMES, role)));
            if (data.type === 'snapshot') {
              ready = false;
              render();
              try {
                lastRegistration = data.registration || null;
                const missing = data.registration ? await registrations.applyRegistration(data.registration) : [];
                if (room !== joined || leaderPeer !== context.peerId) return;
                requestAssets(missingAssetPaths(missing));
                ready = true;
                send(action, { type: 'ready' });
                report(missing?.length ? `Band settings loaded. Missing: ${missing.join(', ')}` : 'Connected to band leader. Choose a role.');
              } catch (error) {
                requestAssets(error.missing);
                report(`Band registration failed: ${error.message}`);
                if (room === joined && leaderPeer === context.peerId) {
                  ready = true;
                  send(action, { type: 'ready' });
                }
              }
            }
            render();
          } else if (data.type === 'denied') {
            render();
            report(`${ROLE_NAMES[data.role] || 'That role'} is already in use.`);
          }
        }
      });
      performanceAction.onMessage((data, { peerId }) => {
        if (!ready || !data || assignments[peerId] !== data.role) return;
        if (data.role === 'guitar' && Array.isArray(data.buttons) && data.buttons.length <= 32 && data.buttons.every(b => typeof b === 'boolean')) {
          if (!data.buttons.length) { guitar.strummer.stop(); guitar.strummer.gamepad.reset(); return; }
          guitar.strummer.setAudioContext(guitar.getAudio());
          guitar.strummer.gamepad.update({ buttons: data.buttons.map(pressed => ({ pressed })) });
        } else if (data.role === 'midi' && Array.isArray(data.bytes) && data.bytes.length === 3 &&
          data.bytes.every((v, i) => Number.isInteger(v) && v >= 0 && v <= (i ? 127 : 255)) && typeof data.device === 'string') {
          midi.routeMidi(...data.bytes, data.device.slice(0, 100));
        }
      });
      chatAction.onMessage((text, { peerId }) => {
        if (typeof text !== 'string' || text.length > 500) return;
        line(`Member ${peerId.slice(0, 6)}: ${text}`);
        if (chatNeedsAttention()) showChatNotification(`Member ${peerId.slice(0, 6)}`, text);
      });
      joined.onPeerJoin(({ peerId, roles: peerRoles }) => {
        if (leader) {
          const reg = registrations.getLastRecalled();
          send(action, { type: 'snapshot', assignments, registration: reg }, { target: peerId });
        } else if (peerRoles?.includes('admin')) {
          leaderPeer = peerId;
          report('Connected to band leader. Loading band settings...');
          render();
        }
        if (!leader && ready) send(action, { type: 'ready' }, { target: peerId });
        bandAudio.addPeer(peerId);
        if (voiceStream) joined.addStream(voiceStream, { target: peerId }).catch(error => report(`Voice sharing failed: ${error.message}`));
        line(`Member ${peerId.slice(0, 6)} joined.`);
      });
      joined.onPeerLeave(({ peerId }) => {
        for (const [id, ack] of assetAcks) {
          if (ack.peerId === peerId) {
            assetAcks.delete(id);
            ack.reject(new Error('Band member disconnected.'));
          }
        }
        bandAudio.removePeer(peerId);
        voiceElements.get(peerId)?.remove();
        voiceElements.delete(peerId);
        if (assignments[peerId] === 'guitar') { guitar.strummer.stop(); guitar.strummer.gamepad.reset(); }
        if (assignments[peerId] === 'midi') midi.clearActiveNotes();
        if (leader) { delete assignments[peerId]; render(); send(action, { type: 'assignments', assignments }); }
        else if (peerId === leaderPeer) {
          leaderPeer = null; ready = false; assignments = {}; render();
          onLeaderLeave();
          report('Band leader disconnected; instrument roles are paused.');
        }
        line(`Member ${peerId.slice(0, 6)} left.`);
      });
      joined.onPeerStream((remote, { peerId }) => {
        voiceElements.get(peerId)?.remove();
        const audio = document.createElement('audio');
        audio.autoplay = true; audio.controls = true; audio.srcObject = remote;
        audio.setAttribute('aria-label', `Voice from member ${peerId.slice(0, 6)}`);
        $('band-voice').appendChild(audio);
        voiceElements.set(peerId, audio);
        audio.play().catch(() => report('Press play on the member voice control to hear voice chat.'));
      });
      self = await joined.getSelf();
      if (token !== session) return;
      button.textContent = leader ? 'Invite' : 'In band';
      button.disabled = !leader;
      render();
      report(leader ? 'Band room ready. Invite members and choose a role.' : 'Waiting for the band leader...');
      window.showBrowser('band');
    } catch (error) {
      const message = `Could not join band: ${error.message}`;
      if (room) await leave();
      report(message);
    } finally {
      if (token === session) button.disabled = Boolean(room && !leader);
    }
  }
  button.addEventListener('click', async () => {
    requestNotificationPermission();
    if (!room) return join(crypto.randomUUID(), true);
    if (!leader || !self) return;
    const url = new URL(location.href);
    const hash = new URLSearchParams(url.hash.slice(1));
    hash.set('band', self.roomId);
    url.hash = hash.toString();
    try {
      if (navigator.share) await navigator.share({ title: 'Join my Jamin band', url: url.href });
      else if (navigator.clipboard) { await navigator.clipboard.writeText(url.href); report('Band invitation copied to clipboard.'); }
      else { line(`Invite link: ${url.href}`); report('Copy the invitation from band chat.'); }
    } catch (error) {
      if (error.name !== 'AbortError') { line(`Invite link: ${url.href}`); report(`Share failed: ${error.message}. Copy the link from chat.`); }
    }
  });
  roleSelect.addEventListener('change', () => {
    const role = roleSelect.value;
    roleSelect.value = currentRole;
    if (leader) assign(self.peerId, role);
    else if (leaderPeer) send(action, { type: 'request', role }, { target: leaderPeer });
  });
  $('band-leave').addEventListener('click', leave);
  $('band-sound').addEventListener('click', async () => {
    try {
      await guitar.getAudio().resume();
      for (const audio of voiceElements.values()) await audio.play();
      report('Band sound enabled.');
    } catch (error) { report(`Could not enable band sound: ${error.message}`); }
  });
  $('band-chat').addEventListener('submit', event => {
    event.preventDefault();
    const input = $('band-message'), text = input.value.trim();
    if (!room || !text) return;
    requestNotificationPermission();
    send(chatAction, text); line(`You: ${text}`); input.value = '';
  });
  micButton.addEventListener('click', async () => {
    if (!room) return;
    if (voiceStream) {
      const old = voiceStream; voiceStream = null;
      old.getTracks().forEach(track => track.stop());
      try { await room.removeStream(old); } catch (error) { report(`Voice microphone removal failed: ${error.message}`); }
      micButton.textContent = 'Enable voice microphone';
      return;
    }
    micButton.disabled = true;
    const joined = room;
    let captured;
    try {
      captured = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      if (room !== joined) { captured.getTracks().forEach(track => track.stop()); return; }
      await joined.addStream(captured);
      if (room !== joined) { captured.getTracks().forEach(track => track.stop()); return; }
      voiceStream = captured;
      captured.getAudioTracks().forEach(track => track.addEventListener('ended', () => {
        if (voiceStream === captured) {
          voiceStream = null;
          micButton.textContent = 'Enable voice microphone';
          report('Voice microphone disconnected.');
        }
      }));
      micButton.textContent = 'Disable voice microphone';
    } catch (error) {
      captured?.getTracks().forEach(track => track.stop());
      report(`Voice microphone failed: ${error.message}`);
    } finally { micButton.disabled = !room; }
  });
  inputButton.addEventListener('click', async () => {
    if (!room) return;
    if (bandAudio.inputActive()) {
      bandAudio.stopInput();
      inputButton.textContent = 'Enable external input';
      return;
    }
    inputButton.disabled = true;
    $('band-input').disabled = true;
    try {
      if (await bandAudio.startInput()) inputButton.textContent = 'Disable external input';
    } catch (error) {
      report(`Audio input failed: ${error.message}`);
    } finally { inputButton.disabled = $('band-input').disabled = !room; }
  });
  $('band-input').addEventListener('change', async () => {
    if (!bandAudio.inputActive()) return;
    inputButton.disabled = true;
    $('band-input').disabled = true;
    try {
      if (await bandAudio.startInput()) inputButton.textContent = 'Disable external input';
    } catch (error) {
      inputButton.textContent = 'Enable external input';
      report(`Audio input failed: ${error.message}`);
    } finally { inputButton.disabled = $('band-input').disabled = !room; }
  });
  if (typeof navigator !== 'undefined') navigator.serviceWorker?.addEventListener?.('message', event => {
    if (event.data?.source === 'jamin-notification' && room) window.showBrowser('band');
  });
  const invited = new URLSearchParams(location.hash.slice(1)).get('band');
  if (invited) join(invited, false);
  return {
    active: () => Boolean(room),
    isLeader: () => Boolean(room && leader),
    publishState: kind => {
      if (!room || !leader) return;
      inventoryRevisions[kind] = (inventoryRevisions[kind] || 0) + 1;
      const value = getLeaderState(kind);
      if (value) send(action, { type: 'state', kind, value });
      sendInventory(kind);
    },
    hasGuitar: () => Boolean(room && Object.values(assignments).includes('guitar')),
    canPlayMidi: () => !room || currentRole === 'midi',
    sendGuitar: buttons => {
      if (room && currentRole === 'guitar') {
        latestGuitar = buttons;
        send(performanceAction, { role: 'guitar', buttons });
      }
    },
    sendMidi: (status, note, velocity, device) => {
      if (room && currentRole === 'midi') {
        if ((status & 0xf0) === 0x90 && velocity > 0) heldMidi.set(note, { status, velocity, device });
        else if ((status & 0xf0) === 0x80 || ((status & 0xf0) === 0x90 && velocity === 0)) heldMidi.delete(note);
        send(performanceAction, { role: 'midi', bytes: [status, note ?? 0, velocity ?? 0], device });
      }
    }
  };
}
