import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeWorkoutDurations } from '../js/workout-duration.js';
import {
    getInsightRange,
    getDurationStats,
    getDurationTrend,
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

test('duration combines measured time and midpoint estimates without counting legacy days as sessions', () => {
    const date = range.start;
    const timed = (sessionId, elapsedSeconds) => ({ sessionId, elapsedSeconds });
    const stats = getDurationStats([
        set('a', '2026-10-30', timed('october', 1800)),
        set('a', '2026-12-12', timed('future', 4000)),
        set('a', date, timed('morning', 600)),
        set('b', date, timed('morning', 600)),
        set('a', date, timed('evening', 1200)),
        set('a', date, { sequence: 1 }),
        set('b', date, { sequence: 2 }),
        set('a', date, { ...timed('ascend', 9999), source: 'ascend' })
    ], range.end);
    assert.deepEqual(stats, {
        total: 3840,
        monthlyAverage: 1280,
        sessionAverage: 907.5,
        sessionCount: 4,
        ungroupedDays: 1,
        timedCount: 3,
        timedTotal: 3600,
        estimatedTotal: 240
    });
});

test('untimed legacy history shows totals and an average per logged day when no sessions can be identified', () => {
    const stats = getDurationStats([
        set('a', '2026-12-01', { sequence: 1 }),
        set('b', '2026-12-01', { sequence: 2 }),
        set('a', '2026-12-03', { sequence: 1 })
    ], range.end);
    assert.equal(stats.total, 240);
    assert.equal(stats.monthlyAverage, stats.total);
    assert.equal(stats.sessionAverage, 120);
    assert.equal(stats.sessionCount, 0);
    assert.equal(stats.ungroupedDays, 2);
    assert.equal(getDurationStats([set('a', '2026-12-12')], range.end), null);
});

test('workout time adds this month’s training and compares averages with last month’s close', () => {
    const stats = getDurationTrend([
        set('a', '2026-11-30', { sessionId: 'previous', elapsedSeconds: 3600 }),
        set('a', '2026-12-01', { sessionId: 'current', elapsedSeconds: 1800 }),
        set('b', '2026-12-01', { sequence: 2 }),
        set('a', '2026-12-12', { sessionId: 'future', elapsedSeconds: 7200 })
    ], range);
    assert.deepEqual(stats.change, { total: 1830, sessionAverage: -900, monthlyAverage: -885 });
});

test('monthly time shows no average change without a comparable baseline', () => {
    const current = set('a', '2026-12-01', { sessionId: 'current', elapsedSeconds: 120 });
    assert.deepEqual(getDurationTrend([current], range).change,
        { total: 120, sessionAverage: null, monthlyAverage: null });
    assert.deepEqual(getDurationTrend([current, set('a', '2026-11-30')], range).change,
        { total: 120, sessionAverage: null, monthlyAverage: 45 });
});

test('superset intervals cover second-exercise work without adding rest after the final round', () => {
    const date = range.end;
    const sets = ['a', 'a', 'a', 'b', 'b', 'b'].map((exerciseId, index) =>
        set(exerciseId, date, { sequence: index + 1, supersetGroupId: 'pair' }));
    assert.deepEqual(summarizeWorkoutDurations(sets).estimated,
        { minimum: 320, maximum: 520, sessions: 0, days: 1 });
});

test('superset estimates follow saved round numbers and allow the second exercise to exceed the interval', () => {
    const date = range.end;
    const pair = { supersetGroupId: 'pair', sessionId: 'untimed' };
    const stats = summarizeWorkoutDurations([
        set('a', date, { ...pair, sequence: 1, supersetRound: 1 }),
        set('a', date, { ...pair, sequence: 2, supersetRound: 2 }),
        set('b', date, { ...pair, sequence: 3, supersetRound: 2, reps: 60 }),
        set('c', date, { sequence: 4, sessionId: 'untimed' })
    ]);
    assert.deepEqual(stats.estimated, { minimum: 300, maximum: 540, sessions: 1, days: 0 });
});

test('ambiguous three-exercise superset links are estimated as straight sets', () => {
    const sets = ['a', 'b', 'c'].map((exerciseId, index) =>
        set(exerciseId, range.end, { sequence: index + 1, supersetGroupId: 'ambiguous' }));
    assert.deepEqual(summarizeWorkoutDurations(sets).estimated,
        { minimum: 300, maximum: 480, sessions: 0, days: 1 });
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
