import test from 'node:test';
import assert from 'node:assert/strict';
import {
    getPeriodRange,
    getRankingStart,
    rankExercises,
    rankSupersets,
    getVolumeSeries,
    summarizeWorkouts,
    getProgressSeries
} from '../ascend/js/analytics-model.js';

const exercises = [
    { id: 'a', name: 'Alpha', muscle: 'chest', requiresWeight: true },
    { id: 'b', name: 'Beta', muscle: 'back', requiresWeight: false },
    { id: 'c', name: 'Gamma', muscle: 'chest', requiresWeight: true }
];
const set = (exerciseId, date, extra = {}) => ({ exerciseId, date, reps: 10, weight: 5, ...extra });

test('calendar periods use local Mondays, cross years, and cannot navigate into the future', () => {
    const now = new Date(2026, 0, 1, 15);
    assert.deepEqual(getPeriodRange('weekly', 0, now), { start: '2025-12-29', end: '2026-01-01', canNext: false });
    assert.deepEqual(getPeriodRange('weekly', -1, now), { start: '2025-12-22', end: '2025-12-28', canNext: true });
    assert.deepEqual(getPeriodRange('monthly', -1, now), { start: '2025-12-01', end: '2025-12-31', canNext: true });
    assert.deepEqual(getPeriodRange('monthly', 2, now), { start: '2026-01-01', end: '2026-01-01', canNext: false });
    assert.deepEqual(getPeriodRange('overall', -4, now), { start: '', end: '2026-01-01', canNext: false });
});

test('ranking periods preserve original rolling-month date arithmetic', () => {
    assert.equal(getRankingStart('1m', new Date(2026, 10, 30)), '2026-10-30');
    assert.equal(getRankingStart('all', new Date(2026, 10, 30)), '');
    assert.equal(getRankingStart('1y', new Date(2026, 10, 30)), '2025-11-30');
});

test('exercise ranks count distinct dates, skip deleted exercises and share distinct-count tiers', () => {
    const workouts = [
        set('b', '2026-01-01'), set('b', '2026-01-01'), set('b', '2026-01-02'),
        set('a', '2026-01-01'), set('a', '2026-01-02'), set('c', '2026-01-02'),
        set('deleted', '2026-01-02')
    ];
    assert.deepEqual(rankExercises(exercises, workouts).map(row => [row.name, row.count, row.tier]), [
        ['Alpha', 2, 0], ['Beta', 2, 0], ['Gamma', 1, 1]
    ]);
    assert.deepEqual(rankExercises(exercises, workouts, { muscle: 'chest', start: '2026-01-02' })
        .map(row => [row.name, row.count]), [['Alpha', 1], ['Gamma', 1]]);
});

test('supersets identify unordered names, dedupe dates, retain exact occurrences and ignore muscle', () => {
    const workouts = [
        set('b', '2026-01-01', { supersetGroupId: 'one' }),
        set('a', '2026-01-01', { supersetGroupId: 'one' }),
        set('a', '2026-01-01', { supersetGroupId: 'two' }),
        set('b', '2026-01-01', { supersetGroupId: 'two' }),
        set('b', '2026-01-02', { supersetGroupId: 'one' }),
        set('a', '2026-01-02', { supersetGroupId: 'one' }),
        set('c', '2026-01-01', { supersetGroupId: 'singleton' }),
        set('deleted', '2026-01-01', { supersetGroupId: 'singleton' }),
        set('a', '2026-01-03'), set('b', '2026-01-03')
    ];
    const rows = rankSupersets(exercises, workouts, { muscle: 'legs' });
    assert.equal(rows.length, 1);
    assert.equal(rows[0].name, 'Alpha + Beta');
    assert.equal(rows[0].count, 2);
    assert.deepEqual(rows[0].occurrences, [
        { date: '2026-01-01', groupId: 'one' },
        { date: '2026-01-01', groupId: 'two' },
        { date: '2026-01-02', groupId: 'one' }
    ]);
    assert.equal(rankSupersets(exercises, workouts, { start: '2026-01-02' })[0].count, 1);
});

