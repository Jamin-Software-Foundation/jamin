// band-ui.js
const ROLE_NAMES = { guitar: 'Guitar', midi: 'MIDI keyboard' };

async function notifyChat(sender, text) {
  const panel = document.getElementById('band-browser');
  const hidden = document.hidden || !document.hasFocus?.() || !panel || panel.hidden || panel.style?.display === 'none';
  if (!hidden || typeof Notification === 'undefined' || Notification.permission !== 'granted' || !navigator?.serviceWorker) return;
  try {
    const reg = await navigator.serviceWorker.ready;
    await reg.showNotification(`Jamin band chat: ${sender}`, { body: text, tag: 'jamin-band-chat', renotify: true, icon: './icon-512x512.png', data: { type: 'band-chat' } });
  } catch {}
}

export function createBandUI({ guitar, midi, broadcaster, syncRig, onJoinClick, onLeaveClick, onRoleChange, onSendChat }) {
  const $ = id => document.getElementById(id);
  const button = $('btn-band'), roleSelect = $('band-role'), status = $('band-status'), messages = $('band-messages'), micBtn = $('band-mic');
  const liveBtn = $('band-live'), shareLiveBtn = $('band-live-copy'), liveRow = $('band-live-row');
  const relayInput = $('band-relay-url'), pubTokenInput = $('band-pub-token'), subTokenInput = $('band-sub-token');
  const audioEls = new Map();
  let stream = null, currentRole = '', lastG = null, lastM = null, liveUrl = '';

  const storage = globalThis.localStorage;
  
  if (relayInput && broadcaster) {
    relayInput.value = storage?.getItem('jamin-moq-base-url') || broadcaster.getDefaultRelayUrl();
    relayInput.addEventListener('input', () => storage?.setItem('jamin-moq-base-url', relayInput.value.trim()));
  }
  if (pubTokenInput) {
    pubTokenInput.value = storage?.getItem('jamin-moq-pub-token') || '';
    pubTokenInput.addEventListener('input', () => storage?.setItem('jamin-moq-pub-token', pubTokenInput.value.trim()));
  }
  if (subTokenInput) {
    subTokenInput.value = storage?.getItem('jamin-moq-sub-token') || '';
    subTokenInput.addEventListener('input', () => storage?.setItem('jamin-moq-sub-token', subTokenInput.value.trim()));
  }

  const report = msg => { status.textContent = msg; };
  const line = text => { const el = document.createElement('div'); el.textContent = text; messages.appendChild(el); messages.scrollTop = messages.scrollHeight; };

  button.addEventListener('click', () => { if (typeof Notification !== 'undefined' && Notification.permission === 'default') Notification.requestPermission().catch(() => {}); onJoinClick(); });
  roleSelect.addEventListener('change', () => { const r = roleSelect.value; roleSelect.value = currentRole; onRoleChange(r); });
  $('band-leave').addEventListener('click', onLeaveClick);
  $('band-sound').addEventListener('click', async () => {
    try { await guitar.getAudio().resume(); for (const a of audioEls.values()) await a.play(); report('Band sound enabled.'); }
    catch (e) { report(`Could not enable band sound: ${e.message}`); }
  });
  $('band-chat').addEventListener('submit', e => {
    e.preventDefault(); const inp = $('band-message'), txt = inp.value.trim();
    if (txt && onSendChat(txt)) { line(`You: ${txt}`); inp.value = ''; }
  });
  micBtn.addEventListener('click', async () => {
    const room = micBtn._room; if (!room) return;
    if (stream) {
      const old = stream; stream = null; old.getTracks().forEach(t => t.stop());
      try { await room.removeStream(old); } catch (e) { report(`Microphone removal failed: ${e.message}`); }
      micBtn.textContent = 'Enable microphone'; return;
    }
    micBtn.disabled = true; let cap;
    try {
      cap = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      if (micBtn._room !== room) return cap.getTracks().forEach(t => t.stop());
      await room.addStream(cap);
      if (micBtn._room !== room) return cap.getTracks().forEach(t => t.stop());
      stream = cap; micBtn.textContent = 'Disable microphone';
    } catch (e) { cap?.getTracks().forEach(t => t.stop()); report(`Microphone failed: ${e.message}`); }
    finally { micBtn.disabled = !micBtn._room; }
  });

  liveBtn?.addEventListener('click', async () => {
    const roomId = liveBtn._roomId;
    if (!roomId || !broadcaster) return;
    if (broadcaster.isLive) {
      broadcaster.stop();
      liveUrl = '';
      liveBtn.textContent = 'Go live';
      shareLiveBtn.disabled = true;
      report('Live MoQ stream stopped.');
      return;
    }
    liveBtn.disabled = true;
    try {
      const baseUrl = (relayInput.value || broadcaster.getDefaultRelayUrl()).trim();
      const pubToken = (pubTokenInput?.value || '').trim();
      const subToken = (subTokenInput?.value || '').trim();
      liveUrl = await broadcaster.start(baseUrl, pubToken, subToken);
      liveBtn.textContent = 'Stop live';
      shareLiveBtn.disabled = false;
      report('Live on MoQ! Click Share listener link to share.');
    } catch (e) {
      broadcaster.stop();
      liveBtn.textContent = 'Go live';
      report(`Go live failed: ${e.message}`);
    } finally {
      liveBtn.disabled = false;
    }
  });

  shareLiveBtn?.addEventListener('click', async () => {
    if (!liveUrl) return;
    try {
      if (navigator.share) await navigator.share({ title: 'Listen to my Jamin band live', url: liveUrl });
      else if (navigator.clipboard) { await navigator.clipboard.writeText(liveUrl); report('Listener link copied to clipboard.'); }
      else { line(`Listener link: ${liveUrl}`); report('Copy the listener link from band chat.'); }
    } catch (e) {
      if (e.name !== 'AbortError') {
        line(`Listener link: ${liveUrl}`);
        report(`Share failed: ${e.message}. Copy the link from chat.`);
      }
    }
  });

  return {
    ROLE_NAMES, report, line, getCurrentRole: () => currentRole, getVoiceStream: () => stream,
    setRoom: (r, roomId = '', isLeader = false) => {
      micBtn._room = r;
      if (liveBtn) {
        liveBtn._roomId = roomId;
        liveBtn.hidden = shareLiveBtn.hidden = liveRow.hidden = !isLeader;
        liveRow.style.display = isLeader ? 'flex' : 'none';
        liveBtn.disabled = !isLeader;
        shareLiveBtn.disabled = true;
      }
    },
    setJoinButton: (t, d) => { button.textContent = t; button.disabled = d; },
    onChatReceived(id, txt) { if (typeof txt === 'string' && txt.length <= 500) { line(`Member ${id.slice(0, 6)}: ${txt}`); notifyChat(`Member ${id.slice(0, 6)}`, txt); } },
    attachPeerAudio(id, remote) {
      audioEls.get(id)?.remove(); const a = document.createElement('audio'); a.autoplay = a.controls = true; a.srcObject = remote;
      a.setAttribute('aria-label', `Voice from member ${id.slice(0, 6)}`); $('band-audio').appendChild(a); audioEls.set(id, a);
      a.play().catch(() => report('Press play on the member audio control to hear voice chat.'));
    },
    removePeerAudio(id) { audioEls.get(id)?.remove(); audioEls.delete(id); },
    async shareInvite(roomId) {
      const url = new URL(location.href), hash = new URLSearchParams(url.hash.slice(1)); hash.set('band', roomId); url.hash = hash.toString();
      try {
        if (navigator.share) await navigator.share({ title: 'Join my Jamin band', url: url.href });
        else if (navigator.clipboard) { await navigator.clipboard.writeText(url.href); report('Band invitation copied to clipboard.'); }
        else { line(`Invite link: ${url.href}`); report('Copy the invitation from band chat.'); }
      } catch (e) { if (e.name !== 'AbortError') { line(`Invite link: ${url.href}`); report(`Share failed: ${e.message}. Copy the link from chat.`); } }
    },
    render({ active, ready, peerId, assignments, onRoleReset }) {
      $('btn-reg-save').disabled = $('btn-reg-recall').disabled = $('btn-reg-rename').disabled = $('reg-select').disabled = active;
      $('band-leave').disabled = $('band-message').disabled = $('band-chat').querySelector('button').disabled = micBtn.disabled = $('band-sound').disabled = !active;
      roleSelect.disabled = !active || !ready;
      const mine = peerId ? assignments[peerId] || '' : '';
      if (mine !== currentRole) { guitar.setEnabled(false); guitar.setKeyboardEnabled?.(false); midi.disconnectMidi(); onRoleReset(); currentRole = mine; syncRig(); }
      roleSelect.value = mine;
      for (const opt of roleSelect.options) opt.disabled = Boolean(opt.value && Object.entries(assignments).some(([id, r]) => id !== peerId && r === opt.value));
      $('btn-guitar').disabled = $('btn-qwerty').disabled = active && mine !== 'guitar'; $('btn-midi-init').disabled = active && mine !== 'midi';
      const gOwner = Object.keys(assignments).find(id => assignments[id] === 'guitar') || null;
      const mOwner = Object.keys(assignments).find(id => assignments[id] === 'midi') || null;
      if (lastG && lastG !== gOwner && lastG !== peerId) { guitar.strummer.stop(); guitar.strummer.gamepad.reset(); }
      if (lastM && lastM !== mOwner && lastM !== peerId) midi.clearActiveNotes();
      lastG = gOwner; lastM = mOwner; syncRig();
      $('band-members').textContent = Object.entries(assignments).map(([id, r]) => `${id === peerId ? 'You' : `Member ${id.slice(0, 6)}`}: ${ROLE_NAMES[r]}`).join(' | ') || 'No instruments assigned.';
    },
    resetAll() {
      broadcaster?.stop();
      liveUrl = '';
      if (liveBtn) {
        liveBtn._roomId = '';
        liveBtn.textContent = 'Go live';
        liveBtn.hidden = shareLiveBtn.hidden = liveRow.hidden = true;
        liveRow.style.display = 'none';
        liveBtn.disabled = shareLiveBtn.disabled = true;
      }
      if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; }
      for (const a of audioEls.values()) a.remove(); audioEls.clear();
      currentRole = ''; micBtn._room = null; button.textContent = 'Join room'; button.disabled = false; micBtn.textContent = 'Enable microphone';
    }
  };
}
