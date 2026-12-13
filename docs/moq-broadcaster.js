// moq-broadcaster.js
import * as DefaultMoq from './vendor/moq/moq-publish.bundle.js';

export class MoqBroadcaster {
  constructor(deps = DefaultMoq) {
    this.Moq = deps.Moq;
    this.Publish = deps.Publish;
    this.audioCtx = null;
    this.destNode = null;
    this.capture = null;
    this.connection = null;
    this.broadcast = null;
    this.encoder = null;
    this.metaBroadcast = null;
    this.metaTrack = null;
    this.metaObserver = null;
    this.metaHeartbeat = null;
    this.readMetadata = null;
    this.broadcastId = '';
    this.relayBaseUrl = '';
    this.lastMetaJson = '';
    this.isLive = false;
    this.startPromise = null;
    this.startToken = null;
    this._recordMidi = null;
  }

  attach(audioCtx, outputNode) {
    if (this.destNode) return;
    const destNode = audioCtx.createMediaStreamDestination();
    try {
      outputNode.connect(destNode);
    } catch (error) {
      try { destNode.disconnect?.(); } catch {}
      throw error;
    }
    this.audioCtx = audioCtx;
    this.destNode = destNode;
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

      const extCount = $('band-remote-streams')?.querySelectorAll('.band-remote-slot:not(.inactive)').length || 0;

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
      return this.buildListenerUrl(this.relayBaseUrl, this.broadcastId, subToken);
    }
    if (this.startPromise) {
      await this.startPromise;
      if (!this.isLive || !this.broadcastId) throw new Error('MoQ broadcast startup was cancelled.');
      return this.buildListenerUrl(this.relayBaseUrl, this.broadcastId, subToken);
    }
    if (!this.destNode || !this.audioCtx) throw new Error('Audio mixer is not initialized yet.');
    const audioTrack = this.destNode.stream.getAudioTracks()[0];
    if (!audioTrack || audioTrack.readyState === 'ended') {
      throw new Error('Audio mixer has no active audio track.');
    }

    const token = {};
    let cancel;
    token.cancelled = new Promise(resolve => { cancel = resolve; });
    token.cancel = () => cancel(token);
    this.startToken = token;
    const pending = this._start(baseUrl, pubToken, subToken, audioTrack, token);
    const tracked = pending.finally(() => {
      if (this.startPromise === tracked) this.startPromise = null;
    });
    this.startPromise = tracked;
    return tracked;
  }

  async _start(baseUrl, pubToken, subToken, audioTrack, token) {
    try {
      if (this.audioCtx.state === 'suspended') {
        await this._awaitStart(this.audioCtx.resume(), token);
      }

      this.broadcastId = crypto.randomUUID();
      const name = this.getStreamName(this.broadcastId);
      const metaName = this.getMetaStreamName(this.broadcastId);
      const publishUrl = this.joinRelayUrl(baseUrl, pubToken);

      this.connection = new this.Moq.Connection({ url: new URL(publishUrl) });
      const origin = this.connection.origin.peek()
        || await this._awaitStart(this.connection.origin.changed(), token);
      if (!origin) throw new Error('Failed to connect to MoQ relay.');

      this.broadcast = new this.Publish.Broadcast({
        origin: this.connection.origin,
        enabled: true,
        name: this.Moq.Path.from(name),
      });

      this.capture = new this.Publish.Audio.Capture({ source: audioTrack, enabled: true });
      this.encoder = new this.Publish.Audio.Encoder('audio', {
        broadcast: this.broadcast,
        capture: this.capture,
        enabled: true,
        config: { bitrate: 160_000, numberOfChannels: 2 },
      });

      this.metaBroadcast = origin.createBroadcast(this.Moq.Path.from(metaName));
      this.metaTrack = this.metaBroadcast.createTrack('meta.json', { maxAge: 60_000 });
      this.metaBroadcast.announce();

      this.lastMetaJson = '';
      this.relayBaseUrl = this.joinRelayUrl(baseUrl);
      const listenerUrl = this.buildListenerUrl(this.relayBaseUrl, this.broadcastId, subToken);
      this.isLive = true;

      if (this.readMetadata) this._sendCurrentMetadata(true);

      clearInterval(this.metaHeartbeat);
      this.metaHeartbeat = setInterval(() => {
        if (this.isLive && this.readMetadata) this._sendCurrentMetadata(true);
      }, 2000);

      this.startToken = null;
      return listenerUrl;
    } catch (error) {
      if (this.startToken === token) {
        this.startToken = null;
        this._cleanupResources();
      }
      throw error;
    }
  }

  async _awaitStart(promise, token) {
    const result = await Promise.race([Promise.resolve(promise), token.cancelled]);
    if (result === token || this.startToken !== token) {
      throw new Error('MoQ broadcast startup was cancelled.');
    }
    return result;
  }

  _sendCurrentMetadata(force = false) {
    try {
      if (this.readMetadata) return this.sendMetadata(this.readMetadata(), force);
    } catch (error) {
      console.warn('MoQ metadata update failed', error);
    }
  }

  sendMetadata(meta, force = false) {
    if (!this.isLive || !this.metaTrack) return;
    try {
      const json = JSON.stringify(meta);
      if (!force && json === this.lastMetaJson) return;
      const result = this.metaTrack.writeJson(meta);
      this.lastMetaJson = json;
      result?.catch?.(error => console.warn('MoQ metadata write failed', error));
    } catch (error) {
      console.warn('MoQ metadata write failed', error);
    }
  }

  stop() {
    const token = this.startToken;
    this.startToken = null;
    this.startPromise = null;
    token?.cancel();
    this._cleanupResources();
  }

  _cleanupResources() {
    clearInterval(this.metaHeartbeat);
    this.metaHeartbeat = null;
    try { this.encoder?.close?.(); } catch {}
    try { this.capture?.close?.(); } catch {}
    try { this.metaTrack?.close?.(); } catch {}
    try { this.metaBroadcast?.close?.(); } catch {}
    try { this.broadcast?.close?.(); } catch {}
    try { this.connection?.close?.(); } catch {}
    this.encoder = null;
    this.capture = null;
    this.metaTrack = null;
    this.metaBroadcast = null;
    this.broadcast = null;
    this.connection = null;
    this.broadcastId = '';
    this.relayBaseUrl = '';
    this.lastMetaJson = '';
    this.isLive = false;
  }
}
