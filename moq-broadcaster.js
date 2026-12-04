// moq-broadcaster.js
import * as DefaultMoq from './vendor/moq/moq-publish.bundle.js';

export class MoqBroadcaster {
  constructor(deps = DefaultMoq) {
    this.Moq = deps.Moq;
    this.Publish = deps.Publish;
    this.audioCtx = null;
    this.destNode = null;
    this.connection = null;
    this.broadcast = null;
    this.encoder = null;
    this.metaBroadcast = null;
    this.metaTrack = null;
    this.metaObserver = null;
    this.metaHeartbeat = null;
    this.readMetadata = null;
    this.broadcastId = '';
    this.lastMetaJson = '';
    this.isLive = false;
    this._recordMidi = null;
  }

  attach(audioCtx, outputNode) {
    if (this.destNode) return;
    this.audioCtx = audioCtx;
    this.destNode = audioCtx.createMediaStreamDestination();
    outputNode.connect(this.destNode);
  }

  recordMidiNote(status, note, velocity) {
    if ((status & 0xf0) === 0x90 && velocity > 0 && Number.isFinite(note)) {
      this._recordMidi?.(Number(note), Number(velocity));
    }
  }

  observeMetadata(arranger) {
    if (this.metaObserver) return;
    const $ = id => document.getElementById(id);
    let gestureSeq = 0;
    let lastGesture = null;
    let throttleTimer = null;
    let wasFillOrBreak = false;
    let pendingNotes = new Set();

    const buildPayload = () => {
      const chord = $('out-chord')?.textContent?.trim();
      const hudChord = $('hud-chord')?.textContent?.replace(/^CHORD:\s*/i, '').trim();
      const activeChord = (chord && chord !== '--') ? chord : (hudChord && hudChord !== '--' ? hudChord : '--');

      const state = arranger?.getState?.();
      const variationIdx = Number.isInteger(state?.currentVariation) ? state.currentVariation : 0;
      const variationLabels = ['A', 'B', 'C', 'D', 'A2', 'B2', 'C2', 'D2'];
      const variation = variationLabels[variationIdx] || 'A';

      const inFill = Boolean(state?.isFill || state?.activeFill || state?.pendingFill);
      const inBreak = Boolean(state?.isBreak || state?.activeBreak);
      if ((inFill || inBreak) && !wasFillOrBreak) {
        lastGesture = { id: ++gestureSeq, type: inBreak ? 'break' : 'fill' };
      }
      wasFillOrBreak = inFill || inBreak;

      if (pendingNotes.size > 0) {
        const notes = [...pendingNotes];
        pendingNotes = new Set();
        lastGesture = { id: ++gestureSeq, type: 'midi', note: notes[notes.length - 1], notes };
      }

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

    this.readMetadata = buildPayload;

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

    this._recordMidi = (note) => {
      pendingNotes.add(note);
      push(false);
    };

    document.querySelectorAll('[id*="fill"], [id*="break"], .fill-btn, .break-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        lastGesture = { id: ++gestureSeq, type: /break/i.test(btn.id || btn.textContent) ? 'break' : 'fill' };
        push(true);
      });
    });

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

  joinRelayUrl(baseUrl, token = '') {
    const cleanBase = String(baseUrl || this.getDefaultRelayUrl()).trim().replace(/\/+$/, '');
    const cleanToken = String(token || '').trim().replace(/^\/+/, '');
    return cleanToken ? `${cleanBase}/${cleanToken}` : cleanBase;
  }

  buildListenerUrl(baseUrl, broadcastId, subToken = '') {
    const url = new URL('./listen/', window.location.href);
    url.searchParams.set('relay', this.joinRelayUrl(baseUrl, subToken));
    url.searchParams.set('stream', this.getStreamName(broadcastId));
    return url.toString();
  }

  async start(baseUrl, pubToken = '', subToken = '') {
    if (this.isLive && this.broadcastId) {
      return this.buildListenerUrl(baseUrl, this.broadcastId, subToken);
    }
    if (!this.destNode || !this.audioCtx) throw new Error('Audio mixer is not initialized yet.');
    if (this.audioCtx.state === 'suspended') await this.audioCtx.resume();

    this.broadcastId = crypto.randomUUID();
    const name = this.getStreamName(this.broadcastId);
    const metaName = this.getMetaStreamName(this.broadcastId);
    const audioTrack = this.destNode.stream.getAudioTracks()[0];
    const publishUrl = this.joinRelayUrl(baseUrl, pubToken);

    this.connection = new this.Moq.Connection({ url: new URL(publishUrl) });
    const origin = this.connection.origin.peek() || await this.connection.origin.changed();
    if (!origin) throw new Error('Failed to connect to MoQ relay.');

    this.broadcast = new this.Publish.Broadcast({
      origin: this.connection.origin,
      enabled: true,
      name: this.Moq.Path.from(name),
    });

    const capture = new this.Publish.Audio.Capture({ source: audioTrack, enabled: true });
    this.encoder = new this.Publish.Audio.Encoder('audio', {
      broadcast: this.broadcast,
      capture,
      enabled: true,
      config: { bitrate: 160_000, numberOfChannels: 2 },
    });

    this.metaBroadcast = origin.createBroadcast(this.Moq.Path.from(metaName));
    this.metaTrack = this.metaBroadcast.createTrack('meta.json', { maxAge: 60_000 });
    this.metaBroadcast.announce();

    this.lastMetaJson = '';
    this.isLive = true;

    if (this.readMetadata) this.sendMetadata(this.readMetadata(), true);

    clearInterval(this.metaHeartbeat);
    this.metaHeartbeat = setInterval(() => {
      if (this.isLive && this.readMetadata) {
        this.sendMetadata(this.readMetadata(), true);
      }
    }, 2000);

    return this.buildListenerUrl(baseUrl, this.broadcastId, subToken);
  }

  sendMetadata(meta, force = false) {
    if (!this.isLive || !this.metaTrack) return;
    const json = JSON.stringify(meta);
    if (!force && json === this.lastMetaJson) return;
    this.lastMetaJson = json;
    this.metaTrack.writeJson(meta);
  }

  stop() {
    clearInterval(this.metaHeartbeat);
    this.metaHeartbeat = null;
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
