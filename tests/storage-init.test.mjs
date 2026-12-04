import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = {};

const { SupabaseAPI } = await import('../js/supabase-api.js');
const { SupabaseAuth } = await import('../js/supabase-auth.js');
const { Storage } = await import('../js/storage.js');

test('companion initialization does not migrate shared legacy workout sequences', async t => {
    const originals = {
        initializeUser: SupabaseAPI.initializeUser,
        loadExercises: Storage.loadExercises,
        loadCurrentMonthWorkouts: Storage.loadCurrentMonthWorkouts,
        migrateSequenceNumbers: Storage.migrateSequenceNumbers
    };
    let migrations = 0;

    SupabaseAPI.initializeUser = async () => {};
    Storage.loadExercises = async () => {};
    Storage.loadCurrentMonthWorkouts = async () => {};
    Storage.migrateSequenceNumbers = async () => { migrations += 1; };
    t.after(() => {
        SupabaseAPI.initializeUser = originals.initializeUser;
        Storage.loadExercises = originals.loadExercises;
        Storage.loadCurrentMonthWorkouts = originals.loadCurrentMonthWorkouts;
        Storage.migrateSequenceNumbers = originals.migrateSequenceNumbers;
    });

    await Storage.initialize({ migrateSequences: false });
    assert.equal(migrations, 0);

    await Storage.initialize();
    assert.equal(migrations, 1);
});

test('complete shared history is tenant-scoped and mapped without a date cutoff', async t => {
    const originalSelect = SupabaseAPI._selectAll;
    const originalSession = SupabaseAuth.session;
    t.after(() => {
        SupabaseAPI._selectAll = originalSelect;
        SupabaseAuth.session = originalSession;
    });
    SupabaseAuth.session = { user: { id: 'user-1' } };
    SupabaseAPI._selectAll = async (table, columns, configure) => {
        assert.equal(table, 'workouts');
        const filters = [];
        configure({ eq(column, value) { filters.push([column, value]); return this; } });
        assert.deepEqual(filters, [['user_id', 'user-1']]);
        return [
            { id: 'old', exercise_id: 'press', workout_date: '2021-01-02', reps: 5, weight: 20, sequence: 1 },
            { id: 'recent', exercise_id: 'press', workout_date: '2026-01-02', reps: 8, weight: 25, sequence: 1 }
        ];
    };

    const workouts = await Storage.getAllWorkouts();
    assert.deepEqual(workouts.map(workout => workout.date), ['2021-01-02', '2026-01-02']);
});

test('weekly training XP reads only active non-achievement events in the date range', async t => {
    const originalSelect = SupabaseAPI._selectAll;
    const originalSession = SupabaseAuth.session;
    t.after(() => {
        SupabaseAPI._selectAll = originalSelect;
        SupabaseAuth.session = originalSession;
    });
    SupabaseAuth.session = { user: { id: 'user-1' } };
    SupabaseAPI._selectAll = async (table, columns, configure) => {
        assert.equal(table, 'ascend_xp_events');
        const filters = [];
        const query = {};
        ['eq', 'in', 'gte', 'lte'].forEach(name => {
            query[name] = (column, value) => { filters.push([name, column, value]); return query; };
        });
        configure(query);
        assert.deepEqual(filters, [
            ['eq', 'user_id', 'user-1'],
            ['eq', 'is_active', true],
            ['in', 'event_type', ['training-day', 'goal-match', 'exercise-performance']],
            ['gte', 'workout_date', '2026-11-30'],
            ['lte', 'workout_date', '2026-12-04']
        ]);
        return [{ amount: 100 }, { amount: 25 }];
    };

    assert.equal(await Storage.getAscendTrainingXp(new Date(2026, 10, 30), new Date(2026, 11, 4, 9)), 125);
    SupabaseAPI._selectAll = async () => { throw new Error('XP unavailable'); };
    await assert.rejects(Storage.getAscendTrainingXp(new Date(), new Date()), /XP unavailable/);
});
