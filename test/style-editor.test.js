import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import 'fake-indexeddb/auto';
globalThis.self = globalThis;
const { DRUM_PARTS, getStyleAudioFolders, setStyleAudioFolders, parseAndLoadKst, readKstTempo } = await import('../docs/kshp-loader.js');
const { createStylePreview, createStyleEditor } = await import('../docs/style-editor.js');
const { eligibleDrumFolders, buildDrumAssets, buildPreviewStyle, writeStyleTempo } = await import('../docs/style-editor-builder.js');
const { runStyleSave } = await import('../docs/style-editor-actions.js');
const { parseKstMidiBuffer } = await import('../docs/kst-midi-parser.js');
const { saveImportedAsset, saveImportedAssetsBatch, mergeImportedAssets, readAsset, readAssetForTransfer, listAllImportedAssets } = await import('../docs/imported-assets.js');
const { styleBandAssetPaths } = await import('../docs/band-assets.js');

const kst = readFileSync(new URL('../docs/assets/USER_STYLE/Pop/AFRO BEATS DREAM.KST', import.meta.url));
const buffer = kst.buffer.slice(kst.byteOffset, kst.byteOffset + kst.byteLength);

function midiStyle() {
  const track = [0, 0xff, 0x06, 8, ...new TextEncoder().encode('ARRA_MAJ'),
    0, 0x94, 48, 100, 0x83, 0x60, 0x84, 48, 0, 0, 0xff, 0x2f, 0];
  const result = new ArrayBuffer(22 + track.length);
  const view = new DataView(result);
  view.setUint32(0, 0x4d546864); view.setUint32(4, 6);
  view.setUint16(10, 1); view.setUint16(12, 480);
  view.setUint32(14, 0x4d54726b); view.setUint32(18, track.length);
  new Uint8Array(result).set(track, 22);
  return result;
}

function editorDom() {
  const nodes = new Map();
  function element(id) {
    const node = {
      id, value: '', disabled: false, hidden: false, textContent: '', listeners: {},
      addEventListener(type, fn) { this.listeners[type] = fn; },
      dispatch(type) { this.listeners[type]?.({ target: this }); },
      set innerHTML(html) {
        this.html = html;
        if (id.startsWith('se-bass-') || id.startsWith('se-chord-') || id === 'se-base-drum') {
          const options = [...html.matchAll(/<option value="([^"]*)"([^>]*)>/g)];
          this.value = (options.find(m => m[2].includes(' selected')) || options[0])?.[1] ?? '';
        }
      },
      get innerHTML() { return this.html || ''; }
    };
    nodes.set(id, node);
    return node;
  }
  const container = {
    set innerHTML(html) {
      this.html = html;
      for (const match of html.matchAll(/<select id="([^"]+)"[^>]*>([\s\S]*?)<\/select>/g)) {
        element(match[1]).innerHTML = match[2];
      }
      for (const match of html.matchAll(/id="(se-[^"]+)"/g)) if (!nodes.has(match[1])) element(match[1]);
      nodes.get('se-tempo').value = html.match(/id="se-tempo"[^>]*value="([^"]+)"/)[1];
    },
    get innerHTML() { return this.html; },
    querySelector(selector) { return nodes.get(selector.slice(1)); },
    querySelectorAll() { return []; }
  };
  return { container, nodes };
}

