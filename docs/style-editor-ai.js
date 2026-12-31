// style-editor-ai.js
import { settings, saveSettings } from './settings.js';
import { DJ_PROGRESSIONS } from './danzai-maps.js';

const AI_BPM_KEY = 'jamin-ai-style-bpm-v1';
const esc = t => String(t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function loadAiBpm(styleIdx, fallback = 120) {
  try {
    const map = JSON.parse(globalThis.localStorage?.getItem(AI_BPM_KEY) || '{}');
    return Number.isFinite(map[styleIdx]) ? map[styleIdx] : fallback;
  } catch { return fallback; }
}

function saveAiBpm(styleIdx, bpm) {
  try {
    const map = JSON.parse(globalThis.localStorage?.getItem(AI_BPM_KEY) || '{}');
    map[styleIdx] = bpm;
    globalThis.localStorage?.setItem(AI_BPM_KEY, JSON.stringify(map));
  } catch {}
}

export function renderAiStyleEditor({ container, info, getRootDir, danzaiEngine, onAiTempoChange, logger = () => {} }) {
  const entry = info.handle;
  const initialBpm = loadAiBpm(entry.aiStyleIdx, entry.aiBpm ?? 120);
  entry.aiBpm = initialBpm;
  const ai = settings.danzai;

  const progOptions = Object.entries(DJ_PROGRESSIONS)
    .map(([id, p]) => `<option value="${esc(id)}"${ai.djProgression === id ? ' selected' : ''}>${esc(p.label)}</option>`)
    .join('');

  const progField = (label, id, val, min = -1) => `
    <label style="display:flex; justify-content:space-between; align-items:center; gap:6px; font-size:12px;">
      <span>${esc(label)}</span>
      <input id="${id}" type="number" min="${min}" max="127" value="${val}" style="width:64px;">
    </label>`;

  container.innerHTML = `<div style="display:flex; flex-direction:column; gap:8px; height:100%; min-height:0; overflow:auto;">
    <div><strong>${esc(info.name)}</strong> <span style="opacity:0.75;">DanZai FM-AI 1.0 Style Editor</span></div>

    <fieldset><legend>Tempo & Structure</legend>
      <label for="se-ai-bpm">Base tempo: <span id="se-ai-bpm-val">${initialBpm}</span> BPM</label>
      <input id="se-ai-bpm" type="range" min="40" max="240" step="1" value="${initialBpm}">
      <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px; margin-top:6px;">
        <label style="display:flex; flex-direction:column; gap:2px; font-size:12px;">
          <span>AI DJ Progression</span>
          <select id="se-ai-prog">${progOptions}</select>
        </label>
        <label style="display:flex; flex-direction:column; gap:2px; font-size:12px;">
          <span>Auto-Fill Interval</span>
          <select id="se-ai-fill-bars">
            <option value="4"${ai.fillIntervalBars === 4 ? ' selected' : ''}>Every 4 Bars</option>
            <option value="8"${ai.fillIntervalBars === 8 ? ' selected' : ''}>Every 8 Bars</option>
          </select>
        </label>
      </div>
    </fieldset>

    <fieldset><legend>Neural Generator & Parts</legend>
      <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px;">
        <label style="font-size:12px;">Wildness: <span id="se-ai-wild-val">${ai.wild}</span>
          <input id="se-ai-wild" type="range" min="0" max="32" value="${Math.min(32, ai.wild)}" style="width:100%;">
        </label>
        <label style="font-size:12px;">Fill / Variation: <span id="se-ai-vary-val">${ai.vary}</span>
          <input id="se-ai-vary" type="range" min="0" max="127" value="${ai.vary}" style="width:100%;">
        </label>
      </div>
      <div style="display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:6px; margin-top:6px; font-size:12px;">
        <label><input id="se-ai-mute-melody" type="checkbox"${ai.muteMelody ? ' checked' : ''}> Mute AI Melody</label>
        <label><input id="se-ai-fill-gaps" type="checkbox"${ai.fillGaps ? ' checked' : ''}> Anti-Gap Sustain Pad</label>
        <label><input id="se-ai-bass-oct" type="checkbox"${ai.bassOctaveShift ? ' checked' : ''}> Bass +1 Octave</label>
        <label><input id="se-ai-watchdog" type="checkbox"${ai.watchdog ? ' checked' : ''}> Silence Watchdog</label>
      </div>
    </fieldset>

    <fieldset><legend>GM Instrument Overrides (-1 = AI Auto)</legend>
      <div style="display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:6px;">
        ${progField('Drums Program', 'se-ai-prog-drum', ai.drumProgram)}
        ${progField('Bass Program', 'se-ai-prog-bass', ai.bassProgram)}
        ${progField('Chords Program', 'se-ai-prog-chord', ai.chordProgram)}
        ${progField('Lead Program', 'se-ai-prog-lead', ai.leadProgram)}
        ${progField('Gap Pad Program', 'se-ai-prog-gap', ai.gapProgram, 0)}
        ${progField('Gap Pad Velocity', 'se-ai-vel-gap', ai.gapVelocity, 1)}
      </div>
    </fieldset>

    <div style="display:flex; gap:8px; flex-wrap:wrap;">
      <button id="se-ai-reseed" type="button">Regenerate Pattern</button>
      <button id="se-ai-save" type="button">Save AI Settings</button>
    </div>
  </div>`;

  const applyLive = () => {
    const clamp = (v, min, max, fallback) => {
      const n = Number(v);
      return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : fallback;
    };
    ai.djProgression = container.querySelector('#se-ai-prog').value;
    ai.fillIntervalBars = Number(container.querySelector('#se-ai-fill-bars').value) === 8 ? 8 : 4;
    ai.wild = clamp(container.querySelector('#se-ai-wild').value, 0, 32, 20);
    ai.vary = clamp(container.querySelector('#se-ai-vary').value, 0, 127, 24);
    ai.muteMelody = container.querySelector('#se-ai-mute-melody').checked;
    ai.fillGaps = container.querySelector('#se-ai-fill-gaps').checked;
    ai.bassOctaveShift = container.querySelector('#se-ai-bass-oct').checked ? 1 : 0;
    ai.watchdog = container.querySelector('#se-ai-watchdog').checked;

    ai.drumProgram = clamp(container.querySelector('#se-ai-prog-drum').value, -1, 127, 0);
    ai.bassProgram = clamp(container.querySelector('#se-ai-prog-bass').value, -1, 127, -1);
    ai.chordProgram = clamp(container.querySelector('#se-ai-prog-chord').value, -1, 127, -1);
    ai.leadProgram = clamp(container.querySelector('#se-ai-prog-lead').value, -1, 127, -1);
    ai.gapProgram = clamp(container.querySelector('#se-ai-prog-gap').value, 0, 127, 89);
    ai.gapVelocity = clamp(container.querySelector('#se-ai-vel-gap').value, 1, 127, 54);

    container.querySelector('#se-ai-wild-val').textContent = ai.wild;
    container.querySelector('#se-ai-vary-val').textContent = ai.vary;
    danzaiEngine?.syncSettings?.();
  };

  container.querySelector('#se-ai-bpm').addEventListener('input', e => {
    const bpm = Number(e.target.value);
    container.querySelector('#se-ai-bpm-val').textContent = bpm;
    entry.aiBpm = bpm;
    onAiTempoChange?.(bpm);
  });

  container.querySelectorAll('select, input[type="checkbox"], input[type="number"], #se-ai-wild, #se-ai-vary')
    .forEach(el => el.addEventListener('input', applyLive));

  container.querySelector('#se-ai-reseed').addEventListener('click', async () => {
    await danzaiEngine?.selectAiStyle?.(entry.aiStyleIdx, getRootDir(), false);
    logger(`Regenerated neural seed for ${info.name}.`);
  });

  container.querySelector('#se-ai-save').addEventListener('click', () => {
    applyLive();
    saveAiBpm(entry.aiStyleIdx, entry.aiBpm);
    saveSettings();
    logger(`Saved AI style settings for ${info.name} (${entry.aiBpm} BPM).`);
  });
}