test('volume drilldown separates kg-reps and reps and limits supersets to their occurrences', () => {
    const workouts = [
        set('a', '2026-01-02', { supersetGroupId: 'yes' }),
        set('b', '2026-01-02', { supersetGroupId: 'yes' }),
        set('a', '2026-01-02', { supersetGroupId: 'other', weight: 100 }),
        set('a', '2026-01-01', { weight: 0 })
    ];
    assert.deepEqual(getVolumeSeries(exercises, workouts, { occurrences: [{ date: '2026-01-02', groupId: 'yes' }] }), {
        labels: ['2026-01-02'],
        datasets: [{ label: 'Volume (kg-reps)', values: [50] }, { label: 'Reps (unweighted)', values: [10] }]
    });
    assert.deepEqual(getVolumeSeries(exercises, workouts, { id: 'a' }), {
        labels: ['2026-01-01', '2026-01-02'],
        datasets: [{ label: 'Volume (kg-reps)', values: [0, 1050] }]
    });
});

test('summaries count training days and exercise-days rather than sets and never combine volume units', () => {
    const summary = summarizeWorkouts(exercises, [
        set('a', '2026-01-01'), set('a', '2026-01-01'), set('c', '2026-01-01'),
        set('a', '2026-01-02'), set('b', '2026-01-02'), set('deleted', '2026-01-02')
    ], { start: '2026-01-01', end: '2026-01-02' });
    assert.equal(summary.days, 2);
    assert.equal(summary.sets, 6);
    assert.equal(summary.weightedVolume, 200);
    assert.equal(summary.unweightedReps, 10);
    assert.equal(summary.unknownSets, 1);
    assert.deepEqual(summary.muscles, [
        { name: 'back', sessions: 1, exercises: 1 },
        { name: 'chest', sessions: 2, exercises: 3 }
    ]);
    assert.equal(summary.weeks[0].frequency, 2);
});

test('progress uses chronological first-three-day baselines and helper PR/1RM calculations', () => {
    const workouts = [
        set('a', '2026-01-04', { weight: 40 }),
        set('a', '2026-01-01', { weight: 10 }),
        set('a', '2026-01-03', { weight: 30 }),
        set('a', '2026-01-02', { weight: 20 })
    ];
    const result = getProgressSeries(exercises, workouts, { exerciseId: 'a', metric: 'relative' });
    assert.deepEqual(result.labels, ['2026-01-01', '2026-01-02', '2026-01-03', '2026-01-04']);
    assert.deepEqual(result.datasets[0].values, [50, 100, 150, 200]);
    assert.equal(result.records.length, 4);
    assert.ok(result.estimated1RM > 40);
    assert.deepEqual(getProgressSeries(exercises, workouts, { exerciseId: 'a', metric: 'weight' })
        .datasets[0].values, [100, 200, 300, 400]);
});

test('muscle relative progress averages normalized exercises rather than mixing raw units', () => {
    const sameMuscle = exercises.map(exercise => ({ ...exercise, muscle: 'chest' }));
    const workouts = [
        set('a', '2026-01-01', { weight: 10 }), set('a', '2026-01-02', { weight: 30 }),
        set('b', '2026-01-01', { reps: 10 }), set('b', '2026-01-02', { reps: 30 })
    ];
    const relative = getProgressSeries(sameMuscle, workouts, { muscle: 'chest', metric: 'relative' });
    assert.deepEqual(relative.datasets[0].values, [50, 150]);
    const volume = getProgressSeries(sameMuscle, workouts, { muscle: 'chest', metric: 'weight' });
    assert.deepEqual(volume.datasets.map(dataset => dataset.label), ['Volume (kg-reps)', 'Reps (unweighted)']);
});

test('empty data produces safe empty summaries and progress without invented records', () => {
    assert.equal(summarizeWorkouts(exercises, []).days, 0);
    assert.deepEqual(getProgressSeries(exercises, [], { muscle: 'chest' }).datasets, []);
    assert.deepEqual(rankSupersets(exercises, []), []);
});

test('uncategorized exercises remain selectable as the other muscle', () => {
    const result = getProgressSeries([{ ...exercises[0], muscle: '' }], [set('a', '2026-01-01')], {
        muscle: 'other', metric: 'reps'
    });
    assert.deepEqual(result.datasets[0].values, [10]);
});
