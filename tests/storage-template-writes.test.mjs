import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = {};
const { Storage } = await import('../js/storage.js');

test('failed plan creation, editing and deletion preserve the saved template snapshot', async t => {
    const originals = { refresh: Storage._refreshNow, persist: Storage._persistSessionTemplates, templates: Storage.sessionTemplates };
    t.after(() => {
        Storage._refreshNow = originals.refresh;
        Storage._persistSessionTemplates = originals.persist;
        Storage.sessionTemplates = originals.templates;
    });
    Storage._refreshNow = async () => {};
    Storage._persistSessionTemplates = async () => { throw new Error('Plan write rejected'); };
    const saved = { id: 'upper', name: 'Upper', rows: [{ id: 'row', type: 'single', exerciseId: 'press' }] };
    Storage.sessionTemplates = [saved];
    const before = structuredClone(Storage.sessionTemplates);
    await assert.rejects(Storage.addSessionTemplate({ name: 'New plan', rows: [] }), /Plan write rejected/);
    assert.deepEqual(Storage.sessionTemplates, before);
    await assert.rejects(Storage.updateSessionTemplate('upper', { name: 'Renamed', rows: [] }), /Plan write rejected/);
    assert.deepEqual(Storage.sessionTemplates, before);
    await assert.rejects(Storage.deleteSessionTemplate('upper'), /Plan write rejected/);
    assert.deepEqual(Storage.sessionTemplates, before);
});

test('successful plan writes publish only after persistence and retain nested rows', async t => {
    const originals = { refresh: Storage._refreshNow, persist: Storage._persistSessionTemplates, templates: Storage.sessionTemplates };
    t.after(() => {
        Storage._refreshNow = originals.refresh;
        Storage._persistSessionTemplates = originals.persist;
        Storage.sessionTemplates = originals.templates;
    });
    Storage._refreshNow = async () => {};
    Storage.sessionTemplates = [];
    const rows = [{
        id: 'pair', type: 'superset', exercises: [
            { id: 'a', exerciseId: 'press', sets: [{ id: 'a1', reps: 8, weight: 20 }] },
            { id: 'b', exerciseId: 'row' }
        ]
    }];
    Storage._persistSessionTemplates = async () => assert.equal(Storage.sessionTemplates.length, 0);
    const added = await Storage.addSessionTemplate({ name: 'Upper', rows });
    assert.deepEqual(Storage.sessionTemplates, [added]);
    Storage._persistSessionTemplates = async () => assert.equal(Storage.sessionTemplates[0].name, 'Upper');
    const updated = await Storage.updateSessionTemplate(added.id, { name: ' Renamed ', rows: structuredClone(rows) });
    assert.equal(updated.name, 'Renamed');
    assert.deepEqual(updated.rows, rows);
    Storage._persistSessionTemplates = async () => assert.equal(Storage.sessionTemplates.length, 1);
    await Storage.deleteSessionTemplate(added.id);
    assert.deepEqual(Storage.sessionTemplates, []);
});