test('MIDI tempo is saved and previewed without an audio template', async () => {
  const original = midiStyle();
  const session = { buffer: original, tempo: readKstTempo(original), handle: { imported: true, path: 'USER_STYLE/Test/tempo.KST' } };
  const root = { list: {} };
  const selections = { tempo: 143, baseDrum: '', drums: {}, bass: Array(4).fill('__MIDI'), chord: Array(4).fill('__MIDI'), mutedChannels: [4] };
  const preview = await buildPreviewStyle(root, session, selections);
  assert.equal(readKstTempo(preview.buffer), 143);
  assert.equal(getStyleAudioFolders(preview.buffer).isMidiOnly, true);
  assert.equal((await parseAndLoadKst(preview.buffer, root, {}, () => {}, () => {}, { updateDisplay: false })).tempo, 143);
  let saved;
  const oldWindow = globalThis.window;
  globalThis.window = { confirm: () => true };
  try {
    await runStyleSave({ root, session, selections, asNew: false, getSelectedStyle: () => ({ handle: session.handle }), onSave: result => { saved = result; }, logger: () => {} });
    const persisted = await readAsset({ ...session.handle });
    assert.equal(readKstTempo(persisted), 143);
    assert.equal(readKstTempo(saved.bytes.buffer), 143);
    assert.equal(getStyleAudioFolders(persisted).isMidiOnly, true);
    assert.deepEqual([...parseKstMidiBuffer(persisted, () => {}).mutedChannels], [4]);
    const rewritten = writeStyleTempo(persisted, 150);
    assert.equal(readKstTempo(rewritten), 150);
    assert.equal(rewritten.byteLength, persisted.byteLength);
    assert.equal(new DataView(rewritten).getUint32(18), rewritten.byteLength - 22);
  } finally { globalThis.window = oldWindow; }
});

test('tempo control follows all audio selections and filters loop options', async () => {
  for (const path of ['LiveDrum/Beat_140/INT1.wav', 'LiveDrum/Beat_141/INT1.wav',
    'RealBass/Bass_140/BMAJ_C.wav', 'RealBass/Bass_141/BMAJ_C.wav',
    'RealChord/Chord_140/MAJ_C.wav', 'RealChord/Chord_141/MAJ_C.wav']) {
    await saveImportedAsset(`USER_MODELING/${path}`, 'audio');
  }
  const handle = { imported: true, path: 'USER_STYLE/Test/tempo-ui.KST', name: 'tempo-ui.KST' };
  await saveImportedAsset(handle.path, midiStyle());
  const root = await mergeImportedAssets({ type: 'directory', children: [] });
  const { container, nodes } = editorDom();
  const oldDocument = globalThis.document;
  globalThis.document = { getElementById: id => id === 'btn-style-edit' ? { addEventListener() {} } : container };
  try {
    const editor = createStyleEditor({ getRootDir: () => root, getSelectedStyle: () => ({ handle, name: handle.name }) });
    await editor.refresh();
    const slider = nodes.get('se-tempo');
    assert.equal(slider.disabled, false);
    slider.value = '140'; slider.dispatch('input');
    for (const [id, matching, wrong] of [
      ['se-base-drum', 'Beat_140', 'Beat_141'], ['se-bass-0', 'Bass_140', 'Bass_141'],
      ['se-chord-0', 'Chord_140', 'Chord_141']
    ]) {
      const select = nodes.get(id);
      assert.match(select.innerHTML, new RegExp(matching));
      assert.doesNotMatch(select.innerHTML, new RegExp(wrong));
      select.value = matching; select.dispatch('change');
      assert.equal(slider.disabled, true, id);
      select.value = id === 'se-base-drum' ? '' : '__MIDI'; select.dispatch('change');
      assert.equal(slider.disabled, false, id);
    }
    nodes.get('se-bass-1').value = 'Bass_140'; nodes.get('se-bass-1').dispatch('change');
    assert.equal(slider.disabled, true);
    nodes.get('se-chord-0').value = 'Chord_140'; nodes.get('se-chord-0').dispatch('change');
    nodes.get('se-bass-1').value = '__MIDI'; nodes.get('se-bass-1').dispatch('change');
    assert.equal(slider.disabled, true);
    nodes.get('se-chord-0').value = '__MIDI'; nodes.get('se-chord-0').dispatch('change');
    assert.equal(slider.disabled, false);
    slider.value = '141'; slider.dispatch('input');
    assert.match(nodes.get('se-bass-0').innerHTML, /Bass_141/);
    assert.doesNotMatch(nodes.get('se-bass-0').innerHTML, /Bass_140/);
  } finally { globalThis.document = oldDocument; }
});

