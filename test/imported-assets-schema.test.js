import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';

globalThis.self = globalThis;

async function seedDatabase(stores) {
    await new Promise((resolve, reject) => {
        const request = indexedDB.open('jamin', 1);
        request.onupgradeneeded = () => {
            for (const name of stores) {
                const store = request.result.createObjectStore(name);
                if (name === 'files') store.put(new Blob(['existing']), 'VOICES/existing.sf2');
            }
        };
        request.onsuccess = () => { request.result.close(); resolve(); };
        request.onerror = () => reject(request.error);
    });
}

for (const stores of [[], ['files'], ['staging'], ['files', 'staging']]) {
    test(`repairs version 1 database with stores: ${stores.join(', ') || 'none'}`, async () => {
        globalThis.indexedDB = new IDBFactory();
        await seedDatabase(stores);
        const assets = await import(`../docs/imported-assets.js?schema=${stores.join('-')}`);
        const [items, db] = await Promise.all([assets.listAllImportedAssets(), assets.openDatabase()]);
        assert.deepEqual([...db.objectStoreNames], ['files', 'staging']);
        assert.equal(db.version, 2);
        assert.deepEqual(items.map(item => item.path), stores.includes('files') ? ['VOICES/existing.sf2'] : []);
        if (stores.includes('files')) {
            assert.equal(new TextDecoder().decode(await assets.readAsset({ imported: true, path: 'VOICES/existing.sf2' })), 'existing');
        }
        await assets.saveImportedAsset('USER_IR/new.wav', new Uint8Array([1]));
        assert.equal((await assets.listAllImportedAssets()).length, stores.includes('files') ? 2 : 1);
        assert.equal(await assets.clearStagingStore(), 0);
    });
}

test('WAM discovery initializes a fresh database before asset operations', async () => {
    globalThis.indexedDB = new IDBFactory();
    const { listAvailableWams } = await import('../docs/wam-storage.js');
    const assets = await import('../docs/imported-assets.js');
    assert.deepEqual(await listAvailableWams(null), []);
    await assets.saveImportedAsset('USER_WAM/example/index.js', 'export default 1');
    await assets.saveImportedAsset('USER_WAM/example/descriptor.json', '{"name":"Example"}');
    assert.equal((await listAvailableWams(null))[0].name, 'Example');
    assert.equal((await assets.listAllImportedAssets()).length, 2);
});

test('blocked upgrades can be retried without leaking a late connection', async () => {
    globalThis.indexedDB = new IDBFactory();
    const old = await new Promise((resolve, reject) => {
        const request = indexedDB.open('jamin', 1);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
    const assets = await import('../docs/imported-assets.js?blocked');
    await assert.rejects(assets.listAllImportedAssets(), /blocked by another tab/);
    old.close();
    assert.deepEqual(await assets.listAllImportedAssets(), []);
    const upgraded = await new Promise((resolve, reject) => {
        const request = indexedDB.open('jamin', 3);
        request.onblocked = () => reject(new Error('A database connection was leaked.'));
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
    upgraded.close();
});
