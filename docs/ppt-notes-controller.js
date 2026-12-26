// docs/ppt-notes-controller.js
import { readAllSlideNotes, writeAllSlideNotes } from './ppt-notes-zip.js';
import { renderNotesIntoSlides } from './ppt-slide-renderer.js';
import { buildChordProMidiBytes } from './chordpro-midi-export.js';
import { buildChordProPdf } from './chordpro-pdf-export.js';

export function createPptNotesController({
  notesEditor,
  saveNotesBtn,
  displayModeSelect,
  exportBtn,
  exportMidiBtn,
  exportChordPdfBtn,
  exportLeadPdfBtn,
  logger = () => {},
  getDeckBuffer,
  getDeckName,
  getCurrentSlide,
  getFallbackTempo,
  getFallbackKey,
  getTranspose = () => 0,
  onRebuildDeck,
  onSaveNotesRequested = null,
} = {}) {
  let slideNotes = [];
  let notesDirty = false;

  function confirmDiscard(actionLabel = 'continue') {
    if (!notesDirty) return true;
    return window.confirm(`You have unsaved presenter notes.\n\nDiscard your changes and ${actionLabel}?`);
  }

  async function rerenderSlides() {
    const buffer = getDeckBuffer();
    if (!buffer) return;
    const mode = displayModeSelect?.value || 'lyrics-chords';
    const updated = await renderNotesIntoSlides(buffer, slideNotes, mode, getTranspose());
    await onRebuildDeck(updated);
  }

  window.addEventListener('beforeunload', e => {
    if (!notesDirty) return;
    e.preventDefault();
    e.returnValue = '';
  });

  if (notesEditor) {
    notesEditor.addEventListener('input', () => {
      slideNotes[getCurrentSlide()] = notesEditor.value;
      notesDirty = true;
      if (saveNotesBtn) saveNotesBtn.disabled = false;
    });
  }

  if (displayModeSelect) {
    displayModeSelect.addEventListener('change', async () => {
      if (!getDeckBuffer()) return;
      try {
        await rerenderSlides();
        notesDirty = true;
        if (saveNotesBtn) saveNotesBtn.disabled = false;
      } catch (err) {
        logger(`Failed to switch slide display mode: ${err.message}`);
      }
    });
  }

  if (saveNotesBtn) {
    saveNotesBtn.addEventListener('click', async () => {
      const buffer = getDeckBuffer();
      if (!buffer) return;
      saveNotesBtn.disabled = true;
      try {
        const mode = displayModeSelect?.value || 'lyrics-chords';
        const withNotes = await writeAllSlideNotes(buffer, slideNotes);
        const updated = await renderNotesIntoSlides(withNotes, slideNotes, mode, getTranspose());
        await onRebuildDeck(updated);
        notesDirty = false;

        if (onSaveNotesRequested) {
          await onSaveNotesRequested(updated);
        } else {
          logger('Updated presenter notes and slides in memory.');
        }
      } catch (err) {
        saveNotesBtn.disabled = false;
        logger(`Failed to save presenter notes: ${err.message}`);
      }
    });
  }

  if (exportBtn) {
    exportBtn.addEventListener('click', async () => {
      const buffer = getDeckBuffer();
      if (!buffer) return;
      try {
        let exportBuffer = buffer;
        if (notesDirty || getTranspose() !== 0) {
          const mode = displayModeSelect?.value || 'lyrics-chords';
          const baseBuffer = notesDirty ? await writeAllSlideNotes(buffer, slideNotes) : buffer;
          exportBuffer = await renderNotesIntoSlides(baseBuffer, slideNotes, mode, getTranspose());
        }
        const blob = new Blob([exportBuffer], {
          type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        });
        const url = URL.createObjectURL(blob);
        const name = getDeckName();
        const a = document.createElement('a');
        a.href = url;
        a.download = name.toLowerCase().endsWith('.pptx') ? name : `${name}.pptx`;
        a.click();
        URL.revokeObjectURL(url);
        logger(`Exported presentation: ${a.download}`);
      } catch (err) {
        logger(`PPTX export failed: ${err.message}`);
      }
    });
  }

  if (exportMidiBtn) {
    exportMidiBtn.addEventListener('click', () => {
      try {
        const midiBytes = buildChordProMidiBytes(slideNotes, {
          fallbackTempo: getFallbackTempo?.() || 120,
          fallbackKey: getFallbackKey?.() || 'C',
        });
        const blob = new Blob([midiBytes], { type: 'audio/midi' });
        const url = URL.createObjectURL(blob);
        const baseName = getDeckName().replace(/\.pptx$/i, '');
        const a = document.createElement('a');
        a.href = url;
        a.download = `${baseName}.mid`;
        a.click();
        URL.revokeObjectURL(url);
        logger(`Exported MIDI sequence: ${a.download}`);
      } catch (err) {
        logger(`MIDI export failed: ${err.message}`);
      }
    });
  }

  for (const [button, timed] of [[exportChordPdfBtn, false], [exportLeadPdfBtn, true]]) {
    button?.addEventListener('click', () => {
      try {
        const baseName = getDeckName().replace(/\.pptx$/i, '');
        const bytes = buildChordProPdf(slideNotes, { timed, title: baseName });
        const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
        const a = document.createElement('a');
        a.href = url;
        a.download = `${baseName}-${timed ? 'lead' : 'chords'}.pdf`;
        a.click();
        URL.revokeObjectURL(url);
        logger(`Exported PDF: ${a.download}`);
      } catch (err) {
        logger(`PDF export failed: ${err.message}`);
      }
    });
  }

  return {
    rerenderSlides,
    appendEmptySlide() {
      slideNotes.push('');
      notesDirty = true;
      if (saveNotesBtn) saveNotesBtn.disabled = false;
    },
    async loadFromBuffer(buffer, totalSlides) {
      slideNotes = await readAllSlideNotes(buffer, totalSlides);
      notesDirty = false;
      if (notesEditor) notesEditor.disabled = false;
      if (saveNotesBtn) saveNotesBtn.disabled = true;
      if (exportBtn) exportBtn.disabled = false;
      if (exportMidiBtn) exportMidiBtn.disabled = false;
      if (exportChordPdfBtn) exportChordPdfBtn.disabled = false;
      if (exportLeadPdfBtn) exportLeadPdfBtn.disabled = false;
      if (getTranspose() !== 0) {
        await rerenderSlides();
      }
    },
    syncSlide(index) {
      if (notesEditor) notesEditor.value = slideNotes[index] ?? '';
    },
    clear() {
      slideNotes = [];
      notesDirty = false;
      if (saveNotesBtn) saveNotesBtn.disabled = true;
      if (exportBtn) exportBtn.disabled = true;
      if (exportMidiBtn) exportMidiBtn.disabled = true;
      if (exportChordPdfBtn) exportChordPdfBtn.disabled = true;
      if (exportLeadPdfBtn) exportLeadPdfBtn.disabled = true;
      if (notesEditor) {
        notesEditor.value = '';
        notesEditor.disabled = true;
      }
    },
    confirmDiscard,
    hasUnsavedNotes: () => notesDirty,
    getSlideNotes: () => [...slideNotes],
    getCurrentSlideNote: () => slideNotes[getCurrentSlide()] ?? '',
  };
}
