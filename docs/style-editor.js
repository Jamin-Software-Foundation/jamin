// style-editor.js
import { renderAiStyleEditor } from './style-editor-ai.js';
import { readAsset } from './imported-assets.js';
import { DRUM_PARTS, getStyleAudioFolders, parseFolderTempo, readKstTempo } from './kshp-loader.js';
import { parseKstMidiBuffer } from './kst-midi-parser.js';
import { VARIATIONS, SAME_AS_A, MIDI_STEM, modelingFolders, eligibleDrumFolders } from './style-editor-builder.js';
import { createStylePreview, runStyleSave } from './style-editor-actions.js';

export { createStylePreview };

const esc = t => String(t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const chRole = ch => (ch === 8 || ch === 9 ? 'Drum' : ch === 4 ? 'Bass' : 'Chord');

export function createStyleEditor({ getRootDir, getSelectedStyle, onSave, onPreview, onStopPreview, onChannelMuteChange, danzaiEngine, onAiTempoChange, onSaveAiStyle, logger = () => {} } = {}) {
  const container = document.getElementById('style-editor-browser');
  const toggleBtn = document.getElementById('btn-style-edit');
  if (!container || !toggleBtn) return { refresh: async () => {} };
  toggleBtn.addEventListener('click', () => window.showBrowser('styleEdit'));

  let session = null, renderToken = 0;
  const message = text => { container.innerHTML = `<p style="opacity:0.8;">${esc(text)}</p>`; };

  function baseDrumOptions(tempo, current) {
    const names = modelingFolders(getRootDir(), 'LiveDrum').map(f => f.name).filter(n => parseFolderTempo(n) === tempo).sort((a, b) => a.localeCompare(b));
    const incompatible = current && !names.includes(current) ? `<option value="${esc(current)}" selected disabled>${esc(current)} (incompatible tempo or unavailable)</option>` : '';
    return `<option value="">(None — MIDI Drums)</option>` + incompatible + names.map(n => `<option value="${esc(n)}"${n === current ? ' selected' : ''}>${esc(n)}</option>`).join('');
  }

  function folderOptions(type, tempo, current, allowSame) {
    const names = modelingFolders(getRootDir(), type).map(f => f.name).filter(n => parseFolderTempo(n) === tempo).sort((a, b) => a.localeCompare(b));
    const options = [`<option value="${MIDI_STEM}"${current === MIDI_STEM || !current ? ' selected' : ''}>(None — MIDI ${type === 'RealBass' ? 'Bass' : 'Chords'})</option>`];
    if (allowSame) options.push(`<option value="${SAME_AS_A}"${current === SAME_AS_A ? ' selected' : ''}>(same as ARRA)</option>`);
    if (current && current !== SAME_AS_A && current !== MIDI_STEM && !names.includes(current)) {
      options.push(`<option value="${esc(current)}" selected disabled>${esc(current)} (incompatible tempo or unavailable)</option>`);
    }
    for (const name of names) options.push(`<option value="${esc(name)}"${name === current ? ' selected' : ''}>${esc(name)}</option>`);
    return options.join('');
  }

  function drumOptions(part, tempo, baseFolder) {
    if (!baseFolder) return `<option value="">(MIDI Drum)</option>`;
    const list = eligibleDrumFolders(getRootDir(), tempo, baseFolder, part);
    return `<option value="">Default (${esc(baseFolder)})</option>` + list.map(n => `<option value="${esc(n)}">${esc(n)}</option>`).join('');
  }

  const selectRow = (label, id, options) => `<label style="display:flex; gap:6px; align-items:center;"><span style="min-width:52px;">${esc(label)}</span><select id="${id}" style="flex:1; min-width:0;">${options}</select></label>`;

  function midiChannelGrid(parsedMidi) {
    if (!parsedMidi?.channelPrograms?.size) return '';
    const channels = [...parsedMidi.channelPrograms.keys()].sort((a, b) => a - b);
    const boxes = channels.map(ch => {
      const prog = parsedMidi.channelPrograms.get(ch);
      const checked = !parsedMidi.mutedChannels.has(ch) ? ' checked' : '';
      const patchTag = prog !== null && prog !== undefined ? ` P${prog + 1}` : '';
      return `<label style="display:flex; gap:4px; align-items:center; font-size:12px;">
        <input type="checkbox" class="se-midi-ch" data-ch="${ch}"${checked}>
        <span>Ch ${ch + 1} (${chRole(ch)}${patchTag})</span>
      </label>`;
    }).join('');
    return `<fieldset><legend>Active MIDI channels (uncheck to mute)</legend>
      <div style="display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:4px;">${boxes}</div>
    </fieldset>`;
  }

  async function render() {
    const token = ++renderToken;
    const info = getSelectedStyle();
	
    if (!info?.handle) { 
		session = null; return message('Select a style to edit.'); 
	}

	if (info.handle.isDanZaiAi) {
	  session = null;
	  return renderAiStyleEditor({ container, info, getRootDir, danzaiEngine, onAiTempoChange, onSaveAiStyle, logger });
	}
	
    let buffer, folders;
    try { buffer = await readAsset(info.handle); folders = getStyleAudioFolders(buffer); }
    catch (err) { return message(`Cannot edit this style: ${err.message}`); }
    if (token !== renderToken) return;

    const tempo = parseFolderTempo(folders.drum) ?? readKstTempo(buffer);
    const parsedMidi = parseKstMidiBuffer(buffer, () => {});
    session = { buffer, tempo, folders, handle: info.handle };
    const bassCur = folders.bass.map((n, i) => (!n ? MIDI_STEM : (i && n === folders.bass[0] ? SAME_AS_A : n)));
    const chordCur = folders.chord.map((n, i) => (!n ? MIDI_STEM : (i && n === folders.chord[0] ? SAME_AS_A : n)));

    container.innerHTML = `<div style="display:flex; flex-direction:column; gap:8px; height:100%; min-height:0; overflow:auto;">
      <div><strong>${esc(info.name.replace(/\.kst$/i, ''))}</strong> <span style="opacity:0.75;">mix Audio loops & MIDI stems</span></div>
      <label for="se-tempo">Style tempo: <span id="se-tempo-value">${tempo}</span> BPM</label>
      <input id="se-tempo" type="range" min="${Math.min(20, tempo)}" max="${Math.max(300, tempo)}" step="1" value="${tempo}">
      <small id="se-tempo-lock">Tempo is locked while audio loops are selected.</small>
      ${midiChannelGrid(parsedMidi)}
      <fieldset><legend>LiveDrum base & parts</legend>
        ${selectRow('Base', 'se-base-drum', baseDrumOptions(tempo, folders.drum))}
        <div id="se-drum-parts" style="display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:4px; margin-top:6px;">
          ${DRUM_PARTS.map(p => selectRow(p, `se-drum-${p}`, drumOptions(p, tempo, folders.drum))).join('')}
        </div>
      </fieldset>
      <fieldset><legend>RealBass variations</legend>${VARIATIONS.map((v, i) => selectRow(v, `se-bass-${i}`, folderOptions('RealBass', tempo, bassCur[i], i > 0))).join('')}</fieldset>
      <fieldset><legend>RealChord variations</legend>${VARIATIONS.map((v, i) => selectRow(v, `se-chord-${i}`, folderOptions('RealChord', tempo, chordCur[i], i > 0))).join('')}</fieldset>
      <div style="display:flex; gap:8px; flex-wrap:wrap;"><button id="se-preview" type="button">Preview</button><button id="se-stop-preview" type="button">Stop Preview</button><button id="se-save" type="button">Save</button><button id="se-save-as" type="button">Save As…</button></div>
    </div>`;

    const tempoInput = container.querySelector('#se-tempo');
    const updateLock = () => {
      const { baseDrum, bass, chord } = collect();
      const locked = Boolean(baseDrum || [...bass, ...chord].some(name => name && name !== MIDI_STEM));
      tempoInput.disabled = locked;
      container.querySelector('#se-tempo-lock').hidden = !locked;
    };
    tempoInput.addEventListener('input', () => {
      const bpm = Number(tempoInput.value);
      container.querySelector('#se-tempo-value').textContent = bpm;
      container.querySelector('#se-base-drum').innerHTML = baseDrumOptions(bpm, '');
      for (const [type, prefix] of [['RealBass', 'bass'], ['RealChord', 'chord']]) {
        VARIATIONS.forEach((_, i) => {
          const select = container.querySelector(`#se-${prefix}-${i}`);
          select.innerHTML = folderOptions(type, bpm, select.value, i > 0);
        });
      }
    });
    container.querySelectorAll('.se-midi-ch').forEach(cb => cb.addEventListener('change', () => {
      onChannelMuteChange?.(collect().mutedChannels);
    }));
    container.querySelector('#se-base-drum').addEventListener('change', e => {
      container.querySelector('#se-drum-parts').innerHTML = DRUM_PARTS.map(p => selectRow(p, `se-drum-${p}`, drumOptions(p, Number(tempoInput.value), e.target.value))).join('');
      updateLock();
    });
    for (const prefix of ['bass', 'chord']) VARIATIONS.forEach((_, i) =>
      container.querySelector(`#se-${prefix}-${i}`).addEventListener('change', updateLock));
    updateLock();
    container.querySelector('#se-preview').addEventListener('click', () => runAction(() => onPreview(session, collect()), 'Style preview failed'));
    container.querySelector('#se-stop-preview').addEventListener('click', () => onStopPreview());
    container.querySelector('#se-save').addEventListener('click', () => runAction(() => runStyleSave({ root: getRootDir(), session, selections: collect(), asNew: false, getSelectedStyle, onSave, logger }), 'Style save failed'));
    container.querySelector('#se-save-as').addEventListener('click', () => runAction(() => runStyleSave({ root: getRootDir(), session, selections: collect(), asNew: true, getSelectedStyle, onSave, logger }), 'Style save failed'));
  }

  function collect() {
    const val = id => container.querySelector(`#${id}`)?.value || '';
    const baseDrum = val('se-base-drum'), drums = {};
    if (baseDrum) for (const part of DRUM_PARTS) if (val(`se-drum-${part}`)) drums[part] = val(`se-drum-${part}`);
    const resolve = list => list.map(n => (n === SAME_AS_A ? list[0] : n));
    const mutedChannels = [...container.querySelectorAll('.se-midi-ch')].filter(cb => !cb.checked).map(cb => Number(cb.dataset.ch));
    return { tempo: Number(val('se-tempo')), baseDrum, drums, bass: resolve(VARIATIONS.map((_, i) => val(`se-bass-${i}`))), chord: resolve(VARIATIONS.map((_, i) => val(`se-chord-${i}`))), mutedChannels };
  }

  async function runAction(fn, errLabel) {
    if (!session) return;
    const buttons = container.querySelectorAll('#se-preview, #se-save, #se-save-as');
    buttons.forEach(b => { b.disabled = true; });
    try {
      if (getSelectedStyle()?.handle !== session.handle) throw new Error('The active style changed. Reopen the editor.');
      await fn();
    } catch (err) { logger(`${errLabel}: ${err.message}`); window.alert(`${errLabel}: ${err.message}`); }
    finally { buttons.forEach(b => { b.disabled = false; }); }
  }

  return { refresh: render };
}
