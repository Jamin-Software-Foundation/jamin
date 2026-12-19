// docs/wam-storage.js
import { readAsset } from './imported-assets.js';

const IGNORED_SLUGS = new Set(Array.of('sdk', 'sdk-parammgr'));

function getIdbKeys() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('jamin', 1);
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('files')) { db.close(); return resolve(new Array()); }
      const keysReq = db.transaction('files', 'readonly').objectStore('files').getAllKeys();
      keysReq.onsuccess = () => { db.close(); resolve(keysReq.result); };
      keysReq.onerror = () => { db.close(); reject(keysReq.error); };
    };
  });
}

function getIdbBlob(path) {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('jamin', 1);
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const db = req.result;
      const getReq = db.transaction('files', 'readonly').objectStore('files').get(path);
      getReq.onsuccess = () => { const v = getReq.result; db.close(); resolve(v?.blob || v || null); };
      getReq.onerror = () => { db.close(); reject(getReq.error); };
    };
  });
}

export async function listAvailableWams(rootDir) {
  const keys = await getIdbKeys().catch(() => new Array());
  const wams = new Map();

  // 1. Built-in WAMs from manifest.json (assets/USER_WAM/<slug>/...)
  const builtInDir = rootDir?.list?.assets?.list?.USER_WAM || rootDir?.list?.USER_WAM;
  if (builtInDir?.list) {
    for (const entry of Object.entries(builtInDir.list)) {
      const slug = entry[0], node = entry[1];
      if (IGNORED_SLUGS.has(slug) || node.type !== 'directory' || !node.list?.['index.js']) continue;
      let desc = {};
      if (node.list['descriptor.json']) {
        try { desc = JSON.parse(new TextDecoder().decode(await readAsset(node.list['descriptor.json']))); } catch (_) {}
      }
      wams.set(slug, {
        slug, entryRelUrl: `assets/USER_WAM/${slug}/index.js`, imported: false,
        name: desc.name || slug, vendor: desc.vendor || 'Built-in', isInstrument: Boolean(desc.isInstrument)
      });
    }
  }

  // 2. Imported WAMs from IndexedDB (USER_WAM/<slug>/...)
  for (const key of keys) {
    const match = key.match(/^USER_WAM\/([^/]+)\/index\.js$/i);
    if (!match) continue;
    const slug = match[1];
    if (IGNORED_SLUGS.has(slug)) continue;
    let desc = {};
    if (keys.includes(`USER_WAM/${slug}/descriptor.json`)) {
      try { desc = JSON.parse(await (await getIdbBlob(`USER_WAM/${slug}/descriptor.json`)).text()); } catch (_) {}
    }
    wams.set(slug, {
      slug, entryRelUrl: `USER_WAM/${slug}/index.js`, imported: true,
      name: desc.name || slug, vendor: desc.vendor || 'Imported', isInstrument: Boolean(desc.isInstrument)
    });
  }

  return [...wams.values()].sort((a, b) => a.name.localeCompare(b.name));
}
