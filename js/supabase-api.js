// Supabase Storage Adapter
// Implements tenant-scoped relational storage operations.

import { getSupabaseClient } from './supabase-client.js';
import { SupabaseAuth } from './supabase-auth.js';
import {
    ascendGoalFromRow,
    ascendSessionFromSnapshot,
    exerciseFromRow,
    exerciseToRow,
    workoutFromRow,
    workoutToRow
} from './supabase-records.js';

const PAGE_SIZE = 1000;
const WRITE_BATCH_SIZE = 500;

export const SupabaseAPI = {
    _throw(error) {
        if (error?.code === 'PGRST106') {
            throw new Error(
                'Expose the progressive_overload schema in the Supabase Data API settings.'
            );
        }
        throw error;
    },

    /**
     * Initialize default rows for the authenticated user.
     * @returns {Promise<void>}
     */
    async initializeUser() {
        const client = await getSupabaseClient();
        const { error } = await client.rpc('initialize_user_data');
        if (error) this._throw(error);
    },

    /**
     * Load the user's current Ascend session, if one exists.
     * @returns {Promise<object|null>}
     */
    async getActiveAscendSession() {
        const userId = SupabaseAuth.getUserId();
        const rows = await this._selectAll(
            'ascend_sessions',
            'id',
            query => query.eq('user_id', userId).eq('source', 'ascend').in('status', ['active', 'review'])
        );
        if (rows.length === 0) return null;
        if (rows.length !== 1) throw new Error('More than one active Ascend session exists.');
        return this.getAscendSession(rows[0].id);
    },

    /**
     * Load the user's most recently completed Ascend session, if one exists.
     * @returns {Promise<object|null>}
     */
    async getLatestCompletedAscendSession() {
        const userId = SupabaseAuth.getUserId();
        const client = await getSupabaseClient();
        const { data, error } = await client
            .from('ascend_sessions')
            .select('id')
            .eq('user_id', userId)
            .eq('source', 'ascend')
            .eq('status', 'completed')
            .order('completed_at', { ascending: false, nullsFirst: false })
            .order('id', { ascending: false })
            .limit(1);
        if (error) this._throw(error);
        if (data.length === 0) return null;
        return this.getAscendSession(data[0].id);
    },

    /**
     * Load a complete authenticated Ascend session snapshot.
     * @param {string} sessionId
     * @returns {Promise<object>}
     */
    async getAscendSession(sessionId) {
        const client = await getSupabaseClient();
        const { data, error } = await client.rpc('ascend_get_session', { p_session_id: sessionId });
        if (error) this._throw(error);
        return ascendSessionFromSnapshot(data);
    },

    /**
     * Preview historical goals without creating a session.
     * @param {{exerciseIds: string[], date: string}} request
     * @returns {Promise<object[]>}
     */
    async getAscendBaselinePreview(request) {
        const client = await getSupabaseClient();
        const { data, error } = await client.rpc('ascend_preview_baselines', {
            p_exercise_ids: request.exerciseIds,
            p_workout_date: request.date
        });
        if (error) this._throw(error);
        return data.map(ascendGoalFromRow);
    },

    /**
     * Start or resume the same Ascend session using a stable session ID.
     * @param {object} request
     * @returns {Promise<object>}
     */
    async startAscendSession(request) {
        const client = await getSupabaseClient();
        const { data, error } = await client.rpc('ascend_start_session', {
            p_session_id: request.sessionId,
            p_workout_date: request.date,
            p_layout: request.layout
        });
        if (error) this._throw(error);
        return ascendSessionFromSnapshot(data);
    },

    /**
     * Save an edited session layout without changing saved sets or frozen goals.
     * @param {object} request
     * @returns {Promise<object>}
     */
    async updateAscendSessionLayout(request) {
        const client = await getSupabaseClient();
        const { data, error } = await client.rpc('ascend_update_session_layout', {
            p_session_id: request.sessionId,
            p_revision: request.revision,
            p_layout: request.layout
        });
        if (error) this._throw(error);
        return ascendSessionFromSnapshot(data);
    },

    /**
     * Persist or acknowledge a single set with the same stable request ID.
     * @param {object} request
     * @returns {Promise<object>}
     */
    async logAscendSet(request) {
        const client = await getSupabaseClient();
        const { data, error } = await client.rpc('ascend_log_set', {
            p_session_id: request.sessionId,
            p_group_id: request.groupId,
            p_request_id: request.requestId,
            p_exercise_id: request.exerciseId,
            p_reps: request.reps,
            p_weight: request.weight,
            p_revision: request.revision
        });
        if (error) this._throw(error);
        return { workout: workoutFromRow(data.workout), revision: data.revision };
    },

    /**
     * Undo one saved set, acknowledging retries with the same operation ID.
     * @param {object} request
     * @returns {Promise<object>}
     */
    async undoAscendSet(request) {
        const client = await getSupabaseClient();
        const { data, error } = await client.rpc('ascend_undo_set', {
            p_session_id: request.sessionId,
            p_workout_id: request.workoutId,
            p_request_id: request.requestId,
            p_revision: request.revision
        });
        if (error) this._throw(error);
        return ascendSessionFromSnapshot(data);
    },

    async _transitionAscendSession(functionName, sessionId, revision) {
        const client = await getSupabaseClient();
        const { data, error } = await client.rpc(functionName, {
            p_session_id: sessionId,
            p_revision: revision
        });
        if (error) this._throw(error);
        return ascendSessionFromSnapshot(data);
    },

    /**
     * Enter the final session review.
     * @param {string} sessionId
     * @param {number} revision
     * @returns {Promise<object>}
     */
    async reviewAscendSession(sessionId, revision) {
        return this._transitionAscendSession('ascend_review_session', sessionId, revision);
    },

    /**
     * Return a reviewed session to training.
     * @param {string} sessionId
     * @param {number} revision
     * @returns {Promise<object>}
     */
    async returnToAscendTraining(sessionId, revision) {
        return this._transitionAscendSession('ascend_return_to_training', sessionId, revision);
    },

    /**
     * Finish a reviewed session and persist its awards.
     * @param {string} sessionId
     * @param {number} revision
     * @returns {Promise<object>}
     */
    async finishAscendSession(sessionId, revision) {
        return this._transitionAscendSession('ascend_finish_session', sessionId, revision);
    },

    /**
     * Delete an unfinished session and the sets logged in it.
     * @param {string} sessionId
     * @param {number} revision
     * @returns {Promise<void>}
     */
    async deleteAscendSession(sessionId, revision) {
        const client = await getSupabaseClient();
        const { error } = await client.rpc('ascend_delete_session', {
            p_session_id: sessionId,
            p_revision: revision
        });
        if (error) this._throw(error);
    },

    /**
     * Preview historical progression and legacy-day changes without writing data.
     * @returns {Promise<object>}
     */
    async getAscendProgressionPreview() {
        const client = await getSupabaseClient();
        const { data, error } = await client.rpc('ascend_preview_progression');
        if (error) this._throw(error);
        return data;
    },

    /**
     * Accept a fresh before/after review of the new progression rules.
     * @param {string} fingerprint
     * @returns {Promise<object>}
     */
    async acceptAscendProgressionRules(fingerprint) {
        const client = await getSupabaseClient();
        const { data, error } = await client.rpc('ascend_accept_progression_rules', { p_fingerprint: fingerprint });
        if (error) this._throw(error);
        return data;
    },

    /**
     * Equip an earned cosmetic title, or clear the current title.
     * @param {string|null} title
     * @returns {Promise<object>}
     */
    async equipAscendTitle(title) {
        const client = await getSupabaseClient();
        const { data, error } = await client.rpc('ascend_equip_title', { p_title: title });
        if (error) this._throw(error);
        return data;
    },

    /**
     * Explicitly finalize reviewed legacy training days and reconcile progression.
     * @param {Array<{date: string, fingerprint: string}>} days
     * @returns {Promise<object>}
     */
    async finalizeAscendLegacyDays(days) {
        const client = await getSupabaseClient();
        const { data, error } = await client.rpc('ascend_finalize_legacy_days', { p_days: days });
        if (error) this._throw(error);
        return data;
    },

    /**
     * Select every matching row without PostgREST truncation.
     * @param {string} table
     * @param {string} columns
     * @param {function} configure
     * @returns {Promise<array>}
     */
    async _selectAll(table, columns, configure = query => query, orderColumns = ['id']) {
        const rows = [];
        const client = await getSupabaseClient();
        for (let from = 0; ; from += PAGE_SIZE) {
            let query = client
                .from(table)
                .select(columns)
                .range(from, from + PAGE_SIZE - 1);
            query = configure(query);
            orderColumns.forEach(column => {
                query = query.order(column);
            });
            const { data, error } = await query;
            if (error) this._throw(error);
            rows.push(...data);
            if (data.length < PAGE_SIZE) break;
        }
        return rows;
    },

    async _upsertBatches(table, rows) {
        const client = await getSupabaseClient();
        for (let i = 0; i < rows.length; i += WRITE_BATCH_SIZE) {
            const { error } = await client
                .from(table)
                .upsert(rows.slice(i, i + WRITE_BATCH_SIZE), {
                    onConflict: 'user_id,id'
                });
            if (error) this._throw(error);
        }
    },

    async _deleteIds(table, userId, ids) {
        const client = await getSupabaseClient();
        for (let i = 0; i < ids.length; i += WRITE_BATCH_SIZE) {
            const { error } = await client
                .from(table)
                .delete()
                .eq('user_id', userId)
                .in('id', ids.slice(i, i + WRITE_BATCH_SIZE));
            if (error) this._throw(error);
        }
    },

    async getExercises() {
        const userId = SupabaseAuth.getUserId();
        const rows = await this._selectAll(
            'exercises',
            '*',
            query => query.eq('user_id', userId),
            ['name', 'id']
        );
        return { exercises: rows.map(exerciseFromRow) };
    },

    async _assertExercisesUnused(userId, ids) {
        if (ids.length === 0) return;
        const client = await getSupabaseClient();
        const { data, error } = await client
            .from('workouts')
            .select('exercise_id')
            .eq('user_id', userId)
            .in('exercise_id', ids)
            .limit(1);
        if (error) this._throw(error);
        if (data.length > 0) {
            throw new Error('Cannot delete an exercise that has logged workouts.');
        }
    },

    /**
     * Insert or update the given exercises only.
     * @param {array} exercises
     * @returns {Promise<void>}
     */
    async upsertExercises(exercises) {
        const userId = SupabaseAuth.getUserId();
        await this._upsertBatches('exercises', exercises.map(exercise => exerciseToRow(exercise, userId)));
    },

    /**
     * Delete exercises by id; refuses when any has logged workouts.
     * @param {array} ids
     * @returns {Promise<void>}
     */
    async deleteExercises(ids) {
        const userId = SupabaseAuth.getUserId();
        await this._assertExercisesUnused(userId, ids);
        await this._deleteIds('exercises', userId, ids);
    },

    _monthBounds(date) {
        const year = date.getFullYear();
        const month = date.getMonth();
        const start = `${year}-${String(month + 1).padStart(2, '0')}-01`;
        const next = new Date(year, month + 1, 1);
        const end = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}-01`;
        return { start, end };
    },

    async getWorkouts(date) {
        const { start, end } = this._monthBounds(date);
        const workouts = await this.getWorkoutsInRange(
            new Date(`${start}T00:00:00`),
            new Date(new Date(`${end}T00:00:00`).getTime() - 86400000)
        );
        return { workouts };
    },

    /**
     * Insert or update the given workouts only.
     * @param {array} workouts
     * @returns {Promise<void>}
     */
    async upsertWorkouts(workouts) {
        const userId = SupabaseAuth.getUserId();
        await this._upsertBatches('workouts', workouts.map(workout => workoutToRow(workout, userId)));
    },

    /**
     * Delete workouts by id.
     * @param {array} ids
     * @returns {Promise<void>}
     */
    async deleteWorkouts(ids) {
        await this._deleteIds('workouts', SupabaseAuth.getUserId(), ids);
    },

    /**
     * Load all saved workouts for the authenticated user.
     * @returns {Promise<array>}
     */
    async getAllWorkouts() {
        const userId = SupabaseAuth.getUserId();
        const rows = await this._selectAll(
            'workouts',
            '*',
            query => query.eq('user_id', userId),
            ['workout_date', 'sequence', 'id']
        );
        return rows.map(workoutFromRow);
    },

    async getWorkoutsInRange(startDate, endDate) {
        const userId = SupabaseAuth.getUserId();
        const start = this._dateString(startDate);
        const end = this._dateString(endDate);
        const rows = await this._selectAll(
            'workouts',
            '*',
            query => query
                .eq('user_id', userId)
                .gte('workout_date', start)
                .lte('workout_date', end),
            ['workout_date', 'sequence', 'id']
        );
        return rows.map(workoutFromRow);
    },

    /**
     * Sum active, persisted training XP events (excluding achievements) in an inclusive date range.
     * @param {Date} startDate
     * @param {Date} endDate
     * @returns {Promise<number>}
     */
    async getAscendTrainingXp(startDate, endDate) {
        const userId = SupabaseAuth.getUserId();
        const rows = await this._selectAll(
            'ascend_xp_events',
            'amount',
            query => query
                .eq('user_id', userId)
                .eq('is_active', true)
                .in('event_type', ['training-day', 'goal-match', 'exercise-performance'])
                .gte('workout_date', this._dateString(startDate))
                .lte('workout_date', this._dateString(endDate)),
            ['event_key']
        );
        return rows.reduce((sum, row) => sum + row.amount, 0);
    },

    _dateString(date) {
        return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    },

    async getStatsSummary() {
        const userId = SupabaseAuth.getUserId();
        const rows = await this._selectAll(
            'workouts',
            '*',
            query => query.eq('user_id', userId),
            ['workout_date', 'sequence', 'id']
        );
        const allWorkouts = rows.map(workoutFromRow);
        return {
            content: {
                generated: new Date().toISOString(),
                workouts: allWorkouts.map(workout => {
                    const entry = {
                        e: workout.exerciseId,
                        d: workout.date,
                        r: workout.reps,
                        w: workout.weight,
                        seq: workout.sequence
                    };
                    if (workout.supersetGroupId) entry.g = workout.supersetGroupId;
                    return entry;
                })
            }
        };
    }
};
