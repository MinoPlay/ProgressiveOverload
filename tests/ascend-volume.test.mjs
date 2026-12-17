import test from 'node:test';
import assert from 'node:assert/strict';

import { calculateVolume, getGoalProgress, summarizeSession } from '../ascend/js/volume.js';

test('weighted volume is weight multiplied by reps across any number of sets', () => {
    const result = calculateVolume(
        { requiresWeight: true },
        [
            { weight: 82.5, reps: 5 },
            { weight: 82.5, reps: 3 },
            { weight: 80, reps: 4 },
            { weight: 80, reps: 4 },
            { weight: 75, reps: 6 }
        ]
    );

    assert.deepEqual(result, { metric: 'kg-reps', total: 1750 });
});

test('zero weight counts one unit per rep without rounding positive weights up', () => {
    const result = calculateVolume(
        { requiresWeight: true },
        [{ weight: 0, reps: 8 }, { weight: 0.5, reps: 6 }, { weight: 10, reps: 5 }]
    );

    assert.deepEqual(result, { metric: 'kg-reps', total: 61 });
});

test('bodyweight volume counts reps and does not add weights', () => {
    const result = calculateVolume(
        { requiresWeight: false },
        [
            { weight: null, reps: 8 },
            { weight: null, reps: 6 },
            { weight: null, reps: 5 }
        ]
    );

    assert.deepEqual(result, { metric: 'reps', total: 19 });
});

test('an absent previous goal is a baseline, not a zero target', () => {
    assert.deepEqual(getGoalProgress(1200, null), {
        status: 'baseline',
        percent: null,
        remaining: null
    });
});

test('goal progress remains uncapped and reports no remaining volume after the goal', () => {
    assert.deepEqual(getGoalProgress(1500, 1000), {
        status: 'met',
        percent: 150,
        remaining: 0
    });
});

test('zero-volume history establishes a baseline rather than awarding a goal match', () => {
    assert.deepEqual(getGoalProgress(0, 0), {
        status: 'baseline',
        percent: null,
        remaining: null
    });
    assert.equal(getGoalProgress(100, 0).status, 'baseline');
});

test('a volume-weighted set requires a numeric weight', () => {
    assert.throws(
        () => calculateVolume({ requiresWeight: true }, [{ weight: null, reps: 8 }]),
        /weight/i
    );
});

test('a session summary separates weighted volume from bodyweight and band reps', () => {
    const exercises = [
        { id: 'press', name: 'Press', requiresWeight: true },
        { id: 'pull', name: 'Pull-ups', requiresWeight: false },
        { id: 'band', name: 'Band rows', requiresWeight: false }
    ];
    const workouts = [
        { exerciseId: 'press', reps: 5, weight: 82.5 },
        { exerciseId: 'pull', reps: 7, weight: null },
        { exerciseId: 'press', reps: 4, weight: 80 },
        { exerciseId: 'band', reps: 11, weight: null }
    ];

    const summary = summarizeSession(exercises, workouts);

    assert.equal(summary.weightedVolume, 732.5);
    assert.equal(summary.unweightedReps, 18);
    assert.equal(summary.setCount, 4);
    assert.equal(summary.exerciseCount, 3);
    assert.deepEqual(summary.exercises.map(group => [
        group.exerciseId, group.sets.map(set => set.reps)
    ]), [['press', [5, 4]], ['pull', [7]], ['band', [11]]]);
});

test('a session summary uses saved weights when exercise requirements have changed', () => {
    const summary = summarizeSession(
        [
            { id: 'press', name: 'Press', requiresWeight: false },
            { id: 'pull', name: 'Pull-ups', requiresWeight: true }
        ],
        [
            { exerciseId: 'press', reps: 5, weight: 50 },
            { exerciseId: 'pull', reps: 8, weight: null }
        ]
    );

    assert.equal(summary.weightedVolume, 250);
    assert.equal(summary.unweightedReps, 8);
});

test('an empty session has zero totals and missing exercise metadata leaves totals unavailable', () => {
    const empty = summarizeSession([], []);
    assert.equal(empty.weightedVolume, 0);
    assert.equal(empty.unweightedReps, 0);
    assert.equal(empty.setCount, 0);
    assert.equal(empty.exerciseCount, 0);

    const missing = summarizeSession(
        [{ id: 'press', name: 'Press', requiresWeight: true }],
        [{ exerciseId: 'press', reps: 5, weight: 50 }, { exerciseId: 'unknown', reps: 8, weight: null }]
    );
    assert.equal(missing.weightedVolume, null);
    assert.equal(missing.unweightedReps, null);
    assert.equal(missing.setCount, 2);
    assert.equal(missing.exerciseCount, 2);
    assert.equal(missing.exercises[1].exercise, null);
});
