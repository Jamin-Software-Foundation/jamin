// band-asset-sync.js
const MAX_ASSET_BYTES = 256 * 1024 ** 2;
const ASSET_ROOTS = ['VOICES', 'USER_MODELING', 'USER_STYLE', 'USER_IR', 'USER_WAM'];

export function isSafeAssetPath(path) {
  if (typeof path !== 'string' || !path || path.length > 400 || path.includes('\\') || path.startsWith('/')) return false;
  const parts = path.split('/');
  return parts.length > 1 && ASSET_ROOTS.includes(parts[0]) && parts.every(p => p && p !== '.' && p !== '..');
}

export function missingAssetPaths(missing) {
  return [...new Set((missing || []).flatMap(item => {
    const soundFont = /^Voice \d+: (.+)$/.exec(item)?.[1];
    if (soundFont) return [`VOICES/${soundFont}`];
    const wam = /^Voice \d+ WAM: ([a-z0-9._-]+)$/i.exec(item)?.[1];
    const insert = /^WAM: ([a-z0-9._-]+)$/i.exec(item)?.[1];
    const slug = wam || insert;
    return slug && slug !== '.' && slug !== '..' ? [`USER_WAM/${slug}`] : [];
  }))];
}

export function createBandAssetSync({ report, send, getContext, listBandAssets, getBandAssetPaths, findMissingAssets, storeBandAsset, onAssetsReceived, registrations }) {
  let requested = new Set(), serving = new Map(), lastReg = null, received = 0;
  let writes = Promise.resolve(), finishes = Promise.resolve(), seq = 0, revs = {};
  const acks = new Map();

  function reset() {
    requested = new Set(); serving = new Map(); lastReg = null; received = 0;
    writes = Promise.resolve(); finishes = Promise.resolve(); revs = {};
    for (const ack of acks.values()) ack.reject(new Error('Band session ended.'));
    acks.clear();
  }

  function requestAssets(paths) {
    const { leader, leaderPeer, action } = getContext();
    const wanted = [...new Set(paths || [])].filter(p => isSafeAssetPath(p) && !requested.has(p));
    if (!wanted.length || leader || !leaderPeer || !action) return;
    wanted.forEach(p => requested.add(p));
    report(`Requesting ${wanted.length} missing asset(s) from the band leader...`);
    for (let i = 0; i < wanted.length; i += 50) send(action, { type: 'need', paths: wanted.slice(i, i + 50) }, { target: leaderPeer });
  }

  function sendInventory(kind, peerId) {
    if (kind !== 'transport' && kind !== 'rig' && kind !== 'voices' && kind !== 'wam') return;
    const { room: joined, action } = getContext(), rev = revs[kind] || 0;
    Promise.resolve().then(() => getBandAssetPaths(kind)).then(paths => {
      const { room, leader } = getContext();
      if (room !== joined || !leader || rev !== (revs[kind] || 0)) return;
      const safe = [...new Set(paths)].filter(isSafeAssetPath);
      for (let i = 0; i < safe.length; i += 50) send(action, { type: 'asset-inventory', paths: safe.slice(i, i + 50) }, peerId ? { target: peerId } : undefined);
    }).catch(e => report(`Could not list band assets: ${e.message}`));
  }

  async function serveAssets(peerId, paths) {
    const { room: joined, fileAction, action } = getContext(), unavailable = [];
    for (const root of paths) {
      if (getContext().room !== joined) return;
      if (!isSafeAssetPath(root)) { unavailable.push(String(root).slice(0, 400)); continue; }
      try {
        const files = await listBandAssets(root); if (!files.length) throw new Error('Asset not found.');
        for (const file of files) {
          if (getContext().room !== joined) return;
          const res = await file.read(), data = new Uint8Array(res.data || res);
          if (data.byteLength > MAX_ASSET_BYTES) throw new Error(`${file.path} is too large.`);
          const id = String(++seq); let timer;
          const ack = new Promise((resolve, reject) => acks.set(id, { peerId, resolve, reject })); ack.catch(() => {});
          try {
            await fileAction.send(data, { target: peerId, metadata: { root, path: file.path, id, audio: res.audio } });
            timer = setTimeout(() => acks.get(id)?.reject(new Error(`Timed out saving ${file.path}.`)), 30000);
            await ack;
          } finally { clearTimeout(timer); acks.delete(id); }
        }
      } catch (e) { unavailable.push(root); report(`Asset transfer failed for ${root}: ${e.message}`); }
    }
    if (getContext().room === joined) send(action, { type: 'assets-done', unavailable }, { target: peerId });
  }

  return {
    reset, requestAssets, sendInventory,
    bumpRevision: k => { revs[k] = (revs[k] || 0) + 1; },
    setLastRegistration: r => { lastReg = r; },
    attachFileChannel(joined, fileAction) {
      fileAction.onReceive?.(({ peerId, metadata, byteLength }) => {
        const { leader, leaderPeer } = getContext();
        return !leader && peerId === leaderPeer && byteLength <= MAX_ASSET_BYTES && requested.has(metadata?.root) && isSafeAssetPath(metadata?.path) && (metadata.path === metadata.root || metadata.path.startsWith(`${metadata.root}/`)) && typeof metadata.id === 'string';
      });
      fileAction.onMessage((data, { peerId, metadata }) => {
        const { leader, leaderPeer, action } = getContext();
        if (leader || peerId !== leaderPeer || !(data instanceof Uint8Array) || data.byteLength > MAX_ASSET_BYTES || !isSafeAssetPath(metadata?.path)) return;
        if (!requested.has(metadata.root) || (metadata.path !== metadata.root && !metadata.path.startsWith(`${metadata.root}/`)) || typeof metadata.id !== 'string') return;
        writes = writes.then(async () => {
          if (getContext().room !== joined || peerId !== getContext().leaderPeer) return;
          try { await storeBandAsset(metadata.path, data, metadata.audio); received++; send(action, { type: 'asset-stored', id: metadata.id }, { target: peerId }); }
          catch (e) { report(`Could not store ${metadata.path}: ${e.message}`); send(action, { type: 'asset-stored', id: metadata.id, error: e.message }, { target: peerId }); }
        });
        return writes;
      });
    },
    handleLeaderAck(peerId, data) { const a = acks.get(data.id); if (a?.peerId === peerId) data.error ? a.reject(new Error(String(data.error).slice(0, 400))) : a.resolve(); },
    queueAssets(peerId, paths) {
      const { room: joined } = getContext(), prev = serving.get(peerId) || Promise.resolve();
      const next = prev.then(() => { const { room, leader } = getContext(); if (room === joined && leader) return serveAssets(peerId, paths); }).catch(e => report(`Asset transfer failed: ${e.message}`));
      serving.set(peerId, next); next.finally(() => { if (serving.get(peerId) === next) serving.delete(peerId); });
    },
    async handleInventory(joined, token, peerId, paths) {
      try {
        const missing = await findMissingAssets(paths.slice(0, 50).filter(isSafeAssetPath));
        const { room, leaderPeer, session } = getContext();
        if (room === joined && leaderPeer === peerId && session === token) requestAssets(missing);
      } catch (e) { report(`Could not check band assets: ${e.message}`); }
    },
    handleAssetsDone(joined, token, unavailable) {
      finishes = finishes.then(async () => {
        await writes; const { room, session, action } = getContext();
        if (room !== joined || session !== token) return;
        if (Array.isArray(unavailable) && unavailable.length) report(`Band leader does not have: ${unavailable.slice(0, 5).join(', ')}`);
        if (!received) return; received = 0;
        try { await onAssetsReceived(); if (getContext().room === joined && getContext().session === token && lastReg) await registrations.applyRegistration(lastReg); }
        catch (e) { report(`Could not load received assets: ${e.message}`); }
        if (getContext().room === joined && getContext().session === token) send(action, { type: 'ready' });
      });
      return finishes;
    },
    onPeerDisconnect(peerId) { for (const [id, a] of acks) if (a.peerId === peerId) { acks.delete(id); a.reject(new Error('Band member disconnected.')); } }
  };
}
