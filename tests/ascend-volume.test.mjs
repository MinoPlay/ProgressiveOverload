import test from 'node:test';
import assert from 'node:assert/strict';

import { calculateVolume, getGoalProgress } from '../ascend/js/volume.js';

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
