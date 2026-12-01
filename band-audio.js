const CHANNEL_ID = 100;
const HEADER_BYTES = 8;
const MAX_PEERS = 3;
const MAX_QUEUE_SECONDS = 0.1;

export function createBandAudio({ getAudio, getMaster, report, onInputStopped = () => {}, container, localContainer, deviceSelect }) {
  const peers = new Map();
  let room = null, stream = null, source = null, capture = null, silent = null;
  let inputGain = null, sequence = 0, generation = 0, workletLoaded = false;
  let inputVolume = 1, inputMuted = true;

  function control(label, volume, muted, update) {
    const row = document.createElement('div');
    row.className = 'band-audio-track';
    const title = document.createElement('span');
    title.textContent = label;
    const slider = document.createElement('input');
    slider.type = 'range'; slider.min = '0'; slider.max = '100'; slider.value = String(volume * 100);
    slider.setAttribute('aria-label', `${label} volume`);
    const mute = document.createElement('button');
    mute.type = 'button'; mute.textContent = 'Mute';
    mute.setAttribute('aria-label', `Mute ${label}`);
    mute.setAttribute('aria-pressed', String(muted));
    slider.addEventListener('input', () => update(Number(slider.value) / 100, mute.getAttribute('aria-pressed') === 'true'));
    mute.addEventListener('click', () => {
      const value = mute.getAttribute('aria-pressed') !== 'true';
      mute.setAttribute('aria-pressed', String(value));
      update(Number(slider.value) / 100, value);
    });
    row.append(title, slider, mute);
    return { row, title };
  }

  const local = control('Local input monitor', inputVolume, inputMuted, (volume, muted) => {
    inputVolume = volume; inputMuted = muted;
    if (inputGain) inputGain.gain.value = muted ? 0 : volume;
  });
  local.row.className = 'channel';
  localContainer.appendChild(local.row);

  async function listDevices() {
    const devices = await navigator.mediaDevices.enumerateDevices();
    if (!room) return;
    const selected = deviceSelect.value;
    deviceSelect.replaceChildren();
    const option = document.createElement('option');
    option.value = ''; option.textContent = 'Default audio input';
    deviceSelect.appendChild(option);
    for (const device of devices) {
      if (device.kind !== 'audioinput') continue;
      const item = document.createElement('option');
      item.value = device.deviceId; item.textContent = device.label || 'Audio input';
      deviceSelect.appendChild(item);
    }
    if ([...deviceSelect.options].some(item => item.value === selected)) deviceSelect.value = selected;
  }

  function stopInput() {
    generation++;
    if (capture) { capture.port.onmessage = null; capture.onprocessorerror = null; capture.disconnect(); capture = null; }
    source?.disconnect(); source = null;
    silent?.disconnect(); silent = null;
    inputGain?.disconnect(); inputGain = null;
    stream?.getTracks().forEach(track => track.stop());
    stream = null;
  }

  async function startInput() {
    if (!room) throw new Error('Join a band first.');
    stopInput();
    const token = generation, joined = room;
    let captured;
    try {
      captured = await navigator.mediaDevices.getUserMedia({
        audio: { ...(deviceSelect.value ? { deviceId: { exact: deviceSelect.value } } : {}),
          echoCancellation: false, noiseSuppression: false, autoGainControl: false }, video: false
      });
      if (token !== generation || room !== joined) { captured.getTracks().forEach(track => track.stop()); return false; }
      const audio = getAudio();
      if (!workletLoaded) { await audio.audioWorklet.addModule('./band-audio-worklet.js'); workletLoaded = true; }
      if (token !== generation || room !== joined) { captured.getTracks().forEach(track => track.stop()); return false; }
      await audio.resume();
      if (token !== generation || room !== joined) { captured.getTracks().forEach(track => track.stop()); return false; }
      stream = captured;
      source = audio.createMediaStreamSource(stream);
      inputGain = audio.createGain(); inputGain.gain.value = inputMuted ? 0 : inputVolume;
      source.connect(inputGain); inputGain.connect(getMaster());
      capture = new AudioWorkletNode(audio, 'band-audio-capture');
      capture.onprocessorerror = () => {
        stopInput(); onInputStopped(); report('Audio input processor failed.');
      };
      silent = audio.createGain(); silent.gain.value = 0;
      source.connect(capture); capture.connect(silent); silent.connect(audio.destination);
      capture.port.onmessage = ({ data }) => {
        if (!(data instanceof Float32Array) || data.length !== 512) return;
        const packet = new ArrayBuffer(HEADER_BYTES + data.byteLength);
        const header = new DataView(packet);
        header.setUint32(0, sequence++, true);
        header.setUint32(4, audio.sampleRate, true);
        new Float32Array(packet, HEADER_BYTES).set(data);
        for (const peer of peers.values()) {
          if (peer.channel?.readyState === 'open' && peer.channel.bufferedAmount < 16384) {
            try { peer.channel.send(packet); } catch (error) { report(`Audio send failed: ${error.message}`); }
          }
        }
      };
      stream.getAudioTracks().forEach(track => track.addEventListener('ended', () => {
        if (stream === captured) { stopInput(); onInputStopped(); report('Audio input disconnected.'); }
      }));
      await listDevices();
      return true;
    } catch (error) {
      if (stream === captured) stopInput();
      else captured?.getTracks().forEach(track => track.stop());
      throw error;
    }
  }

  function receive(peer, packet) {
    if (!(packet instanceof ArrayBuffer) || packet.byteLength !== HEADER_BYTES + 512 * 4) return;
    const header = new DataView(packet), seq = header.getUint32(0, true), rate = header.getUint32(4, true);
    if (rate < 8000 || rate > 192000 || (peer.sequence !== null && (seq - peer.sequence >>> 0) >= 0x80000000) || seq === peer.sequence) return;
    peer.sequence = seq;
    const audio = getAudio();
    if (audio.state !== 'running') return;
    const samples = new Float32Array(packet, HEADER_BYTES);
    if (!samples.every(Number.isFinite)) return;
    const buffer = audio.createBuffer(1, samples.length, rate);
    buffer.copyToChannel(samples, 0);
    const now = audio.currentTime;
    if (peer.nextTime > now + MAX_QUEUE_SECONDS) return;
    const start = Math.max(now + 0.02, peer.nextTime);
    const node = audio.createBufferSource();
    node.buffer = buffer; node.connect(peer.gain);
    peer.sources.add(node);
    node.onended = () => { peer.sources.delete(node); node.disconnect(); };
    node.start(start);
    peer.nextTime = start + buffer.duration;
  }

  function addPeer(peerId) {
    if (peers.has(peerId)) return;
    if (peers.size >= MAX_PEERS) { report('Audio supports up to three remote band members.'); return; }
    const connection = room.getPeers?.()[peerId]?.connection;
    if (!connection) { report(`No direct audio connection to member ${peerId.slice(0, 6)}.`); return; }
    try {
      const channel = connection.createDataChannel('jamin-audio', {
        negotiated: true, id: CHANNEL_ID, ordered: false, maxRetransmits: 0
      });
      channel.binaryType = 'arraybuffer';
      const audio = getAudio(), gain = audio.createGain();
      gain.connect(getMaster());
      const ui = control(`Member ${peerId.slice(0, 6)} input`, 1, false, (volume, muted) => {
        gain.gain.value = muted ? 0 : volume;
      });
      const latency = document.createElement('span');
      latency.textContent = 'Latency: measuring';
      ui.row.appendChild(latency); container.appendChild(ui.row);
      const peer = { channel, gain, ui, latency, nextTime: 0, sequence: null, sources: new Set(), rtt: null };
      peers.set(peerId, peer);
      channel.onmessage = event => receive(peer, event.data);
      channel.onerror = () => report(`Audio channel failed for member ${peerId.slice(0, 6)}.`);
      channel.onclose = () => report(`Audio channel closed for member ${peerId.slice(0, 6)}.`);
    } catch (error) { report(`Could not connect audio for member ${peerId.slice(0, 6)}: ${error.message}`); }
  }

  function removePeer(peerId) {
    const peer = peers.get(peerId);
    if (!peer) return;
    peers.delete(peerId);
    peer.channel.onmessage = null;
    peer.channel.onclose = null;
    peer.channel.close();
    for (const node of peer.sources) { node.onended = null; node.stop(); node.disconnect(); }
    peer.gain.disconnect(); peer.ui.row.remove();
  }

  async function measure(peerId) {
    const peer = peers.get(peerId), joined = room;
    if (!peer || !joined?.ping || peer.measuring) return peer?.measuring;
    peer.measuring = (async () => {
      try {
        const rtt = await Promise.resolve().then(() => joined.ping(peerId));
        if (room !== joined || peers.get(peerId) !== peer) return;
        if (!Number.isFinite(rtt) || rtt < 0) throw new Error('Invalid latency');
        peer.rtt = peer.rtt === null ? rtt : peer.rtt * 0.75 + rtt * 0.25;
        peer.latency.textContent = `Latency: ${Math.round(peer.rtt)} ms RTT`;
      } catch {
        if (room === joined && peers.get(peerId) === peer) peer.latency.textContent = 'Latency: unavailable';
      } finally { peer.measuring = null; }
    })();
    return peer.measuring;
  }

  let timer = null;
  const devicesChanged = () => listDevices().catch(error => report(`Could not list audio inputs: ${error.message}`));
  return {
    join(joined) {
      room = joined;
      if (navigator.mediaDevices?.enumerateDevices) {
        devicesChanged();
        navigator.mediaDevices.addEventListener?.('devicechange', devicesChanged);
      }
      timer = setInterval(() => { for (const id of peers.keys()) measure(id); }, 5000);
      timer.unref?.();
    },
    addPeer(peerId) { addPeer(peerId); measure(peerId); },
    removePeer,
    startInput,
    stopInput,
    inputActive: () => Boolean(stream),
    oneWayLatency: peerId => (peers.get(peerId)?.rtt ?? 0) / 2000,
    async waitForLatency(peerId) {
      const measurement = peers.get(peerId)?.measuring;
      if (!measurement) return;
      let timeout;
      await Promise.race([measurement, new Promise(resolve => { timeout = setTimeout(resolve, 350); })]);
      clearTimeout(timeout);
    },
    leave() {
      stopInput(); clearInterval(timer); timer = null;
      navigator.mediaDevices?.removeEventListener?.('devicechange', devicesChanged);
      for (const id of peers.keys()) removePeer(id);
      room = null;
    }
  };
}
