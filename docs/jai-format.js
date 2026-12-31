// docs/jai-format.js
import { readAsset, saveImportedAssetsBatch } from './imported-assets.js';
import { DANZAI_STYLES } from './danzai-maps.js';
import { loadSettings } from './settings.js';

export const JAI_FORMAT = 'jamin-ai-style';
export const JAI_VERSION = 1;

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

export function sanitizeJaiFileName(name) {
  const clean = String(name || 'Custom AI Style').replace(/\.jai$/i, '').replace(/[\\/:*?"<>|]/g, '_').trim();
  return `${clean || 'Custom AI Style'}.jai`;
}

export function createBuiltInJai(styleDef) {
  return {
    format: JAI_FORMAT, version: JAI_VERSION, engine: 'fmai-wasm',
    fmaiStyleIdx: styleDef.idx, name: styleDef.name, bpm: styleDef.bpm,
    preset: defaultJaiPreset(), grids: null,
  };
}

export async function saveJaiStyle(jaiObj, customPath = null) {
  const payload = {
    format: JAI_FORMAT, version: JAI_VERSION,
    engine: jaiObj.engine || 'fmai-wasm',
    fmaiStyleIdx: jaiObj.fmaiStyleIdx ?? null,
    name: jaiObj.name, bpm: Number(jaiObj.bpm) || 120,
    trainedFrom: jaiObj.trainedFrom ?? undefined,
    createdAt: jaiObj.createdAt || new Date().toISOString(),
    preset: { ...defaultJaiPreset(), ...(jaiObj.preset || {}) },
    grids: jaiObj.grids || null,
  };
  const path = customPath || `USER_MODELING/AI_STYLE/${sanitizeJaiFileName(payload.name)}`;
  const bytes = new TextEncoder().encode(JSON.stringify(payload, null, 2));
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
    if (child.type !== 'file' || !/\.jai$/i.test(child.name)) continue;
    try {
      const buf = await readAsset(child);
      const parsed = JSON.parse(new TextDecoder().decode(buf));
      if (parsed?.format !== JAI_FORMAT || !parsed?.name) continue;
      parsed.preset = { ...defaultJaiPreset(), ...(parsed.preset || {}) };
      byName.set(parsed.name.toLowerCase(), {
        name: parsed.name, path: child.path,
        isDanZaiAi: true, aiBpm: parsed.bpm || 120, jai: parsed, handle: child,
      });
    } catch {}
  }
  return Array.from(byName.values());
}
