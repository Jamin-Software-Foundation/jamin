// Change this version whenever the app shell or bundled assets change.

const CACHE_NAME = 'jamin-offline-v1.240';
const SHELL = [
  './', './index.html', './index.css', './console.css', './console-layout.js', './mobile-layout.css', './theme.css', './theme.js', './mobile-layout.js', './trystero-nostr.min.js',
  './setup/', './setup/index.html', './setup/setup.css', './setup/zip-loader.js', './setup/setup.js',
  './listen/', './listen/index.html', './listen/listen.css', './listen/listen.js', './audio-markov-trainer.js', 'audio-markov-runner.js', 'audio-markov-trainer.js', './audio-markov-voice.js',
  './listen/stage-renderer.js', './listen/stage-theme.js', './listen/stage-performers.js', './listen/stage-highway.js', './listen/stage-fx.js',
  './index.js', './app-bridges.js', './settings.js', './settings-ui.js', './settings-ui-sections.js', './soundfont-paths.js', './settings-ui-ai.js', './moq-broadcaster.js',  
  './band-session.js', './band-session-bridge.js', './band-assets.js', './band-mixer.js', './arranger-player.js', './arranger-audio.js', './crkd-bridge.js', './crkd-gamepad.js',
  './crkd-strummer-engine.js', './dual-guitar-voice.js', './guitar-rig-ui.js', './guitar-hud.js', './keyboard-bridge.js', './liberlive-ble.js', 
  './guitar-voicing.js', './qwerty-controller.js', './imported-assets.js', './ir-cabinet.js', './kshp-loader.js',
  './kst-midi-parser.js', './kst-midi-synth.js', './kst-midi-engine.js', './kst-midi-worklet.js', './kst-midi-harmony.js',
  './midi-keyboard.js', './neouke-ble.js', './offline.js', './registrations.js',
  './rig-bridge.js', './sf2-bank-scanner.js', './strum-clock-runner.js', './mixer-controller.js', './mixer-style-bridge.js', 
  './strumseq-browser.js', './strumseq-parser.js', './voice-ui.js', './voices.js', './strum-humanizer.js',
  './webaudio-controls.js', './xg-effects.js', './web-manifest.json', './favicon.png',
  './icon-1024x1024.png', './icon-512x512.png', './icon-297x288.png',
  './spessasynth/fflate.js', './spessasynth/spessasynth_core.js',
  './spessasynth/spessasynth_lib.js', './spessasynth/spessasynth_processor.min.js', './spessasynth/stb-vorbis.js', 
  './vendor/encode-ogg/ogg-encode.js', './vendor/encode-flac.bundle.js', './vendor/danzai/fmai.wasm', './vendor/jspdf.bundle.js',
  './vendor/pptx-viewer.bundle.js', './vendor/moq/moq-publish.bundle.js', './vendor/moq/moq-watch-element.bundle.js',
  './band-audio-io.js', './band-audio-capture.js', './band-audio-remotes.js', './band-input-wam.js',
  './band-ui.js', './band-asset-sync.js', './band-performance.js', './band-protocol.js',
  './ppt-asset-bridge.js', './ppt-presenter.js', './ppt-video-export.js', './ppt-notes-zip.js', './ppt-deck-builder.js', './ppt-xml-templates.js', './ppt-xml-constants.js',
  './ppt-slide-renderer.js', './ppt-audience-sync.js', './ppt-notes-controller.js', './ppt-sequencer-bridge.js',
  './chordpro-parser.js', './chordpro-chords.js', './chordpro-sequencer.js', './chordpro-timeline.js', './chordpro-midi-export.js', './chordpro-pdf-export.js', './chord-transposer.js', 
  './wam-storage.js', './wam-rack.js', './wam-ui.js', './wam-instrument.js', './wam-dialog.js',
  './manifest.json', './velocity-engine.js', './webhid-keyboard.js', './strummer-playback.js', './realtracks-manifest.js', './orinayo-trainer.js', './orinayo-sections.js',
  './danzai-engine.js', './danzai-maps.js', './danzai-chordpro-bridge.js', './danzai-output.js', './danzai-dj.js', './danzai-wasm.js', './danzai-jai-transport.js',
  './danzai-jai-bridge.js', './danzai-trainer.js', './danzai-markov-runner.js', './jai-format.js', './audio-markov-runner.js',
  './audience.html', './audience.js', './asset-manager.js', './style-editor.js', './style-editor-builder.js', './style-editor-actions.js', './style-editor-ai.js', './style-transport-controller.js', './style-editor-ai-io.js'
];


async function notify(message) {
  const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  for (const client of clients) {
    client.postMessage({ source: 'jamin-offline', version: CACHE_NAME, ...message });
  }
}

function assetEntries(node, map = new Map()) {
  if (node.type === 'file') {
    const parts = node.path.split('/');
    if (parts[0] !== 'assets' || parts.some(part => !part || part === '.' || part === '..' || part.includes('\\'))) {
      throw new Error(`Invalid asset path: ${node.path}`);
    }
    const url = './' + parts.map(encodeURIComponent).join('/');
    const fingerprint = node.hash ?? (node.size != null && node.mtime != null ? `${node.size}-${node.mtime}` : null);
    map.set(url, fingerprint);
  } else if (node.type === 'directory' && Array.isArray(node.children)) {
    for (const child of node.children) assetEntries(child, map);
  } else {
    throw new Error('Invalid asset manifest.');
  }
  return map;
}

