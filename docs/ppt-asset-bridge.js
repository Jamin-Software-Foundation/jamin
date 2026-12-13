// ppt-asset-bridge.js
import { createPptPresenter } from './ppt-presenter.js';
import { importAssets, mergeImportedAssets, readAsset, saveImportedAsset, deleteImportedAsset } from './imported-assets.js';

export function findMatchingPptxEntry(rootJson, kstEntry) {
  if (!rootJson || !kstEntry?.path) return null;
  const parts = kstEntry.path.replace(/^assets\//, '').split('/');
  const pptxName = parts.pop().replace(/\.kst$/i, '.pptx');
  let folder = rootJson;
  for (const dir of parts) {
    folder = folder?.list?.[dir];
    if (!folder) return null;
  }
  return folder.children?.find(c => c.type === 'file' && c.name.toLowerCase() === pptxName.toLowerCase()) || null;
}

export function createPptAssetBridge({ getAudio, getRootDir, setRootDir, getSelectedStyle, initializeAssets, logger }) {
  const pptPresenter = createPptPresenter({
    logger,
    onFileLoaded: async (buffer, fileName) => {
      const selected = getSelectedStyle();
      const rootDirJson = getRootDir();
      if (!selected?.handle?.path) {
        pptPresenter.setCanDelete(false);
        return logger(`Loaded ${fileName} (not saved: no active style selected).`);
      }
      const targetPath = selected.handle.path.replace(/^assets\//, '').replace(/\.kst$/i, '.pptx');
      const exists = Boolean(findMatchingPptxEntry(rootDirJson, selected.handle));
      const msg = exists
        ? `"${selected.name}" already has a saved presentation.\n\nOverwrite "${targetPath}" with "${fileName}"?`
        : `Save "${fileName}" as "${targetPath}" so it loads automatically with this style?`;
      if (!window.confirm(msg)) return logger(`Loaded ${fileName} for this session only (not saved to ${targetPath}).`);
      await saveImportedAsset(targetPath, buffer);
      if (rootDirJson) await mergeImportedAssets(rootDirJson);
      pptPresenter.setCanDelete(true);
      logger(`Saved ${fileName} as ${targetPath}`);
    },
    onDeleteRequested: async () => {
      const selected = getSelectedStyle();
      const rootDirJson = getRootDir();
      if (!selected?.handle?.path) return;
      const match = findMatchingPptxEntry(rootDirJson, selected.handle);
      if (!match?.imported) return logger('Only user-saved presentations in IndexedDB can be deleted.');
      if (!window.confirm(`Delete saved presentation "${match.path}" from browser storage?`)) return;
      await deleteImportedAsset(match.path);
      const updated = await mergeImportedAssets(await (await fetch('./manifest.json')).json());
      setRootDir(updated);
      const fallback = findMatchingPptxEntry(updated, selected.handle);
      if (fallback) {
        await pptPresenter.loadArrayBuffer(await readAsset(fallback), fallback.name);
        pptPresenter.setCanDelete(Boolean(fallback.imported));
        logger(`Deleted saved override; restored built-in ${fallback.name}.`);
      } else {
        pptPresenter.clear();
        logger(`Deleted ${match.path}.`);
      }
    }
  });

  window.addEventListener('jamin-ppt-shown', () => pptPresenter.refreshView());

  document.getElementById('btn-import').addEventListener('click', () => document.getElementById('import-input').click());
  document.getElementById('import-input').addEventListener('change', async e => {
    const file = e.target.files?.[0];
    if (!file) return;
    const importBtn = document.getElementById('btn-import'), statusEl = document.getElementById('engine-status');
    importBtn.disabled = true;
    statusEl.textContent = `Validating ${file.name}...`;
    try {
      const count = await importAssets(file, getAudio(), msg => { statusEl.textContent = msg; });
      logger(`Imported ${count} files from ${file.name}.`);
      if (getRootDir()) await initializeAssets();
    } catch (err) {
      logger(`Import failed: ${err.message}`);
    } finally {
      importBtn.disabled = false;
      e.target.value = '';
    }
  });

  async function syncStylePptx(kstEntry, isCurrentToken) {
    const matchingPptx = findMatchingPptxEntry(getRootDir(), kstEntry);
    if (matchingPptx) {
      const pptxBuffer = await readAsset(matchingPptx);
      if (isCurrentToken()) {
        window.showBrowser('ppt');
        await pptPresenter.loadArrayBuffer(pptxBuffer, matchingPptx.name);
        pptPresenter.setCanDelete(Boolean(matchingPptx.imported));
      }
    } else if (isCurrentToken()) {
      pptPresenter.clear();
    }
  }

  return { pptPresenter, syncStylePptx };
}
