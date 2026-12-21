// band-protocol.js
import { missingAssetPaths } from './band-asset-sync.js';

export function createBandProtocol({ ui, assetSync, perf, registrations, send, report, assign, getState, setLeaderPeer, setReady, setAssignments, render }) {
  return async function onControlMessage(data, ctx, joined, token) {
    if (!data || typeof data !== 'object') return;
    const s = getState();

    if (data.type === 'ready') {
      try {
        await perf.sendSnapshotTo(ctx.peerId, ui.getCurrentRole(), s.action, s.performanceAction, s.getLeaderState);
      } catch (err) {
        report(`Could not send band snapshot: ${err.message}`);
      }
    }
    if (s.leader && data.type === 'asset-stored' && typeof data.id === 'string') assetSync.handleLeaderAck(ctx.peerId, data);
    if (s.leader && data.type === 'need' && Array.isArray(data.paths)) assetSync.queueAssets(ctx.peerId, data.paths.slice(0, 50));
    if (s.leader && data.type === 'request' && typeof data.role === 'string') assign(ctx.peerId, data.role);

    if (!s.leader && ctx.roles?.includes('admin')) {
      setLeaderPeer(ctx.peerId);
      if (data.type === 'assets-done') await assetSync.handleAssetsDone(joined, token, data.unavailable);
      if (data.type === 'asset-inventory' && Array.isArray(data.paths)) await assetSync.handleInventory(joined, token, ctx.peerId, data.paths);
      if (data.type === 'state') perf.handleState(joined, token, ctx.peerId, data);

      if ((data.type === 'assignments' || data.type === 'snapshot') && data.assignments && typeof data.assignments === 'object') {
        setAssignments(Object.fromEntries(Object.entries(data.assignments).filter(([, r]) => Object.hasOwn(ui.ROLE_NAMES, r))));
        if (data.type === 'snapshot') {
          setReady(false); render();
          try {
            assetSync.setLastRegistration(data.registration || null);
            const missing = data.registration ? await registrations.applyRegistration(data.registration) : [];
            if (getState().room !== joined || getState().leaderPeer !== ctx.peerId) return;
            assetSync.requestAssets(missingAssetPaths(missing)); setReady(true); send(s.action, { type: 'ready' });
            report(missing?.length ? `Band settings loaded. Missing: ${missing.join(', ')}` : 'Connected to band leader. Choose a role.');
          } catch (err) {
            assetSync.requestAssets(err.missing); report(`Band registration failed: ${err.message}`);
            if (getState().room === joined && getState().leaderPeer === ctx.peerId) { setReady(true); send(s.action, { type: 'ready' }); }
          }
        }
        render();
      } else if (data.type === 'denied') {
        render(); report(`${ui.ROLE_NAMES[data.role] || 'That role'} is already in use.`);
      }
    }
  };
}
