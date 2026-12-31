// docs/voices.js
import { WorkletSynthesizer } from './spessasynth/spessasynth_lib.js';
import { createSf2Scanner } from './sf2-bank-scanner.js';
import { VOICE_FIELDS, initVoiceSettingsUI, renderVoiceSettings, applyVoiceEffects } from './voice-ui.js';
import { loadWamInstrument, releaseVoiceNotes, unloadWamVoice, createVoiceRouter } from './wam-instrument.js';

export function createVoices(getAudio, getMixer, log, onVoice1Created = null, onChange = () => {}, getRootDir = () => null) {
  const voices = Array.of(0, 1).map((idx) => ({
    synth: null, wam: null, request: 0, queue: Promise.resolve(), file: null, patch: null, channel: 0,
    octave: 0, transpose: 0, reverb: idx === 0 ? 8 : 55, effect: '0',
    lowFrequency: '0', lowGain: '0', highFrequency: '0', highGain: '0', mode: null, notes: new Map()
  }));
  let selected = 0, modulePromise = null;
  const $ = id => document.getElementById(id);
  const status = text => { $('status').textContent = text; };
  const showSettings = () => { renderVoiceSettings(voices, selected); if (voices[selected]?.wam) $('sf2-play-btn').disabled = false; };
  const router = createVoiceRouter(voices);

  initVoiceSettingsUI();

  function load(index, item, patch) {
    const voice = voices[index], request = ++voice.request;
    voice.queue = voice.queue.then(async () => {
      if (request !== voice.request) return;
      status(`Voice ${index + 1}: loading ${item.path}...`);
      let created = null;
      try {
        const audio = getAudio();
        if (!modulePromise) {
          modulePromise = audio.audioWorklet.addModule('./spessasynth/spessasynth_processor.min.js').catch(err => { modulePromise = null; throw err; });
        }
        await modulePromise;
        if (!voice.synth) {
          created = new WorkletSynthesizer(audio, { coreUrl: './spessasynth/spessasynth_core.js', fflateUrl: './spessasynth/fflate.js', stbVorbisUrl: './spessasynth/stb-vorbis.js' });
          await created.isReady;
        }
        const target = voice.synth || created;
        if (voice.file !== item) {
          const buffer = item.buffer.slice(0);
          if (request !== voice.request) { if (created) created.destroy(); return; }
          if (voice.synth) releaseVoiceNotes(voice);
          await target.soundBankManager.addSoundBank(buffer, 'selected-soundfont');
          voice.file = item;
        }
        if (created) {
          created.connect(getMixer()[`voice${index + 1}`]);
          voice.synth = created;
          if (index === 0 && onVoice1Created) onVoice1Created(created);
        }
        if (request !== voice.request) return;
        unloadWamVoice(voice);
        releaseVoiceNotes(voice);
        voice.patch = patch; voice.mode = null;
        applyVoiceEffects(voice, index === 0);
        $(`voice${index + 1}-name`).textContent = patch.name;
        scanner.render();
        status(`Voice ${index + 1}: ${patch.name} (${item.path})`);
        showSettings(); onChange();
      } catch (error) {
        if (created && created !== voice.synth) created.destroy();
        status(`Voice ${index + 1} SoundFont error: ${error.message}`);
      }
    });
    return voice.queue;
  }

  function loadWam(index, slug, initialState = null) {
    const voice = voices[index], request = ++voice.request;
    voice.queue = voice.queue.then(async () => {
      if (request !== voice.request) return;
      try {
        if (voice.wam?.slug === slug) {
          releaseVoiceNotes(voice);
          await voice.wam.setState(initialState);
          status(`Voice ${index + 1}: WAM ${voice.wam.name}`);
          showSettings(); onChange();
          return;
        }
        status(`Voice ${index + 1}: loading WAM ${slug}...`);
        const wam = await loadWamInstrument({ audioCtx: getAudio(), getRootDir, targetNode: getMixer()[`voice${index + 1}`], slug, initialState });
        if (request !== voice.request) { wam.destroy(); return; }
        unloadWamVoice(voice);
        voice.patch = null; voice.wam = wam;
        $(`voice${index + 1}-name`).textContent = `WAM: ${wam.name}`;
        scanner.render(); status(`Voice ${index + 1}: WAM ${wam.name}`); showSettings(); onChange();
      } catch (error) { status(`Voice ${index + 1} WAM error: ${error.message}`); }
    });
    return voice.queue;
  }

  const scanner = createSf2Scanner(voices, load, log);
  for (const [id, key] of Object.entries(VOICE_FIELDS)) {
    $(id).addEventListener('input', () => {
      const voice = voices[selected];
      voice[key] = (key === 'octave' || key === 'transpose' || key === 'reverb') ? Number($(id).value) : $(id).value;
      if (key === 'reverb' && voice.synth) voice.synth.controllerChange(voice.channel, 91, voice.reverb);
      else if (key !== 'octave' && key !== 'transpose') applyVoiceEffects(voice, selected === 0);
      showSettings(); onChange();
    });
  }
  Array.of(0, 1).forEach(idx => $(`select-voice${idx + 1}`).addEventListener('click', () => { if (selected !== idx) { selected = idx; showSettings(); onChange(); } }));
  $('sf2-input').addEventListener('change', async event => {
    const file = event.target.files?.at(0);
    if (!file) return;
    try { const item = scanner.makeItem(await file.arrayBuffer(), file.name); scanner.render(Array.of(item)); if (item.patches.length) load(selected, item, item.patches.at(0)); }
    catch (error) { status(`SoundFont error: ${error.message}`); }
  });
  $('sf2-play-btn').addEventListener('click', async () => {
    const voice = voices[selected];
    if (!voice.synth && !voice.wam) return;
    const audio = getAudio();
    if (audio.state === 'suspended') await audio.resume();
    if (voice.wam) { voice.wam.noteOn(60, 100); setTimeout(() => voice.wam?.noteOff(60), 1000); }
    else { voice.synth.noteOn(voice.channel, 60, 100); setTimeout(() => voice.synth.noteOff(voice.channel, 60), 1000); }
  });

  showSettings();
  return {
    scan: scanner.scan, cancelScan: scanner.cancelScan, getItems: scanner.getLastItems,
    loadWam, getWamVoice: index => voices[index]?.wam || null, ...router,
    getState: async () => ({
      selected,
      voices: await Promise.all(voices.map(async v => ({
        soundFont: v.file?.path || null, patch: v.patch ? { key: v.patch.key, name: v.patch.name } : null,
        wamSlug: v.wam?.slug || null, wamState: v.wam ? await v.wam.getState() : null,
        octave: v.octave, transpose: v.transpose, reverb: v.reverb, effect: v.effect,
        lowFrequency: v.lowFrequency, lowGain: v.lowGain, highFrequency: v.highFrequency, highGain: v.highGain
      })))
    }),
    transposeBoth(step) {
      if (voices.some(v => v.transpose + step < -12 || v.transpose + step > 12)) return false;
      voices.forEach(v => { v.transpose += step; }); showSettings(); onChange(); return true;
    },
    shiftVoice1Octave(step, beforeChange) {
      const voice = voices[0];
      const next = Math.max(-2, Math.min(2, voice.octave + step));
      if (next === voice.octave) return;
      beforeChange();
      voice.octave = next;
      if (selected === 0) showSettings();
      // The performance event is shared separately; publishing state would apply the step twice.
    },
    setTransposeBoth(semitones) {
      const clamped = Math.max(-12, Math.min(12, semitones));
      if (voices.every(v => v.transpose === clamped)) return;
      voices.forEach(v => { v.transpose = clamped; }); showSettings(); onChange();
    },
    async setState(state) {
      const missing = new Array(), loads = new Array();
      state.voices.forEach((saved, index) => {
        const voice = voices[index];
        Array.of('octave', 'transpose', 'reverb', 'effect', 'lowFrequency', 'lowGain', 'highFrequency', 'highGain').forEach(k => { if (saved[k] !== undefined) voice[k] = saved[k]; });
        applyVoiceEffects(voice, index === 0);
        if (saved.wamSlug) { loads.push(loadWam(index, saved.wamSlug, saved.wamState || null).then(() => { if (!voices[index].wam) missing.push(`Voice ${index + 1} WAM: ${saved.wamSlug}`); })); return; }
        unloadWamVoice(voice);
        if (!saved.soundFont) { if (voice.synth) releaseVoiceNotes(voice); voice.file = null; voice.patch = null; $(`voice${index + 1}-name`).textContent = 'NO VOICE SELECTED'; return; }
        const item = scanner.getLastItems().find(c => c.path === saved.soundFont);
        const patch = item?.patches.find(c => c.key === saved.patch?.key && c.name === saved.patch?.name);
        if (patch && (voice.file !== item || voice.patch !== patch)) loads.push(load(index, item, patch));
        else if (patch) applyVoiceEffects(voice, index === 0);
        else missing.push(`Voice ${index + 1}: ${saved.soundFont}`);
      });
      selected = state.selected === 1 ? 1 : 0; showSettings();
      await Promise.all(loads); scanner.render();
      return missing;
    },
    setVoiceReverb(index, amount) {
      const voice = voices.at(index);
      if (!voice) return;
      const reverb = Math.max(0, Math.min(127, Math.round(amount)));
      if (voice.reverb === reverb) return;
      voice.reverb = reverb;
      if (voice.synth) voice.synth.controllerChange(voice.channel, 91, voice.reverb);
      if (selected === index) showSettings(); onChange();
    }
  };
}
