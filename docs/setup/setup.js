import { extractZip, getMimeType } from './zip-loader.js';

const ROOT_URL = new URL('../', window.location.href);

const statusEl = document.getElementById('status-text');
const progressEl = document.getElementById('progress-bar');
const localZipLabel = document.getElementById('local-zip-label');
const zipFileInput = document.getElementById('zip-file-input');
const launchBtn = document.getElementById('launch-btn');

function assetEntries(node, map = new Map()) {
  if (node.type === 'file') {
    const parts = node.path.split('/');
    if (parts[0] !== 'assets' || parts.some(p => !p || p === '.' || p === '..' || p.includes('\\'))) {
      throw new Error(`Invalid asset path: ${node.path}`);
    }
    const url = './' + parts.map(encodeURIComponent).join('/');
    const fp = node.hash ?? (node.size != null && node.mtime != null ? `${node.size}-${node.mtime}` : null);
    map.set(url, fp);
  } else if (node.type === 'directory' && Array.isArray(node.children)) {
    for (const child of node.children) assetEntries(child, map);
  } else {
    throw new Error('Invalid asset manifest.');
  }
  return map;
}

function setBusy(busy) {
  localZipLabel.classList.toggle('disabled', busy);
  if (busy) launchBtn.style.display = 'none';
}

async function installFromFile(file) {
  if (!('caches' in window)) {
    statusEl.textContent = 'Cache Storage is unavailable. Use HTTPS or localhost.';
    return;
  }

  setBusy(true);
  progressEl.style.display = 'block';
  progressEl.removeAttribute('value');

  try {
    statusEl.textContent = `Reading ${file.name}...`;
    const zipBytes = new Uint8Array(await file.arrayBuffer());

    statusEl.textContent = 'Unzipping archive with fflate...';
    const { manifest, manifestBytes, assets } = await extractZip(zipBytes);
    const manifestMap = assetEntries(manifest);

    // Use existing app cache if installed, otherwise stage in 'jamin-offline-preload'
    const existingCache = (await caches.keys()).find(n => n.startsWith('jamin-offline-'));
    const cache = await caches.open(existingCache || 'jamin-offline-preload');

    const targetUrls = [...manifestMap.keys()];
    progressEl.max = targetUrls.length;
    progressEl.value = 0;

    let cachedCount = 0;
    let missingCount = 0;

    for (let i = 0; i < targetUrls.length; i++) {
      const relUrl = targetUrls[i];
      const entry = assets.get(relUrl);

      if (entry) {
        const fullUrl = new URL(relUrl, ROOT_URL);
        await cache.put(fullUrl, new Response(entry.bytes, {
          status: 200,
          statusText: 'OK',
          headers: {
            'Content-Type': getMimeType(entry.rawPath),
            'Content-Length': String(entry.bytes.byteLength)
          }
        }));
        cachedCount++;
      } else {
        missingCount++;
      }

      if (i % 20 === 0 || i === targetUrls.length - 1) {
        progressEl.value = i + 1;
        statusEl.textContent = `Caching assets: ${i + 1} / ${targetUrls.length}...`;
      }
    }

    // Remove stale ./assets/ entries no longer in manifest.json
    for (const req of await cache.keys()) {
      const reqUrl = new URL(req.url);
      if (!reqUrl.pathname.startsWith(ROOT_URL.pathname)) continue;
      const rel = './' + reqUrl.pathname.slice(ROOT_URL.pathname.length);
      if (rel.startsWith('./assets/') && !manifestMap.has(rel)) {
        await cache.delete(req);
      }
    }

    // Store manifest.json from the ZIP so service-worker.js recognizes the cached asset fingerprints
    await cache.put(new URL('./manifest.json', ROOT_URL), new Response(manifestBytes, {
      status: 200,
      statusText: 'OK',
      headers: { 'Content-Type': 'application/json' }
    }));

    statusEl.textContent = missingCount > 0
      ? `Cached ${cachedCount} assets (${missingCount} not in ZIP will download on app launch).`
      : `Setup complete! All ${cachedCount} assets cached from ZIP.`;

    localZipLabel.textContent = 'Select Another .zip';
    launchBtn.style.display = 'inline-block';
  } catch (err) {
    progressEl.style.display = 'none';
    statusEl.textContent = `Setup failed: ${err.message}`;
  } finally {
    setBusy(false);
    zipFileInput.value = '';
  }
}

zipFileInput.addEventListener('change', e => {
  const file = e.target.files?.[0];
  if (file) installFromFile(file);
});
