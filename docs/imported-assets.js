import "./spessasynth/fflate.js";
import { settings } from './settings.js';

const folders = new Set(['VOICES', 'USER_MODELING', 'USER_STYLE', 'USER_IR', 'USER_WAM']);
const audioExtension = /\.(wav|ogg|flac)$/i;

let dbPromise = null;

export function openDatabase() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
        const request = indexedDB.open('jamin', 2);
        let abandoned = false;
        request.onupgradeneeded = () => {
            const db = request.result;
            if (!db.objectStoreNames.contains('files')) db.createObjectStore('files');
            if (!db.objectStoreNames.contains('staging')) db.createObjectStore('staging');
        };
        request.onsuccess = () => {
            const db = request.result;
            if (abandoned) {
                db.close();
                return;
            }
            db.onversionchange = () => {
                db.close();
                dbPromise = null;
            };
            resolve(db);
        };
        request.onerror = () => {
            if (abandoned) return;
            dbPromise = null;
            reject(request.error);
        };
        request.onblocked = () => {
            abandoned = true;
            dbPromise = null;
            reject(new Error('IndexedDB upgrade is blocked by another tab.'));
        };
    });
    return dbPromise;
}


function transactionDone(transaction) {
    return new Promise((resolve, reject) => {
        transaction.oncomplete = resolve;
        transaction.onabort = transaction.onerror = () => reject(transaction.error || new Error('Storage transaction failed.'));
    });
}

function stagedRange(id) {
    return IDBKeyRange.bound([id, ''], [id, '\uffff']);
}

async function clearStaging(db, id) {
    const tx = db.transaction('staging', 'readwrite');
    tx.objectStore('staging').delete(stagedRange(id));
    await transactionDone(tx);
}

