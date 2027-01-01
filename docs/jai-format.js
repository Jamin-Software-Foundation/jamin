// docs/jai-format.js
import { readAsset, saveImportedAssetsBatch } from './imported-assets.js';
import { DANZAI_STYLES } from './danzai-maps.js';
import { loadSettings } from './settings.js';

export const JAI_FORMAT = 'jamin-ai-style';
export const JAI_VERSION = 1;
export const JAIA_MAGIC = 'JAIA0001';

export function defaultJaiPreset() {
  const d = loadSettings().danzai;
  return {
    djProgression: d.djProgression, fillIntervalBars: d.fillIntervalBars,
    wild: d.wild, vary: d.vary, muteMelody: d.muteMelody, fillGaps: d.fillGaps,
    bassOctaveShift: d.bassOctaveShift, watchdog: d.watchdog,
    drumProgram: d.drumProgram, bassProgram: d.bassProgram,
    chordProgram: d.chordProgram, leadProgram: d.leadProgram,
    gapProgram: d.gapProgram, gapVelocity: d.gapVelocity,
  };
}

export function sanitizeJaiFileName(name, isAudio = false) {
  const clean = String(name || 'Custom AI Style').replace(/\.(jai|jaia)$/i, '').replace(/[\\/:*?"<>|]/g, '_').trim();
  return `${clean || 'Custom AI Style'}.${isAudio ? 'jaia' : 'jai'}`;
}

export function createBuiltInJai(styleDef) {
  return {
    format: JAI_FORMAT, version: JAI_VERSION, engine: 'fmai-wasm',
    fmaiStyleIdx: styleDef.idx, name: styleDef.name, bpm: styleDef.bpm,
    preset: defaultJaiPreset(), grids: null,
  };
}

export function packJaiaBytes(manifestObj, rawAudioConcatBuf) {
  const jsonBytes = new TextEncoder().encode(JSON.stringify(manifestObj));
  const audioBytes = new Uint8Array(rawAudioConcatBuf || 0);
  const header = new ArrayBuffer(16);
  new TextEncoder().encodeInto(JAIA_MAGIC, new Uint8Array(header, 0, 8));
  const view = new DataView(header);
  view.setUint32(8, jsonBytes.byteLength, true);
  view.setUint32(12, audioBytes.byteLength, true);

  const out = new Uint8Array(16 + jsonBytes.byteLength + audioBytes.byteLength);
  out.set(new Uint8Array(header), 0);
  out.set(jsonBytes, 16);
  out.set(audioBytes, 16 + jsonBytes.byteLength);
  return out;
}

export function unpackJaiaBuffer(arrayBuf) {
  const buf = arrayBuf instanceof ArrayBuffer ? arrayBuf : arrayBuf.buffer.slice(arrayBuf.byteOffset, arrayBuf.byteOffset + arrayBuf.byteLength);
  if (buf.byteLength < 16) return null;
  const magic = new TextDecoder().decode(new Uint8Array(buf, 0, 8));
  if (magic !== JAIA_MAGIC) return null;

  const view = new DataView(buf);
  const jsonLen = view.getUint32(8, true);
  const audioLen = view.getUint32(12, true);
  const manifest = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 16, jsonLen)));
  const audioBufferSlice = buf.slice(16 + jsonLen, 16 + jsonLen + audioLen);
  return { manifest, audioBufferSlice };
}

export async function saveJaiStyle(jaiObj, customPath = null) {
  const isAudio = jaiObj.engine === 'markov-audio';
  const payload = {
    format: JAI_FORMAT,
    version: isAudio ? 2 : JAI_VERSION,
    engine: jaiObj.engine || 'fmai-wasm',
    fmaiStyleIdx: jaiObj.fmaiStyleIdx ?? null,
    name: jaiObj.name,
    bpm: Number(jaiObj.bpm) || 120,
    trainedFrom: jaiObj.trainedFrom ?? undefined,
    createdAt: jaiObj.createdAt || new Date().toISOString(),
    preset: { ...defaultJaiPreset(), ...(jaiObj.preset || {}) },
    grids: jaiObj.grids || null,
  };

  if (isAudio) {
    payload.stepsPerLoop = jaiObj.stepsPerLoop || 16;
    payload.stemLayouts = jaiObj.stemLayouts;
    payload.slashChordRules = jaiObj.slashChordRules;
    payload.audioEntries = jaiObj.audioEntries;
    payload.sections = jaiObj.sections;
  }

  const path = customPath || `USER_MODELING/AI_STYLE/${sanitizeJaiFileName(payload.name, isAudio)}`;
  let bytes;
  if (isAudio) {
    let rawAudio = jaiObj._rawAudioBuffer;
    if (!rawAudio && jaiObj._assetHandle) {
      const existingBuf = await readAsset(jaiObj._assetHandle);
      rawAudio = unpackJaiaBuffer(existingBuf)?.audioBufferSlice || new ArrayBuffer(0);
    }
    bytes = packJaiaBytes(payload, rawAudio);
    payload._rawAudioBuffer = rawAudio;
  } else {
    bytes = new TextEncoder().encode(JSON.stringify(payload, null, 2));
  }

  await saveImportedAssetsBatch(Array.of({ path, data: bytes }));
  return { path, jai: payload };
}

export async function loadAllAiStyles(rootDir) {
  const byName = new Map();
  for (const s of DANZAI_STYLES) {
    const jai = createBuiltInJai(s);
    byName.set(jai.name.toLowerCase(), {
      name: jai.name, path: `AI_GENERATIVE/${jai.name}`,
      isDanZaiAi: true, aiBpm: jai.bpm, jai, handle: null,
    });
  }

  const dir = rootDir?.list?.USER_MODELING?.list?.AI_STYLE;
  for (const child of dir?.children || Array.of()) {
    if (child.type !== 'file' || !/\.(jai|jaia)$/i.test(child.name)) continue;
    try {
      const buf = await readAsset(child);
      const jaiaUnpacked = unpackJaiaBuffer(buf);
      const parsed = jaiaUnpacked
        ? jaiaUnpacked.manifest
        : JSON.parse(new TextDecoder().decode(buf));

      if (parsed?.format !== JAI_FORMAT || !parsed?.name) continue;
      parsed.preset = { ...defaultJaiPreset(), ...(parsed.preset || {}) };
      if (jaiaUnpacked) parsed._assetHandle = child;

      byName.set(parsed.name.toLowerCase(), {
        name: parsed.name, path: child.path,
        isDanZaiAi: true, aiBpm: parsed.bpm || 120, jai: parsed, handle: child,
      });
    } catch {}
  }
  return Array.from(byName.values());
}
