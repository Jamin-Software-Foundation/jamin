// moq-broadcaster.js
import { Moq, Publish } from './vendor/moq/moq-publish.bundle.js';

export class MoqBroadcaster {
  constructor() {
    this.audioCtx = null;
    this.destNode = null;
    this.connection = null;
    this.broadcast = null;
    this.encoder = null;
    this.metaBroadcast = null;
    this.metaTrack = null;
    this.metaObserver = null;
    this.readMetadata = null;
    this.broadcastId = '';
    this.lastMetaJson = '';
    this.isLive = false;
  }

  attach(audioCtx, outputNode) {
    if (this.destNode) return;
    this.audioCtx = audioCtx;
    this.destNode = audioCtx.createMediaStreamDestination();
    outputNode.connect(this.destNode);
  }

  observeMetadata(arranger) {
    if (this.metaObserver) return;
    const $ = id => document.getElementById(id);
    let gestureSeq = 0;
    let lastGesture = null;
    let throttleTimer = null;

    const buildPayload = () => {
      const chord = $('out-chord')?.textContent?.trim();
      const hudChord = $('hud-chord')?.textContent?.replace(/^CHORD:\s*/i, '').trim();
      const activeChord = (chord && chord !== '--') ? chord : (hudChord && hudChord !== '--' ? hudChord : '--');

      const state = arranger?.getState?.();
      const variationIdx = Number.isInteger(state?.currentVariation) ? state.currentVariation : 0;
      const variationLabels = ['A', 'B', 'C', 'D', 'A2', 'B2', 'C2', 'D2'];
      const variation = variationLabels[variationIdx] || 'A';

      const membersText = $('band-members')?.textContent || '';
      const roles = [];
      if (/guitar/i.test(membersText)) roles.push('guitar');
      if (/midi/i.test(membersText)) roles.push('midi');

      const extCount = $('band-remote-streams')?.children?.length || 0;

      return {
        style: $('style-name')?.textContent?.trim() || 'NO STYLE',
        category: $('style-category')?.textContent?.trim() || '',
        bpm: $('style-tempo')?.textContent?.trim() || '',
        key: $('ctrl-key')?.value || 'C',
        chord: activeChord,
        variation,
        variationIndex: variationIdx,
        playing: Boolean(state?.isPlaying),
        roles,
        extCount,
        gesture: lastGesture,
      };
    };

    const push = (immediate = false) => {
      if (immediate) {
        clearTimeout(throttleTimer);
        throttleTimer = null;
        this.sendMetadata(buildPayload());
        return;
      }
      if (throttleTimer) return;
      throttleTimer = setTimeout(() => {
        throttleTimer = null;
        this.sendMetadata(buildPayload());
      }, 60);
    };

    this.metaObserver = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.target.id === 'hud-chord' || m.target.id === 'out-chord') {
          lastGesture = {
            id: ++gestureSeq,
            type: 'strum',
            mode: $('hud-mode')?.textContent?.trim() || 'STRUM',
          };
        }
      }
      push(false);
    });

    for (const id of ['style-name', 'style-category', 'style-tempo', 'out-chord', 'hud-chord', 'btn-play', 'band-members', 'band-remote-streams']) {
      const el = $(id);
      if (el) this.metaObserver.observe(el, { childList: true, characterData: true, subtree: true, attributes: true });
    }
    $('ctrl-key')?.addEventListener('change', () => push(true));
  }

  getDefaultRelayUrl() {
    return `${window.location.protocol}//${window.location.hostname}:4443/anon`;
  }

  getStreamName(broadcastId) {
    return `jamin-${broadcastId}.hang`;
  }

  getMetaStreamName(broadcastId) {
    return `jamin-${broadcastId}-meta`;
  }

  buildListenerUrl(relayUrl, broadcastId) {
    const url = new URL('./listen/', window.location.href);
    url.searchParams.set('relay', relayUrl);
    url.searchParams.set('stream', this.getStreamName(broadcastId));
    return url.toString();
  }

  async start(relayUrl) {
    if (this.isLive && this.broadcastId) {
      return this.buildListenerUrl(relayUrl, this.broadcastId);
    }
    if (!this.destNode || !this.audioCtx) throw new Error('Audio mixer is not initialized yet.');
    if (this.audioCtx.state === 'suspended') await this.audioCtx.resume();

    this.broadcastId = crypto.randomUUID();
    const name = this.getStreamName(this.broadcastId);
    const metaName = this.getMetaStreamName(this.broadcastId);
    const audioTrack = this.destNode.stream.getAudioTracks()[0];

    this.connection = new Moq.Connection({ url: new URL(relayUrl) });

    this.broadcast = new Publish.Broadcast({
      origin: this.connection.origin,
      enabled: true,
      name: Moq.Path.from(name),
    });

    const capture = new Publish.Audio.Capture({ source: audioTrack });
    this.encoder = new Publish.Audio.Encoder('audio', {
      broadcast: this.broadcast,
      capture,
      enabled: true,
      config: { bitrate: 160_000, numberOfChannels: 2 },
    });

    const origin = this.connection.origin.peek() || await this.connection.origin.changed();
    if (origin) {
      this.metaBroadcast = origin.createBroadcast(Moq.Path.from(metaName));
      this.metaTrack = this.metaBroadcast.createTrack('meta.json', { maxAge: 60_000 });
      this.metaBroadcast.announce();
    }

    this.lastMetaJson = '';
    this.isLive = true;

    if (this.readMetadata) this.sendMetadata(this.readMetadata());
    return this.buildListenerUrl(relayUrl, this.broadcastId);
  }

  sendMetadata(meta) {
    if (!this.isLive || !this.metaTrack) return;
    const json = JSON.stringify(meta);
    if (json === this.lastMetaJson) return;
    this.lastMetaJson = json;
    this.metaTrack.writeJson(meta);
  }

  stop() {
    try { this.encoder?.close?.(); } catch {}
    try { this.metaTrack?.close?.(); } catch {}
    try { this.metaBroadcast?.close?.(); } catch {}
    try { this.broadcast?.close?.(); } catch {}
    try { this.connection?.close?.(); } catch {}
    this.encoder = null;
    this.metaTrack = null;
    this.metaBroadcast = null;
    this.broadcast = null;
    this.connection = null;
    this.broadcastId = '';
    this.lastMetaJson = '';
    this.isLive = false;
  }
}
