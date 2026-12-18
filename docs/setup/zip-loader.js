const MIME_TYPES = {
  sf2: 'application/octet-stream',
  sf3: 'application/octet-stream',
  wav: 'audio/wav',
  mp3: 'audio/mpeg',
  ogg: 'audio/ogg',
  flac: 'audio/flac',
  m4a: 'audio/mp4',
  mid: 'audio/midi',
  midi: 'audio/midi',
  json: 'application/json',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  svg: 'image/svg+xml'
};

export function getMimeType(path) {
  const ext = path.split('.').pop()?.toLowerCase() || '';
  return MIME_TYPES[ext] || 'application/octet-stream';
}

async function getFflate() {
  if (window.fflate?.unzip) return window.fflate;
  const mod = await import('../spessasynth/fflate.js');
  return mod.default || mod;
}

export async function extractZip(zipBytes) {
  const fflate = await getFflate();
  const unzipped = await new Promise((resolve, reject) => {
    fflate.unzip(zipBytes, (err, data) => (err ? reject(err) : resolve(data)));
  });

  let manifestBytes = null;
  const assets = new Map();

  for (const [rawPath, bytes] of Object.entries(unzipped)) {
    if (rawPath.endsWith('/') || rawPath.startsWith('__MACOSX/')) continue;
    const clean = rawPath.replace(/^\.?\//, '');

    if (clean === 'manifest.json') {
      manifestBytes = bytes;
      continue;
    }

    const withPrefix = clean.startsWith('assets/') ? clean : `assets/${clean}`;
    const relUrl = './' + withPrefix.split('/').map(encodeURIComponent).join('/');
    assets.set(relUrl, { bytes, rawPath: withPrefix });
  }

  if (!manifestBytes) {
    throw new Error('manifest.json was not found at the root of the ZIP archive.');
  }

  const manifest = JSON.parse(new TextDecoder().decode(manifestBytes));
  return { manifest, manifestBytes, assets };
}