test('existing hybrid selections lock tempo until every audio stem is removed', async () => {
  const handle = { imported: true, path: 'USER_STYLE/Test/hybrid-ui.KST', name: 'hybrid-ui.KST' };
  await saveImportedAsset(handle.path, setStyleAudioFolders(buffer, {
    drum: 'Beat_140', bass: ['Bass_140'], chord: ['Chord_141']
  }));
  const root = await mergeImportedAssets({ type: 'directory', children: [] });
  const { container, nodes } = editorDom();
  const oldDocument = globalThis.document;
  globalThis.document = { getElementById: id => id === 'btn-style-edit' ? { addEventListener() {} } : container };
  try {
    await createStyleEditor({ getRootDir: () => root, getSelectedStyle: () => ({ handle, name: handle.name }) }).refresh();
    assert.equal(nodes.get('se-tempo').value, '140');
    assert.equal(nodes.get('se-tempo').disabled, true);
    assert.match(nodes.get('se-chord-0').innerHTML, /Chord_141.*incompatible tempo/);
    nodes.get('se-base-drum').value = ''; nodes.get('se-base-drum').dispatch('change');
    for (const prefix of ['bass', 'chord']) for (let i = 0; i < 4; i++) {
      nodes.get(`se-${prefix}-${i}`).value = '__MIDI';
      nodes.get(`se-${prefix}-${i}`).dispatch('change');
    }
    assert.equal(nodes.get('se-tempo').disabled, false);
  } finally { globalThis.document = oldDocument; }
});

test('tempo follows edits when audio is added or removed', async () => {
  await saveImportedAsset('USER_STYLE/Test/template.KST', buffer);
  await saveImportedAsset('USER_MODELING/RealBass/Bass_140/BMAJ_C.wav', 'bass');
  const root = await mergeImportedAssets({ type: 'directory', children: [] });
  const session = { buffer: midiStyle(), tempo: readKstTempo(midiStyle()) };
  const selections = { tempo: 140, baseDrum: '', drums: {}, bass: Array(4).fill('Bass_140'), chord: Array(4).fill('__MIDI'), mutedChannels: [] };
  const hybrid = await buildPreviewStyle(root, session, selections);
  assert.equal(readKstTempo(hybrid.buffer), 140);
  assert.equal(getStyleAudioFolders(hybrid.buffer).bass[0], 'Bass_140');

  const source = setStyleAudioFolders(buffer, { drum: 'Beat_140', bass: [], chord: [] }).buffer;
  const midiOnly = await buildPreviewStyle(root, { buffer: source, tempo: 140 }, {
    ...selections, bass: Array(4).fill('__MIDI')
  });
  assert.equal(readKstTempo(midiOnly.buffer), 140);
  assert.equal(getStyleAudioFolders(midiOnly.buffer).drum, null);
});

test('preview and save reject audio folders at an incompatible tempo', async () => {
  const root = { list: {} };
  const session = { buffer: midiStyle(), tempo: 140, handle: { imported: true, path: 'USER_STYLE/Test/reject.KST' } };
  const oldWindow = globalThis.window;
  globalThis.window = { confirm: () => true };
  try {
    for (const selection of [
      { baseDrum: 'Beat_141' }, { bass: ['Bass_141'] }, { chord: ['Chord_141'] }
    ]) {
      const selections = { baseDrum: '', drums: {}, bass: [], chord: [], mutedChannels: [], ...selection };
      await assert.rejects(buildPreviewStyle(root, session, selections), /does not match the style tempo/);
      await assert.rejects(runStyleSave({ root, session, selections, asNew: false, getSelectedStyle: () => ({ handle: session.handle }), onSave: () => {}, logger: () => {} }), /does not match the style tempo/);
    }
  } finally { globalThis.window = oldWindow; }
});

