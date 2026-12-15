// kshp-loader.js
import { readAsset, readAudioAsset } from './imported-assets.js';
import { settings } from './settings.js';

const noteNames = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

function getStringFromBuffer(buffer, offset, length = null) {
  const view = new Uint8Array(buffer);
  if (length !== null) return new TextDecoder('utf-8').decode(view.subarray(offset, offset + length));
  let end = offset;
  while (end < view.length && view[end] !== 0) end++;
  return new TextDecoder('utf-8').decode(view.subarray(offset, end));
}

function findStringOffset(buffer, searchString) {
  const view = new Uint8Array(buffer);
  const bytes = new TextEncoder().encode(searchString);
  for (let i = 0; i <= view.length - bytes.length; i++) {
    let match = true;
    for (let j = 0; j < bytes.length; j++) {
      if (view[i + j] !== bytes[j]) { match = false; break; }
    }
    if (match) return i;
  }
  return -1;
}

export async function scanStyleFolderDeep(json, styleGroups, currentPath = '') {
  const entries = [];
  for await (const entry of json.children) entries.push(entry);
  entries.sort((a, b) => a.name.localeCompare(b.name));

  for (const entry of entries) {
    if (entry.type === 'directory') {
      await scanStyleFolderDeep(entry, styleGroups, currentPath ? `${currentPath}/${entry.name}` : entry.name);
    } else if (entry.type === 'file' && entry.name.toLowerCase().endsWith('.kst')) {
      const genre = currentPath || 'Root';
      if (!styleGroups.has(genre)) styleGroups.set(genre, []);
      styleGroups.get(genre).push(entry);
    }
  }
}

export function getStyleAudioFolders(buffer) {
  const origin = findStringOffset(buffer, '/media/USBACK/USER_MODELING/LiveDrum/');
  if (origin < 0) {
    return { drum: null, bass: [null, null, null, null], chord: [null, null, null, null], isMidiOnly: true };
  }
  return {
    drum: getStringFromBuffer(buffer, origin + 37) || null,
    bass: Array.of(0, 1, 2, 3).map(f => getStringFromBuffer(buffer, origin + 2542 + (f * 80)) || null),
    chord: Array.of(0, 1, 2, 3).map(f => getStringFromBuffer(buffer, origin + 3022 + (f * 80)) || null),
    isMidiOnly: false
  };
}

const audioFile = /\.(wav|ogg|flac)$/i;
const STYLE_SLOT_SIZE = 80;
const DRUM_FOLDER_SIZE = 0x4eab - 0x4d2c;

export const DRUM_PARTS = [
  'INT1', 'INT2', 'INT3',
  'END1', 'END2', 'END3',
  'ARRA', 'FILA', 'BRKA',
  'ARRB', 'FILB', 'BRKB',
  'ARRC', 'FILC', 'BRKC',
  'ARRD', 'FILD', 'BRKD'
];

export function parseFolderTempo(name) {
  const tempo = parseInt(String(name).split('_').at(-1), 10);
  return Number.isFinite(tempo) && tempo > 0 ? tempo : null;
}

export function readKstTempo(buffer) {
  const view = new DataView(buffer);
  for (let i = 0; i < buffer.byteLength - 6; i++) {
    if (view.getUint8(i) === 0xFF && view.getUint8(i + 1) === 0x51 && view.getUint8(i + 2) === 0x03) {
      const micro = (view.getUint8(i + 3) << 16) | (view.getUint8(i + 4) << 8) | view.getUint8(i + 5);
      if (micro > 0) return Math.round(60000000 / micro);
      break;
    }
  }
  return settings.tempo;
}

export function hasKshpAudioBlock(buffer) {
  return findStringOffset(buffer, '/media/USBACK/USER_MODELING/LiveDrum/') >= 0;
}

export function attachKshpTemplate(midiBuffer, audioKstTemplateBuffer) {
  if (hasKshpAudioBlock(midiBuffer)) return new Uint8Array(midiBuffer.slice(0));
  const kshpOffset = findStringOffset(audioKstTemplateBuffer, 'KSHP');
  const originOffset = findStringOffset(audioKstTemplateBuffer, '/media/USBACK/USER_MODELING/LiveDrum/');
  const footerStart = kshpOffset >= 0 ? kshpOffset : Math.max(0, originOffset - 0x4d2c);
  if (footerStart < 0 || originOffset < 0) {
    throw new Error('No reference audio KST template available to create Hybrid KST header.');
  }
  const midiBytes = new Uint8Array(midiBuffer);
  const footerBytes = new Uint8Array(audioKstTemplateBuffer, footerStart);
  const combined = new Uint8Array(midiBytes.length + footerBytes.length);
  combined.set(midiBytes, 0);
  combined.set(footerBytes, midiBytes.length);
  return combined;
}

export function setStyleAudioFolders(buffer, { drum, bass, chord }) {
  const origin = findStringOffset(buffer, '/media/USBACK/USER_MODELING/LiveDrum/');
  if (origin < 0) throw new Error('LiveDrum path not found in KST; format not supported.');
  const out = new Uint8Array(buffer.slice(0));
  const encoder = new TextEncoder();
  if (drum !== undefined) {
    const base = origin + 37;
    const bytes = encoder.encode(drum || '');
    if (bytes.length >= DRUM_FOLDER_SIZE || base + DRUM_FOLDER_SIZE > out.length) {
      throw new Error(`Invalid LiveDrum folder name: ${drum}`);
    }
    out.fill(0, base, base + DRUM_FOLDER_SIZE);
    out.set(bytes, base);
  }
  for (const [names, base] of [[bass, origin + 2542], [chord, origin + 3022]]) {
    if (!names) continue;
    for (let i = 0; i < 4; i++) {
      const val = names[i] === '__MIDI' ? '' : (names[i] || (names[0] === '__MIDI' ? '' : names[0]) || '');
      const bytes = encoder.encode(val);
      if (bytes.length >= STYLE_SLOT_SIZE) throw new Error(`Folder name too long: ${val}`);
      out.fill(0, base + i * STYLE_SLOT_SIZE, base + (i + 1) * STYLE_SLOT_SIZE);
      out.set(bytes, base + i * STYLE_SLOT_SIZE);
    }
  }
  return out;
}


