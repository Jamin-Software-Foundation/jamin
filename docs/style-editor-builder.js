// style-editor-builder.js
import { readAsset, readAssetForTransfer } from './imported-assets.js';
import {
  DRUM_PARTS, attachKshpTemplate, hasKshpAudioBlock,
  parseFolderTempo, readKstTempo, resolveDrumRef, setStyleAudioFolders
} from './kshp-loader.js';

const audioFile = /\.(wav|ogg|flac)$/i;
export const VARIATIONS = Array.of('ARRA', 'ARRB', 'ARRC', 'ARRD');
export const SAME_AS_A = '__A';
export const MIDI_STEM = '__MIDI';

export function modelingFolders(root, type) {
  return root?.list?.['USER_MODELING']?.list?.[type]?.children?.filter(c => c.type === 'directory') || [];
}

export async function findTemplateKstBuffer(root) {
  async function walk(node) {
    for (const child of node?.children || []) {
      if (child.type === 'file' && /\.kst$/i.test(child.name)) {
        try {
          const buf = await readAsset(child);
          if (hasKshpAudioBlock(buf)) return buf;
        } catch {}
      } else if (child.type === 'directory') {
        const found = await walk(child);
        if (found) return found;
      }
    }
    return null;
  }
  return walk(root?.list?.['USER_STYLE']);
}

export function eligibleDrumFolders(root, tempo, currentFolder, part) {
  return modelingFolders(root, 'LiveDrum')
    .filter(folder => folder.name !== currentFolder && parseFolderTempo(folder.name) === tempo &&
      resolveDrumRef(root, `${folder.name}/${part}`))
    .map(folder => folder.name).sort((a, b) => a.localeCompare(b));
}

