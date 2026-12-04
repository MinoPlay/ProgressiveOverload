import test from 'node:test';
import assert from 'node:assert/strict';
import {
    getPeriodRange,
    getRankingStart,
    rankExercises,
    rankSupersets,
    getVolumeSeries,
    summarizeWorkouts,
    comparePeriod,
    getTrainingWeeks,
    groupProgressExercises,
    getExerciseProgress,
    summarizeLastSession,
    getTrendPercent,
    summarizeWeekStats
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

test('summaries count training days and exercise-days rather than sets', () => {
    const summary = summarizeWorkouts(exercises, [
        set('a', '2026-01-01'), set('a', '2026-01-01'), set('c', '2026-01-01'),
        set('a', '2026-01-02'), set('b', '2026-01-02'), set('deleted', '2026-01-02')
    ], { start: '2026-01-01', end: '2026-01-02' });
    assert.equal(summary.days, 2);
    assert.equal(summary.unknownSets, 1);
    assert.deepEqual(summary.muscles, [
        { name: 'back', sessions: 1, exercises: 1 },
        { name: 'chest', sessions: 2, exercises: 3 }
    ]);
    assert.equal(summary.weeks[0].frequency, 2);
});

test('period comparisons use the immediately preceding calendar month across year boundaries', () => {
    const now = new Date(2026, 0, 15, 12);
    const workouts = [
        set('a', '2025-12-01'), set('a', '2025-12-01'), set('c', '2025-12-01'), set('b', '2025-12-31'),
        set('a', '2026-01-05'), set('a', '2026-01-06'), set('c', '2026-01-06'),
        set('a', '2025-11-30')
    ];
    const month = comparePeriod(exercises, workouts, 'monthly', 0, now);
    assert.deepEqual([month.days, month.previousDays, month.totalSessions], [2, 2, 2]);
    assert.deepEqual(month.muscles, [
        { name: 'chest', sessions: 2, exercises: 3, previousSessions: 1, previousExercises: 2 }
    ]);
    const december = comparePeriod(exercises, workouts, 'monthly', -1, now);
    assert.deepEqual([december.range.start, december.days, december.previousDays], ['2025-12-01', 2, 1]);
    assert.deepEqual(december.muscles.map(muscle => [muscle.name, muscle.sessions, muscle.previousSessions]), [
        ['back', 1, 0], ['chest', 1, 1]
    ]);
});

test('weekly comparison bounds Monday weeks and handles empty periods', () => {
    const now = new Date(2026, 0, 7, 12);
    const week = comparePeriod(exercises, [set('a', '2025-12-29'), set('a', '2026-01-04'), set('b', '2025-12-28')], 'weekly', 0, now);
    assert.deepEqual([week.range.start, week.range.end, week.days, week.previousDays], ['2026-01-05', '2026-01-07', 0, 2]);
    assert.deepEqual(week.muscles, []);
});

test('training weeks keep the latest twelve aggregated weeks with muscle exercise-day counts', () => {
    const day = index => {
        const date = new Date(2026, 0, 5 + index * 7);
        return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    };
    const workouts = Array.from({ length: 14 }, (_, index) => set('a', day(index)));
    workouts.push(set('c', day(13)), set('c', day(13)), set('a', day(13)));
    const weeks = getTrainingWeeks(exercises, workouts);
    assert.deepEqual([weeks.length, weeks[0].weekStart, weeks.at(-1).weekStart], [12, '2026-01-19', '2026-04-06']);
    assert.deepEqual([weeks.at(-1).frequency, weeks.at(-1).muscleGroupCounts.chest], [1, 2]);
});

test('progress groups only exercises with history by muscle, ordered by training days', () => {
    const groups = groupProgressExercises([...exercises, { id: 'd', name: 'Delta', muscle: '' }], [
        set('c', '2026-01-01'), set('c', '2026-01-02'), set('a', '2026-01-01'), set('d', '2026-01-01')
    ]);
    assert.deepEqual(groups.map(group => [group.muscle, group.exercises.map(item => [item.exercise.name, item.sessions])]), [
        ['chest', [['Gamma', 2], ['Alpha', 1]]],
        ['other', [['Delta', 1]]]
    ]);
});

test('weight progress is the heaviest set per day, not volume', () => {
    const workouts = [
        set('a', '2026-01-02', { weight: 50, reps: 2 }), set('a', '2026-01-02', { weight: 20, reps: 20 }),
        set('a', '2026-01-01', { weight: 0, reps: 10 })
    ];
    assert.deepEqual(getExerciseProgress(exercises[0], workouts, 'weight'), {
        metric: 'weight', labels: ['2026-01-01', '2026-01-02'], values: [0, 50]
    });
    assert.deepEqual(getExerciseProgress(exercises[0], workouts, 'reps').values, [10, 22]);
});

test('relative progress uses chronological first-three-day baselines and stays finite at zero', () => {
    const workouts = [
        set('a', '2026-01-04', { weight: 40 }), set('a', '2026-01-01', { weight: 10 }),
        set('a', '2026-01-03', { weight: 30 }), set('a', '2026-01-02', { weight: 20 })
    ];
    assert.deepEqual(getExerciseProgress(exercises[0], workouts).values, [50, 100, 150, 200]);
    const zero = getExerciseProgress(exercises[0], [set('a', '2026-01-01', { weight: 0 })]);
    assert.deepEqual(zero.values, [0]);
});

test('unweighted exercises fall back from weight to reps', () => {
    const progress = getExerciseProgress(exercises[1], [set('b', '2026-01-01', { weight: null }), set('b', '2026-01-01', { reps: 5 })], 'weight');
    assert.deepEqual(progress, { metric: 'reps', labels: ['2026-01-01'], values: [15] });
});

test('empty data produces safe empty summaries and progress', () => {
    assert.equal(summarizeWorkouts(exercises, []).days, 0);
    assert.deepEqual(getExerciseProgress(exercises[0], []).values, []);
    assert.deepEqual(groupProgressExercises(exercises, []), []);
    assert.deepEqual(rankSupersets(exercises, []), []);
});

test('last session summary uses only the latest day, with BW for unweighted exercises', () => {
    const workouts = [
        set('a', '2026-11-01', { reps: 12, weight: 90 }),
        set('a', '2026-11-03', { reps: 8, weight: 60 }),
        set('a', '2026-11-03', { reps: 10, weight: 65 }),
        set('b', '2026-11-03', { reps: 12, weight: null })
    ];
    assert.deepEqual(summarizeLastSession(exercises[0], workouts),
        { date: '2026-11-03', sets: 2, repsMin: 8, repsMax: 10, topWeight: 65 });
    assert.equal(summarizeLastSession(exercises[1], workouts).topWeight, null);
    assert.equal(summarizeLastSession(exercises[2], workouts), null);
});

test('trend compares the last value with the first and is absent without a positive start', () => {
    assert.equal(getTrendPercent([100, 50, 112]), 12);
    assert.equal(getTrendPercent([200, 150]), -25);
    assert.equal(getTrendPercent([100]), null);
    assert.equal(getTrendPercent([0, 10]), null);
});

test('weekly stats count current sets and keep weighted and unweighted deltas separate', () => {
    const current = [set('a', '2026-12-01', { weight: 20 }), set('a', '2026-12-02', { weight: 0 }), set('b', '2026-12-02', { weight: null, reps: 12 })];
    const previous = [set('a', '2026-11-24', { weight: 30 }), set('b', '2026-11-25', { weight: null, reps: 12 })];
    assert.deepEqual(summarizeWeekStats(exercises, current, previous), { sets: 3, weightedDelta: -100, unweightedDelta: 0 });
    assert.deepEqual(summarizeWeekStats(exercises, current, []), { sets: 3, weightedDelta: 200, unweightedDelta: 12 });
    assert.deepEqual(summarizeWeekStats(exercises, [], previous), { sets: 0, weightedDelta: -300, unweightedDelta: -12 });
    assert.deepEqual(summarizeWeekStats(exercises, current, [set('gone', '2026-11-24')]),
        { sets: 3, weightedDelta: null, unweightedDelta: null });
});
