// style-editor.js
import { readAsset, readAssetForTransfer, saveImportedAssetsBatch } from './imported-assets.js';
import { DRUM_PARTS, getStyleAudioFolders, parseFolderTempo, readKstTempo, resolveDrumRef, setStyleAudioFolders } from './kshp-loader.js';

const audioFile = /\.(wav|ogg|flac)$/i;
const VARIATIONS = ['ARRA', 'ARRB', 'ARRC', 'ARRD'];
const SAME_AS_A = '__A';

function esc(text) {
  return String(text).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

function modelingFolders(root, type) {
  return root?.list?.['USER_MODELING']?.list?.[type]?.children?.filter(c => c.type === 'directory') || [];
}

export function eligibleDrumFolders(root, tempo, currentFolder, part) {
  return modelingFolders(root, 'LiveDrum')
    .filter(folder => folder.name !== currentFolder && parseFolderTempo(folder.name) === tempo &&
      resolveDrumRef(root, `${folder.name}/${part}`))
    .map(folder => folder.name).sort((a, b) => a.localeCompare(b));
}

function selectedDrumFiles(root, currentFolder, tempo, selections) {
  const folder = modelingFolders(root, 'LiveDrum').find(entry => entry.name === currentFolder);
  if (!folder) throw new Error(`Missing LiveDrum folder: ${currentFolder}`);
  const replacements = new Map();
  for (const [part, sourceFolder] of Object.entries(selections)) {
    if (!DRUM_PARTS.includes(part) || !eligibleDrumFolders(root, tempo, currentFolder, part).includes(sourceFolder)) {
      throw new Error(`Invalid drum selection: ${part} from ${sourceFolder}`);
    }
    replacements.set(part, resolveDrumRef(root, `${sourceFolder}/${part}`));
  }
  const files = new Map();
  for (const file of folder.children || []) {
    if (file.type !== 'file' || !audioFile.test(file.name)) continue;
    const stem = file.name.replace(audioFile, '').toUpperCase();
    if (!files.has(stem)) files.set(stem, file);
  }
  for (const [part, file] of replacements) files.set(part, file);
  return [...files.values()];
}

export async function buildDrumAssets(root, currentFolder, tempo, selections) {
  const files = selectedDrumFiles(root, currentFolder, tempo, selections);
  if (!Object.keys(selections).length) return { folder: currentFolder, assets: [] };
  const stem = /_\d+$/.test(currentFolder) ? currentFolder.replace(/_\d+$/, '') : currentFolder;
  const existing = new Set((root?.list?.USER_MODELING?.list?.LiveDrum?.children || [])
    .map(entry => entry.name.toLowerCase()));
  let name;
  do {
    name = `${stem}-edit-${crypto.randomUUID().replaceAll('-', '').slice(0, 8)}_${tempo}`;
  } while (existing.has(name.toLowerCase()));
  const assets = await Promise.all(files.map(async file => ({
    path: `USER_MODELING/LiveDrum/${name}/${file.name}`,
    ...await readAssetForTransfer(file)
  })));
  return { folder: name, assets };
}

export function buildPreviewStyle(root, session, { drums, bass, chord }) {
  const modeling = root?.list?.USER_MODELING;
  const liveDrum = modeling?.list?.LiveDrum;
  const folder = liveDrum?.list?.[session.folders.drum];
  if (!folder) throw new Error(`Missing LiveDrum folder: ${session.folders.drum}`);
  for (const [type, names] of [['RealBass', bass], ['RealChord', chord]]) {
    for (const name of names) {
      if (modeling.list?.[type]?.list?.[name]?.type !== 'directory') throw new Error(`Missing ${type} folder: ${name}`);
    }
  }
  const children = selectedDrumFiles(root, session.folders.drum, session.tempo, drums);
  const previewFolder = { ...folder, children };
  const previewDrums = { ...liveDrum, list: { ...liveDrum.list, [folder.name]: previewFolder } };
  const previewModeling = { ...modeling, list: { ...modeling.list, LiveDrum: previewDrums } };
  return {
    buffer: setStyleAudioFolders(session.buffer, { bass, chord }).buffer,
    root: { ...root, list: { ...root.list, USER_MODELING: previewModeling } }
  };
}

export function createStylePreview({ getRootDir, getSelectedStyle, getSavedStyle, isBandActive, getAudio, load, player, logger }) {
  let token = 0;
  let active = false;

  function stop() {
    token++;
    if (!active) return;
    player.stopImmediate();
    active = false;
    const saved = getSavedStyle();
    if (saved) player.setStyleData(saved.tempo, saved.loopAudioBuffers);
    logger('Style preview stopped; saved style restored.');
  }

  async function start(session, selections) {
    if (isBandActive()) throw new Error('Style preview is unavailable during a band session.');
    if (!getSavedStyle()) throw new Error('Wait for the active style to finish loading.');
    const current = ++token;
    const { buffer, root } = buildPreviewStyle(getRootDir(), session, selections);
    const audio = getAudio();
    await audio.resume();
    if (current !== token) return;
    const loaded = await load(buffer, root, audio);
    if (current !== token || getSelectedStyle()?.handle !== session.handle || isBandActive()) return;
    if (player.getState().isPlaying) player.stopImmediate();
    player.setStyleData(loaded.tempo, loaded.loopAudioBuffers);
    active = true;
    try {
      player.toggleStartEnd();
    } catch (error) {
      stop();
      throw error;
    }
    logger('Previewing unsaved style. Press Stop Preview to restore the saved style.');
  }

  return { start, stop, isActive: () => active };
}

export function createStyleEditor({ getRootDir, getSelectedStyle, onSave, onPreview, onStopPreview, logger = () => {} } = {}) {
  const container = document.getElementById('style-editor-browser');
  const toggleBtn = document.getElementById('btn-style-edit');
  if (!container || !toggleBtn) {
    logger('Style editor UI elements (#btn-style-edit / #style-editor-browser) missing in console-layout.js.');
    return { refresh: async () => {} };
  }
  toggleBtn.addEventListener('click', () => window.showBrowser('styleEdit'));

  let session = null;
  let renderToken = 0;

  function message(text) {
    container.innerHTML = `<p style="opacity:0.8;">${esc(text)}</p>`;
  }

  function folderOptions(type, tempo, current, allowSame) {
    const names = modelingFolders(getRootDir(), type).map(f => f.name)
      .filter(name => parseFolderTempo(name) === tempo).sort((a, b) => a.localeCompare(b));
    if (current && current !== SAME_AS_A && !names.includes(current)) names.unshift(current);
    const options = allowSame ? [`<option value="${SAME_AS_A}">(same as ARRA)</option>`] : [];
    for (const name of names) options.push(`<option value="${esc(name)}"${name === current ? ' selected' : ''}>${esc(name)}</option>`);
    if (allowSame && current === SAME_AS_A) options[0] = `<option value="${SAME_AS_A}" selected>(same as ARRA)</option>`;
    return options.join('');
  }

  function drumOptions(part, tempo, defaultFolder) {
    const list = eligibleDrumFolders(getRootDir(), tempo, defaultFolder, part);
    return `<option value="">Default (${esc(defaultFolder)})</option>` +
      list.map(name => `<option value="${esc(name)}">${esc(name)}</option>`).join('');
  }

  function selectRow(label, id, options) {
    return `<label style="display:flex; gap:6px; align-items:center;"><span style="min-width:52px;">${esc(label)}</span>
      <select id="${id}" style="flex:1; min-width:0;">${options}</select></label>`;
  }

  async function render() {
    const token = ++renderToken;
    const info = getSelectedStyle();
    if (!info?.handle) { session = null; message('Select a style to edit.'); return; }
    let buffer, folders;
    try {
      buffer = await readAsset(info.handle);
      folders = getStyleAudioFolders(buffer);
    } catch (err) {
      message(`Cannot edit this style: ${err.message}`);
      return;
    }
    if (token !== renderToken) return;

    const tempo = parseFolderTempo(folders.drum) ?? readKstTempo(buffer);
    session = { buffer, tempo, folders, handle: info.handle };
    const bassCurrent = folders.bass.map((n, i) => (i && (!n || n === folders.bass[0]) ? SAME_AS_A : n));
    const chordCurrent = folders.chord.map((n, i) => (i && (!n || n === folders.chord[0]) ? SAME_AS_A : n));

    container.innerHTML = `
      <div style="display:flex; flex-direction:column; gap:8px; height:100%; min-height:0; overflow:auto;">
        <div><strong>${esc(info.name.replace(/\.kst$/i, ''))}</strong> <span style="opacity:0.75;">${tempo} BPM — only tempo-compatible loops are listed</span></div>
        <fieldset><legend>LiveDrum parts (${esc(folders.drum)})</legend>
          <div style="display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:4px;">
            ${DRUM_PARTS.map(part => selectRow(part, `se-drum-${part}`, drumOptions(part, tempo, folders.drum))).join('')}
          </div>
        </fieldset>
        <fieldset><legend>RealBass variations</legend>
          ${VARIATIONS.map((v, i) => selectRow(v, `se-bass-${i}`, folderOptions('RealBass', tempo, bassCurrent[i], i > 0))).join('')}
        </fieldset>
        <fieldset><legend>RealChord variations</legend>
          ${VARIATIONS.map((v, i) => selectRow(v, `se-chord-${i}`, folderOptions('RealChord', tempo, chordCurrent[i], i > 0))).join('')}
        </fieldset>
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          <button id="se-preview" type="button">Preview</button>
          <button id="se-stop-preview" type="button">Stop Preview</button>
          <button id="se-save" type="button">Save</button>
          <button id="se-save-as" type="button">Save As…</button>
        </div>
        <p style="font-size:0.8rem; opacity:0.8;">Preview plays the current selections without saving. Use arranger controls to try variations; press Preview again after editing.</p>
      </div>`;
    container.querySelector('#se-preview').addEventListener('click', preview);
    container.querySelector('#se-stop-preview').addEventListener('click', () => onStopPreview());
    container.querySelector('#se-save').addEventListener('click', () => save(false));
    container.querySelector('#se-save-as').addEventListener('click', () => save(true));
  }

  function collect() {
    const value = id => container.querySelector(`#${id}`).value;
    const drums = {};
    for (const part of DRUM_PARTS) if (value(`se-drum-${part}`)) drums[part] = value(`se-drum-${part}`);
    const names = type => VARIATIONS.map((_, i) => value(`se-${type}-${i}`));
    const resolve = list => list.map(n => (n === SAME_AS_A ? list[0] : n));
    const bass = resolve(names('bass')), chord = resolve(names('chord'));
    if (!bass[0] || !chord[0]) throw new Error('ARRA is required for RealBass and RealChord; no compatible folders available.');
    return { drums, bass, chord };
  }

  async function preview() {
    if (!session) return;
    const buttons = container.querySelectorAll('#se-preview, #se-save, #se-save-as');
    buttons.forEach(button => { button.disabled = true; });
    try {
      if (getSelectedStyle()?.handle !== session.handle) throw new Error('The active style changed. Reopen the editor.');
      await onPreview(session, collect());
    } catch (err) {
      logger(`Style preview failed: ${err.message}`);
      window.alert(`Style preview failed: ${err.message}`);
    } finally {
      buttons.forEach(button => { button.disabled = false; });
    }
  }

  async function save(asNew) {
    if (!session) return;
    const root = getRootDir();
    const { handle } = session;
    const isImported = Boolean(handle.imported);
    const fullPath = handle.path.replace(/^assets\//, '');
    const dir = fullPath.slice(0, fullPath.lastIndexOf('/') + 1);
    let fileName = fullPath.slice(fullPath.lastIndexOf('/') + 1);

    if (asNew) {
      const entered = window.prompt('Save style as (new name):', fileName.replace(/\.kst$/i, ''));
      if (entered === null) return;
      const clean = entered.trim().replace(/\.kst$/i, '');
      if (!clean || /[\\/:*?"<>|]/.test(clean) || clean === '.' || clean === '..') {
        logger('Invalid style name.');
        window.alert('Invalid style name. Avoid slashes and special characters.');
        return;
      }
      fileName = `${clean}.KST`;
    }

    const targetPath = dir + fileName;
    const exists = (dir.slice(0, -1).split('/').reduce((n, p) => n?.list?.[p], root)?.children || [])
      .some(c => c.type === 'file' && c.name.toLowerCase() === fileName.toLowerCase());
    if ((!asNew || exists) &&
        !window.confirm(`${exists ? 'Overwrite' : 'Save'} "${targetPath}"${isImported || asNew ? '' : ' (built-in style; the saved copy will take precedence)'}?`)) return;

    const buttons = container.querySelectorAll('#se-preview, #se-save, #se-save-as');
    buttons.forEach(button => { button.disabled = true; });
    try {
      if (getSelectedStyle()?.handle !== handle) throw new Error('The active style changed. Reopen the editor.');
      const { drums, bass, chord } = collect();
      const drum = await buildDrumAssets(root, session.folders.drum, session.tempo, drums);
      if (getSelectedStyle()?.handle !== handle) throw new Error('The active style changed. Reopen the editor.');
      const bytes = setStyleAudioFolders(session.buffer, { drum: drum.assets.length ? drum.folder : undefined, bass, chord });
      await saveImportedAssetsBatch([...drum.assets, { path: targetPath, data: bytes }]);
      await onSave({ path: targetPath, bytes });
      logger(`Style saved as ${targetPath}`);
    } catch (err) {
      logger(`Style save failed: ${err.message}`);
      window.alert(`Style save failed: ${err.message}`);
    } finally {
      buttons.forEach(button => { button.disabled = false; });
    }
  }

  return { refresh: render };
}
