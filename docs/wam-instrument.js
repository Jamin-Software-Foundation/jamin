// docs/wam-instrument.js
import { listAvailableWams } from './wam-storage.js';
import { ensureWamHost } from './wam-rack.js';

export async function loadWamInstrument({ audioCtx, getRootDir, targetNode, slug, initialState = null, loadModule = url => import(url) }) {
  const available = await listAvailableWams(getRootDir?.());
  const meta = available.find(w => w.slug === slug);
  const entryRelUrl = meta?.entryRelUrl || `assets/USER_WAM/${slug}/index.js`;
  const { hostGroupId } = await ensureWamHost(audioCtx, meta?.imported);
  const mod = await loadModule(new URL(entryRelUrl, document.baseURI).href);
  const WamClass = mod.default || mod.WebAudioModule;
  if (!WamClass || typeof WamClass.createInstance !== 'function') throw new Error(`Invalid WAM 2.0 instrument: ${slug}`);

  const instance = await WamClass.createInstance(hostGroupId, audioCtx);
  if (initialState && instance.audioNode?.setState) await instance.audioNode.setState(initialState);
  instance.audioNode.connect(targetNode);

  const sendMidi = (status, d1, d2) => instance.audioNode?.scheduleEvents?.({
    type: 'wam-midi', time: audioCtx.currentTime, data: { bytes: Array.of(status, d1, d2) }
  });

  return {
    slug, name: meta?.name || slug, instance, gui: null,
    noteOn: (note, velocity) => sendMidi(0x90, note & 0x7f, Math.max(1, Math.min(127, velocity | 0))),
    noteOff: (note) => sendMidi(0x80, note & 0x7f, 0),
    getState: async () => (instance.audioNode?.getState ? await instance.audioNode.getState() : null),
    setState: async (state) => { if (state && instance.audioNode?.setState) await instance.audioNode.setState(state); },
    destroy: () => { try { instance.audioNode?.disconnect(); instance.audioNode?.destroy?.(); } catch (_) {} }
  };
}

export function releaseVoiceNotes(voice) {
  for (const { note, channel, isWam } of voice.notes.values()) {
    if (isWam) voice.wam?.noteOff(note);
    else voice.synth?.noteOff(channel, note);
  }
  voice.notes.clear();
}

export function unloadWamVoice(voice) {
  if (!voice.wam) return;
  document.getElementById('wam-gui-dialog')?.closeSlot?.(voice.wam);
  releaseVoiceNotes(voice);
  voice.wam.destroy();
  voice.wam = null;
}

export function createVoiceRouter(voices) {
  return {
    noteOn(note, velocity, voiceIndex = null) {
      for (const [index, voice] of voices.entries()) {
        if (voiceIndex !== null && index !== voiceIndex) continue;
        if (!voice.wam && (!voice.synth || !voice.patch)) continue;
        const pitch = note + voice.octave * 12 + voice.transpose;
        if (pitch < 0 || pitch > 127) continue;
        if (voice.notes.has(note)) {
          const prev = voice.notes.get(note);
          if (prev.isWam) voice.wam?.noteOff(prev.note);
          else voice.synth?.noteOff(prev.channel, prev.note);
        }
        if (voice.wam) { voice.wam.noteOn(pitch, velocity); voice.notes.set(note, { note: pitch, channel: 0, isWam: true }); }
        else { voice.synth.noteOn(voice.channel, pitch, velocity); voice.notes.set(note, { note: pitch, channel: voice.channel, isWam: false }); }
      }
    },
    noteOff(note, voiceIndex = null) {
      for (const [index, voice] of voices.entries()) {
        if (voiceIndex !== null && index !== voiceIndex) continue;
        const played = voice.notes.get(note);
        if (!played) continue;
        if (played.isWam) voice.wam?.noteOff(played.note);
        else voice.synth?.noteOff(played.channel, played.note);
        voice.notes.delete(note);
      }
    },
    noteOnVoice(index, note, velocity) {
      const voice = voices[index];
      if (!voice) return;
      const pitch = note + voice.octave * 12 + voice.transpose;
      if (pitch < 0 || pitch > 127) return;
      if (voice.wam) voice.wam.noteOn(pitch, velocity);
      else if (voice.synth && voice.patch) voice.synth.noteOn(voice.channel, pitch, velocity);
    },
    noteOffVoice(index, note) {
      const voice = voices[index];
      if (!voice) return;
      const pitch = note + voice.octave * 12 + voice.transpose;
      if (pitch < 0 || pitch > 127) return;
      if (voice.wam) voice.wam.noteOff(pitch);
      else if (voice.synth && voice.patch) voice.synth.noteOff(voice.channel, pitch);
    }
  };
}
