import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = {};
const { exerciseRestriction, validateExerciseInput } = await import('../ascend/js/library.js');

test('unfinished layout and frozen-goal references protect delete and metric changes, not renames', () => {
    const exercise = { id: 'press', requiresWeight: true };
    for (const status of ['active', 'review']) {
        const snapshot = { session: { status, layout: [{ exerciseIds: ['press'] }] }, goals: [] };
        assert.match(exerciseRestriction(exercise, snapshot), /finish/i);
        assert.match(exerciseRestriction(exercise, snapshot, false), /finish/i);
        assert.equal(exerciseRestriction(exercise, snapshot, true), '');
    }
    const snapshot = {
        session: { status: 'active', layout: [{ exerciseIds: ['other'] }] },
        goals: [{ exerciseId: 'press' }]
    };
    assert.match(exerciseRestriction(exercise, snapshot, false), /finish/i);
    snapshot.session.status = 'completed';
    assert.equal(exerciseRestriction(exercise, snapshot), '');
    assert.equal(exerciseRestriction({ id: 'unused' }, { session: { status: 'active', layout: [] } }), '');
});

test('exercise validation reuses catalog rules and accepts the actual forearms muscle option', () => {
    const result = validateExerciseInput({ name: '  Wrist curl ', equipmentType: 'dumbbell', muscle: 'forearms' });
    assert.deepEqual(result, { name: 'Wrist curl', equipmentType: 'dumbbell', muscle: 'forearms' });
    assert.throws(() => validateExerciseInput({ name: ' ', equipmentType: 'barbell', muscle: 'back' }), /empty|required/);
    assert.throws(() => validateExerciseInput({ name: 'Curl', equipmentType: 'invented', muscle: 'biceps' }), /equipment/);
    assert.throws(() => validateExerciseInput({ name: '<Curl>', equipmentType: 'barbell', muscle: 'biceps' }), /invalid/);
});
