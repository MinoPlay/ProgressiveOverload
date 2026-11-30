import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = {};
const { Storage } = await import('../js/storage.js');

test('failed exercise add/update leave the saved cache unchanged', async t => {
    const originals = { refresh: Storage._refreshNow, persist: Storage._persistExercises, exercises: Storage.exercises };
    t.after(() => {
        Storage._refreshNow = originals.refresh;
        Storage._persistExercises = originals.persist;
        Storage.exercises = originals.exercises;
    });
    Storage._refreshNow = async () => {};
    Storage._persistExercises = async () => { throw new Error('Protected by another session'); };
    const exercise = { id: 'press', name: 'Press', equipmentType: 'barbell', requiresWeight: true, muscle: 'shoulders', lastReps: 8 };
    Storage.exercises = [exercise];
    await assert.rejects(Storage.addExercise({ name: 'Row', equipmentType: 'barbell', muscle: 'back' }), /Protected/);
    assert.deepEqual(Storage.exercises, [exercise]);
    await assert.rejects(Storage.updateExercise('press', { name: 'New name', equipmentType: 'bodyweight' }), /Protected/);
    assert.deepEqual(Storage.exercises, [exercise]);
});

test('successful exercise edit preserves metadata and publishes only after persistence', async t => {
    const originals = { refresh: Storage._refreshNow, persist: Storage._persistExercises, exercises: Storage.exercises };
    t.after(() => {
        Storage._refreshNow = originals.refresh;
        Storage._persistExercises = originals.persist;
        Storage.exercises = originals.exercises;
    });
    Storage._refreshNow = async () => {};
    Storage.exercises = [{ id: 'press', name: 'Press', equipmentType: 'barbell', requiresWeight: true, lastReps: 8 }];
    Storage._persistExercises = async changed => {
        assert.equal(Storage.exercises[0].name, 'Press');
        assert.equal(changed[0].name, 'Renamed');
    };
    const saved = await Storage.updateExercise('press', { name: ' Renamed ' });
    assert.equal(saved.name, 'Renamed');
    assert.equal(saved.lastReps, 8);
    assert.equal(Storage.exercises[0], saved);
});