test('setStyleAudioFolders rewrites variation folders and fills missing ones from ARRA', () => {
  const out = setStyleAudioFolders(buffer, { bass: ['B-ARRA_104', 'B-ARRB_104'], chord: ['C-ARRA_104'] });
  const folders = getStyleAudioFolders(out.buffer);
  assert.deepEqual(folders.bass, ['B-ARRA_104', 'B-ARRB_104', 'B-ARRA_104', 'B-ARRA_104']);
  assert.deepEqual(folders.chord, Array(4).fill('C-ARRA_104'));
  assert.equal(folders.drum, getStyleAudioFolders(buffer).drum);
  assert.deepEqual(getStyleAudioFolders(setStyleAudioFolders(buffer, { bass: [], chord: ['C'] }).buffer).bass, Array(4).fill(null));
});

test('drum folder names fit before the assumed field boundary despite leftover bytes', () => {
  const crowded = buffer.slice(0);
  const original = new Uint8Array(crowded);
  const start = 0x4d2c, boundary = 0x4eab;
  original.set(new TextEncoder().encode('LOTH_96\0C_fx\0'), start);
  const longName = 'JE-0123456789abcdef_96';
  const result = setStyleAudioFolders(crowded, { drum: longName, bass: ['B'], chord: ['C'] });
  assert.equal(getStyleAudioFolders(result.buffer).drum, longName);
  assert.deepEqual(result.slice(boundary, boundary + 20), original.slice(boundary, boundary + 20));
  assert.equal(getStyleAudioFolders(setStyleAudioFolders(crowded, {
    drum: 'X'.repeat(boundary - start - 1), bass: ['B'], chord: ['C']
  }).buffer).drum.length, boundary - start - 1);
  assert.throws(() => setStyleAudioFolders(crowded, {
    drum: 'X'.repeat(boundary - start), bass: ['B'], chord: ['C']
  }), /Invalid LiveDrum folder name/);
});

