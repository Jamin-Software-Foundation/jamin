import { PPTXViewer } from './vendor/pptx-viewer.bundle.js';

export function createPptPresenter({ logger = () => {}, onFileLoaded = null, onDeleteRequested = null } = {}) {
  const channel = new BroadcastChannel('jamin-ppt-sync');
  const toggleBtn = document.getElementById('btn-ppt');
  const fileInput = document.getElementById('ppt-file-input');
  const prevBtn = document.getElementById('ppt-prev-btn');
  const nextBtn = document.getElementById('ppt-next-btn');
  const audienceBtn = document.getElementById('ppt-audience-btn');
  const deleteBtn = document.getElementById('ppt-delete-btn');
  const statusEl = document.getElementById('ppt-status');
  const stageEl = document.getElementById('ppt-stage');
  const canvas = document.getElementById('ppt-presenter-canvas');

  let viewer = null;
  let deckBuffer = null;
  let currentSlide = 0;
  let totalSlides = 0;
  let varSlide = 0;
  let audienceWindow = null;

  async function resizeCanvas() {
    if (!viewer || document.getElementById('ppt-browser').hidden) return;
    if (stageEl.clientWidth === 0 || stageEl.clientHeight === 0) return;

    const dpr = window.devicePixelRatio || 1;
    const slideSize = viewer.getSlideSize?.() || { width: 1280, height: 720 };
    const availW = Math.max(80, stageEl.clientWidth - 8);
    const availH = Math.max(80, stageEl.clientHeight - 8);
    const scale = Math.min(availW / slideSize.width, availH / slideSize.height);

    const w = Math.floor(slideSize.width * scale);
    const h = Math.floor(slideSize.height * scale);

    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);

    await viewer.renderSlide(currentSlide);
  }

  new ResizeObserver(() => resizeCanvas()).observe(stageEl);

  async function goToSlide(index) {
    if (!viewer || totalSlides === 0) return;
    const clamped = Math.max(0, Math.min(index, totalSlides - 1));
    currentSlide = clamped;

    const maxSlide = Math.min(8, Math.max(1, totalSlides - 1));
    varSlide = clamped >= 1 && clamped <= maxSlide ? clamped : 0;

    statusEl.textContent = `Slide ${clamped} / ${totalSlides - 1}`;

    if (!document.getElementById('ppt-browser').hidden) {
      await viewer.renderSlide(clamped);
    }
    channel.postMessage({ type: 'GOTO_SLIDE', index: clamped });
  }

  async function loadArrayBuffer(buffer, name = 'presentation.pptx') {
    try {
      deckBuffer = buffer;
      viewer = new PPTXViewer({ canvas });
      await viewer.loadFile(deckBuffer);

      totalSlides = viewer.getSlideCount();
      currentSlide = 0;
      varSlide = 0;
      prevBtn.disabled = false;
      nextBtn.disabled = false;

      await resizeCanvas();
      await goToSlide(0);
      logger(`Loaded presentation: ${name} (${totalSlides} slides)`);

      if (audienceWindow && !audienceWindow.closed) {
        channel.postMessage({ type: 'LOAD_DECK', buffer: deckBuffer, index: 0 });
      }
    } catch (err) {
      logger(`PPTX load failed: ${err.message}`);
    }
  }

  async function loadFile(file) {
    const buffer = await file.arrayBuffer();
    await loadArrayBuffer(buffer, file.name);
    if (onFileLoaded) {
      await onFileLoaded(buffer, file.name);
    }
  }

  function clear() {
    viewer = null;
    deckBuffer = null;
    currentSlide = 0;
    totalSlides = 0;
    varSlide = 0;
    prevBtn.disabled = true;
    nextBtn.disabled = true;
    deleteBtn.disabled = true;
    statusEl.textContent = 'No presentation loaded';

    const ctx = canvas.getContext('2d');
    if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);

    channel.postMessage({ type: 'CLEAR_DECK' });
  }

  function updateAudienceButton() {
    const isOpen = Boolean(audienceWindow && !audienceWindow.closed);
    audienceBtn.textContent = isOpen ? 'Close 2nd Screen' : '2nd Screen';
    audienceBtn.classList.toggle('active', isOpen);
  }

  async function toggleAudienceWindow() {
    if (audienceWindow && !audienceWindow.closed) {
      audienceWindow.close();
      audienceWindow = null;
      updateAudienceButton();
      return;
    }

    let targetScreen = window.screen;
    if ('getScreenDetails' in window) {
      try {
        const details = await window.getScreenDetails();
        targetScreen = details.screens.find(s => !s.isPrimary) || details.currentScreen;
      } catch {
        logger('Multi-screen permission denied; opening audience window on current screen.');
      }
    }

    audienceWindow = window.open(
      './audience.html',
      'JaminAudienceView',
      `left=${targetScreen.availLeft},top=${targetScreen.availTop},width=${targetScreen.availWidth},height=${targetScreen.availHeight}`
    );

    updateAudienceButton();
    if (audienceWindow) {
      audienceWindow.addEventListener('beforeunload', () => {
        setTimeout(updateAudienceButton, 50);
      });
    }
  }

  toggleBtn.addEventListener('click', () => {
    const nextView = window.currentBrowserView === 'ppt' ? 'style' : 'ppt';
    window.showBrowser(nextView);
  });

  audienceBtn.addEventListener('click', toggleAudienceWindow);

  deleteBtn.addEventListener('click', async () => {
    if (onDeleteRequested) await onDeleteRequested();
  });

  fileInput.addEventListener('change', e => {
    if (e.target.files?.[0]) loadFile(e.target.files[0]);
    e.target.value = '';
  });
  prevBtn.addEventListener('click', () => goToSlide(currentSlide - 1));
  nextBtn.addEventListener('click', () => goToSlide(currentSlide + 1));

  channel.onmessage = e => {
    if (e.data?.type === 'AUDIENCE_READY' && deckBuffer) {
      channel.postMessage({ type: 'LOAD_DECK', buffer: deckBuffer, index: currentSlide });
    }
  };

  return {
    loadFile,
    loadArrayBuffer,
    clear,
    setCanDelete(enabled) {
      deleteBtn.disabled = !enabled;
    },
    isActive() {
      return window.currentBrowserView === 'ppt' || Boolean(audienceWindow && !audienceWindow.closed);
    },
    nextSlide() {
      queueMicrotask(() => goToSlide(currentSlide + 1));
    },
    prevSlide() {
      queueMicrotask(() => goToSlide(currentSlide - 1));
    },
    onTransportStartOrStop() {
      queueMicrotask(() => goToSlide(0));
    },
    refreshView: resizeCanvas,
  };
}

