import {
  listAllImportedAssets,
  deleteImportedAssetsBatch,
  clearStagingStore,
  getStorageUsageEstimate,
  exportBackupZip,
  readAsset,
} from './imported-assets.js';
import { getStyleAudioFolders } from './kshp-loader.js';

function formatBytes(bytes) {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

export function createAssetManager({ getRootDir, onAssetsChanged, logger = () => {} } = {}) {
  const toggleBtn = document.getElementById('btn-storage');
  const container = document.getElementById('storage-browser');

  if (!toggleBtn || !container) {
    logger('Storage UI elements (#btn-storage / #storage-browser) missing in console-layout.js.');
    return { refresh: async () => {} };
  }

  let activeFilter = 'ALL';
  let searchQuery = '';
  let cachedItems = [];

  function renderLayout() {
    container.innerHTML = `
      <div style="display:flex; flex-direction:column; gap:8px; height:100%; min-height:0;">
        <div style="display:flex; gap:6px; align-items:center; flex-wrap:wrap;">
          <select id="st-filter" aria-label="Filter category">
            <option value="ALL">All Categories</option>
            <option value="USER_STYLE/">Styles & PPTX</option>
            <option value="USER_MODELING/">Modeling Loops</option>
            <option value="VOICES/">SoundFonts (VOICES)</option>
            <option value="USER_IR/">Cabinet IRs</option>
          </select>
          <input id="st-search" type="search" placeholder="Filter by filename..." style="flex:1; min-width:120px;" />
          <button id="st-export-btn" type="button" title="Export shown files (or all files) to a backup ZIP">Export ZIP</button>
          <button id="st-cleanup-btn" type="button" title="Clear interrupted import staging and find unused modeling loops">Cleanup Unused</button>
          <button id="st-delete-filtered-btn" type="button" style="background:#b91c1c; color:#fff;">Delete Shown</button>
        </div>
        <div id="st-summary" style="font-size:0.8rem; opacity:0.85;">Loading IndexedDB inventory...</div>
        <div id="st-list" style="flex:1; min-height:0; overflow:auto; border:1px solid rgba(255,255,255,0.15); border-radius:6px; padding:4px; display:flex; flex-direction:column; gap:4px;"></div>
      </div>
    `;

    const filterEl = container.querySelector('#st-filter');
    const searchEl = container.querySelector('#st-search');
    const exportBtn = container.querySelector('#st-export-btn');

    filterEl.value = activeFilter;
    searchEl.value = searchQuery;

    filterEl.addEventListener('change', () => {
      activeFilter = filterEl.value;
      renderRows();
    });

    searchEl.addEventListener('input', () => {
      searchQuery = searchEl.value.trim().toLowerCase();
      renderRows();
    });

    exportBtn.addEventListener('click', async () => {
      const filtered = getFilteredItems();
      if (!filtered.length) return;

      exportBtn.disabled = true;
      const summaryEl = container.querySelector('#st-summary');
      try {
        const count = await exportBackupZip(
          filtered.map(i => i.path),
          (done, total, path) => {
            if (summaryEl) summaryEl.textContent = `Packing ZIP (${done}/${total}): ${path}`;
          }
        );
        logger(`Exported ${count} files to backup ZIP.`);
      } catch (err) {
        logger(`ZIP export failed: ${err.message}`);
      } finally {
        exportBtn.disabled = false;
        await refresh();
      }
    });

    container.querySelector('#st-cleanup-btn').addEventListener('click', runCleanup);
    container.querySelector('#st-delete-filtered-btn').addEventListener('click', deleteFiltered);
  }

  function getFilteredItems() {
    return cachedItems.filter(item => {
      if (activeFilter !== 'ALL' && !item.path.startsWith(activeFilter)) return false;
      if (searchQuery && !item.path.toLowerCase().includes(searchQuery)) return false;
      return true;
    });
  }

  async function refresh() {
    cachedItems = await listAllImportedAssets();
    const totalBytes = cachedItems.reduce((sum, item) => sum + item.size, 0);
    const estimate = await getStorageUsageEstimate();

    const quotaText = estimate?.quota
      ? ` • Browser Quota: ${formatBytes(estimate.usage || 0)} / ${formatBytes(estimate.quota)}`
      : '';

    const summaryEl = container.querySelector('#st-summary');
    if (summaryEl) {
      summaryEl.textContent = `Imported files: ${cachedItems.length} (${formatBytes(totalBytes)})${quotaText}`;
    }
    renderRows();
  }

  function renderRows() {
    const listEl = container.querySelector('#st-list');
    if (!listEl) return;

    const filtered = getFilteredItems();
    const delBtn = container.querySelector('#st-delete-filtered-btn');
    const exportBtn = container.querySelector('#st-export-btn');
    if (delBtn) delBtn.disabled = filtered.length === 0;
    if (exportBtn) exportBtn.disabled = filtered.length === 0;

    if (!filtered.length) {
      listEl.innerHTML = `<div style="padding:12px; opacity:0.7; font-size:0.85rem;">No imported files match this filter.</div>`;
      return;
    }

    listEl.replaceChildren();
    for (const item of filtered) {
      const row = document.createElement('div');
      Object.assign(row.style, {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '8px',
        padding: '4px 8px',
        background: 'rgba(255,255,255,0.04)',
        borderRadius: '4px',
        fontSize: '0.8rem',
      });

      const label = document.createElement('span');
      label.textContent = item.path;
      label.style.wordBreak = 'break-all';

      const right = document.createElement('div');
      right.style.cssText = 'display:flex; align-items:center; gap:8px; flex-shrink:0;';

      const sizeSpan = document.createElement('span');
      sizeSpan.textContent = formatBytes(item.size);
      sizeSpan.style.opacity = '0.75';

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = 'Delete';
      btn.addEventListener('click', async () => {
        if (!window.confirm(`Delete "${item.path}" (${formatBytes(item.size)}) from IndexedDB?`)) return;
        await deleteImportedAssetsBatch([item.path]);
        logger(`Deleted ${item.path}`);
        await refresh();
        await onAssetsChanged?.();
      });

      right.append(sizeSpan, btn);
      row.append(label, right);
      listEl.appendChild(row);
    }
  }

  async function deleteFiltered() {
    const filtered = getFilteredItems();
    if (!filtered.length) return;
    const totalSize = filtered.reduce((sum, i) => sum + i.size, 0);

    if (!window.confirm(`Delete all ${filtered.length} shown files (${formatBytes(totalSize)}) from IndexedDB?`)) {
      return;
    }

    await deleteImportedAssetsBatch(filtered.map(i => i.path));
    logger(`Deleted ${filtered.length} imported files (${formatBytes(totalSize)}).`);
    await refresh();
    await onAssetsChanged?.();
  }

  async function runCleanup() {
    const stagingCleared = await clearStagingStore();

    // Find all USER_MODELING folders referenced by any active .kst style
    const root = getRootDir?.();
    const usedFolders = new Set();
    const kstEntries = [];

    function walk(node) {
      if (!node) return;
      if (node.type === 'file' && node.name.toLowerCase().endsWith('.kst')) kstEntries.push(node);
      for (const child of node.children || []) walk(child);
    }
    walk(root);

    for (const kst of kstEntries) {
      try {
        const folders = getStyleAudioFolders(await readAsset(kst));
        if (folders.drum) usedFolders.add(`USER_MODELING/LiveDrum/${folders.drum}/`);
        for (const b of folders.bass) if (b) usedFolders.add(`USER_MODELING/RealBass/${b}/`);
        for (const c of folders.chord) if (c) usedFolders.add(`USER_MODELING/RealChord/${c}/`);
      } catch {
        // Skip unreadable KST
      }
    }

    const orphanedLoops = root
      ? cachedItems.filter(
          item =>
            item.path.startsWith('USER_MODELING/') &&
            ![...usedFolders].some(prefix => item.path.startsWith(prefix))
        )
      : [];

    if (!orphanedLoops.length) {
      logger(
        stagingCleared
          ? `Cleared ${stagingCleared} leftover staging entries. No orphaned modeling loops found.`
          : 'Storage clean: no leftover staging entries or orphaned modeling loops found.'
      );
      await refresh();
      return;
    }

    const orphanBytes = orphanedLoops.reduce((sum, i) => sum + i.size, 0);
    if (
      window.confirm(
        `Found ${orphanedLoops.length} unreferenced modeling audio files (${formatBytes(orphanBytes)}) not used by any style` +
        `${stagingCleared ? ` (plus ${stagingCleared} staging items cleared)` : ''}.\n\nDelete these unused files now?`
      )
    ) {
      await deleteImportedAssetsBatch(orphanedLoops.map(i => i.path));
      logger(`Cleanup removed ${orphanedLoops.length} unused files (${formatBytes(orphanBytes)}).`);
      await refresh();
      await onAssetsChanged?.();
    }
  }

  toggleBtn.addEventListener('click', () => {
    const nextView = window.currentBrowserView === 'storage' ? 'style' : 'storage';
    window.showBrowser(nextView);
  });

  renderLayout();

  return {
    refresh,
  };
}
