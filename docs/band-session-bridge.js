// band-session-bridge.js
import { initBandSession, missingAssetPaths } from './band-session.js';
import { getBandMixerState, applyBandMixerState } from './band-mixer.js';
import { findBandAsset, listBandAssetFiles, styleBandAssetPaths, missingBandAssetPaths, missingStyleAssetPaths } from './band-assets.js';
import { readAssetForTransfer, saveImportedAsset } from './imported-assets.js';

export function createBandBridge({
  getAudio, ensureMixer, broadcaster, guitar, midi, rigBridge, voices,
  arranger, mixerState, mixerUpdaters, stylePreview, voiceRouting,
  pptPresenter, styleGroups, selectStyle, renderStyles, renderTempoLabel,
  syncKeyToVoices, initializeAssets, getRootDir, ensureRootDir,
  getSelectedStyle, clearSelectedStyle, isStyleLoaded,
  keyInput, tempoInput, noteNames, logger
}) {
  let syncedPlayback = null;
  let bandAssetsPromise = null;

  async function ensureBandAssets() {
    if (bandAssetsPromise) return bandAssetsPromise;
    if (getRootDir()) return;
    bandAssetsPromise = ensureRootDir();
    try { await bandAssetsPromise; } finally { bandAssetsPromise = null; }
  }

  return initBandSession({
    getAudio, ensureMixer, broadcaster,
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
      const selected = getSelectedStyle();
      if (kind === 'transport' && selected?.handle) {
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
    getLeaderState: kind => {
      if (kind === 'voices') return voices.getState();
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
        playbackId: arranger.getPlaybackId()
      };
    },
    applyLeaderState: async (kind, state, receivedAt, isCurrent) => {
      if (!state || typeof state !== 'object') throw new Error('Invalid leader state.');
      if (kind === 'mixer') {
        applyBandMixerState(state, mixerState, mixerUpdaters);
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
        if (!Array.isArray(state.voices) || state.voices.length !== 2) throw new Error('Invalid voice settings.');
        if (state.voices.some(v => v.soundFont)) await ensureBandAssets();
        if (!isCurrent()) return;
        const missing = await voices.setState(state);
        if (missing.length) throw Object.assign(new Error(`Missing ${missing.join(', ')}`), { missing: missingAssetPaths(missing) });
        return;
      }
      if (typeof state.playing !== 'boolean' || !Number.isSafeInteger(state.playbackId) || state.playbackId < 0 ||
        !Number.isFinite(state.position) || state.position < 0 ||
        !noteNames.includes(state.key) || !Number.isFinite(state.tempoShift) || state.tempoShift < -6 || state.tempoShift > 6 ||
        !Number.isInteger(state.introEnding) || state.introEnding < 0 || state.introEnding > 2 ||
        (state.variation !== undefined && (!Number.isInteger(state.variation) || state.variation < -1 || state.variation > 7))) {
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
      if (state.variation >= 0 && arranger.getState().currentVariation !== state.variation) arranger.setVariation(state.variation);
      syncedPlayback = state.playing ? state.playbackId : null;
    }
  });
}
