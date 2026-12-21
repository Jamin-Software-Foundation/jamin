import { getStyleAudioFolders } from './kshp-loader.js';
import { readAsset } from './imported-assets.js';
import { parseKstMidiBuffer } from './kst-midi-parser.js';
import { findGeneralMidiEntry } from './kst-midi-synth.js';

export function findBandAsset(root, path) {
  let node = root;
  for (const name of path.replace(/^assets\//, '').split('/')) node = node?.list?.[name];
  return node;
}

export function listBandAssetFiles(root, path) {
  return collectBandAssetFiles(findBandAsset(root, path));
}

function collectBandAssetFiles(node) {
  if (!node) return [];
  const files = [];
  function walk(entry) {
    if (entry.type === 'file') files.push(entry);
    else for (const child of entry.children || []) walk(child);
  }
  walk(node);
  return files;
}

export async function styleBandAssetPaths(root, entry) {
  const buffer = await readAsset(entry);
  const folders = getStyleAudioFolders(buffer);
  const kstPath = entry.path.replace(/^assets\//, '');
  const paths = [kstPath];
  if (parseKstMidiBuffer(buffer, () => {})) {
    const soundfont = findGeneralMidiEntry(root?.list?.VOICES);
    if (soundfont) paths.push(...collectBandAssetFiles(soundfont).map(file => file.path.replace(/^assets\//, '')));
  }

  const pptxPath = kstPath.replace(/\.kst$/i, '.pptx');
  if (findBandAsset(root, pptxPath)?.type === 'file') {
    paths.push(pptxPath);
  }

  for (const [type, names] of [['LiveDrum', [folders.drum]], ['RealBass', folders.bass], ['RealChord', folders.chord]]) {
    for (const name of names.filter(Boolean)) {
      for (const file of listBandAssetFiles(root, `USER_MODELING/${type}/${name}`)) {
        if (/\.(wav|ogg|flac)$/i.test(file.name)) paths.push(file.path.replace(/^assets\//, ''));
      }
    }
  }
  return [...new Set(paths)];
}

export function voiceBandAssetPaths(root, voices) {
  return wamBandAssetPaths(root, voices.map(voice => voice.wamSlug));
}

export function wamBandAssetPaths(root, slugs) {
  const paths = new Set();
  for (const slug of slugs) {
    if (typeof slug !== 'string' || !/^[a-z0-9._-]+$/i.test(slug) || slug === '.' || slug === '..') continue;
    const pluginPath = `USER_WAM/${slug}`;
    for (const file of listBandAssetFiles(root, pluginPath)) paths.add(file.path.replace(/^assets\//, ''));
    for (const sharedPath of ['USER_WAM/sdk', 'USER_WAM/sdk-parammgr']) {
      if (findBandAsset(root, sharedPath)?.type === 'directory') {
        for (const file of listBandAssetFiles(root, sharedPath)) paths.add(file.path.replace(/^assets\//, ''));
      }
    }
  }
  return [...paths];
}


export function missingBandAssetPaths(root, paths) {
  return paths.filter(path => {
    if (findBandAsset(root, path)?.type === 'file') return false;
    if (!path.startsWith('USER_MODELING/') || !/\.(wav|ogg|flac)$/i.test(path)) return true;
    const slash = path.lastIndexOf('/');
    const directory = findBandAsset(root, path.slice(0, slash));
    const stem = path.slice(slash + 1).replace(/\.(wav|ogg|flac)$/i, '').toLowerCase();
    return !directory?.children?.some(entry => entry.type === 'file' &&
      /\.(wav|ogg|flac)$/i.test(entry.name) && entry.name.replace(/\.(wav|ogg|flac)$/i, '').toLowerCase() === stem);
  });
}

export function missingStyleAssetPaths(style) {
  if (typeof style?.path !== 'string' || typeof style.name !== 'string') return [];
  if (typeof style.assetPath === 'string' && style.assetPath.startsWith('USER_STYLE/') &&
      style.assetPath.split('/').at(-1) === style.name) return [style.assetPath];
  return [`USER_STYLE/${style.path === 'Root' ? '' : `${style.path}/`}${style.name}`];
}