self.addEventListener('message', event => {
  if (event.data?.type === 'SKIP_WAITING') {
    self.skipWaiting();
  } else if (event.data?.type === 'GET_VERSION') {
    event.source?.postMessage({ source: 'jamin-offline', type: 'version', version: CACHE_NAME });
  }
});

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    try {
      const manifestUrl = new URL('./manifest.json', self.registration.scope);
      const manifestResponse = await fetch(manifestUrl, { cache: 'no-store' });
      if (!manifestResponse.ok) throw new Error(`manifest.json: HTTP ${manifestResponse.status}`);
      const manifest = await manifestResponse.clone().json();

      // Locate previous cache (or 'jamin-offline-preload' from ./setup/) and its manifest
      const oldCacheName = (await caches.keys()).find(
        name => name.startsWith('jamin-offline-') && name !== CACHE_NAME
      );
      const oldCache = oldCacheName ? await caches.open(oldCacheName) : null;
      let oldAssets = new Map();
      if (oldCache) {
        const oldManifestRes = await oldCache.match(manifestUrl);
        if (oldManifestRes) {
          oldAssets = assetEntries(await oldManifestRes.json());
        }
      }

      const newAssets = assetEntries(manifest);
      const allUrls = [...new Set([...SHELL, ...newAssets.keys()])];
      const cache = await caches.open(CACHE_NAME);
      await cache.put(manifestUrl, manifestResponse);

      const toDownload = [];
      let reusedCount = 0;

      // Pass 1: Immediately copy unchanged assets from the previous or preloaded cache
      for (const relUrl of allUrls) {
        const url = new URL(relUrl, self.registration.scope);
        const isAsset = newAssets.has(relUrl);
        const newFp = newAssets.get(relUrl);

        if (isAsset && oldCache && newFp && oldAssets.get(relUrl) === newFp) {
          const cachedResponse = await oldCache.match(url);
          if (cachedResponse) {
            await cache.put(url, cachedResponse);
            reusedCount++;
            continue;
          }
        }
        toDownload.push(relUrl);
      }

      // Notify UI before network downloads start
      await notify({
        type: 'progress',
        done: 0,
        total: toDownload.length,
        reused: reusedCount,
        totalFiles: allUrls.length
      });

      // Pass 2: Download SHELL files + new/modified assets in parallel (6 at a time)
      const CONCURRENCY = 6;
      let nextIndex = 0;
      let doneCount = 0;

      const downloadWorker = async () => {
        while (nextIndex < toDownload.length) {
          const relUrl = toDownload[nextIndex++];
          const url = new URL(relUrl, self.registration.scope);
          const isAsset = newAssets.has(relUrl);
          const cachedResponse = (isAsset && oldCache) ? await oldCache.match(url) : null;

          const headers = new Headers();
          if (cachedResponse) {
            const etag = cachedResponse.headers.get('ETag');
            const lastModified = cachedResponse.headers.get('Last-Modified');
            if (etag) headers.set('If-None-Match', etag);
            else if (lastModified) headers.set('If-Modified-Since', lastModified);
          }

          const response = await fetch(url, { cache: 'no-store', headers });
          if (response.status === 304 && cachedResponse) {
            await cache.put(url, cachedResponse);
          } else if (response.ok) {
            await cache.put(url, response);
          } else {
            throw new Error(`${relUrl}: HTTP ${response.status}`);
          }

          doneCount++;
          await notify({
            type: 'progress',
            done: doneCount,
            total: toDownload.length,
            reused: reusedCount,
            totalFiles: allUrls.length
          });
        }
      };

      await Promise.all(
        Array.from({ length: Math.min(CONCURRENCY, toDownload.length) }, downloadWorker)
      );

      await self.skipWaiting();
    } catch (error) {
      await caches.delete(CACHE_NAME);
      await notify({ type: 'error', message: error.message });
      throw error;
    }
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith('jamin-offline-') && name !== CACHE_NAME) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

const WAM_MIME = {
  js: 'application/javascript; charset=utf-8', mjs: 'application/javascript; charset=utf-8',
  wasm: 'application/wasm', json: 'application/json; charset=utf-8',
  css: 'text/css; charset=utf-8', html: 'text/html; charset=utf-8',
  svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  webp: 'image/webp', wav: 'audio/wav', ogg: 'audio/ogg', flac: 'audio/flac'
};

async function serveVirtualWam(idbPath) {
  const blob = await new Promise((resolve, reject) => {
    const req = indexedDB.open('jamin');
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => db.close();
      if (!db.objectStoreNames.contains('files')) { db.close(); return resolve(null); }
      const getReq = db.transaction('files', 'readonly').objectStore('files').get(idbPath);
      getReq.onsuccess = () => { const v = getReq.result; db.close(); resolve(v?.blob || v || null); };
      getReq.onerror = () => { db.close(); reject(getReq.error); };
    };
  });
  if (!blob) return new Response(`WAM asset not found: ${idbPath}`, { status: 404 });
  const ext = idbPath.split('.').pop()?.toLowerCase() || '';
  return new Response(blob, {
    status: 200,
    headers: { 'Content-Type': WAM_MIME[ext] || 'application/octet-stream', 'Cross-Origin-Resource-Policy': 'same-origin' }
  });
}

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || !url.href.startsWith(self.registration.scope)) return;

  // Serve imported USER_WAM/<slug>/... assets from IndexedDB regardless of request.cache mode
  const scopeRelPath = decodeURIComponent(url.pathname.slice(new URL(self.registration.scope).pathname.length));
  if (scopeRelPath.startsWith('USER_WAM/')) {
    event.respondWith(serveVirtualWam(scopeRelPath));
    return;
  }

  if (event.request.cache === 'no-store') return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    return await cache.match(event.request, { ignoreSearch: true }) || fetch(event.request);
  })());
});


self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const client = clients.find(c => c.visibilityState === 'visible') || clients[0];
    if (!client) return self.clients.openWindow(self.registration.scope);
    client.postMessage({ source: 'jamin-notification', type: 'show-chat' });
    return client.focus();
  })());
});
