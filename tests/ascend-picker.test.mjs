import test from 'node:test';
import assert from 'node:assert/strict';
import { filterExercises } from '../ascend/js/exercise-filter.js';
import { assertLayoutLoadAllowed } from '../ascend/js/planner.js';

const exercises = [
    { id: 'press', name: 'Bench Press', equipmentType: 'barbell', muscle: 'chest' },
    { id: 'fly', name: 'Chest Fly', equipmentType: 'dumbbell', muscle: 'chest' },
    { id: 'curl', name: 'Wrist Curl', equipmentType: 'dumbbell', muscle: 'forearms' }
];

test('equipment, muscle and text filters intersect without changing the catalog', () => {
    assert.deepEqual(filterExercises(exercises, {
        equipment: 'dumbbell', muscle: 'chest', query: ' FLY '
    }).map(item => item.id), ['fly']);
    assert.equal(filterExercises(exercises, { equipment: 'barbell', muscle: 'forearms' }).length, 0);
    assert.equal(filterExercises(exercises, {}).length, 3);
    assert.equal(exercises.length, 3);
});

test('layout loading is permitted only without unfinished or pending work', () => {
    assert.doesNotThrow(() => assertLayoutLoadAllowed({ snapshot: null }));
    assert.doesNotThrow(() => assertLayoutLoadAllowed({ snapshot: { session: { status: 'completed' } } }));
    for (const status of ['active', 'review']) {
        assert.throws(() => assertLayoutLoadAllowed({ snapshot: { session: { status } } }), /finish/i);
    }
    assert.throws(() => assertLayoutLoadAllowed({ pending: { kind: 'start' } }), /pending/i);
    assert.throws(() => assertLayoutLoadAllowed({ busy: true }), /progress/i);
});
