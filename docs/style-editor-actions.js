// style-editor-actions.js
import { saveImportedAssetsBatch } from './imported-assets.js';
import { setStyleAudioFolders } from './kshp-loader.js';
import { buildDrumAssets, ensureEditableKstBuffer, buildPreviewStyle } from './style-editor-builder.js';

export function createStylePreview({ getRootDir, getSelectedStyle, getSavedStyle, isBandActive, getAudio, load, player, logger }) {
  let token = 0, active = false;

  function stop() {
    token++;
    if (!active) return;
    player.stopImmediate();
    active = false;
    const saved = getSavedStyle();
    if (saved) player.setStyleData(saved.tempo, saved.loopAudioBuffers);
    logger('Style preview stopped; saved style restored.');
  }

  async function start(session, selections) {
    if (isBandActive()) throw new Error('Style preview is unavailable during a band session.');
    if (!getSavedStyle()) throw new Error('Wait for the active style to finish loading.');
    const current = ++token;
    const { buffer, root } = await buildPreviewStyle(getRootDir(), session, selections);
    const audio = getAudio();
    await audio.resume();
    if (current !== token) return;
    const loaded = await load(buffer, root, audio);
    if (current !== token || getSelectedStyle()?.handle !== session.handle || isBandActive()) return;
    if (player.getState().isPlaying) player.stopImmediate();
    player.setStyleData(loaded.tempo, loaded.loopAudioBuffers);
    active = true;
    try { player.toggleStartEnd(); } catch (error) { stop(); throw error; }
    logger('Previewing unsaved style. Press Stop Preview to restore the saved style.');
  }

  return { start, stop, isActive: () => active };
}

export async function runStyleSave({ root, session, selections, asNew, getSelectedStyle, onSave, logger }) {
  const { handle } = session, isImported = Boolean(handle.imported);
  const fullPath = handle.path.replace(/^assets\//, ''), dir = fullPath.slice(0, fullPath.lastIndexOf('/') + 1);
  let fileName = fullPath.slice(fullPath.lastIndexOf('/') + 1);

  if (asNew) {
    const entered = window.prompt('Save style as (new name):', fileName.replace(/\.kst$/i, ''));
    if (entered === null) return;
    const clean = entered.trim().replace(/\.kst$/i, '');
    if (!clean || /[\\/:*?"<>|]/.test(clean) || clean === '.' || clean === '..') {
      logger('Invalid style name.');
      return window.alert('Invalid style name.');
    }
    fileName = `${clean}.KST`;
  }

  const targetPath = dir + fileName;
  const exists = (dir.slice(0, -1).split('/').reduce((n, p) => n?.list?.[p], root)?.children || [])
    .some(c => c.type === 'file' && c.name.toLowerCase() === fileName.toLowerCase());
  if ((!asNew || exists) &&
      !window.confirm(`${exists ? 'Overwrite' : 'Save'} "${targetPath}"${isImported || asNew ? '' : ' (built-in style; saved copy takes precedence)'}?`)) return;

  if (getSelectedStyle()?.handle !== handle) throw new Error('The active style changed. Reopen the editor.');
  const { baseDrum, drums, bass, chord, mutedChannels } = selections;
  const workingBuf = await ensureEditableKstBuffer(root, session.buffer, mutedChannels);
  const drum = await buildDrumAssets(root, baseDrum, session.tempo, drums);
  const finalDrum = baseDrum ? (drum.assets.length ? drum.folder : baseDrum) : '';
  const bytes = setStyleAudioFolders(workingBuf, { drum: finalDrum, bass, chord });
  await saveImportedAssetsBatch([...drum.assets, { path: targetPath, data: bytes }]);
  await onSave({ path: targetPath, bytes });
  logger(`Style saved as ${targetPath}`);
}
