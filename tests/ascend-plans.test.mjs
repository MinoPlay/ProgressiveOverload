import test from 'node:test';
import assert from 'node:assert/strict';
import { layoutFromTemplate } from '../ascend/js/planner.js';

globalThis.window = {};
const { rowsFromLayout } = await import('../ascend/js/plans.js');

test('new plans use original-compatible nested rows without planned sets or session data', () => {
    const groups = [
        { id: 'one', type: 'single', exerciseIds: ['press'], sets: [{ reps: 20 }] },
        { id: 'pair', type: 'superset', exerciseIds: ['row', 'curl'], completed: true }
    ];
    const rows = rowsFromLayout(groups);
    assert.deepEqual(rows, [
        { id: 'one', type: 'single', exerciseId: 'press' },
        {
            id: 'pair', type: 'superset', exercises: [
                { id: 'pair-exercise-1', exerciseId: 'row' },
                { id: 'pair-exercise-2', exerciseId: 'curl' }
            ]
        }
    ]);
    assert.deepEqual(layoutFromTemplate({ rows }, ['press', 'row', 'curl']),
        groups.map(({ id, type, exerciseIds }) => ({ id, type, exerciseIds })));
});

test('editing order, linking and unlinking preserve original set metadata without mutating source', () => {
    const rows = [
        { id: 'press-row', type: 'single', exerciseId: 'press', sets: [{ id: 'p-set', reps: 8, weight: 20 }], note: 'Keep' },
        { id: 'row-row', type: 'single', exerciseId: 'row', sets: [{ id: 'r-set', reps: 10 }] }
    ];
    const before = structuredClone(rows);
    const linked = rowsFromLayout([{ id: 'press-row', type: 'superset', exerciseIds: ['press', 'row'] }], rows);
    assert.deepEqual(linked[0].exercises[0].sets, rows[0].sets);
    assert.deepEqual(linked[0].exercises[1].sets, rows[1].sets);
    const split = rowsFromLayout([
        { id: 'press-row', type: 'single', exerciseIds: ['press'] },
        { id: 'new-row', type: 'single', exerciseIds: ['row'] }
    ], linked);
    assert.deepEqual(split[0].sets, rows[0].sets);
    assert.deepEqual(split[1].sets, rows[1].sets);
    assert.equal(split[0].note, 'Keep');
    split[0].sets[0].reps = 99;
    assert.deepEqual(rows, before);
});

test('unchanged superset details and item IDs survive plan rename and reordering', () => {
    const rows = [{
        id: 'pair', type: 'superset', label: 'Heavy', note: 'Rest',
        exercises: [
            { id: 'a', exerciseId: 'press', sets: [{ id: 'a1', reps: 5 }] },
            { id: 'b', exerciseId: 'row', sets: [{ id: 'b1', reps: 8 }] }
        ]
    }];
    assert.deepEqual(rowsFromLayout(layoutFromTemplate({ rows }, ['press', 'row']), rows), rows);
});

test('plan serialization refuses empty, repeated and malformed exercise layouts', () => {
    for (const groups of [
        [],
        [{ id: 'a', type: 'single', exerciseIds: [] }],
        [{ id: 'a', type: 'superset', exerciseIds: ['press', 'press'] }],
        [{ id: 'a', type: 'single', exerciseIds: ['press'] }, { id: 'b', type: 'single', exerciseIds: ['press'] }]
    ]) {
        assert.throws(() => rowsFromLayout(groups), /exercise|plan/i);
    }
});