export function resolveDrumRef(root, ref) {
  const [folder, stem] = String(ref).split('/');
  const dir = root?.list?.['USER_MODELING']?.list?.['LiveDrum']?.list?.[folder];
  if (!dir || !stem) return null;
  return (dir.children || []).find(c => c.type === 'file' && audioFile.test(c.name) &&
    c.name.replace(audioFile, '').toUpperCase() === stem.toUpperCase()) || null;
}

export async function parseAndLoadKst(buffer, rootDirJson, audioCtx, logger, onProgress = () => {}, { updateDisplay = true } = {}) {
  const extractedBpm = readKstTempo(buffer);

  const { drum: drumFolder, bass: bassFolder, chord: chordFolder } = getStyleAudioFolders(buffer);
  const parts = drumFolder ? drumFolder.split('_') : [];
  const drumTempo = parseInt(parts[parts.length - 1], 10);
  const finalTempo = (Number.isFinite(drumTempo) && drumTempo > 0) ? drumTempo : extractedBpm;

  if (updateDisplay) {
    document.getElementById('out-tempo').innerText = `${finalTempo} BPM`;
    document.getElementById('style-tempo').textContent = `${finalTempo} BPM`;
    document.getElementById('out-drum').innerText = drumFolder ? `USER_MODELING/LiveDrum/${drumFolder}` : 'MIDI Drums (GM Ch 9/10)';
    for (let i = 0; i < 4; i++) {
      document.getElementById(`out-bass${i + 1}`).innerText = bassFolder[i] ? `USER_MODELING/RealBass/${bassFolder[i]}` : 'MIDI Bass (GM Ch 5)';
      document.getElementById(`out-chord${i + 1}`).innerText = chordFolder[i] ? `USER_MODELING/RealChord/${chordFolder[i]}` : 'MIDI Chords (GM Ch 6-12)';
    }
  }

  const loopAudioBuffers = { drums: {}, bass: {}, chords: {} };
  const decodedByPath = new Map();
  const instruments = ['drums', 'bass', 'chords'];
  const handles = [
    [drumFolder ? rootDirJson.list['USER_MODELING']?.list['LiveDrum']?.list[drumFolder] : null],
    bassFolder.map(f => f ? rootDirJson.list['USER_MODELING']?.list['RealBass']?.list[f] : null),
    chordFolder.map(f => f ? rootDirJson.list['USER_MODELING']?.list['RealChord']?.list[f] : null)
  ];

  const tasks = [];
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < handles[i].length; j++) {
      const folder = handles[i][j];
      if (!folder) continue;
      for await (const handle of folder.children) {
        if (handle.type === 'file' && /\.(wav|ogg|flac)$/i.test(handle.name)) {
          const base = handle.name.toUpperCase().split('.')[0];
          const key = i === 0 ? base : `${j}_${base}`;
          if (!loopAudioBuffers[instruments[i]][key]) {
            loopAudioBuffers[instruments[i]][key] = true;
            tasks.push({ instrument: instruments[i], key, handle });
          }
        }
      }
    }
  }

  const uniqueHandles = [];
  const seenTaskPaths = new Set();
  for (const t of tasks) {
    if (!seenTaskPaths.has(t.handle.path)) {
      seenTaskPaths.add(t.handle.path);
      uniqueHandles.push(t.handle);
    }
  }

  let loadedCount = 0;
  const totalCount = uniqueHandles.length;
  onProgress(0, totalCount);

  const BATCH_SIZE = 4;
  for (let i = 0; i < uniqueHandles.length; i += BATCH_SIZE) {
    const batch = uniqueHandles.slice(i, i + BATCH_SIZE);
    await Promise.all(batch.map(async handle => {
      const decoded = await readAudioAsset(handle, audioCtx);
      decodedByPath.set(handle.path, decoded);
      loadedCount++;
      onProgress(loadedCount, totalCount);
    }));
  }

  for (const { instrument, key, handle } of tasks) {
    loopAudioBuffers[instrument][key] = decodedByPath.get(handle.path);
  }

  for (let v = 0; v < 4; v++) {
    for (const root of noteNames) {
      for (const [prefix, fallback] of [['BIN_MAJ_', 'BMAJ_'], ['BIN_MIN_', 'BMIN_'], ['BEN_MAJ_', 'BMAJ_'], ['BEN_MIN_', 'BMIN_']]) {
        if (!loopAudioBuffers.bass[`${v}_${prefix}${root}`]) loopAudioBuffers.bass[`${v}_${prefix}${root}`] = loopAudioBuffers.bass[`${v}_${fallback}${root}`];
      }
      for (const [prefix, fallback] of [['IN_MAJ_', 'MAJ_'], ['IN_MIN_', 'MIN_'], ['EN_MAJ_', 'MAJ_'], ['EN_MIN_', 'MIN_']]) {
        if (!loopAudioBuffers.chords[`${v}_${prefix}${root}`]) loopAudioBuffers.chords[`${v}_${prefix}${root}`] = loopAudioBuffers.chords[`${v}_${fallback}${root}`];
      }
    }
  }

  logger(`Style loaded (${finalTempo} BPM).`);
  return { tempo: finalTempo, loopAudioBuffers, rawBuffer: buffer };
}
