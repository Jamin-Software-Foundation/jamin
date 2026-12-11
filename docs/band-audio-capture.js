// band-audio-capture.js
const WORKLET_CODE = `
class MonoCaptureProcessor extends AudioWorkletProcessor {
  process(inputs) {
    const input = inputs[0];
    if (input?.[0]?.length) {
      const copy = new Float32Array(input[0]);
      this.port.postMessage(copy.buffer, [copy.buffer]);
    }
    return true;
  }
}
registerProcessor('mono-capture-processor', MonoCaptureProcessor);
`;

export function createLocalAudioCapture({ getAudio, ensureMixer, onAudioFrame, report }) {
  const inputSelect = document.getElementById('band-ext-input');
  const consoleMixer = document.getElementById('console-mixer');

  let workletLoaded = false, extStream = null, extSource = null, extWorklet = null, extGain = null;
  let extChannelEl = null, active = false;
  const extState = { volume: 1, muted: false };

  function mountMixerChannel(label) {
    if (!extChannelEl) {
      extChannelEl = document.createElement('div');
      extChannelEl.className = 'channel';
      extChannelEl.id = 'channel-ext-in';
      extChannelEl.innerHTML = `
        <label for="volume-ext-in" title="${label}">Ext In</label>
        <input id="volume-ext-in" type="range" min="0" max="100" value="${Math.round(extState.volume * 100)}">
        <output id="level-ext-in">${Math.round(extState.volume * 100)}%</output>
        <button id="mute-ext-in" type="button" aria-pressed="${extState.muted}">Mute</button>
      `;
      const master = document.getElementById('volume-master')?.parentElement;
      master ? consoleMixer.insertBefore(extChannelEl, master) : consoleMixer.appendChild(extChannelEl);

      const slider = extChannelEl.querySelector('#volume-ext-in');
      const output = extChannelEl.querySelector('#level-ext-in');
      const muteBtn = extChannelEl.querySelector('#mute-ext-in');

      slider.addEventListener('input', () => {
        extState.volume = Number(slider.value) / 100;
        output.textContent = `${slider.value}%`;
        if (extGain) extGain.gain.setValueAtTime(extState.muted ? 0 : extState.volume, getAudio().currentTime);
      });
      muteBtn.addEventListener('click', () => {
        extState.muted = !extState.muted;
        muteBtn.setAttribute('aria-pressed', String(extState.muted));
        if (extGain) extGain.gain.setValueAtTime(extState.muted ? 0 : extState.volume, getAudio().currentTime);
      });
    } else {
      extChannelEl.querySelector('label').title = label;
    }
  }

  function unmountMixerChannel() {
    extChannelEl?.remove();
    extChannelEl = null;
  }

  async function stop() {
    if (extWorklet) { extWorklet.port.onmessage = null; try { extWorklet.disconnect(); } catch {} extWorklet = null; }
    if (extSource) { try { extSource.disconnect(); } catch {} extSource = null; }
    if (extGain) { try { extGain.disconnect(); } catch {} extGain = null; }
    if (extStream) { extStream.getTracks().forEach(t => t.stop()); extStream = null; }
    unmountMixerChannel();
  }

  async function populateDevices() {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const prev = inputSelect.value;
      inputSelect.replaceChildren(new Option('Select device', ''));
      let idx = 1;
      for (const dev of devices) {
        if (dev.kind === 'audioinput') {
          inputSelect.add(new Option(dev.label || `Audio Input ${idx}`, dev.deviceId));
          idx++;
        }
      }
      if ([...inputSelect.options].some(o => o.value === prev)) inputSelect.value = prev;
    } catch (err) {
      report(`Could not list audio input devices: ${err.message}`);
    }
  }

  async function start(deviceId) {
    await stop();
    if (!deviceId || !active) return;
    try {
      const audio = getAudio();
      await audio.resume();
      if (!workletLoaded) {
        const url = URL.createObjectURL(new Blob([WORKLET_CODE], { type: 'application/javascript' }));
        await audio.audioWorklet.addModule(url);
        URL.revokeObjectURL(url);
        workletLoaded = true;
      }
      extStream = await navigator.mediaDevices.getUserMedia({
        audio: { deviceId: { exact: deviceId }, channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
        video: false
      });
      await populateDevices();

      extSource = audio.createMediaStreamSource(extStream);
      extGain = audio.createGain();
      extGain.gain.value = extState.muted ? 0 : extState.volume;
      extSource.connect(extGain);
	  extGain.connect(ensureMixer ? ensureMixer().master : audio.destination);
	  
      extWorklet = new AudioWorkletNode(audio, 'mono-capture-processor', { numberOfInputs: 1, numberOfOutputs: 0, channelCount: 1 });
      extWorklet.port.onmessage = ({ data }) => onAudioFrame(data);
      extSource.connect(extWorklet);

      const label = inputSelect.options[inputSelect.selectedIndex]?.text || deviceId;
      mountMixerChannel(label);
      report(`External instrument active: ${label}`);
    } catch (err) {
      inputSelect.value = '';
      await stop();
      report(`External audio input failed: ${err.message}`);
    }
  }

  inputSelect.addEventListener('change', () => start(inputSelect.value));
  navigator.mediaDevices?.addEventListener?.('devicechange', () => active && populateDevices());

  return {
    async enable() { active = true; inputSelect.disabled = false; inputSelect.value = ''; await populateDevices(); },
    async disable() { active = false; inputSelect.value = ''; inputSelect.disabled = true; await stop(); },
    async setRoomFull(full) {
      if (!active) return;
      if (full && !inputSelect.value) {
        inputSelect.disabled = true;
        inputSelect.options[0].text = 'Room full (max 4 audio members)';
      } else if (!full && inputSelect.disabled) {
        inputSelect.disabled = false;
        inputSelect.options[0].text = 'Select device';
      }
    }
  };  
}
