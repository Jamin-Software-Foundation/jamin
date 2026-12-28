import { test } from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';
import { settings } from '../docs/settings.js';

globalThis.self = globalThis;
const { importAssets, mergeImportedAssets, readAsset, readAudioAsset, readAssetForTransfer, saveImportedAsset } = await import('../docs/imported-assets.js');
const { scanStyleFolderDeep } = await import('../docs/kshp-loader.js');
const { resolveIrEntry } = await import('../docs/rig-bridge.js');

const zip = entries => new File([fflate.zipSync(entries)], 'assets.zip');
const tree = () => ({ name: 'assets', type: 'directory', children: [] });
const bytes = value => new TextEncoder().encode(value);

test('imports standalone MIDI KSTs into Default and replaces matching names', async () => {
    const midi = new Uint8Array([
        0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 1, 0xe0,
        0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, 4, 0, 0xff, 0x2f, 0
    ]);
    const progress = [];
    assert.equal(await importAssets(new File([midi], 'Solo.KST'), null, message => progress.push(message)), 1);
    const replacement = new Uint8Array(midi);
    replacement[13] = 0x60;
    await importAssets(new File([replacement], 'solo.kst'), null);
    const root = await mergeImportedAssets(tree());
    const groups = new Map();
    await scanStyleFolderDeep(root.list.USER_STYLE, groups);
    assert.deepEqual(groups.get('Default').map(entry => entry.name), ['solo.kst']);
    assert.deepEqual(new Uint8Array(await readAsset(groups.get('Default')[0])), replacement);
    assert.match(progress[0], /USER_STYLE\/Default\/Solo\.KST/);

    await assert.rejects(importAssets(new File(['bad'], 'solo.kst'), null), /MIDI header/);
    await assert.rejects(importAssets(new File([midi, '/media/USBACK/USER_MODELING/LiveDrum/Beat'], 'solo.kst'), null), /Audio styles.*ZIP/);
    await assert.rejects(importAssets(new File([midi], '../bad.kst'), null), /Invalid KST filename/);
    const afterFailure = await mergeImportedAssets(tree());
    assert.deepEqual(new Uint8Array(await readAsset(afterFailure.list.USER_STYLE.list.Default.list['solo.kst'])), replacement);
});

test('imports, overlays and persists assets; failed imports do not replace them', async () => {
    const first = zip({
        'package/USER_STYLE/Pop/Test.KST': bytes('style'),
        'USER_MODELING/LiveDrum/Beat/ARRA.flac': bytes('audio'),
        'VOICES/Example.sf2': bytes('soundfont')
    });
    assert.equal(await importAssets(first, null), 3);
    let root = await mergeImportedAssets(tree());
    assert.equal(new TextDecoder().decode(await readAsset(root.list.USER_STYLE.list.Pop.list['Test.KST'])), 'style');
    assert.equal(new TextDecoder().decode(await readAsset(root.list.VOICES.list['Example.sf2'])), 'soundfont');

    await importAssets(zip({ 'USER_MODELING/LiveDrum/Beat/ARRA.ogg': bytes('new audio') }), null);
    root = await mergeImportedAssets(tree());
    const drum = root.list.USER_MODELING.list.LiveDrum.list.Beat;
    assert.equal(drum.list['ARRA.flac'], undefined);
    assert.equal(new TextDecoder().decode(await readAsset(drum.list['ARRA.ogg'])), 'new audio');

    await assert.rejects(importAssets(zip({
        'USER_STYLE/Pop/Test.KST': bytes('replacement'),
        'USER_MODELING/LiveDrum/Beat/ARRA.wav': bytes('bad')
    }), { decodeAudioData: async () => { throw new Error('Invalid WAV'); } }), /Invalid WAV/);
    const truncated = new File([(await first.arrayBuffer()).slice(0, -22)], 'bad.zip');
    await assert.rejects(importAssets(truncated, null), /incomplete|invalid/i);
    await assert.rejects(importAssets(zip({ 'USER_STYLE/../Bad.KST': bytes('bad') }), null), /Invalid ZIP path/);
    root = await mergeImportedAssets(tree());
    assert.equal(new TextDecoder().decode(await readAsset(root.list.USER_STYLE.list.Pop.list['Test.KST'])), 'style');
});