export function selectedDrumFiles(root, baseFolder, tempo, selections) {
  if (!baseFolder) return [];
  const folder = modelingFolders(root, 'LiveDrum').find(entry => entry.name === baseFolder);
  if (!folder) throw new Error(`Missing LiveDrum folder: ${baseFolder}`);
  const replacements = new Map();
  for (const [part, sourceFolder] of Object.entries(selections)) {
    if (!DRUM_PARTS.includes(part) || !eligibleDrumFolders(root, tempo, baseFolder, part).includes(sourceFolder)) {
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

export async function buildDrumAssets(root, baseFolder, tempo, selections) {
  if (!baseFolder) return { folder: '', assets: [] };
  const files = selectedDrumFiles(root, baseFolder, tempo, selections);
  if (!Object.keys(selections).length) return { folder: baseFolder, assets: [] };
  const stem = /_\d+$/.test(baseFolder) ? baseFolder.replace(/_\d+$/, '') : baseFolder;
  const existing = new Set((root?.list?.USER_MODELING?.list?.LiveDrum?.children || []).map(e => e.name.toLowerCase()));
  let name;
  do { name = `${stem}-edit-${crypto.randomUUID().replaceAll('-', '').slice(0, 8)}_${tempo}`; }
  while (existing.has(name.toLowerCase()));
  const assets = await Promise.all(files.map(async file => ({
    path: `USER_MODELING/LiveDrum/${name}/${file.name}`,
    ...await readAssetForTransfer(file)
  })));
  return { folder: name, assets };
}

export function writeJaminMidiMutes(buffer, mutedChannels = []) {
  const view = new DataView(buffer);
  if (buffer.byteLength < 22 || view.getUint32(0) !== 0x4d546864 || view.getUint32(14) !== 0x4d54726b) {
    return new Uint8Array(buffer.slice(0));
  }
  const src = new Uint8Array(buffer);
  const trackLen = view.getUint32(18);
  const trackStart = 22;
  const trackEnd = trackStart + trackLen;
  let bodyStart = trackStart;

  // Strip any existing delta=0 0xFF 0x01 "JaminMute:..." meta event at start of MTrk
  if (src[bodyStart] === 0x00 && src[bodyStart + 1] === 0xff && src[bodyStart + 2] === 0x01) {
    const len = src[bodyStart + 3];
    const tag = new TextDecoder('ascii').decode(src.subarray(bodyStart + 4, bodyStart + 4 + len));
    if (tag.startsWith('JaminMute:')) bodyStart += 4 + len;
  }

  const list = [...new Set(mutedChannels)].filter(c => c >= 0 && c < 16).sort((a, b) => a - b).map(c => c + 1);
  const tagBytes = list.length ? new TextEncoder().encode(`JaminMute:${list.join(',')}`) : new Uint8Array(0);
  const metaEvent = tagBytes.length ? new Uint8Array([0x00, 0xff, 0x01, tagBytes.length, ...tagBytes]) : new Uint8Array(0);

  const newTrackLen = metaEvent.length + (trackEnd - bodyStart);
  const out = new Uint8Array(trackStart + newTrackLen + (src.length - trackEnd));
  out.set(src.subarray(0, trackStart), 0);
  new DataView(out.buffer).setUint32(18, newTrackLen);
  out.set(metaEvent, trackStart);
  out.set(src.subarray(bodyStart, trackEnd), trackStart + metaEvent.length);
  out.set(src.subarray(trackEnd), trackStart + newTrackLen);
  return out;
}

export function writeStyleTempo(buffer, tempo) {
  if (!Number.isInteger(tempo) || tempo < 4 || tempo > 60000000) throw new Error('Invalid style tempo.');
  const view = new DataView(buffer);
  if (buffer.byteLength < 22 || view.getUint32(0) !== 0x4d546864 || view.getUint32(14) !== 0x4d54726b) {
    throw new Error('Cannot write tempo: unsupported MIDI header.');
  }
  const trackEnd = 22 + view.getUint32(18);
  if (trackEnd > buffer.byteLength) throw new Error('Cannot write tempo: truncated MIDI track.');
  const src = new Uint8Array(buffer);
  let pos = 22;
  if (src[pos] === 0 && src[pos + 1] === 0xff && src[pos + 2] === 0x01 &&
      new TextDecoder('ascii').decode(src.subarray(pos + 4, pos + 4 + src[pos + 3])).startsWith('JaminMute:')) {
    pos += 4 + src[pos + 3];
  }
  const oldLength = pos + 7 <= trackEnd && src[pos] === 0 && src[pos + 1] === 0xff &&
    src[pos + 2] === 0x51 && src[pos + 3] === 3 ? 7 : 0;
  const micro = Math.round(60000000 / tempo);
  const event = [0, 0xff, 0x51, 3, (micro >> 16) & 255, (micro >> 8) & 255, micro & 255];
  const out = new Uint8Array(src.length + 7 - oldLength);
  out.set(src.subarray(0, pos));
  out.set(event, pos);
  out.set(src.subarray(pos + oldLength), pos + 7);
  new DataView(out.buffer).setUint32(18, view.getUint32(18) + 7 - oldLength);
  return out.buffer;
}

export function validateStyleTempo(selections, tempo) {
  for (const name of [selections.baseDrum, ...selections.bass, ...selections.chord]) {
    if (name && name !== MIDI_STEM && parseFolderTempo(name) !== tempo) {
      throw new Error(`Audio folder "${name}" does not match the style tempo (${tempo} BPM).`);
    }
  }
}

export async function ensureEditableKstBuffer(root, buffer, mutedChannels = [], needsAudio = true) {
  const withMutes = writeJaminMidiMutes(buffer, mutedChannels).buffer;
  if (hasKshpAudioBlock(withMutes) || !needsAudio) return withMutes;
  const tpl = await findTemplateKstBuffer(root);
  if (!tpl) throw new Error('Need at least one audio KST style in USER_STYLE to create a hybrid KSHP header.');
  return attachKshpTemplate(withMutes, tpl).buffer;
}

export async function prepareStyleBuffer(root, session, selections) {
  const { baseDrum, bass, chord, mutedChannels } = selections;
  const tempo = selections.tempo ?? session.tempo;
  validateStyleTempo(selections, tempo);
  const needsAudio = Boolean(baseDrum || [...bass, ...chord].some(name => name && name !== MIDI_STEM));
  let buffer = await ensureEditableKstBuffer(root, session.buffer, mutedChannels, needsAudio);
  if (tempo !== session.tempo || (!needsAudio && tempo !== readKstTempo(buffer))) buffer = writeStyleTempo(buffer, tempo);
  return buffer;
}

export function writeStyleFolders(buffer, folders) {
  return hasKshpAudioBlock(buffer) ? setStyleAudioFolders(buffer, folders) : new Uint8Array(buffer);
}

export async function buildPreviewStyle(root, session, selections) {
  const { baseDrum, drums, bass, chord } = selections;
  const tempo = selections.tempo ?? session.tempo;
  const modeling = root?.list?.USER_MODELING;
  const liveDrum = modeling?.list?.LiveDrum;
  const workingBuf = await prepareStyleBuffer(root, session, selections);

  for (const [type, names] of [['RealBass', bass], ['RealChord', chord]]) {
    for (const name of names) {
      if (name && name !== MIDI_STEM && modeling?.list?.[type]?.list?.[name]?.type !== 'directory') {
        throw new Error(`Missing ${type} folder: ${name}`);
      }
    }
  }

  let previewModeling = modeling;
  if (baseDrum) {
    const folder = liveDrum?.list?.[baseDrum];
    if (!folder) throw new Error(`Missing LiveDrum folder: ${baseDrum}`);
    const children = selectedDrumFiles(root, baseDrum, tempo, drums);
    const previewFolder = { ...folder, children };
    const previewDrums = { ...liveDrum, list: { ...liveDrum.list, [folder.name]: previewFolder } };
    previewModeling = { ...modeling, list: { ...modeling.list, LiveDrum: previewDrums } };
  }

  return {
    buffer: writeStyleFolders(workingBuf, { drum: baseDrum || '', bass, chord }).buffer,
    root: { ...root, list: { ...root.list, USER_MODELING: previewModeling } }
  };
}
