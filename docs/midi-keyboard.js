// midi-keyboard.js
import { settings, saveSettings } from './settings.js';

const noteNames = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const LAUNCHKEY_CC = { 21: 'drums', 22: 'bass', 23: 'chords', 24: 'voice1', 25: 'voice2', 26: 'master' };
const VOICE_GAIN_BOOST = 2.8;

export function initMidiAndKeyboard({ getAudio, voices, mixer, mixerState, callbacks, logger, onMidi = () => {}, onConnectionChange = () => {}, onMixerChange = () => {}, canPlay = () => true, getVoiceIndex = () => null }) {
  const activeNotes = new Map();
  let chordTimer = null;
  let selectedDeviceId = settings.midiDevice;
  let midiAccess = null;
  let midiRequest = 0;
  let midiConnected = false;

  function setConnected(connected) {
    if (connected === midiConnected) return;
    midiConnected = connected;
    onConnectionChange(connected);
  }

  function updateKeyVisual(note, state) {
    const el = document.getElementById(`note-${note}`);
    if (!el) return;
    el.classList.remove('active-melody', 'active-chord');
    if (state === 'melody' || state === 'chord') el.classList.add(`active-${state}`);
  }

  function clearActiveNotes(sendReleases = false) {
    for (const note of activeNotes.keys()) {
      voices.noteOff(note);
      updateKeyVisual(note, 'off');
      if (sendReleases) onMidi(128, note, 0, '');
    }
    activeNotes.clear();
  }

  function analyzeHarmony() {
    if (activeNotes.size < 3 || callbacks.isGuitarEnabled()) return;
    const notes = Array.from(activeNotes.keys()).sort((a, b) => a - b);
    let bestRoot = notes.at(0), bestType = 'Maj', bestWeight = -1;

    const chords = [
      { type: 'Maj', mask: (1 << 0) | (1 << 4) | (1 << 7), weight: 3 },
      { type: 'Min', mask: (1 << 0) | (1 << 3) | (1 << 7), weight: 3 },
      { type: 'Sus2', mask: (1 << 0) | (1 << 2) | (1 << 7), weight: 3 },
      { type: 'Sus4', mask: (1 << 0) | (1 << 5) | (1 << 7), weight: 3 },
      { type: '7th', mask: (1 << 0) | (1 << 4) | (1 << 7) | (1 << 10), weight: 4 },
      { type: '7th', mask: (1 << 0) | (1 << 4) | (1 << 10), weight: 2.5 },
      { type: 'Min7', mask: (1 << 0) | (1 << 3) | (1 << 7) | (1 << 10), weight: 4 }
    ];

    for (const candidate of notes) {
      const bitmask = notes.reduce((m, n) => m | (1 << ((n - candidate + 120) % 12)), 0);
      for (const c of chords) {
        if ((bitmask & c.mask) === c.mask && c.weight > bestWeight) {
          bestWeight = c.weight; bestRoot = candidate; bestType = c.type;
        }
      }
    }
    if (bestWeight < 0) return;
    notes.forEach(n => updateKeyVisual(n, 'chord'));
    callbacks.onChordDetected(bestType, bestRoot % 12, notes.at(0) % 12);
  }

  function setMixerLevel(name, velocity, audio) {
    const val = velocity / 127;
    mixerState[name].volume = val;
    document.querySelector(`#volume-${name}`).value = val * 100;
    document.getElementById(`level-${name}`).textContent = `${Math.round(val * 100)}%`;
    const m = mixer();
    if (m) {
      const boost = (name === 'voice1' || name === 'voice2') ? VOICE_GAIN_BOOST : 1;
      m[name].gain.setValueAtTime(mixerState[name].muted ? 0 : val * boost, audio.currentTime);
    }
    onMixerChange();
  }

  function routeMidi(status, note, velocity, deviceName = '') {
    const type = status & 0xF0;
    const audio = getAudio();
    const dev = deviceName.toLowerCase();
    const isLaunchkey = dev.includes('launchkey');
    const isIRig = dev.includes('irig');

    if (type === 144 && velocity > 0) {
      if (audio?.state === 'suspended') audio.resume();
      activeNotes.set(note, performance.now());
      updateKeyVisual(note, 'melody');
      voices.noteOn(note, velocity, getVoiceIndex());
      clearTimeout(chordTimer);
      chordTimer = setTimeout(analyzeHarmony, 15);
    } else if (type === 128 || (type === 144 && velocity === 0)) {
      activeNotes.delete(note);
      updateKeyVisual(note, 'off');
      voices.noteOff(note);
    } else if (type === 240) {
      callbacks.onTogglePlay();
    } else if (type === 192) {
      callbacks.onProgramChange(note);
    } else if (type === 176) {
      // iRig Keys 2 Pro: CC 23 press = Start/Stop; ignore CC 22 data wheel so Bass volume isn't moved
      if (isIRig) {
        if (note === 23 && velocity === 127) callbacks.onTogglePlay();
        return;
      }
      // Novation Launchkey: CC 21-26 = Mixer faders (and never treat CC 23 as Start/Stop)
      if (isLaunchkey) {
        if (LAUNCHKEY_CC[note]) setMixerLevel(LAUNCHKEY_CC[note], velocity, audio);
        return;
      }
      // Generic / Virtual / Other MIDI controllers
      if (note === settings.startCC) {
        if (velocity === 127) callbacks.onTogglePlay();
        return;
      }
      const track = Object.keys(settings.cc).find(key => settings.cc[key] === note) || LAUNCHKEY_CC[note];
      if (track) setMixerLevel(track, velocity, audio);
    }
  }

  const kbd = document.getElementById('virtual-keyboard');
  kbd.innerHTML = '';
  for (let n = 48; n <= 84; n++) {
    const name = noteNames[n % 12];
    const div = document.createElement('div');
    div.id = `note-${n}`;
    div.className = name.includes('#') ? 'key black' : 'key';
    div.innerText = `${name}${Math.floor(n / 12) - 1}`;
    div.onpointerdown = e => { if (!canPlay()) return; div.setPointerCapture(e.pointerId); localMidi(144, n, 100); };
    div.onpointerup = div.onpointercancel = () => { if (canPlay()) localMidi(128, n, 0); };
    kbd.appendChild(div);
  }

  const midiSelect = document.getElementById('midi-input-select');
  if (midiSelect) {
    midiSelect.disabled = true;
    midiSelect.addEventListener('change', () => {
      selectedDeviceId = midiSelect.value;
      settings.midiDevice = selectedDeviceId;
      if (!saveSettings()) logger('MIDI device preference could not be saved.');
      clearActiveNotes(true);
      const label = midiSelect.options[midiSelect.selectedIndex]?.textContent || selectedDeviceId;
      logger(`MIDI input target: ${label}`);
    });
  }

  const midiBtn = document.getElementById('btn-midi-init');
  const badge = document.getElementById('midi-status');
  midiBtn.textContent = 'MIDI OFF';
  midiBtn.setAttribute('aria-pressed', 'false');

  function disconnectMidi() {
    midiRequest++;
    clearActiveNotes(true);
    if (midiAccess) {
      midiAccess.onstatechange = null;
      for (const input of midiAccess.inputs.values()) {
        input.onmidimessage = null;
        if (typeof input.close === 'function') input.close().catch(() => {});
      }
      midiAccess = null;
    }
    setConnected(false);
    if (midiSelect) {
      midiSelect.replaceChildren(new Option('MIDI Input: ALL', 'all'));
      midiSelect.value = 'all';
      midiSelect.disabled = true;
    }
    midiBtn.classList.remove('active');
    midiBtn.textContent = 'MIDI OFF';
    midiBtn.setAttribute('aria-pressed', 'false');
    badge.innerText = 'MIDI disconnected';
    badge.style.background = '#555';
    badge.style.color = '#fff';
    logger('MIDI OFF.');
  }

  function localMidi(status, note, velocity, deviceName = '') {
    if (!canPlay()) return;
    routeMidi(status, note, velocity, deviceName);
    onMidi(status, note, velocity, deviceName);
  }

  midiBtn.addEventListener('click', async () => {
    if (midiAccess) return disconnectMidi();
    if (!navigator.requestMIDIAccess) return logger('Web MIDI not supported in this browser.');

    const request = ++midiRequest;
    try {
      const access = await navigator.requestMIDIAccess();
      if (request !== midiRequest) return;
      midiAccess = access;

      const syncDevices = () => {
        if (!midiAccess) return;
        const connectedInputs = [];
        for (const input of access.inputs.values()) {
          if (input.state === 'connected') {
            connectedInputs.push(input);
            input.onmidimessage = e => {
              if (selectedDeviceId === 'all' || selectedDeviceId === input.id) {
                localMidi(e.data.at(0), e.data.at(1), e.data.at(2), input.name || '');
              }
            };
          } else {
            input.onmidimessage = null;
          }
        }

        if (midiSelect) {
          midiSelect.replaceChildren(new Option('MIDI Input: ALL', 'all'));
          for (const input of connectedInputs) {
            midiSelect.add(new Option(input.name || `MIDI Device (${input.id})`, input.id));
          }
          const stillExists = connectedInputs.some(i => i.id === selectedDeviceId);
          if (!stillExists && selectedDeviceId !== 'all') midiSelect.add(new Option('Saved MIDI device (not connected)', selectedDeviceId));
          midiSelect.value = selectedDeviceId;
          midiSelect.disabled = connectedInputs.length === 0;
        }

        const count = connectedInputs.length;
        setConnected(count > 0);
        midiBtn.classList.add('active');
        midiBtn.textContent = 'MIDI ON';
        midiBtn.setAttribute('aria-pressed', 'true');
        badge.innerText = count ? `${count} MIDI input${count === 1 ? '' : 's'} connected` : 'No MIDI devices';
        badge.style.background = count ? '#00e676' : '#ffb300';
        badge.style.color = '#000';
      };

      access.onstatechange = e => {
        clearActiveNotes(true);
        syncDevices();
        if (e?.port?.type === 'input') {
          const stateText = e.port.state === 'connected' ? 'connected' : 'disconnected';
          logger(`MIDI device ${stateText}: ${e.port.name || e.port.id}`);
        }
      };

      syncDevices();
      logger('MIDI ON.');
    } catch (err) {
      if (request !== midiRequest) return;
      midiAccess = null;
      logger(`MIDI init failed: ${err.message}`);
    }
  });
  return { routeMidi, clearActiveNotes, disconnectMidi };
}
