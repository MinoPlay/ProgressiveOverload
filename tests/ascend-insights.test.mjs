import test from 'node:test';
import assert from 'node:assert/strict';
import {
    getInsightRange,
    summarizeTotals,
    getConsistency,
    getMuscleBalance,
    getRecentRecords,
    getTopMovers
} from '../ascend/js/insights-model.js';

const exercises = [
    { id: 'a', name: 'Alpha', muscle: 'chest', requiresWeight: true },
    { id: 'b', name: 'Beta', muscle: 'back', requiresWeight: false },
    { id: 'c', name: 'Gamma', muscle: 'legs', requiresWeight: true }
];
const set = (exerciseId, date, extra = {}) => ({ exerciseId, date, reps: 10, weight: 5, ...extra });
const now = new Date(2026, 11, 11, 15);
const range = getInsightRange(now);

test('insight range is the current calendar month up to today', () => {
    assert.deepEqual(range, { start: '2026-12-01', end: '2026-12-11' });
});

test('totals count all history with this-month change, weighted-only volume and newly trained exercises', () => {
    const { total, change } = summarizeTotals(exercises, [
        set('a', '2026-11-20'),
        set('a', '2026-12-02', { weight: 0 }),
        set('b', '2026-12-02', { weight: null }),
        set('deleted', '2026-12-03'),
        set('c', '2026-12-20')
    ], range);
    assert.deepEqual(total, { days: 3, sets: 4, volume: 60, reps: 40, exercises: 2 });
    assert.deepEqual(change, { days: 2, sets: 3, volume: 10, reps: 30, exercises: 1 });
});

test('weekly streak survives an empty current week and stops at a gap', () => {
    const workouts = ['2026-11-30', '2026-11-24', '2026-11-25', '2026-11-10'].map(date => set('a', date));
    assert.deepEqual(getConsistency(workouts, new Date(2026, 11, 9)), { weekStreak: 2, daysPerWeek: 0.8, daysSinceLast: 9 });
    assert.deepEqual(getConsistency([], now), { weekStreak: 0, daysPerWeek: 0, daysSinceLast: null });
});

test('muscle balance ranks this month by sets and lists previously trained muscles left untouched', () => {
    const balance = getMuscleBalance(exercises, [
        set('a', '2026-12-02'), set('a', '2026-12-02'), set('a', '2026-12-05'),
        set('b', '2026-12-03'),
        set('c', '2026-11-03')
    ], range);
    assert.deepEqual(balance.muscles, [{ name: 'chest', sets: 3, days: 2 }, { name: 'back', sets: 1, days: 1 }]);
    assert.deepEqual(balance.neglected, ['legs']);
});

test('records beat all earlier history by weight or unweighted reps and ignore first sessions', () => {
    const records = getRecentRecords(exercises, [
        set('a', '2026-11-01', { weight: 50 }),
        set('a', '2026-12-03', { weight: 55 }),
        set('a', '2026-12-08', { weight: 55 }),
        set('b', '2026-11-01', { reps: 12, weight: null }),
        set('b', '2026-12-04', { reps: 15, weight: null }),
        set('c', '2026-12-04', { weight: 100 })
    ], range);
    assert.deepEqual(records, [
        { id: 'b', name: 'Beta', unit: 'reps', value: 15, previous: 12, date: '2026-12-04' },
        { id: 'a', name: 'Alpha', unit: 'kg', value: 55, previous: 50, date: '2026-12-03' }
    ]);
});

test('movers compare this month average daily volume with the last three earlier days', () => {
    const movers = getTopMovers(exercises, [
        set('a', '2026-10-01', { weight: 100 }),
        set('a', '2026-11-01', { weight: 0 }), set('a', '2026-11-02'), set('a', '2026-11-03'),
        set('a', '2026-12-02', { weight: 10 }),
        set('b', '2026-11-01', { weight: null }),
        set('b', '2026-12-02', { reps: 5, weight: null }),
        set('c', '2026-12-02')
    ], range);
    assert.deepEqual(movers, {
        improving: [{ id: 'a', name: 'Alpha', change: 173 }],
        stalling: [{ id: 'b', name: 'Beta', change: -50 }]
    });
});
