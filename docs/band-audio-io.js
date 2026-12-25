// band-audio-io.js
import { createLocalAudioCapture } from './band-audio-capture.js';
import { createRemoteStreamsUI } from './band-audio-remotes.js';

const PACKET_PCM = 1;
const PACKET_PING = 2;
const PACKET_PONG = 3;

export function createBandAudioIO({ getAudio, ensureMixer, getRootDir, report }) {
  let pcmAction = null;
  let pingTimer = null;
  let isActive = false;

  const remotes = createRemoteStreamsUI({ getAudio, ensureMixer });
  const capture = createLocalAudioCapture({
    getAudio,
    ensureMixer,
    getRootDir,
    report,
	onAudioFrame(arrayBuffer) {
	  const targets = remotes.getPeerIds();
	  if (!isActive || !pcmAction || !targets.length) return;
	  
	  const bytes = new Uint8Array(arrayBuffer);
	  const packet = new Uint8Array(1 + bytes.byteLength);
	  packet[0] = PACKET_PCM;
	  packet.set(bytes, 1);
	  pcmAction.send(packet, { target: targets }).catch(() => {});
	}
  });

  function handlePacket(data, peerId) {
    if (!(data instanceof Uint8Array) || data.byteLength < 1) return;
    const type = data[0];

    if (type === PACKET_PING && data.byteLength === 9) {
      const pong = new Uint8Array(9);
      pong[0] = PACKET_PONG;
      pong.set(data.subarray(1, 9), 1);
      pcmAction?.send(pong, { target: peerId }).catch(() => {});
      return;
    }

    if (type === PACKET_PONG && data.byteLength === 9) {
      const sentAt = new DataView(data.buffer, data.byteOffset + 1, 8).getFloat64(0, true);
      remotes.updateRtt(peerId, Math.max(0, performance.now() - sentAt));
      return;
    }

    if (type === PACKET_PCM && data.byteLength > 1) {
      const entry = remotes.ensure(peerId);
      const byteLen = data.byteLength - 1;
      if (!entry || byteLen % 4 !== 0) return;

      const audio = getAudio();
      if (audio.state !== 'running') return;

      const aligned = new Uint8Array(byteLen);
      aligned.set(data.subarray(1));
      const samples = new Float32Array(aligned.buffer);

      const buffer = audio.createBuffer(1, samples.length, audio.sampleRate);
      buffer.copyToChannel(samples, 0);

      const src = audio.createBufferSource();
      src.buffer = buffer;
      src.connect(entry.gainNode);

      const now = audio.currentTime;
      if (entry.nextPlayTime < now || entry.nextPlayTime > now + 0.15) {
        entry.nextPlayTime = now + 0.025;
      }
      src.start(entry.nextPlayTime);
      entry.nextPlayTime += buffer.duration;
    }
  }

  return {
    async activate(room) {
      isActive = true;
      pcmAction = room.makeAction('band-pcm', { reliable: false });
      pcmAction.onMessage((data, { peerId }) => handlePacket(data, peerId));
      await capture.enable();

      pingTimer = setInterval(() => {
        if (!isActive || !pcmAction) return;
        const pkt = new Uint8Array(9);
        pkt[0] = PACKET_PING;
        new DataView(pkt.buffer).setFloat64(1, performance.now(), true);
        pcmAction.send(pkt).catch(() => {});
      }, 1500);
    },

    async deactivate() {
      isActive = false;
      clearInterval(pingTimer);
      pingTimer = null;
      pcmAction = null;
      await capture.disable();
      remotes.clearAll();
    },
	onPeerJoin(peerId) {
	  if (!isActive) return;
	  remotes.ensure(peerId);
	  capture.setRoomFull(remotes.isFull());
	},
	onPeerLeave(peerId) {
	  remotes.remove(peerId);
	  capture.setRoomFull(remotes.isFull());
	},	
    getOneWayLatencySec(peerId) { 
		return remotes.getOneWayLatencySec(peerId); 
	}
  };
}