async function encodeWav(data, audioContext, format, quality) {
    const audio = await audioContext.decodeAudioData(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
    const maxChannels = format === 'ogg' ? 2 : 8;
    if (audio.numberOfChannels > maxChannels) throw new Error(`${format.toUpperCase()} encoding supports at most ${maxChannels} channels.`);
    const { default: createEncoder } = format === 'ogg'
        ? await import('./vendor/encode-ogg/ogg-encode.js')
        : await import('./vendor/encode-flac.bundle.js');
    const encoder = await createEncoder(format === 'ogg'
        ? { sampleRate: audio.sampleRate, channels: audio.numberOfChannels, quality }
        : { sampleRate: audio.sampleRate, channels: audio.numberOfChannels, bitDepth: 24, frames: audio.length });
    try {
        const chunks = [];
        for (let offset = 0; offset < audio.length; offset += 16384) {
            const channels = Array.from({ length: audio.numberOfChannels }, (_, i) =>
                audio.getChannelData(i).subarray(offset, Math.min(offset + 16384, audio.length)));
            chunks.push(encoder.encode(channels));
        }
        if (format === 'ogg') {
            // Some browser decoders discard the last Vorbis block; retain a looped tail for them.
            const tail = Array.from({ length: audio.numberOfChannels }, (_, i) => {
                const samples = audio.getChannelData(i);
                return Float32Array.from({ length: 128 }, (_, j) => samples[j % samples.length]);
            });
            chunks.push(encoder.encode(tail));
        }
        chunks.push(encoder.flush());
        let blob = new Blob(chunks, { type: format === 'ogg' ? 'audio/ogg' : 'audio/flac' });
        if (format === 'flac') {
            const head = encoder.head();
            if (!head) throw new Error('FLAC encoder did not produce a header.');
            blob = new Blob([head, blob.slice(head.length)], { type: 'audio/flac' });
        }
        return { blob, frames: audio.length, sampleRate: audio.sampleRate };
    } finally {
        encoder.free();
    }
}

function importPath(name) {
    const parts = name.split('/');
    if (parts.some(part => part === '..' || part === '.') || name.startsWith('/') || name.includes('\\')) {
        throw new Error(`Invalid ZIP path: ${name}`);
    }
    const start = parts.findIndex(part => folders.has(part));
    if (start < 0 || start === parts.length - 1) return null;
    return parts.slice(start).join('/');
}

async function validateZip(file) {
    const tail = new Uint8Array(await file.slice(Math.max(0, file.size - 65557)).arrayBuffer());
    const view = new DataView(tail.buffer);
    for (let i = tail.length - 22; i >= 0; i--) {
        if (view.getUint32(i, true) !== 0x06054b50 || i + 22 + view.getUint16(i + 20, true) !== tail.length) continue;
        if (view.getUint16(i + 4, true) || view.getUint16(i + 6, true)) throw new Error('Multi-disk ZIP files are not supported.');
        const directorySize = view.getUint32(i + 12, true);
        const directoryOffset = view.getUint32(i + 16, true);
        const endOffset = file.size - tail.length + i;
        if (directorySize !== 0xffffffff && directoryOffset !== 0xffffffff && directoryOffset + directorySize !== endOffset) {
            throw new Error('The ZIP directory is incomplete.');
        }
        return;
    }
    throw new Error('The ZIP file is incomplete or invalid.');
}

export async function importAssets(file, audioContext, progress = () => {}) {
    const { importFormat, importOggQuality } = settings;
    const db = await openDatabase();
    const id = crypto.randomUUID();
    let active = 0;
    let count = 0;
    let writes = Promise.resolve();
    let stream;
    const seen = new Set();
    try {
        const BATCH_LIMIT = 25;
        let pendingBatch = [];

        const flushBatch = async () => {
            if (!pendingBatch.length) return;
            const batch = pendingBatch;
            pendingBatch = [];
            const tx = db.transaction('staging', 'readwrite');
            const store = tx.objectStore('staging');
            for (const [target, value] of batch) {
                store.put(value, [id, target]);
            }
            await transactionDone(tx);
        };

        if (/\.kst$/i.test(file.name)) {
            if (file.name.includes('/') || file.name.includes('\\')) {
                throw new Error(`Invalid KST filename: ${file.name}`);
            }
            const buffer = await file.arrayBuffer();
            if (buffer.byteLength < 14 || new DataView(buffer).getUint32(0) !== 0x4d546864) {
                throw new Error('The KST file does not contain a valid MIDI header.');
            }
            const { getStyleAudioFolders } = await import('./kshp-loader.js');
            if (!getStyleAudioFolders(buffer).isMidiOnly) {
                throw new Error('Audio styles must be imported as a ZIP with their dependencies.');
            }
            const target = `USER_STYLE/Default/${file.name}`;
            pendingBatch.push([target, new Blob([buffer])]);
            count = 1;
            progress(`Importing ${count}: ${target}`);
			
        } else if (/\.(jai|jaia)$/i.test(file.name)) {
            if (file.name.includes('/') || file.name.includes('\\')) {
                throw new Error(`Invalid AI style filename: ${file.name}`);
            }
            const buffer = await file.arrayBuffer();
            const magic = new TextDecoder().decode(new Uint8Array(buffer, 0, Math.min(8, buffer.byteLength)));
            const isJaia = magic === 'JAIA0001';
            if (!isJaia) {
                const parsed = JSON.parse(new TextDecoder().decode(buffer));
                if (parsed?.format !== 'jamin-ai-style') {
                    throw new Error('The file is not a valid Jamin AI style (.jai or .jaia).');
                }
            }
            const cleanName = file.name.replace(/\.(jai|jaia)$/i, isJaia ? '.jaia' : '.jai');
            const target = `USER_MODELING/AI_STYLE/${cleanName}`;
            pendingBatch.push([target, new Blob([buffer])]);
            count = 1;
            progress(`Importing ${count}: ${target}`);
			
        } else {
            await validateZip(file);
            const unzip = new fflate.Unzip(entry => {
                if (entry.name.endsWith('/')) return;
                const path = importPath(entry.name);
                if (!path) return;

                const isWam = path.startsWith('USER_WAM/');
                const target = (importFormat === 'wav' || isWam) ? path : path.replace(/\.wav$/i, `.${importFormat}`);

                const identity = target.startsWith('USER_MODELING/') ? target.replace(audioExtension, '') : target;
                if (seen.has(identity.toLowerCase())) throw new Error(`Duplicate ZIP entry: ${target}`);
                seen.add(identity.toLowerCase());
                active++;
                const chunks = [];
                entry.ondata = (error, chunk, final) => {
                    if (error) {
                        writes = writes.then(() => { throw error; });
                        active--;
                        return;
                    }
                    chunks.push(chunk);
                    if (!final) return;
                    active--;
                    writes = writes.then(async () => {
                        const blob = new Blob(chunks);
                        const value = (!isWam && /\.wav$/i.test(path) && importFormat !== 'wav')
                            ? await encodeWav(new Uint8Array(await blob.arrayBuffer()), audioContext, importFormat, importOggQuality)
                            : blob;
                        pendingBatch.push([target, value]);
                        count++;
                        progress(`Importing ${count}: ${target}`);
                        if (pendingBatch.length >= BATCH_LIMIT) {
                            await flushBatch();
                        }
                    });
                };
                entry.start();
            });
            unzip.register(fflate.UnzipInflate);
            stream = file.stream().getReader();
            while (true) {
                const { value, done } = await stream.read();
                unzip.push(value || new Uint8Array(), done);
                await writes;
                if (done) break;
            }
            if (active) throw new Error('The ZIP file is incomplete.');
        }
        await flushBatch();
        if (!count) throw new Error('ZIP contains no files in VOICES, USER_MODELING or USER_STYLE.');

        const tx = db.transaction(['files', 'staging'], 'readwrite');
        const staged = tx.objectStore('staging');
        const files = tx.objectStore('files');
        const keysRequest = files.getAllKeys();
        keysRequest.onsuccess = () => {
            const previous = new Map(keysRequest.result.map(path => [
                (path.startsWith('USER_MODELING/') ? path.replace(audioExtension, '') : path).toLowerCase(), path
            ]));
            staged.openCursor(stagedRange(id)).onsuccess = event => {
                const cursor = event.target.result;
                if (!cursor) return;
                const path = cursor.key[1];
                const identity = path.startsWith('USER_MODELING/') ? path.replace(audioExtension, '') : path;
                const old = previous.get(identity.toLowerCase());
                if (old && old !== path) files.delete(old);
                files.put(cursor.value, path);
                cursor.delete();
                cursor.continue();
            };
        };
        await transactionDone(tx);
        return count;
    } catch (error) {
        await clearStaging(db, id);
        throw error;
    } finally {
        if (stream) stream.releaseLock();
    }
}

export async function mergeImportedAssets(root) {
    const db = await openDatabase();
    try {
        const tx = db.transaction('files', 'readonly');
        const request = tx.objectStore('files').getAllKeys();
        const keys = await new Promise((resolve, reject) => {
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
        await transactionDone(tx);
        function normalize(node) {
            if (node.type !== 'directory') return node;
            node.children = (node.children || []).map(normalize);
            node.list = Object.fromEntries(node.children.map(child => [child.name, child]));
            return node;
        }
        normalize(root);
        for (const path of keys) {
            const parts = path.split('/');
            let folder = root;
            for (const name of parts.slice(0, -1)) {
                let next = folder.list[name];
                if (!next) {
                    next = { name, type: 'directory', children: [], list: {} };
                    folder.list[name] = next;
                    folder.children.push(next);
                }
                if (next.type !== 'directory') throw new Error(`Imported folder conflicts with asset file: ${path}`);
                folder = next;
            }
            const name = parts[parts.length - 1];
            const existing = folder.list[name];
            if (existing) folder.children.splice(folder.children.indexOf(existing), 1);
            if (path.startsWith('USER_MODELING/') && audioExtension.test(name)) {
                const stem = name.replace(audioExtension, '').toLowerCase();
                for (const child of [...folder.children]) {
                    if (child.type === 'file' && audioExtension.test(child.name) && child.name.replace(audioExtension, '').toLowerCase() === stem) {
                        folder.children.splice(folder.children.indexOf(child), 1);
                        delete folder.list[child.name];
                    }
                }
            }
            const entry = { name, path, type: 'file', imported: true };
            folder.list[name] = entry;
            folder.children.push(entry);
        }
        return root;
    } finally {

    }
}

async function readImportedValue(path) {
    const db = await openDatabase();
    const request = db.transaction('files', 'readonly').objectStore('files').get(path);
    const value = await new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
    if (!value) throw new Error(`Imported file not found: ${path}`);
    return value;
}

export async function readAssetForTransfer(entry) {
    if (!entry.imported) return { data: await readAsset(entry) };
    const value = await readImportedValue(entry.path);
    return {
        data: await (value.blob || value).arrayBuffer(),
        ...(value.blob ? { audio: { frames: value.frames, sampleRate: value.sampleRate } } : {})
    };
}

export async function readAsset(entry) {
    if (!entry.imported) {
        const response = await fetch(entry.path.split('/').map(encodeURIComponent).join('/'));
        if (!response.ok) throw new Error(`Failed to fetch ${entry.path}: ${response.status}`);
        return response.arrayBuffer();
    }
    const db = await openDatabase();
    try {
        const tx = db.transaction('files', 'readonly');
        const request = tx.objectStore('files').get(entry.path);
        const value = await new Promise((resolve, reject) => {
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
        if (!value) throw new Error(`Imported file not found: ${entry.path}`);
        return (value.blob || value).arrayBuffer();
    } finally {

    }
}

export async function readAudioAsset(entry, audioContext) {
    if (!entry.imported) return audioContext.decodeAudioData(await readAsset(entry));
    const db = await openDatabase();
    const request = db.transaction('files', 'readonly').objectStore('files').get(entry.path);
    let value = await new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
    if (!value) throw new Error(`Imported file not found: ${entry.path}`);
    const hasMeta = Boolean(value.blob);
    const sourceFrames = value.frames;
    const sourceSampleRate = value.sampleRate;
    let arrayBuffer = await (value.blob || value).arrayBuffer();
    value = null;

    const decoded = await audioContext.decodeAudioData(arrayBuffer);
    arrayBuffer = null;

    if (!hasMeta) return decoded;
    const frames = Math.round(sourceFrames * decoded.sampleRate / sourceSampleRate);
    if (decoded.length < frames) throw new Error(`Decoded audio is shorter than its source: ${entry.path}`);
    if (decoded.length === frames) return decoded;

    const trimmed = audioContext.createBuffer(decoded.numberOfChannels, frames, decoded.sampleRate);
    for (let i = 0; i < decoded.numberOfChannels; i++) {
        trimmed.copyToChannel(decoded.getChannelData(i).subarray(0, frames), i);
    }
    return trimmed;
}


export async function getImportedIrPaths() {
    const db = await openDatabase();
    try {
        const req = db.transaction('files', 'readonly').objectStore('files').getAllKeys();
        const keys = await new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });
        return keys.filter(k => k.startsWith('USER_IR/'));
    } finally {

    }
}

function importedAssetValue(path, data, audio) {
    const parts = typeof path === 'string' ? path.split('/') : [];
    if (parts.length < 2 || !folders.has(parts[0]) || parts.some(part => !part || part === '.' || part === '..' || part.includes('\\'))) throw new Error(`Invalid asset path: ${path}`);
    if (audio && (!Number.isSafeInteger(audio.frames) || audio.frames <= 0 ||
        !Number.isFinite(audio.sampleRate) || audio.sampleRate <= 0)) throw new Error(`Invalid audio metadata: ${path}`);
    const blob = new Blob([data]);
    return audio ? { blob, frames: audio.frames, sampleRate: audio.sampleRate } : blob;
}

export async function saveImportedAssetsBatch(assets) {
    const values = assets.map(({ path, data, audio }) => ({ path, value: importedAssetValue(path, data, audio) }));
    const db = await openDatabase();
    const tx = db.transaction('files', 'readwrite');
    const store = tx.objectStore('files');
    for (const { path, value } of values) store.put(value, path);
    await transactionDone(tx);
}

export async function saveImportedAsset(path, data, audio) {
    await saveImportedAssetsBatch([{ path, data, audio }]);
}

export async function deleteImportedAsset(path) {
    const db = await openDatabase();
    const tx = db.transaction('files', 'readwrite');
    tx.objectStore('files').delete(path);
    await transactionDone(tx);
}

export async function listAllImportedAssets() {
    const db = await openDatabase();
    const tx = db.transaction('files', 'readonly');
    const store = tx.objectStore('files');
    const items = [];

    await new Promise((resolve, reject) => {
        const req = store.openCursor();
        req.onsuccess = event => {
            const cursor = event.target.result;
            if (!cursor) return resolve();
            const val = cursor.value;
            const blob = val?.blob || val;
            items.push({
                path: cursor.key,
                size: blob?.size || 0,
                type: blob?.type || '',
                hasAudioMeta: Boolean(val?.blob),
            });
            cursor.continue();
        };
        req.onerror = () => reject(req.error);
    });

    await transactionDone(tx);
    return items.sort((a, b) => a.path.localeCompare(b.path));
}

export async function deleteImportedAssetsBatch(paths) {
    if (!paths.length) return;
    const db = await openDatabase();
    const tx = db.transaction('files', 'readwrite');
    const store = tx.objectStore('files');
    for (const path of paths) store.delete(path);
    await transactionDone(tx);
}

export async function clearStagingStore() {
    const db = await openDatabase();
    const tx = db.transaction('staging', 'readwrite');
    const countReq = tx.objectStore('staging').count();
    let cleared = 0;
    countReq.onsuccess = () => { cleared = countReq.result; };
    tx.objectStore('staging').clear();
    await transactionDone(tx);
    return cleared;
}

export async function getStorageUsageEstimate() {
    if (!navigator.storage?.estimate) return null;
    return navigator.storage.estimate();
}

export async function exportBackupZip(paths = null, progress = () => {}) {
    const db = await openDatabase();
    const targetPaths = paths ?? await new Promise((resolve, reject) => {
        const req = db.transaction('files', 'readonly').objectStore('files').getAllKeys();
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });

    if (!targetPaths.length) throw new Error('No imported files in IndexedDB to export.');

    const chunks = [];
    let zipError = null;

    const zip = new fflate.Zip((err, data, final) => {
        if (err) {
            zipError = err;
            return;
        }
        if (data?.length) chunks.push(data);
    });

    for (let i = 0; i < targetPaths.length; i++) {
        if (zipError) throw zipError;
        const path = targetPaths[i];
        const value = await readImportedValue(path);
        const blob = value?.blob || value;
        const bytes = new Uint8Array(await blob.arrayBuffer());

        // Use ZipPassThrough (store without re-compressing already compressed .ogg/.flac/.pptx/.sf2)
        const entry = new fflate.ZipPassThrough(path);
        zip.add(entry);
        entry.push(bytes, true);

        progress(i + 1, targetPaths.length, path);
    }

    zip.end();
    if (zipError) throw zipError;

    const zipBlob = new Blob(chunks, { type: 'application/zip' });
    const url = URL.createObjectURL(zipBlob);
    const link = document.createElement('a');
    const dateStamp = new Date().toISOString().slice(0, 10);
    link.href = url;
    link.download = `jamin-assets-backup-${dateStamp}.zip`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);

    return targetPaths.length;
}
