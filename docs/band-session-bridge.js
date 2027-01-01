// band-session-bridge.js
import { initBandSession, missingAssetPaths } from './band-session.js';
import { getBandMixerState, applyBandMixerState } from './band-mixer.js';
import { findBandAsset, listBandAssetFiles, styleBandAssetPaths, voiceBandAssetPaths, wamBandAssetPaths, missingBandAssetPaths, missingStyleAssetPaths } from './band-assets.js';
import { readAssetForTransfer, saveImportedAsset } from './imported-assets.js';

export function createBandBridge({
  getAudio, ensureMixer, getWamRack, broadcaster, guitar, midi, rigBridge, voices,
  arranger, mixerState, mixerUpdaters, stylePreview, voiceRouting,
  pptPresenter, styleGroups, selectStyle, renderStyles, renderTempoLabel,
  syncKeyToVoices, initializeAssets, getRootDir, ensureRootDir,
  getSelectedStyle, clearSelectedStyle, isStyleLoaded,
  keyInput, tempoInput, noteNames, logger, ...rest
}) {
  let syncedPlayback = null;
  let bandAssetsPromise = null;

  async function ensureBandAssets() {
    if (bandAssetsPromise) return bandAssetsPromise;
    if (getRootDir()) return;
    bandAssetsPromise = ensureRootDir();
    try { await bandAssetsPromise; } finally { bandAssetsPromise = null; }
  }

  return initBandSession({ ...rest,
    getAudio, ensureMixer, getRootDir, broadcaster,
    guitar: { ...guitar, getAudio },
    midi,
    registrations: rigBridge.regs,
    syncRig: rigBridge.syncMode,
    logger,
    onLeaderLeave: () => { if (arranger.getState().isPlaying) arranger.stopImmediate(); },
    setBandMode: active => {
      if (active) stylePreview.stop();
      syncedPlayback = null;
      midi.clearActiveNotes();
      guitar.strummer.stop();
      voiceRouting.setBandMode(active);
    },
    listBandAssets: async path => {
      await ensureBandAssets();
      return listBandAssetFiles(getRootDir(), path).map(entry => ({
        path: entry.path.replace(/^assets\//, ''),
        read: () => readAssetForTransfer(entry)
      }));
    },
    getBandAssetPaths: async kind => {
      if (kind === 'voices') {
        await ensureBandAssets();
        return voiceBandAssetPaths(getRootDir(), (await voices.getState()).voices);
      }
      if (kind === 'wam') {
        await ensureBandAssets();
        const state = await getWamRack?.().getState();
        return wamBandAssetPaths(getRootDir(), Object.values(state || {}).flat().map(item => item.slug));
      }
      const selected = getSelectedStyle();
      if (kind === 'transport' && selected?.handle && !selected.handle.isDanZaiAi) {
        await ensureBandAssets();
        return styleBandAssetPaths(getRootDir(), selected.handle);
      }
      if (kind === 'rig') {
        const path = rigBridge.getRigState().cabinet?.irPath;
        if (!path) return [];
        await ensureBandAssets();
        const entry = findBandAsset(getRootDir(), path);
        if (!entry || entry.type !== 'file') throw new Error(`IR not found: ${path}`);
        return [entry.path.replace(/^assets\//, '')];
      }
      return [];
    },
    findMissingAssets: async paths => {
      await ensureBandAssets();
      return missingBandAssetPaths(getRootDir(), paths);
    },
    storeBandAsset: saveImportedAsset,
    onAssetsReceived: initializeAssets,
    getLeaderState: async kind => {
      if (kind === 'voices') return voices.getState();
      if (kind === 'wam') return getWamRack?.().getState() ?? {};
      if (kind === 'mixer') return getBandMixerState(mixerState);
      if (kind === 'rig') return rigBridge.getRigState();
      const state = arranger.getState();
      const selected = getSelectedStyle();
      return {
        style: selected ? { path: selected.path, name: selected.name, assetPath: selected.handle.path.replace(/^assets\//, '') } : null,
        key: keyInput.value,
        tempoShift: Number(tempoInput.value),
        introEnding: state.introEnding,
        variation: state.currentVariation,
        playing: state.isPlaying,
        position: arranger.getPlaybackPosition(),
        playbackId: arranger.getPlaybackId(),
        chord: { type: state.currentChordType, root: state.currentChordRoot, bass: state.currentBassRoot }
      };
    },
    applyChordProEvent: async event => {
      if (Number.isInteger(event.slideIndex)) pptPresenter.goToSlide?.(event.slideIndex);
      for (const command of event.commands) {
        if (command === 'IA' || command === 'IB' || command === 'IC' || command === 'ID') {
          arranger.setIntroEnding(command === 'IA' ? 0 : command === 'IB' ? 1 : 2);
        } else if (command[0] === 'M') {
          arranger.setVariation(command.charCodeAt(1) - 65, 'chordpro');
        } else if (command[0] === 'F') {
          arranger.playFill(command.charCodeAt(1) - 65);
        } else if (command === 'BR') {
          arranger.playBreak();
        } else if (command[0] === 'E') {
          arranger.setIntroEnding(command === 'EA' ? 0 : command === 'EB' ? 1 : 2);
          if (arranger.getState().isPlaying && !arranger.getState().endingScheduled) arranger.toggleStartEnd();
        }
      }
      if (event.chord) {
        const { ketronType, rootPitch, bassPitch } = event.chord;
        arranger.changeChord(ketronType, rootPitch, bassPitch);
        const voiceList = (await voices.getState()).voices;
        const ctx = getAudio();
        if (ctx && guitar.strummer.clock.audioCtx !== ctx) guitar.strummer.setAudioContext(ctx);
        guitar.strummer.setExternalChord([ketronType, rootPitch, bassPitch], {
          playVoice1: Boolean(voiceList[0]?.patch || voiceList[0]?.wamSlug),
          playVoice2: Boolean(voiceList[1]?.patch || voiceList[1]?.wamSlug),
          isBarDownbeat: event.isBarDownbeat
        });
      }
    },
    applyLiberLiveEvent: event => {
      if (event.type === 'keyboard') {
        guitar.applyKeyboardEvent(event.event);
      } else if (event.type === 'key') {
        keyInput.value = noteNames[event.semitone];
        keyInput.dispatchEvent(new Event('change'));
      } else if (event.type === 'chord') {
        const ctx = getAudio();
        if (ctx && guitar.strummer.clock.audioCtx !== ctx) guitar.strummer.setAudioContext(ctx);
        arranger.requestVariation();
        arranger.changeChord(...event.chord);
        guitar.strummer.setExternalChord(event.chord, {
          playVoice1: true,
          playVoice2: true,
          isBarDownbeat: event.direction === 'down'
        });
      } else if (event.type === 'release' && !guitar.strummer.autoHold) {
        guitar.strummer.stop();
      }
    },
    applyLeaderState: async (kind, state, receivedAt, isCurrent) => {
      if (!state || typeof state !== 'object') throw new Error('Invalid leader state.');
      if (kind === 'mixer') {
        applyBandMixerState(state, mixerState, mixerUpdaters);
        return;
      }
      if (kind === 'wam') {
        if (!getWamRack || !isValidWamRackState(state)) throw new Error('Invalid WAM effect state.');
        const missing = [];
        await getWamRack().setState(state, missing);
        if (missing.length) throw Object.assign(new Error(`Missing ${missing.join(', ')}`), { missing: missingAssetPaths(missing) });
        return;
      }
      if (kind === 'rig') {
        if (!Array.isArray(state.chain) || state.chain.length !== 5 ||
          state.chain.some(p => !p || typeof p.id !== 'string' ||
            !Number.isFinite(p.v1) || p.v1 < 0 || p.v1 > 127 ||
            !Number.isFinite(p.v2) || p.v2 < 0 || p.v2 > 127 ||
            typeof p.active !== 'boolean') ||
          (state.cabinet !== null && (!state.cabinet || typeof state.cabinet !== 'object' ||
            (state.cabinet.irPath !== null && typeof state.cabinet.irPath !== 'string') ||
            !Number.isFinite(state.cabinet.level) || state.cabinet.level < 0 || state.cabinet.level > 2 ||
            !Number.isFinite(state.cabinet.room) || state.cabinet.room < 0 || state.cabinet.room > 1 ||
            typeof state.cabinet.enabled !== 'boolean'))) {
          throw new Error('Invalid guitar rig settings.');
        }
        await rigBridge.setRigState(state);
        return;
      }
      if (kind === 'voices') {
        if (!Array.isArray(state.voices) || state.voices.length !== 2 ||
          state.voices.some(voice => !voice || typeof voice !== 'object' ||
            (voice.wamSlug != null && (typeof voice.wamSlug !== 'string' || !/^[a-z0-9._-]+$/i.test(voice.wamSlug) || voice.wamSlug === '.' || voice.wamSlug === '..')))) {
          throw new Error('Invalid voice settings.');
        }
        if (state.voices.some(v => v.soundFont || v.wamSlug)) await ensureBandAssets();
        if (!isCurrent()) return;
        const missing = await voices.setState(state);
        if (missing.length) throw Object.assign(new Error(`Missing ${missing.join(', ')}`), { missing: missingAssetPaths(missing) });
        return;
      }
      if (typeof state.playing !== 'boolean' || !Number.isSafeInteger(state.playbackId) || state.playbackId < 0 ||
        !Number.isFinite(state.position) || state.position < 0 ||
        !noteNames.includes(state.key) || !Number.isFinite(state.tempoShift) || state.tempoShift < -6 || state.tempoShift > 6 ||
        !Number.isInteger(state.introEnding) || state.introEnding < 0 || state.introEnding > 2 ||
        (state.variation !== undefined && (!Number.isInteger(state.variation) || state.variation < -1 || state.variation > 7)) ||
        (state.chord !== undefined && (!state.chord || typeof state.chord.type !== 'string' ||
          !Number.isInteger(state.chord.root) || state.chord.root < 0 || state.chord.root > 11 ||
          !Number.isInteger(state.chord.bass) || state.chord.bass < 0 || state.chord.bass > 11))) {
        throw new Error('Invalid style playback state.');
      }

      const keyChanged = keyInput.value !== state.key;
      const tempoChanged = Number(tempoInput.value) !== state.tempoShift;
      keyInput.value = state.key;
      tempoInput.value = state.tempoShift;
      renderTempoLabel();

      if (keyChanged) syncKeyToVoices();
      arranger.setIntroEnding(state.introEnding);
      document.querySelectorAll('.intro-choice').forEach(b => b.setAttribute('aria-pressed', String(Number(b.dataset.intro) === state.introEnding)));

      let styleChanged = false;
      const selected = getSelectedStyle();
      if (state.style) {
        if (typeof state.style.path !== 'string' || typeof state.style.name !== 'string') throw new Error('Invalid style selection.');
        await ensureBandAssets();
        if (!isCurrent()) return;
        if (!isStyleLoaded() || selected?.path !== state.style.path || selected?.name !== state.style.name) {
          styleChanged = true;
          const entry = styleGroups.get(state.style.path)?.find(item => item.name === state.style.name);
          if (!entry) throw Object.assign(new Error(`Missing style: ${state.style.path}/${state.style.name}`), { missing: missingStyleAssetPaths(state.style) });
          await selectStyle(entry, state.style.path);
          if (!isCurrent()) return;
        }
      } else {
        if (state.playing) throw new Error('Leader has not selected a style.');
        if (selected) {
          clearSelectedStyle();
          pptPresenter.clear();
          renderStyles();
        }
      }

      const bpm = Math.ceil(arranger.getState().tempo * Math.pow(2, state.tempoShift / 12));
      document.getElementById('style-tempo').textContent = `${bpm} BPM`;
      rigBridge.syncTempo(bpm);
      if (!state.playing || !arranger.getState().isPlaying || syncedPlayback !== state.playbackId || styleChanged || keyChanged || tempoChanged) {
        const elapsed = state.position + Math.max(0, (Date.now() - receivedAt) / 1000);
        arranger.syncPlayback(state.playing, elapsed);
      }
      if (state.chord) arranger.changeChord(state.chord.type, state.chord.root, state.chord.bass);
      if (state.variation >= 0 && arranger.getState().currentVariation !== state.variation) arranger.setVariation(state.variation);
      syncedPlayback = state.playing ? state.playbackId : null;
    }
  });
}

function isValidWamRackState(state) {
  const channels = ['master', 'drums', 'bass', 'chords', 'voice1', 'voice2'];
  return Boolean(state && typeof state === 'object' && channels.every(channel =>
    Array.isArray(state[channel]) && state[channel].length <= 16 &&
    state[channel].every(item => item && typeof item.slug === 'string' &&
      /^[a-z0-9._-]+$/i.test(item.slug) && item.slug !== '.' && item.slug !== '..' &&
      typeof item.bypassed === 'boolean' &&
      (item.state === null || (item.state && typeof item.state === 'object')))));
}