test('converts WAV to Ogg and restores the original decoded loop length', async () => {
    const samples = Float32Array.from({ length: 4410 }, (_, i) => Math.sin(i / 10) * 0.2);
    const context = {
        decodeAudioData: async buffer => {
            if (new Uint8Array(buffer)[0] === 1) {
                return { numberOfChannels: 1, sampleRate: 44100, length: samples.length, getChannelData: () => samples };
            }
            return { numberOfChannels: 1, sampleRate: 44100, length: 4538, getChannelData: () => new Float32Array(4538) };
        },
        createBuffer: (channels, length, sampleRate) => ({
            numberOfChannels: channels, length, sampleRate, copyToChannel() {}
        })
    };
    await importAssets(zip({ 'USER_MODELING/LiveDrum/Beat/ARRA.wav': new Uint8Array([1]) }), context);
    const entry = (await mergeImportedAssets(tree())).list.USER_MODELING.list.LiveDrum.list.Beat.list['ARRA.ogg'];
    assert.equal(new TextDecoder().decode(new Uint8Array(await readAsset(entry), 0, 4)), 'OggS');
    assert.equal((await readAudioAsset(entry, context)).length, samples.length);
    const transferred = await readAssetForTransfer(entry);
    assert.deepEqual(transferred.audio, { frames: samples.length, sampleRate: 44100 });
    await saveImportedAsset('USER_MODELING/LiveDrum/Other/ARRA.ogg', transferred.data, transferred.audio);
    const received = (await mergeImportedAssets(tree())).list.USER_MODELING.list.LiveDrum.list.Other.list['ARRA.ogg'];
    assert.equal((await readAudioAsset(received, context)).length, samples.length);
    await assert.rejects(saveImportedAsset('USER_IR/../bad.ogg', transferred.data), /Invalid asset path/);
    await assert.rejects(saveImportedAsset('USER_IR/bad.ogg', transferred.data, { frames: -1, sampleRate: 44100 }), /Invalid audio metadata/);
});

test('import format controls WAV conversion, replacement and OGG quality', async t => {
    const previousFormat = settings.importFormat, previousQuality = settings.importOggQuality;
    t.after(() => { settings.importFormat = previousFormat; settings.importOggQuality = previousQuality; });
    const samples = Float32Array.from({ length: 4410 }, (_, i) => Math.sin(i / 10) * 0.2);
    const context = {
        decodeAudioData: async () => ({
            numberOfChannels: 1, sampleRate: 44100, length: samples.length, getChannelData: () => samples
        })
    };
    const path = 'USER_MODELING/LiveDrum/Formats/ARRA.WAV';
    const audio = new Uint8Array([1, 2, 3]);
    const entries = async () => (await mergeImportedAssets(tree())).list.USER_MODELING.list.LiveDrum.list.Formats.list;

    settings.importFormat = 'wav';
    await importAssets(zip({ [path]: audio }), null);
    assert.deepEqual(new Uint8Array(await readAsset((await entries())['ARRA.WAV'])), audio);

    settings.importFormat = 'flac';
    await importAssets(zip({ [path]: audio }), context);
    let files = await entries();
    assert.equal(files['ARRA.WAV'], undefined);
    const flac = new Uint8Array(await readAsset(files['ARRA.flac']));
    assert.equal(new TextDecoder().decode(flac.subarray(0, 4)), 'fLaC');
    const info = new DataView(flac.buffer, flac.byteOffset);
    assert.equal((info.getUint32(18) >>> 12), 44100);
    assert.equal(((info.getUint32(18) >>> 4) & 31) + 1, 24);
    assert.equal(info.getUint32(22), samples.length);
    assert.deepEqual((await readAssetForTransfer(files['ARRA.flac'])).audio, { frames: samples.length, sampleRate: 44100 });

    settings.importFormat = 'ogg';
    settings.importOggQuality = -1;
    await importAssets(zip({ [path]: audio }), context);
    files = await entries();
    assert.equal(files['ARRA.flac'], undefined);
    const lowQuality = new Uint8Array(await readAsset(files['ARRA.ogg']));
    settings.importOggQuality = 10;
    await importAssets(zip({ [path]: audio }), context);
    const highQuality = new Uint8Array(await readAsset((await entries())['ARRA.ogg']));
    assert.notEqual(lowQuality.length, highQuality.length);

    await assert.rejects(importAssets(zip({
        [path]: audio, 'USER_MODELING/LiveDrum/Formats/ARRA.flac': audio
    }), context), /Duplicate ZIP entry/);
});

test('nested imported WAV IRs resolve by full path instead of a built-in basename', async t => {
    const previousFormat = settings.importFormat;
    t.after(() => { settings.importFormat = previousFormat; });
    settings.importFormat = 'wav';
    const path = 'USER_IR/Sub/Conic Long Echo Hall.wav';
    const builtin = { name: 'Conic Long Echo Hall.wav', path: 'assets/USER_IR/Conic Long Echo Hall.wav', type: 'file' };
    await importAssets(zip({ [path]: bytes('nested IR') }), null);
    const root = await mergeImportedAssets({ name: 'assets', type: 'directory', children: [
        { name: 'USER_IR', type: 'directory', children: [builtin] }
    ] });
    assert.equal(resolveIrEntry(root, builtin.path), builtin);
    const entry = resolveIrEntry(root, path);
    assert.deepEqual(entry, { path, imported: true });
    const decoded = await readAudioAsset(entry, { decodeAudioData: async buffer => new TextDecoder().decode(buffer) });
    assert.equal(decoded, 'nested IR');
    assert.deepEqual(resolveIrEntry(null, builtin.path), { path: builtin.path, imported: false });
});