test('drum parts are arranged in six rows of three', async () => {
  const expected = ['INT1', 'INT2', 'INT3', 'END1', 'END2', 'END3',
    'ARRA', 'FILA', 'BRKA', 'ARRB', 'FILB', 'BRKB',
    'ARRC', 'FILC', 'BRKC', 'ARRD', 'FILD', 'BRKD'];
  assert.deepEqual(DRUM_PARTS, expected);
  const container = { innerHTML: '', querySelector: () => ({ addEventListener() {} }), querySelectorAll: () => [] };
  const button = { addEventListener() {} };
  const oldDocument = globalThis.document;
  globalThis.document = { getElementById: id => id === 'btn-style-edit' ? button : container };
  try {
    const handle = { imported: true, path: 'USER_STYLE/Test/layout.KST', name: 'layout.KST' };
    await saveImportedAsset(handle.path, buffer);
    const editor = createStyleEditor({ getRootDir: () => ({ list: {} }), getSelectedStyle: () => ({ handle, name: handle.name }) });
    await editor.refresh();
    assert.match(container.innerHTML, /grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
    assert.deepEqual([...container.innerHTML.matchAll(/<select id="se-drum-([^"]+)"/g)].map(m => m[1]), expected);
  } finally {
    globalThis.document = oldDocument;
  }
});

test('same-part tempo-compatible loops are copied into an independent style folder', async () => {
  const current = 'Current_104', other = 'Other_104';
  const prefix = 'USER_MODELING/LiveDrum/';
  await saveImportedAsset(`${prefix}${current}/INT1.wav`, 'original');
  await saveImportedAsset(`${prefix}${current}/ARRA.ogg`, 'unchanged', { frames: 123, sampleRate: 48000 });
  await saveImportedAsset(`${prefix}${other}/INT1.flac`, 'replacement');
  await saveImportedAsset(`${prefix}${other}/INT2.flac`, 'other part');
  await saveImportedAsset(`${prefix}Wrong_105/INT1.flac`, 'wrong tempo');
  await saveImportedAsset(`${prefix}Missing_104/INT2.flac`, 'wrong part');
  const root = await mergeImportedAssets({ type: 'directory', children: [] });
  assert.deepEqual(eligibleDrumFolders(root, 104, current, 'INT1'), [other]);
  assert.deepEqual(eligibleDrumFolders(root, 104, current, 'INT2'), ['Missing_104', other]);
  await assert.rejects(buildDrumAssets(root, current, 104, { INT1: current }), /Invalid drum selection/);
  await assert.rejects(buildDrumAssets(root, current, 104, { INT1: 'Wrong_105' }), /Invalid drum selection/);
  await assert.rejects(buildDrumAssets(root, current, 104, { INT1: 'Missing_104' }), /Invalid drum selection/);
  const result = await buildDrumAssets(root, current, 104, { INT1: other });
  assert.match(result.folder, /^Current-edit-[0-9a-f]{8}_104$/);
  const bytes = setStyleAudioFolders(buffer, { drum: result.folder, bass: ['B'], chord: ['C'] });
  assert.equal(getStyleAudioFolders(bytes.buffer).drum, result.folder);
  const stylePath = 'USER_STYLE/Test/generated.KST';
  await saveImportedAssetsBatch([...result.assets, { path: stylePath, data: bytes }]);
  const updated = await mergeImportedAssets({ type: 'directory', children: [] });
  const generated = updated.list.USER_MODELING.list.LiveDrum.list[result.folder];
  assert.equal(new TextDecoder().decode((await readAssetForTransfer(generated.list['INT1.flac'])).data), 'replacement');
  const untouched = await readAssetForTransfer(generated.list['ARRA.ogg']);
  assert.equal(new TextDecoder().decode(untouched.data), 'unchanged');
  assert.deepEqual(untouched.audio, { frames: 123, sampleRate: 48000 });
  assert.equal(new TextDecoder().decode((await readAssetForTransfer(root.list.USER_MODELING.list.LiveDrum.list[current].list['INT1.wav'])).data), 'original');
  const paths = await styleBandAssetPaths(updated, updated.list.USER_STYLE.list.Test.list['generated.KST']);
  assert.ok(paths.includes(`${prefix}${result.folder}/INT1.flac`));
  assert.ok(paths.includes(`${prefix}${result.folder}/ARRA.ogg`));
  const oldDocument = globalThis.document;
  globalThis.document = { getElementById: () => ({}) };
  try {
    const audio = { decodeAudioData: async data => ({
      text: new TextDecoder().decode(data), sampleRate: 48000, length: 123
    }) };
    const loaded = await parseAndLoadKst(bytes.buffer, updated, audio, () => {});
    assert.equal(loaded.loopAudioBuffers.drums.INT1.text, 'replacement');
    assert.equal(loaded.loopAudioBuffers.drums.ARRA.text, 'unchanged');
  } finally {
    globalThis.document = oldDocument;
  }
});

test('edited drum names avoid existing folders and preserve the tempo suffix', async () => {
  const prefix = 'USER_MODELING/LiveDrum/';
  await saveImportedAsset(`${prefix}Source_104/INT1.wav`, 'source');
  await saveImportedAsset(`${prefix}Alternative_104/INT1.wav`, 'alternative');
  await saveImportedAsset(`${prefix}Source-edit-12345678_104/INT1.wav`, 'existing');
  const root = await mergeImportedAssets({ type: 'directory', children: [] });
  const original = crypto.randomUUID;
  const uuids = ['12345678-0000-4000-8000-000000000000', 'abcdef12-0000-4000-8000-000000000000'];
  crypto.randomUUID = () => uuids.shift();
  try {
    const result = await buildDrumAssets(root, 'Source_104', 104, { INT1: 'Alternative_104' });
    assert.equal(result.folder, 'Source-edit-abcdef12_104');
    assert.equal(result.assets[0].path, `${prefix}${result.folder}/INT1.wav`);
  } finally {
    crypto.randomUUID = original;
  }
});

test('preview loads unsaved selections without changing stored assets', async () => {
  for (const [path, data] of [
    ['USER_MODELING/LiveDrum/AFRO-BEATS_104/INT1.wav', 'original'],
    ['USER_MODELING/LiveDrum/Preview_104/INT1.wav', 'replacement'],
    ['USER_MODELING/RealBass/PreviewBass_104/BMAJ_C.wav', 'bass'],
    ['USER_MODELING/RealChord/PreviewChord_104/MAJ_C.wav', 'chord']
  ]) await saveImportedAsset(path, data);
  const root = await mergeImportedAssets({ type: 'directory', children: [] });
  const session = { buffer, tempo: 104, folders: getStyleAudioFolders(buffer), handle: {} };
  const selections = { baseDrum: 'AFRO-BEATS_104', drums: { INT1: 'Preview_104' }, bass: Array(4).fill('PreviewBass_104'), chord: Array(4).fill('PreviewChord_104'), mutedChannels: [] };
  const before = await listAllImportedAssets();
  const preview = await buildPreviewStyle(root, session, selections);
  assert.equal(getStyleAudioFolders(preview.buffer).bass[0], 'PreviewBass_104');
  assert.equal(root.list.USER_MODELING.list.LiveDrum.list['AFRO-BEATS_104'].children[0].name, 'INT1.wav');
  const audio = { decodeAudioData: async data => new TextDecoder().decode(data) };
  const loaded = await parseAndLoadKst(preview.buffer, preview.root, audio, () => {}, () => {}, { updateDisplay: false });
  assert.equal(loaded.loopAudioBuffers.drums.INT1, 'replacement');
  assert.equal(loaded.loopAudioBuffers.bass['0_BMAJ_C'], 'bass');
  assert.equal(loaded.loopAudioBuffers.chords['0_MAJ_C'], 'chord');
  assert.deepEqual(await listAllImportedAssets(), before);
});

test('preview restores the saved style and cancels pending loads', async () => {
  await saveImportedAsset('USER_MODELING/RealBass/PreviewBass_104/BMAJ_C.wav', 'bass');
  await saveImportedAsset('USER_MODELING/RealChord/PreviewChord_104/MAJ_C.wav', 'chord');
  const root = await mergeImportedAssets({ type: 'directory', children: [] });
  const session = { buffer, tempo: 104, folders: getStyleAudioFolders(buffer), handle: {} };
  const selections = { baseDrum: '', drums: {}, bass: Array(4).fill('PreviewBass_104'), chord: Array(4).fill('PreviewChord_104'), mutedChannels: [] };
  const saved = { tempo: 104, loopAudioBuffers: { saved: true } };
  const preview = { tempo: 104, loopAudioBuffers: { preview: true } };
  let playing = false, activeData = saved.loopAudioBuffers, band = false, resolveLoad;
  const player = {
    getState: () => ({ isPlaying: playing }),
    stopImmediate: () => { playing = false; },
    setStyleData: (_tempo, data) => { activeData = data; },
    toggleStartEnd: () => { playing = true; }
  };
  const controller = createStylePreview({
    getRootDir: () => root, getSelectedStyle: () => ({ handle: session.handle }),
    getSavedStyle: () => saved, isBandActive: () => band,
    getAudio: () => ({ resume: async () => {} }),
    load: () => new Promise(resolve => { resolveLoad = resolve; }), player, logger: () => {}
  });
  const pending = controller.start(session, selections);
  await new Promise(resolve => setImmediate(resolve));
  controller.stop();
  resolveLoad(preview);
  await pending;
  assert.equal(activeData, saved.loopAudioBuffers);
  assert.equal(playing, false);
  assert.equal(controller.isActive(), false);
  const next = controller.start(session, selections);
  await new Promise(resolve => setImmediate(resolve));
  resolveLoad(preview);
  await next;
  assert.equal(activeData, preview.loopAudioBuffers);
  assert.equal(playing, true);
  assert.equal(controller.isActive(), true);
  controller.stop();
  assert.equal(activeData, saved.loopAudioBuffers);
  assert.equal(playing, false);
  assert.equal(controller.isActive(), false);
  band = true;
  await assert.rejects(controller.start(session, selections), /band session/);
});
