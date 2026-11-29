import test from 'node:test';
import assert from 'node:assert/strict';

import { layoutFromTemplate, linkGroups, unlinkGroup } from '../ascend/js/planner.js';

test('existing templates produce ordered groups without restoring fixed set counts', () => {
    const layout = layoutFromTemplate({
        rows: [
            { id: 'one', type: 'single', exerciseId: 'press', sets: [{ reps: 8 }] },
            { id: 'two', type: 'superset', exercises: [
                { exerciseId: 'row', sets: [{ reps: 8 }] },
                { exerciseId: 'pull', sets: [{ reps: 10 }] }
            ] }
        ]
    }, ['press', 'row', 'pull']);

    assert.deepEqual(layout, [
        { id: 'one', type: 'single', exerciseIds: ['press'] },
        { id: 'two', type: 'superset', exerciseIds: ['row', 'pull'] }
    ]);
});

test('templates referencing a deleted exercise fail rather than starting an incomplete session', () => {
    assert.throws(() => layoutFromTemplate({
        rows: [{ id: 'one', type: 'single', exerciseId: 'missing' }]
    }, ['press']), /missing/i);
});

test('two adjacent singles can be linked and then separated without losing exercises', () => {
    const groups = [
        { id: 'one', type: 'single', exerciseIds: ['press'] },
        { id: 'two', type: 'single', exerciseIds: ['pull'] }
    ];
    const linked = linkGroups(groups, 0);
    assert.deepEqual(linked, [{ id: 'one', type: 'superset', exerciseIds: ['press', 'pull'] }]);
    assert.deepEqual(unlinkGroup(linked, 0, 'new-group'), [
        { id: 'one', type: 'single', exerciseIds: ['press'] },
        { id: 'new-group', type: 'single', exerciseIds: ['pull'] }
    ]);
    assert.equal(groups.length, 2);
});

test('linking the same exercise to itself is rejected', () => {
    assert.throws(() => linkGroups([
        { id: 'one', type: 'single', exerciseIds: ['press'] },
        { id: 'two', type: 'single', exerciseIds: ['press'] }
    ], 0), /different/i);
});
