// listen/listen.js
import { Moq } from '../vendor/moq/moq-watch-element.bundle.js';
import { createStageRenderer } from './stage-renderer.js';

const $ = id => document.getElementById(id);
const params = new URLSearchParams(window.location.search);
const relay = params.get('relay') || `${window.location.protocol}//${window.location.hostname}:4443/anon`;
const stream = params.get('stream');

const player = $('player');
const streamLabel = $('stream-label');
const errorBox = $('error-box');
const listenBtn = $('listen-btn');
const volumeSlider = $('volume');
const latencySelect = $('latency');
const hudCard = $('hud-card');
const cardBody = $('card-body');
const hudToggle = $('hud-toggle');

let liveAnalyser = null;
const origConnect = AudioNode.prototype.connect;
AudioNode.prototype.connect = function (dest, ...rest) {
  if (dest && this.context && dest === this.context.destination && this !== liveAnalyser) {
    if (!liveAnalyser || liveAnalyser.context !== this.context) {
      liveAnalyser = this.context.createAnalyser();
      liveAnalyser.fftSize = 128;
      liveAnalyser.smoothingTimeConstant = 0.8;
    }
    try { origConnect.call(this, liveAnalyser); } catch {}
  }
  return origConnect.call(this, dest, ...rest);
};

const stage = createStageRenderer($('stage-canvas'), () => liveAnalyser);
stage.start();

function updateMetadataUI(meta) {
  stage.setState(meta);
  $('meta-category').textContent = meta.category || 'STYLE';
  $('meta-var').textContent = `VAR ${meta.variation || 'A'}`;
  $('meta-style').textContent = meta.style || 'Free Jam';
  $('meta-bpm').textContent = meta.bpm || '--';
  $('meta-key').textContent = meta.key || '--';
  $('meta-chord').textContent = meta.chord || '--';

  const parts = ['Backing Band'];
  if (meta.roles?.includes('guitar')) parts.push('Guitar');
  if (meta.roles?.includes('midi')) parts.push('Keys');
  if (meta.extCount > 0) parts.push(`+${meta.extCount} Live`);
  $('lineup-tag').textContent = parts.join(' • ');
}
async function subscribeMetadata(watchEl, streamName) {
  const metaStreamName = streamName.replace(/\.hang$/, '-meta');

  while (true) {
    try {
      let origin = watchEl.connection?.origin?.peek();
      if (!origin && watchEl.connection?.origin) {
        origin = await watchEl.connection.origin.changed();
      }
      if (!origin) {
        await new Promise(r => setTimeout(r, 400));
        continue;
      }

      const req = origin.request(Moq.Path.from(metaStreamName));
      let broadcast = req.active.peek();
      if (!broadcast) broadcast = await req.active.changed();
      if (!broadcast) {
        await new Promise(r => setTimeout(r, 400));
        continue;
      }

      $('now-playing').hidden = false;
      const track = broadcast.track('meta.json').subscribe({ maxAge: 60_000 }).ordered();
      while (true) {
        const meta = await track.readJson();
        if (!meta) break;
        updateMetadataUI(meta);
      }
    } catch {}
    await new Promise(r => setTimeout(r, 800));
  }
}

if (!stream) {
  streamLabel.textContent = 'Missing stream parameter.';
  errorBox.hidden = false;
  errorBox.textContent = 'Open the listener link shared by the band leader (?stream=jamin-....hang).';
  $('controls').hidden = true;
} else {
  streamLabel.textContent = `Stream: ${stream}`;
  player.volume = Number(volumeSlider.value);
  player.setAttribute('delay', latencySelect.value);
  player.setAttribute('url', relay);
  player.setAttribute('name', stream);
  subscribeMetadata(player, stream);
}

let audioContext = null;

function updateListenButton() {
  const muted = player.muted;
  listenBtn.textContent = muted ? 'Unmute Audio'
    : !audioContext ? 'Connecting Audio… (tap to mute)'
    : audioContext.state !== 'running' ? 'Tap to Enable Audio'
    : 'Mute Audio';
  listenBtn.classList.toggle('secondary', !muted);
}

function resumeAudio() {
  if (audioContext && (audioContext.state === 'suspended' || audioContext.state === 'interrupted')) {
    audioContext.resume().catch(() => {});
  }
}

function setAudioContext(ctx) {
  audioContext?.removeEventListener('statechange', updateListenButton);
  audioContext = ctx || null;
  audioContext?.addEventListener('statechange', updateListenButton);
  if (!player.muted) resumeAudio();
  updateListenButton();
}

const contextSignal = player.audio?.out?.context;
contextSignal?.subscribe(setAudioContext);
player.controls?.muted?.subscribe(updateListenButton);
setAudioContext(contextSignal?.peek());

listenBtn.addEventListener('click', () => {
  if (player.muted) {
    player.muted = false;
    player.paused = false;
    resumeAudio();
  } else if (audioContext && audioContext.state !== 'running') {
    resumeAudio();
  } else {
    player.muted = true;
  }
  updateListenButton();
});

window.addEventListener('pagehide', event => {
  if (event.persisted) return;
  try {
    player.connection?.close?.();
    player.remove();
  } catch {}
});

volumeSlider.addEventListener('input', e => {
  player.volume = Number(e.target.value);
});

latencySelect.addEventListener('change', e => {
  player.setAttribute('delay', e.target.value);
});

hudToggle.addEventListener('click', () => {
  const collapsed = !cardBody.hidden;
  cardBody.hidden = collapsed;
  hudCard.classList.toggle('collapsed', collapsed);
  hudToggle.textContent = collapsed ? 'Show UI' : 'Hide UI';
  hudToggle.setAttribute('aria-expanded', String(!collapsed));
});
