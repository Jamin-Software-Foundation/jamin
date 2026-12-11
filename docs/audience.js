import { PPTXViewer } from './vendor/pptx-viewer.bundle.js';

const channel = new BroadcastChannel('jamin-ppt-sync');
const canvas = document.getElementById('audience-canvas');
const fsOverlay = document.getElementById('fs-overlay');

let viewer = null;
let currentIndex = 0;

fsOverlay.addEventListener('click', async () => {
  try {
    await document.documentElement.requestFullscreen();
    fsOverlay.style.display = 'none';
    await resizeAndRedraw();
  } catch (err) {
    console.error('Fullscreen failed:', err);
  }
});

document.addEventListener('fullscreenchange', () => {
  fsOverlay.style.display = document.fullscreenElement ? 'none' : 'flex';
  resizeAndRedraw();
});

async function resizeAndRedraw() {
  if (!viewer) return;
  const dpr = window.devicePixelRatio || 1;
  const slideSize = viewer.getSlideSize?.() || { width: 1280, height: 720 };
  const scale = Math.min(window.innerWidth / slideSize.width, window.innerHeight / slideSize.height);

  canvas.style.width = `${Math.floor(slideSize.width * scale)}px`;
  canvas.style.height = `${Math.floor(slideSize.height * scale)}px`;
  canvas.width = Math.floor(slideSize.width * scale * dpr);
  canvas.height = Math.floor(slideSize.height * scale * dpr);

  await viewer.renderSlide(currentIndex);
}

window.addEventListener('resize', resizeAndRedraw);

channel.onmessage = async event => {
  const { type, buffer, index } = event.data || {};
  if (type === 'LOAD_DECK') {
    viewer = new PPTXViewer({ canvas });
    await viewer.loadFile(buffer);
    currentIndex = index;
    await resizeAndRedraw();
  }
  if (type === 'GOTO_SLIDE' && viewer) {
    currentIndex = index;
    await viewer.renderSlide(currentIndex);
  }
  if (type === 'CLEAR_DECK') {
    viewer = null;
    currentIndex = 0;
    const ctx = canvas.getContext('2d');
    if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
  }
  
};

channel.postMessage({ type: 'AUDIENCE_READY' });

