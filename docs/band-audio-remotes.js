// band-audio-remotes.js
const MAX_REMOTE_SLOTS = 3;

export function createRemoteStreamsUI({ getAudio, ensureMixer }) {
  const container = document.getElementById('band-remote-streams');
  const peers = new Map();
  const slots = [];

  container.replaceChildren();
  for (let i = 0; i < MAX_REMOTE_SLOTS; i++) {
    const el = document.createElement('div');
    el.className = 'band-remote-slot inactive';
    el.innerHTML = `
      <label id="rem-name-${i}">Remote ${i + 1}</label>
      <small id="rem-lat-${i}">Empty</small>
      <input id="rem-vol-${i}" type="range" min="0" max="100" value="100" disabled>
      <output id="rem-pct-${i}">100%</output>
      <button id="rem-mute-${i}" type="button" aria-pressed="false" disabled>Mute</button>
    `;
    container.appendChild(el);

    const vol = el.querySelector(`#rem-vol-${i}`);
    const pct = el.querySelector(`#rem-pct-${i}`);
    const mute = el.querySelector(`#rem-mute-${i}`);

    vol.addEventListener('input', () => {
      const entry = [...peers.values()].find(p => p.slotIndex === i);
      if (!entry) return;
      entry.volume = Number(vol.value) / 100;
      pct.textContent = `${vol.value}%`;
      applyGain(entry);
    });

    mute.addEventListener('click', () => {
      const entry = [...peers.values()].find(p => p.slotIndex === i);
      if (!entry) return;
      entry.muted = !entry.muted;
      mute.setAttribute('aria-pressed', String(entry.muted));
      applyGain(entry);
    });

    slots.push({ root: el, name: el.querySelector(`#rem-name-${i}`), lat: el.querySelector(`#rem-lat-${i}`), vol, pct, mute });
  }

  function applyGain(entry) {
    entry?.gainNode?.gain.setValueAtTime(entry.muted ? 0 : entry.volume, getAudio().currentTime);
  }

  function renderSlot(peerId, entry) {
    const ui = slots[entry.slotIndex];
    if (!ui) return;
    ui.root.classList.remove('inactive');
    ui.name.textContent = `Member ${peerId.slice(0, 6)}`;
    ui.lat.textContent = entry.rttMs !== null ? `RTT: ${Math.round(entry.rttMs)} ms` : 'Measuring...';
    ui.vol.disabled = ui.mute.disabled = false;
    ui.vol.value = Math.round(entry.volume * 100);
    ui.pct.textContent = `${Math.round(entry.volume * 100)}%`;
    ui.mute.setAttribute('aria-pressed', String(entry.muted));
  }

  function resetSlot(idx) {
    const ui = slots[idx];
    if (!ui) return;
    ui.root.classList.add('inactive');
    ui.name.textContent = `Remote ${idx + 1}`;
    ui.lat.textContent = 'Empty';
    ui.vol.disabled = ui.mute.disabled = true;
    ui.vol.value = 100;
    ui.pct.textContent = '100%';
    ui.mute.setAttribute('aria-pressed', 'false');
  }

  return {
    getPeerIds: () => [...peers.keys()],	
    isFull: () => peers.size >= MAX_REMOTE_SLOTS,	
    ensure(peerId) {
      if (peers.has(peerId)) return peers.get(peerId);
      const used = new Set([...peers.values()].map(p => p.slotIndex));
      const slotIndex = [0, 1, 2].find(i => !used.has(i));
      if (slotIndex === undefined) return null;

      const audio = getAudio();
	  const gainNode = audio.createGain();
	  gainNode.gain.value = 1;
	  gainNode.connect(ensureMixer ? ensureMixer().master : audio.destination);
	  

      const entry = { slotIndex, gainNode, nextPlayTime: 0, rttMs: null, volume: 1, muted: false };
      peers.set(peerId, entry);
      renderSlot(peerId, entry);
      return entry;
    },
    updateRtt(peerId, rttMs) {
      const entry = this.ensure(peerId);
      if (!entry) return;
      entry.rttMs = entry.rttMs === null ? rttMs : entry.rttMs * 0.7 + rttMs * 0.3;
      renderSlot(peerId, entry);
    },
    remove(peerId) {
      const entry = peers.get(peerId);
      if (!entry) return;
      try { entry.gainNode.disconnect(); } catch {}
      peers.delete(peerId);
      resetSlot(entry.slotIndex);
    },
    clearAll() {
      for (const id of [...peers.keys()]) this.remove(id);
    },
    getOneWayLatencySec(peerId) {
      const rtt = peers.get(peerId)?.rttMs;
      return rtt != null ? (rtt / 2) / 1000 : 0;
    }
  };
}
