import test from 'node:test';
import assert from 'node:assert/strict';

import {
    buildAchievementUnlocks,
    buildXpEntitlements,
    describeLevel,
    groupExerciseSessions,
    selectPreviousBaseline,
    scoreExerciseVolume
} from '../ascend/js/progression.js';

test('level costs grow by one XP per level starting at 250 XP', () => {
    assert.deepEqual(describeLevel(0), { level: 1, rank: 'E', xpIntoLevel: 0, xpForLevel: 250 });
    assert.deepEqual(describeLevel(249), { level: 1, rank: 'E', xpIntoLevel: 249, xpForLevel: 250 });
    assert.deepEqual(describeLevel(250), { level: 2, rank: 'E', xpIntoLevel: 0, xpForLevel: 251 });
    assert.deepEqual(describeLevel(500), { level: 2, rank: 'E', xpIntoLevel: 250, xpForLevel: 251 });
    assert.deepEqual(describeLevel(501), { level: 3, rank: 'E', xpIntoLevel: 0, xpForLevel: 252 });
});

test('rank tiers retain their entry levels at the recalibrated XP thresholds', () => {
    const thresholds = [
        [2286, 10, 'D'],
        [4921, 20, 'C'],
        [9061, 35, 'B'],
        [13426, 50, 'A'],
        [19596, 70, 'S'],
        [29601, 100, 'National'],
        [48276, 150, 'Monarch'],
        [93126, 250, 'Shadow Monarch'],
        [179151, 400, 'Ruler'],
        [328851, 600, 'Absolute']
    ];
    thresholds.forEach(([xp, level, rank], index) => {
        assert.deepEqual(describeLevel(xp), { level, rank, xpIntoLevel: 0, xpForLevel: 249 + level });
        const previous = describeLevel(xp - 1);
        assert.equal(previous.level, level - 1);
        assert.equal(previous.rank, index === 0 ? 'E' : thresholds[index - 1][2]);
    });
});

test('historical XP balances map to higher levels, including beyond Monarch', () => {
    assert.deepEqual(describeLevel(28950), { level: 98, rank: 'S', xpIntoLevel: 44, xpForLevel: 347 });
    assert.deepEqual(describeLevel(588550), { level: 864, rank: 'Absolute', xpIntoLevel: 847, xpForLevel: 1113 });
    assert.deepEqual(describeLevel(48675), { level: 151, rank: 'Monarch', xpIntoLevel: 0, xpForLevel: 400 });
});

test('level description rejects negative or non-numeric XP', () => {
    assert.throws(() => describeLevel(-1), TypeError);
    assert.throws(() => describeLevel('100'), TypeError);
});

test('legacy sets group by training date while explicit sessions remain distinct', () => {
    const sessions = groupExerciseSessions([
        { id: 'legacy-a', exerciseId: 'press', date: '2026-01-02', reps: 5, weight: 50, sequence: 1 },
        { id: 'legacy-b', exerciseId: 'press', date: '2026-01-02', reps: 5, weight: 50, sequence: 2 },
        { id: 'session-one-a', exerciseId: 'press', date: '2026-01-03', sessionId: 'one', reps: 5, weight: 55, sequence: 1 },
        { id: 'session-two-a', exerciseId: 'press', date: '2026-01-03', sessionId: 'two', reps: 5, weight: 60, sequence: 2 }
    ], 'press', { requiresWeight: true });

    assert.deepEqual(sessions.map(session => [session.key, session.sets.length, session.volume]), [
        ['legacy:2026-01-02', 2, 500],
        ['session:one', 1, 275],
        ['session:two', 1, 300]
    ]);
});

test('previous baseline selects the latest eligible session and ignores current or future dates', () => {
    const sessions = [
        { date: '2026-01-01', volume: 300, key: 'legacy:2026-01-01' },
        { date: '2026-01-02', volume: 275, key: 'session:one' },
        { date: '2026-01-03', volume: 999, key: 'session:current' },
        { date: '2026-01-04', volume: 1200, key: 'session:future' }
    ];

    assert.deepEqual(selectPreviousBaseline(sessions, '2026-01-03'), {
        date: '2026-01-02',
        volume: 275,
        key: 'session:one'
    });
});

test('first exposure has no previous-session baseline', () => {
    assert.equal(selectPreviousBaseline([], '2026-01-03'), null);
});

test('completed same-day sessions can be a baseline only before the next session starts', () => {
    const sessions = [
        { date: '2026-01-03', completedAt: '2026-01-03T10:00:00Z', volume: 300, key: 'session:morning' },
        { date: '2026-01-03', completedAt: '2026-01-03T14:00:00Z', volume: 400, key: 'session:afternoon' },
        { date: '2026-01-04', completedAt: '2026-01-04T15:00:00Z', volume: 900, key: 'session:future' }
    ];

    assert.deepEqual(selectPreviousBaseline(sessions, {
        date: '2026-01-03',
        startedAt: '2026-01-03T12:00:00Z'
    }), {
        date: '2026-01-03',
        completedAt: '2026-01-03T10:00:00Z',
        volume: 300,
        key: 'session:morning'
    });
});

