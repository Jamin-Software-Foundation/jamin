// docs/ppt-presenter.js
import { PPTXViewer } from './vendor/pptx-viewer.bundle.js';
import { createAudienceSync } from './ppt-audience-sync.js';
import { createPptNotesController } from './ppt-notes-controller.js';
import { appendBlankSlide } from './ppt-deck-builder.js';
import { parseTransposeSemitones } from './chord-transposer.js';

export function createPptPresenter({
  logger = () => {},
  onFileLoaded = null,
  onCreateBlankRequested = null,
  onSaveNotesRequested = null,
  onDeleteRequested = null,
} = {}) {
  const toggleBtn = document.getElementById('btn-ppt');
  const fileInput = document.getElementById('ppt-file-input');
  const newBtn = document.getElementById('ppt-new-btn');
  const prevBtn = document.getElementById('ppt-prev-btn');
  const nextBtn = document.getElementById('ppt-next-btn');
  const seqPlayBtn = document.getElementById('ppt-seq-play-btn');
  const videoBtn = document.getElementById('ppt-video-btn');
  const seqPlaySlideBtn = document.getElementById('ppt-seq-play-slide-btn');
  const deleteBtn = document.getElementById('ppt-delete-btn');
  const statusEl = document.getElementById('ppt-status');
  const stageEl = document.getElementById('ppt-stage');
  const canvas = document.getElementById('ppt-presenter-canvas');
  const keyInput = document.getElementById('ctrl-key');

  let viewer = null;
  let isLoaded = false;
  let deckBuffer = null;
  let deckName = 'presentation.pptx';
  let currentSlide = 0;
  let totalSlides = 0;
  let suppressTransportReset = false;
  let videoCaptureActive = false;

  let renderQueue = Promise.resolve();

  function renderSlideSafe(index) {
    renderQueue = renderQueue.then(async () => {
      if (!viewer || !isLoaded || (document.getElementById('ppt-browser').hidden && !videoCaptureActive)) return;
      const ctx = canvas.getContext('2d');
      if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
      await viewer.renderSlide(index);
    }).catch(() => {});
    return renderQueue;
  }

  const audience = createAudienceSync({
    audienceBtn: document.getElementById('ppt-audience-btn'),
    logger,
    onAudienceReady: () => {
      if (deckBuffer && isLoaded) audience.loadDeck(deckBuffer, currentSlide);
    },
  });

  const notes = createPptNotesController({
    notesEditor: document.getElementById('ppt-notes-editor'),
    saveNotesBtn: document.getElementById('ppt-save-notes-btn'),
    displayModeSelect: document.getElementById('ppt-display-mode'),
    exportBtn: document.getElementById('ppt-export-btn'),
    exportMidiBtn: document.getElementById('ppt-export-midi-btn'),
    exportChordPdfBtn: document.getElementById('ppt-export-chord-pdf-btn'),
    exportLeadPdfBtn: document.getElementById('ppt-export-lead-pdf-btn'),
    logger,
    getDeckBuffer: () => deckBuffer,
    getDeckName: () => deckName,
    getCurrentSlide: () => currentSlide,
    getFallbackTempo: () => parseInt(document.getElementById('style-tempo')?.textContent || '120', 10) || 120,
    getFallbackKey: () => keyInput?.value || 'C',
    getTranspose: () => parseTransposeSemitones(keyInput?.value),
    onSaveNotesRequested,
    onRebuildDeck: async updatedBuffer => {
      deckBuffer = updatedBuffer;
      isLoaded = false;
      await viewer.loadFile(deckBuffer);
      isLoaded = true;
      await resizeCanvas();
      await goToSlide(currentSlide);
      audience.loadDeck(deckBuffer, currentSlide);
    },
  });

  if (keyInput) {
    keyInput.addEventListener('change', () => {
      if (isLoaded) {
        notes.rerenderSlides().catch(err => logger(`Failed to transpose slides: ${err.message}`));
      }
    });
  }

  async function resizeCanvas() {
    if (!viewer || !isLoaded || (document.getElementById('ppt-browser').hidden && !videoCaptureActive)) return;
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

    clearCanvasSurface();
    await renderSlideSafe(currentSlide);
  }

  new ResizeObserver(() => resizeCanvas()).observe(stageEl);

  async function goToSlide(index) {
    if (!viewer || !isLoaded || totalSlides === 0) return;
    const clamped = Math.max(0, Math.min(index, totalSlides - 1));
    currentSlide = clamped;

    statusEl.textContent = `Slide ${clamped} / ${totalSlides - 1}`;
    const isLastSlide = clamped === totalSlides - 1;
    nextBtn.textContent = isLastSlide ? 'Next (+)' : 'Next';
    nextBtn.title = isLastSlide ? 'Add a new blank slide' : 'Next slide';
    notes.syncSlide(clamped);

    if (!document.getElementById('ppt-browser').hidden || videoCaptureActive) {
      clearCanvasSurface();
      await renderSlideSafe(clamped);
    }
    audience.goToSlide(clamped);
  }

  async function loadArrayBuffer(buffer, name = 'presentation.pptx') {
    try {
      isLoaded = false;
      if (videoBtn) videoBtn.disabled = true;
      deckBuffer = buffer;
      deckName = name;
      viewer = new PPTXViewer({ canvas });
      await viewer.loadFile(deckBuffer);
      isLoaded = true;

      totalSlides = viewer.getSlideCount();
      currentSlide = 0;

      prevBtn.disabled = false;
      nextBtn.disabled = false;
      if (newBtn) newBtn.disabled = true;
      if (seqPlayBtn) seqPlayBtn.disabled = false;
      if (seqPlaySlideBtn) seqPlaySlideBtn.disabled = false;
      if (videoBtn) videoBtn.disabled = false;

      await notes.loadFromBuffer(deckBuffer, totalSlides);
      await resizeCanvas();
      await goToSlide(0);
      logger(`Loaded presentation: ${name} (${totalSlides} slides)`);
      audience.loadDeck(deckBuffer, 0);
    } catch (err) {
      isLoaded = false;
      logger(`PPTX load failed: ${err.message}`);
    }
  }

  async function loadFile(file) {
    const buffer = await file.arrayBuffer();
    await loadArrayBuffer(buffer, file.name);
    if (onFileLoaded) await onFileLoaded(buffer, file.name);
  }

  function clearCanvasSurface() {
    const ctx = canvas.getContext('2d');
    if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
  }

  function clear() {
    isLoaded = false;
    viewer = null;
    deckBuffer = null;
    deckName = 'presentation.pptx';
    currentSlide = 0;
    totalSlides = 0;

    prevBtn.disabled = true;
    nextBtn.disabled = true;
    nextBtn.textContent = 'Next';
    nextBtn.title = '';
    deleteBtn.disabled = true;
    if (newBtn) newBtn.disabled = false;
    if (seqPlayBtn) seqPlayBtn.disabled = true;
    if (seqPlaySlideBtn) seqPlaySlideBtn.disabled = true;
    if (videoBtn) videoBtn.disabled = true;
    notes.clear();
    statusEl.textContent = 'No presentation loaded';

    const ctx = canvas.getContext('2d');
    if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
    audience.clearDeck();
  }

  if (newBtn) {
    newBtn.addEventListener('click', async () => {
      if (onCreateBlankRequested) await onCreateBlankRequested();
    });
  }

  toggleBtn.addEventListener('click', () => {
    const nextView = window.currentBrowserView === 'ppt' ? 'style' : 'ppt';
    window.showBrowser(nextView);
  });

  deleteBtn.addEventListener('click', async () => {
    if (onDeleteRequested) await onDeleteRequested();
  });

  fileInput.addEventListener('change', e => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!notes.confirmDiscard(`load "${file.name}"`)) return;
    loadFile(file);
  });

  prevBtn.addEventListener('click', () => goToSlide(currentSlide - 1));

  nextBtn.addEventListener('click', async () => {
    if (!viewer || !isLoaded || totalSlides === 0) return;
    if (currentSlide < totalSlides - 1) {
      return goToSlide(currentSlide + 1);
    }
    if (!window.confirm(`Add a new blank slide (Slide ${totalSlides}) to this presentation?`)) {
      return;
    }
    try {
      const { buffer, newIndex } = await appendBlankSlide(deckBuffer);
      deckBuffer = buffer;
      notes.appendEmptySlide?.();

      isLoaded = false;
      await viewer.loadFile(deckBuffer);
      isLoaded = true;
      totalSlides = viewer.getSlideCount();

      await resizeCanvas();
      await goToSlide(newIndex);
      audience.loadDeck(deckBuffer, newIndex);
      logger(`Added Slide ${newIndex} (click Save Notes to persist).`);
    } catch (err) {
      logger(`Failed to add slide: ${err.message}`);
    }
  });

  return {
    loadFile,
    loadArrayBuffer,
    clear,
    goToSlide,
    getCurrentSlide: () => currentSlide,
    setSuppressTransportReset: val => { suppressTransportReset = Boolean(val); },
    confirmDiscardUnsavedNotes: notes.confirmDiscard,
    setCanDelete: enabled => { deleteBtn.disabled = !enabled; },
    isActive: () => window.currentBrowserView === 'ppt' || audience.isOpen(),
    getSlideNotes: notes.getSlideNotes,
    getCurrentSlideNote: notes.getCurrentSlideNote,
    getDeckName: () => deckName,
    isLoaded: () => isLoaded,
    setVideoCaptureActive: active => { videoCaptureActive = Boolean(active); },
    hasUnsavedNotes: notes.hasUnsavedNotes,
    nextSlide: () => queueMicrotask(() => goToSlide(currentSlide + 1)),
    prevSlide: () => queueMicrotask(() => goToSlide(currentSlide - 1)),
    onTransportStartOrStop() {
      if (suppressTransportReset) return;
      queueMicrotask(() => goToSlide(0));
    },
    refreshView: resizeCanvas,
  };
}
