import test from 'node:test';
import assert from 'node:assert/strict';

import {
    ascendSessionFromSnapshot,
    exerciseFromRow,
    exerciseToRow,
    templateFromRow,
    templateToRow,
    workoutFromRow,
    workoutToRow
} from '../js/supabase-records.js';

const userId = '11111111-1111-1111-1111-111111111111';

test('Ascend session snapshot maps frozen goals and saved workout metadata', () => {
    const snapshot = ascendSessionFromSnapshot({
        session: {
            id: 'session-1',
            workout_date: '2026-01-02',
            status: 'active',
            revision: 3,
            layout: [{ id: 'pair', type: 'superset', exerciseIds: ['press', 'pull'] }],
            started_at: '2026-01-02T10:00:00Z',
            completed_at: null
        },
        goals: [{
            exercise_id: 'press',
            metric: 'kg-reps',
            goal_volume: '500.5',
            baseline_date: '2025-12-30',
            baseline_session_key: 'legacy:2025-12-30'
        }],
        workouts: [{
            id: 'set-1',
            exercise_id: 'press',
            workout_date: '2026-01-02',
            reps: 5,
            weight: '50',
            sequence: 1,
            session_id: 'session-1',
            superset_group_id: 'session-1:pair',
            source: 'ascend'
        }]
    });

    assert.deepEqual(snapshot.goals, [{
        exerciseId: 'press',
        metric: 'kg-reps',
        goalVolume: 500.5,
        baselineDate: '2025-12-30',
        baselineSessionKey: 'legacy:2025-12-30'
    }]);
    assert.equal(snapshot.session.revision, 3);
    assert.equal(snapshot.session.date, '2026-01-02');
    assert.equal(snapshot.session.completionXpAwarded, null);
    assert.equal(snapshot.workouts[0].weight, 50);
    assert.equal(snapshot.workouts[0].supersetGroupId, 'session-1:pair');
});

test('Ascend session snapshot maps the saved XP receipt without guessing an older receipt', () => {
    for (const [receipt, expected] of [[125, 125], [0, 0], [null, null], [undefined, null]]) {
        const snapshot = ascendSessionFromSnapshot({
            session: { completion_xp_awarded: receipt },
            goals: [],
            workouts: []
        });

        assert.equal(snapshot.session.completionXpAwarded, expected);
    }
});

test('Ascend maps the immutable reward breakdown and leaves legacy breakdowns unavailable', () => {
    const rewards = { totalXp: 240, essence: 1, xpLines: [
        { key: 'exercise-day:2026-01-02:press', label: 'Increased volume', amount: 25 }
    ], achievements: [{ key: 'first-workout', name: 'Strong start', xp: 100, essence: 1 }] };
    for (const receipt of [rewards, null]) {
        const snapshot = ascendSessionFromSnapshot({ session: { completion_rewards: receipt }, goals: [], workouts: [] });
        assert.deepEqual(snapshot.session.completionRewards, receipt);
    }
});

test('exercise mapping preserves optional progress fields', () => {
    const exercise = {
        id: 'exercise-1',
        name: 'Bench Press',
        equipmentType: 'barbell',
        muscle: 'chest',
        requiresWeight: true,
        lastSets: [{ reps: 5, weight: 100 }],
        lastDate: '2026-09-28'
    };

    const row = exerciseToRow(exercise, userId);

    assert.deepEqual(row, {
        user_id: userId,
        id: 'exercise-1',
        name: 'Bench Press',
        equipment_type: 'barbell',
        muscle: 'chest',
        requires_weight: true,
        extra_fields: {},
        last_sets: [{ reps: 5, weight: 100 }],
        last_date: '2026-09-28'
    });
    assert.deepEqual(exerciseFromRow(row), exercise);
});

test('workout mapping preserves all optional metadata', () => {
    const workout = {
        id: 'workout-1',
        exerciseId: 'exercise-1',
        date: '2026-09-28',
        reps: 8,
        weight: 82.5,
        sequence: 3,
        sessionId: 'session-1',
        plannedSetId: 'set-1',
        supersetGroupId: 'group-1',
        supersetRound: 2,
        source: 'planner',
        supersetExercises: ['exercise-1', 'exercise-2']
    };

    const row = workoutToRow(workout, userId);

    assert.deepEqual(row, {
        user_id: userId,
        id: 'workout-1',
        exercise_id: 'exercise-1',
        workout_date: '2026-09-28',
        reps: 8,
        weight: 82.5,
        sequence: 3,
        extra_fields: {},
        session_id: 'session-1',
        planned_set_id: 'set-1',
        superset_group_id: 'group-1',
        superset_round: 2,
        source: 'planner',
        superset_exercises: ['exercise-1', 'exercise-2']
    });
    assert.deepEqual(workoutFromRow(row), workout);
});

test('workout mapping omits absent optional metadata and preserves null weight', () => {
    const workout = {
        id: 'workout-2',
        exerciseId: 'exercise-2',
        date: '2026-09-28',
        reps: 12,
        weight: null,
        sequence: 1
    };

    const row = workoutToRow(workout, userId);

    assert.equal(row.weight, null);
    assert.equal(row.session_id, null);
    assert.equal(row.superset_group_id, null);
    assert.deepEqual(workoutFromRow(row), workout);
});

test('template mapping preserves nested JSON rows', () => {
    const template = {
        id: 'template-1',
        name: 'Push Day',
        rows: [{
            id: 'row-1',
            type: 'single',
            exerciseId: 'exercise-1',
            sets: [{ id: 'set-1', reps: 8, weight: 80 }]
        }]
    };

    const row = templateToRow(template, userId);

    assert.deepEqual(row, {
        user_id: userId,
        id: 'template-1',
        name: 'Push Day',
        rows: template.rows,
        extra_fields: {}
    });
    assert.deepEqual(templateFromRow(row), template);
});

test('record mappings round-trip unknown legacy fields through extra_fields', () => {
    const workout = {
        id: 'workout-extra',
        exerciseId: 'exercise-1',
        date: '2026-09-28',
        reps: 6,
        weight: 90,
        sequence: 1,
        tempo: '3-1-1'
    };

    const row = workoutToRow(workout, userId);

    assert.deepEqual(row.extra_fields, { tempo: '3-1-1' });
    assert.deepEqual(workoutFromRow(row), workout);
});
