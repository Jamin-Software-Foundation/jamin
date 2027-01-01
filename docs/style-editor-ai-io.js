// docs/style-editor-ai-io.js
import { saveJaiStyle, sanitizeJaiFileName, packJaiaBytes } from './jai-format.js';
import { pickLocalFolderKstFiles, trainJaiFromKstFiles } from './danzai-trainer.js';
import { trainOrinAyoFolder } from './orinayo-trainer.js';
import { readAsset } from './imported-assets.js';

export async function exportAiStyleFile(jai) {
  const isAudio = jai.engine === 'markov-audio';
  let blob;

  if (isAudio) {
    const clean = { ...jai };
    delete clean._rawAudioBuffer;
    delete clean._assetHandle;
    let raw = jai._rawAudioBuffer;
    if (!raw && jai._assetHandle) {
      const full = await readAsset(jai._assetHandle);
      raw = full.slice(16 + new DataView(full).getUint32(8, true));
    }
    blob = new Blob(Array.of(packJaiaBytes(clean, raw)), { type: 'application/octet-stream' });
  } else {
    blob = new Blob(Array.of(JSON.stringify(jai, null, 2)), { type: 'application/json' });
  }

  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = sanitizeJaiFileName(jai.name, isAudio);
  a.click();
  URL.revokeObjectURL(a.href);
}

export async function saveAiStylePrompt(jai, asNew, logger, onSaveAiStyle) {
  const isAudio = jai.engine === 'markov-audio';
  let name = jai.name;

  if (asNew) {
    const entered = window.prompt('Save AI style as (new name):', jai.name.replace(/^AI:\s*/i, ''));
    if (!entered?.trim()) return;
    const clean = entered.trim().replace(/\.(jai|jaia)$/i, '');
    name = clean.startsWith('AI:') ? clean : `AI: ${clean}`;
  }

  const copy = { ...jai, preset: { ...jai.preset }, name };
  const path = `USER_MODELING/AI_STYLE/${sanitizeJaiFileName(name, isAudio)}`;
  const saved = await saveJaiStyle(copy, path);
  logger?.(`Saved ${saved.path}`);
  await onSaveAiStyle?.(saved.path);
}

export async function runMidiFolderTraining(customName, statusEl, logger, onSaveAiStyle) {
  const { folderName, files } = await pickLocalFolderKstFiles();
  const styleName = customName || folderName;
  statusEl.textContent = `Found ${files.length} .KST files in "${folderName}". Training...`;
  const saved = await trainJaiFromKstFiles({
    name: styleName,
    files,
    onProgress: (d, t, f) => { statusEl.textContent = `Training (${d}/${t}): ${f}`; }
  });
  statusEl.textContent = `Saved ${saved.path} (${saved.jai.bpm} BPM).`;
  logger?.(statusEl.textContent);
  await onSaveAiStyle?.(saved.path);
}

export async function runAudioFolderTraining(customName, statusEl, logger, onSaveAiStyle) {
  statusEl.textContent = 'Scanning folder for OrinAyo .drum, .bass, and .chord files...';
  const { manifest, blob } = await trainOrinAyoFolder(customName);
  const full = await blob.arrayBuffer();
  manifest._rawAudioBuffer = full.slice(16 + new DataView(full).getUint32(8, true));

  const saved = await saveJaiStyle(manifest);
  statusEl.textContent = `Saved ${saved.path} (${manifest.bpm} BPM, ${manifest.audioEntries.length} loops).`;
  logger?.(statusEl.textContent);
  await onSaveAiStyle?.(saved.path);
}