test('daily XP awards one workout reward and one reward per distinct matched exercise', () => {
    const awards = buildXpEntitlements([
        {
            date: '2026-01-02',
            completed: true,
            exercises: [
                { exerciseId: 'press', goalMet: true },
                { exerciseId: 'press', goalMet: true },
                { exerciseId: 'row', goalMet: false }
            ]
        },
        {
            date: '2026-01-02',
            completed: true,
            exercises: [
                { exerciseId: 'row', goalMet: true },
                { exerciseId: 'dip', goalMet: true }
            ]
        }
    ]);

    assert.deepEqual(awards, [
        { key: 'day:2026-01-02', date: '2026-01-02', type: 'training-day', amount: 100 },
        { key: 'exercise-day:2026-01-02:dip', date: '2026-01-02', type: 'goal-match', amount: 25 },
        { key: 'exercise-day:2026-01-02:press', date: '2026-01-02', type: 'goal-match', amount: 25 },
        { key: 'exercise-day:2026-01-02:row', date: '2026-01-02', type: 'goal-match', amount: 25 }
    ]);
});

test('unfinished sessions do not create XP entitlements', () => {
    assert.deepEqual(buildXpEntitlements([
        { date: '2026-01-02', completed: false, exercises: [{ exerciseId: 'press', goalMet: true }] }
    ]), []);
});

test('achievement unlock dates follow distinct training days and exercise-day goal matches', () => {
    const sessions = Array.from({ length: 10 }, (_, index) => ({
        date: `2026-02-${String(index + 1).padStart(2, '0')}`,
        completed: true,
        exercises: [
            { exerciseId: `exercise-${index}`, goalMet: true },
            { exerciseId: `exercise-${index}`, goalMet: true }
        ]
    }));

    assert.deepEqual(buildAchievementUnlocks(sessions), [
        { key: 'first-workout', earnedDate: '2026-02-01' },
        { key: 'first-goal-match', earnedDate: '2026-02-01' },
        { key: 'ten-training-days', earnedDate: '2026-02-10' },
        { key: 'ten-goal-matches', earnedDate: '2026-02-10' }
    ]);
});

test('multiple sessions on a date count as one training day and do not duplicate matches', () => {
    const sessions = Array.from({ length: 5 }, (_, index) => ({
        date: `2026-03-0${index + 1}`,
        completed: true,
        exercises: [{ exerciseId: 'press', goalMet: true }]
    }));
    sessions.push({
        date: '2026-03-01',
        completed: true,
        exercises: [{ exerciseId: 'press', goalMet: true }]
    });

    assert.deepEqual(buildAchievementUnlocks(sessions), [
        { key: 'first-workout', earnedDate: '2026-03-01' },
        { key: 'first-goal-match', earnedDate: '2026-03-01' }
    ]);
});

test('v2 rewards lower, equal, higher and first-exposure exercise volume differently', () => {
    assert.deepEqual([90, 100, 110].map(volume => scoreExerciseVolume(volume, 100)),
        [{ outcome: 'lower', amount: 10 }, { outcome: 'matched', amount: 25 }, { outcome: 'increased', amount: 50 }]);
    assert.deepEqual(scoreExerciseVolume(50, null), { outcome: 'baseline', amount: 15 });
    assert.deepEqual(scoreExerciseVolume(50, 0), { outcome: 'baseline', amount: 15 });
    assert.deepEqual(scoreExerciseVolume(null, 100), { outcome: 'unavailable', amount: 0 });
    assert.equal(scoreExerciseVolume(0.1 + 0.2, 0.3).outcome, 'matched');
    assert.equal(scoreExerciseVolume(100.001, 100).outcome, 'increased');
    assert.throws(() => scoreExerciseVolume(-1, 100), TypeError);
});

test('v2 exercise/day entitlements retain only the best reward, including across sessions', () => {
    const sessions = [90, 100, 110, 50].map(volume => ({
        date: '2026-03-01', completed: true,
        exercises: [{ exerciseId: 'press', volume, baseline: 100 }]
    }));
    sessions.push({ date: '2026-03-02', completed: true, exercises: [
        { exerciseId: 'press', volume: 50, baseline: null },
        { exerciseId: 'broken', volume: null, baseline: 100 }
    ] });
    sessions.push({ date: '2026-03-03', completed: true, exercises: [] });
    const awards = buildXpEntitlements(sessions, 'v2');
    assert.deepEqual(awards.map(({ key, amount }) => [key, amount]), [
        ['day:2026-03-01', 100], ['exercise-day:2026-03-01:press', 50],
        ['day:2026-03-02', 100], ['exercise-day:2026-03-02:press', 15]
    ]);
    assert.deepEqual(buildXpEntitlements([{ ...sessions[0], completed: false }], 'v2'), []);
});
