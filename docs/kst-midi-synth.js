// kst-midi-synth.js
import { readAsset } from './imported-assets.js';
import { settings } from './settings.js';
import { listSoundFonts } from './soundfont-paths.js';

const MIDI_STEM_GAIN = {
  drums: 2.8,
  bass: 2.8,
  chords: 2.4
};

export const KETRON_CHANNELS = {
  DRUMS: Array.of(8, 9),                  // MIDI Ch 9 (Drum 2), Ch 10 (Drum 1)
  BASS: Array.of(4),                      // MIDI Ch 5 (Bass)
  CHORDS: Array.of(2, 3, 5, 6, 7, 10, 11) // MIDI Ch 3, 4, 6, 7, 8, 11, 12 (Chord tracks)
};

async function assembleEntryBuffer(entry) {
  if (entry.type !== 'directory') return readAsset(entry);
  const parts = entry.children
    .filter(c => c.type === 'file' && /^part_\d+$/i.test(c.name))
    .sort((a, b) => Number(a.name.slice(5)) - Number(b.name.slice(5)));
  if (!parts.length || parts.some((p, i) => Number(p.name.slice(5)) !== i)) {
    throw new Error('General MIDI chunks must start at part_00 and be consecutive.');
  }
  const buffers = await Promise.all(parts.map(readAsset));
  const merged = new Uint8Array(buffers.reduce((sum, b) => sum + b.byteLength, 0));
  let offset = 0;
  for (const b of buffers) { merged.set(new Uint8Array(b), offset); offset += b.byteLength; }
  return merged.buffer;
}

export function findGeneralMidiEntry(folder) {
  for (const entry of folder?.children || []) {
    const clean = entry.name.replace(/\.sf2$/i, '').replace(/[\s_-]+/g, '').toLowerCase();
    if (clean === 'generalmidi') return entry;
    if (entry.type === 'directory' && !entry.children?.some(c => /^part_\d+$/i.test(c.name))) {
      const nested = findGeneralMidiEntry(entry);
      if (nested) return nested;
    }
  }
  return null;
}

export function createKstMidiSynth({ getAudio, ensureMixer, logger }) {
  let workletNode = null;
  let initPromise = null;
  let sf2Loaded = false;
  let loadedPath = null;
  let stemGates = null;

  async function ensureReady(rootDirJson = null) {
    while (initPromise) await initPromise;
    if (workletNode && sf2Loaded && loadedPath === settings.soundFont) return true;

    initPromise = (async () => {
      try {
        const audio = getAudio();
        const mixer = ensureMixer();
        await audio.audioWorklet.addModule('./kst-midi-worklet.js');

        if (!workletNode) {
          workletNode = new AudioWorkletNode(audio, 'ketron-stem-worklet', {
            numberOfInputs: 0,
            numberOfOutputs: 3,
            outputChannelCount: Array.of(2, 2, 2)
          });

          stemGates = {
            drums: audio.createGain(),
            bass: audio.createGain(),
            chords: audio.createGain()
          };
          stemGates.drums.connect(mixer.drums);
          stemGates.bass.connect(mixer.bass);
          stemGates.chords.connect(mixer.chords);

          workletNode.connect(stemGates.drums, 0);
          workletNode.connect(stemGates.bass, 1);
          workletNode.connect(stemGates.chords, 2);
        }

        if (!sf2Loaded || loadedPath !== settings.soundFont) {
          const voicesDir = rootDirJson?.list?.['VOICES'];
          if (!voicesDir) throw new Error('VOICES directory missing in rootDirJson.');
          const selectedPath = settings.soundFont;
          const entries = listSoundFonts(voicesDir);
          const match = entries.find(item => item.path === selectedPath)
            || entries.find(item => item.entry.name === selectedPath);
          const entry = selectedPath ? match?.entry : findGeneralMidiEntry(voicesDir);
          if (!entry) throw new Error(selectedPath ? `Style SoundFont not found: ${selectedPath}` : '"General MIDI" not found in VOICES.');

          const sf2Buffer = await assembleEntryBuffer(entry);
          await new Promise((resolve, reject) => {
            workletNode.port.onmessage = (e) => {
              if (e.data?.type === 'ready') resolve();
              else if (e.data?.type === 'error') reject(new Error(`General MIDI initialization failed: ${e.data.message}`));
            };
            workletNode.port.postMessage({ type: 'init', sf2Buffer }, [sf2Buffer]);
          });
          sf2Loaded = true;
          loadedPath = selectedPath;
          logger(`MIDI Style Synth ready (${entry.name} — 3 isolated stems).`);
        }
        return sf2Loaded;
      } finally {
        initPromise = null;
      }
    })();

    return initPromise;
  }

  function setStemMutes({ drumMuted, bassMuted, chordMuted }) {
    if (!stemGates) return;
    const now = getAudio().currentTime;
    stemGates.drums.gain.setTargetAtTime(drumMuted ? 0 : MIDI_STEM_GAIN.drums, now, 0.005);
    stemGates.bass.gain.setTargetAtTime(bassMuted ? 0 : MIDI_STEM_GAIN.bass, now, 0.005);
    stemGates.chords.gain.setTargetAtTime(chordMuted ? 0 : MIDI_STEM_GAIN.chords, now, 0.005);
  }


  return {
    ensureReady,
    isReady: () => Boolean(workletNode && sf2Loaded),
    setStemMutes,
    programChange: (ch, prog) => workletNode?.port.postMessage({ type: 'prog', ch, prog }),
    controllerChange: (ch, cc, val) => workletNode?.port.postMessage({ type: 'cc', ch, cc, val }),
    pitchWheel: (ch, bend) => workletNode?.port.postMessage({ type: 'pitch', ch, bend }),
    noteOn: (ch, note, vel) => workletNode?.port.postMessage({ type: 'noteOn', ch, note, vel }),
    noteOff: (ch, note) => workletNode?.port.postMessage({ type: 'noteOff', ch, note }),
    releaseStems: (bass, chords) => workletNode?.port.postMessage({ type: 'releaseStems', bass, chords }),
    allNotesOff: () => workletNode?.port.postMessage({ type: 'allNotesOff' })
  };
}
