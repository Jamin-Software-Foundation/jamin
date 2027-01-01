// docs/style-editor-ai.js
import { settings } from './settings.js';
import { DJ_PROGRESSIONS } from './danzai-maps.js';
import { createBuiltInJai } from './jai-format.js';
import {
  exportAiStyleFile,
  saveAiStylePrompt,
  runMidiFolderTraining,
  runAudioFolderTraining
} from './style-editor-ai-io.js';

const esc = t => String(t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function renderAiStyleEditor({ container, info, getRootDir, danzaiEngine, onAiTempoChange, onSaveAiStyle, logger = () => {} }) {
  const entry = info.handle;
  const jai = entry.jai || createBuiltInJai({ idx: entry.aiStyleIdx ?? 0, name: info.name, bpm: entry.aiBpm ?? 120 });
  entry.jai = jai;
  const isAudio = jai.engine === 'markov-audio';
  const ext = isAudio ? '.jaia' : '.jai';
  const ai = Object.assign(settings.danzai, jai.preset);
  danzaiEngine?.syncSettings?.();

  const progOptions = Object.entries(DJ_PROGRESSIONS)
    .map(([id, p]) => `<option value="${esc(id)}"${ai.djProgression === id ? ' selected' : ''}>${esc(p.label)}</option>`)
    .join('');

  const progField = (label, id, val, min = -1) =>
    `<label style="display:flex;justify-content:space-between;align-items:center;gap:6px;font-size:12px;"><span>${esc(label)}</span><input id="${id}" type="number" min="${min}" max="127" value="${val}" style="width:64px;"></label>`;

  const badge = isAudio
    ? `Trained Audio Markov (${jai.audioEntries?.length || 0} loops)`
    : jai.engine === 'markov-grid'
      ? `Trained Markov (${jai.trainedFrom || '?'} .KST files)`
      : entry.handle ? 'Customized FM-AI (.jai)' : 'Built-in FM-AI 1.0';

  container.innerHTML = `<div style="display:flex;flex-direction:column;gap:8px;height:100%;min-height:0;overflow:auto;">
    <div><strong>${esc(jai.name)}</strong> <span style="opacity:0.75;">— ${esc(badge)}</span></div>
    <fieldset><legend>Tempo & Structure</legend>
      <label for="se-ai-bpm">Base tempo: <span id="se-ai-bpm-val">${jai.bpm}</span> BPM</label>
      <input id="se-ai-bpm" type="range" min="40" max="240" step="1" value="${jai.bpm}">
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:6px;">
        <label style="display:flex;flex-direction:column;gap:2px;font-size:12px;"><span>AI DJ Progression</span><select id="se-ai-prog">${progOptions}</select></label>
        <label style="display:flex;flex-direction:column;gap:2px;font-size:12px;"><span>Auto-Fill Interval</span>
          <select id="se-ai-fill-bars"><option value="4"${ai.fillIntervalBars === 4 ? ' selected' : ''}>Every 4 Bars</option><option value="8"${ai.fillIntervalBars === 8 ? ' selected' : ''}>Every 8 Bars</option></select>
        </label>
      </div>
    </fieldset>
    <fieldset><legend>Generator & Parts</legend>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
        <label style="font-size:12px;">Wildness: <span id="se-ai-wild-val">${ai.wild}</span><input id="se-ai-wild" type="range" min="0" max="32" value="${Math.min(32, ai.wild)}" style="width:100%;"></label>
        <label style="font-size:12px;">Fill / Variation: <span id="se-ai-vary-val">${ai.vary}</span><input id="se-ai-vary" type="range" min="0" max="127" value="${ai.vary}" style="width:100%;"></label>
      </div>
      <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px;margin-top:6px;font-size:12px;">
        <label><input id="se-ai-mute-melody" type="checkbox"${ai.muteMelody ? ' checked' : ''}> Mute AI Melody</label>
        <label><input id="se-ai-fill-gaps" type="checkbox"${ai.fillGaps ? ' checked' : ''}> Anti-Gap Sustain Pad</label>
        <label><input id="se-ai-bass-oct" type="checkbox"${ai.bassOctaveShift ? ' checked' : ''}> Bass +1 Octave</label>
        <label><input id="se-ai-watchdog" type="checkbox"${ai.watchdog ? ' checked' : ''}> Silence Watchdog</label>
      </div>
    </fieldset>
    <fieldset style="display:${isAudio ? 'none' : 'block'};"><legend>GM Instrument Overrides (-1 = AI Auto)</legend>
      <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px;">
        ${progField('Drums Program', 'se-ai-prog-drum', ai.drumProgram)}
        ${progField('Bass Program', 'se-ai-prog-bass', ai.bassProgram)}
        ${progField('Chords Program', 'se-ai-prog-chord', ai.chordProgram)}
        ${progField('Lead Program', 'se-ai-prog-lead', ai.leadProgram)}
        ${progField('Gap Pad Program', 'se-ai-prog-gap', ai.gapProgram, 0)}
        ${progField('Gap Pad Velocity', 'se-ai-vel-gap', ai.gapVelocity, 1)}
      </div>
    </fieldset>
    <div style="display:flex;gap:8px;flex-wrap:wrap;">
      <button id="se-ai-reseed" type="button">Regenerate Pattern</button>
      <button id="se-ai-save" type="button">Save (${ext})</button>
      <button id="se-ai-save-as" type="button">Save As…</button>
      <button id="se-ai-export" type="button">Export (${ext})</button>
    </div>
    <fieldset><legend>Train New AI Style from Folder</legend>
      <div style="display:flex;flex-direction:column;gap:6px;">
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          <input id="se-ai-train-name" type="text" placeholder="Optional name (defaults to folder)" style="flex:1;min-width:130px;">
          <button id="se-ai-train-btn" type="button">Train MIDI (.KST)…</button>
          <button id="se-ai-train-audio-btn" type="button">Train Audio (.jaia)…</button>
        </div>
        <small id="se-ai-train-status" style="opacity:0.8;">Select a folder of .KST MIDI styles or OrinAyo (.drum, .bass, .chord) audio loops.</small>
      </div>
    </fieldset>
  </div>`;

  const $ = s => container.querySelector(s);
  const clamp = (v, min, max, fb) => (Number.isFinite(Number(v)) ? Math.max(min, Math.min(max, Math.round(Number(v)))) : fb);

  const syncFormToJai = () => {
    jai.bpm = Number($('#se-ai-bpm').value);
    jai.preset = {
      djProgression: $('#se-ai-prog').value,
      fillIntervalBars: Number($('#se-ai-fill-bars').value) === 8 ? 8 : 4,
      wild: clamp($('#se-ai-wild').value, 0, 32, 20),
      vary: clamp($('#se-ai-vary').value, 0, 127, 24),
      muteMelody: $('#se-ai-mute-melody').checked,
      fillGaps: $('#se-ai-fill-gaps').checked,
      bassOctaveShift: $('#se-ai-bass-oct').checked ? 1 : 0,
      watchdog: $('#se-ai-watchdog').checked,
      drumProgram: clamp($('#se-ai-prog-drum').value, -1, 127, 0),
      bassProgram: clamp($('#se-ai-prog-bass').value, -1, 127, -1),
      chordProgram: clamp($('#se-ai-prog-chord').value, -1, 127, -1),
      leadProgram: clamp($('#se-ai-prog-lead').value, -1, 127, -1),
      gapProgram: clamp($('#se-ai-prog-gap').value, 0, 127, 89),
      gapVelocity: clamp($('#se-ai-vel-gap').value, 1, 127, 54),
    };
    Object.assign(settings.danzai, jai.preset);
    $('#se-ai-wild-val').textContent = jai.preset.wild;
    $('#se-ai-vary-val').textContent = jai.preset.vary;
    danzaiEngine?.syncSettings?.();
  };

  $('#se-ai-bpm').addEventListener('input', e => {
    jai.bpm = entry.aiBpm = Number(e.target.value);
    $('#se-ai-bpm-val').textContent = jai.bpm;
    onAiTempoChange?.(jai.bpm);
  });

  container.querySelectorAll('select,input[type="checkbox"],input[type="number"],#se-ai-wild,#se-ai-vary')
    .forEach(el => el.addEventListener('input', syncFormToJai));

  $('#se-ai-reseed').addEventListener('click', async () => {
    await danzaiEngine?.selectAiStyle?.(jai, getRootDir(), false);
    logger(`Regenerated seed for ${jai.name}.`);
  });

  $('#se-ai-export')?.addEventListener('click', () => { syncFormToJai(); return exportAiStyleFile(jai); });
  $('#se-ai-save').addEventListener('click', () => { syncFormToJai(); return saveAiStylePrompt(jai, false, logger, onSaveAiStyle); });
  $('#se-ai-save-as').addEventListener('click', () => { syncFormToJai(); return saveAiStylePrompt(jai, true, logger, onSaveAiStyle); });
  
  const midiBtn = $('#se-ai-train-btn'), audioBtn = $('#se-ai-train-audio-btn');
  const nameIn = $('#se-ai-train-name'), statusEl = $('#se-ai-train-status');

  const wrapTrain = async (fn) => {
    midiBtn.disabled = audioBtn.disabled = true;
    try { await fn(); } catch (err) {
      if (err?.name !== 'AbortError') { statusEl.textContent = `Training failed: ${err.message}`; logger(statusEl.textContent); }
    } finally { midiBtn.disabled = audioBtn.disabled = false; }
  };

  midiBtn.addEventListener('click', () => wrapTrain(() => runMidiFolderTraining(nameIn.value.trim(), statusEl, logger, onSaveAiStyle)));
  audioBtn.addEventListener('click', () => wrapTrain(() => runAudioFolderTraining(nameIn.value.trim(), statusEl, logger, onSaveAiStyle)));
}
