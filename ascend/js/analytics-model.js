// Pure analytics calculations; rankings retain the original distinct-day semantics.

import { aggregateByWeek, calculateProgressPercentage } from '../../js/chart-helpers.js';
import { summarizeSession } from './volume.js';

function dateKey(date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function inRange(workout, { start = '', end = '' } = {}) {
    return (!start || workout.date >= start) && (!end || workout.date <= end);
}

/**
 * Get inclusive local calendar bounds, clamping forward navigation to today.
 * @param {'weekly'|'monthly'|'overall'} period
 * @param {number} offset Nonpositive calendar offset.
 * @param {Date} now
 * @returns {{start: string, end: string, canNext: boolean}}
 */
export function getPeriodRange(period, offset = 0, now = new Date()) {
    const today = dateKey(now);
    offset = Math.min(0, offset);
    if (period === 'overall') return { start: '', end: today, canNext: false };
    let start;
    let end;
    if (period === 'monthly') {
        start = new Date(now.getFullYear(), now.getMonth() + offset, 1);
        end = new Date(start.getFullYear(), start.getMonth() + 1, 0);
    } else {
        start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7) + offset * 7);
        end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6);
    }
    return { start: dateKey(start), end: dateKey(end) < today ? dateKey(end) : today, canNext: offset < 0 };
}

/**
 * Resolve the original rolling ranking period's inclusive lower bound.
 * @param {string} period
 * @param {Date} now
 * @returns {string}
 */
export function getRankingStart(period, now = new Date()) {
    const months = { '1m': 1, '3m': 3, '6m': 6, '1y': 12 }[period];
    if (!months) return '';
    const start = new Date(now);
    start.setMonth(start.getMonth() - months);
    return dateKey(start);
}

function ranked(rows) {
    rows.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
    const counts = [...new Set(rows.map(row => row.count))];
    return rows.map(row => ({ ...row, tier: counts.indexOf(row.count) }));
}

/**
 * Rank known exercises by distinct dates, with alphabetical ties and shared tiers.
 * @param {Array<object>} exercises
 * @param {Array<object>} workouts
 * @param {{start?: string, end?: string, muscle?: string}} filters
 * @returns {Array<object>}
 */
export function rankExercises(exercises, workouts, filters = {}) {
    const byId = new Map(exercises.map(exercise => [exercise.id, exercise]));
    const days = new Map();
    workouts.forEach(workout => {
        const exercise = byId.get(workout.exerciseId);
        if (!exercise || !inRange(workout, filters) || (filters.muscle && exercise.muscle !== filters.muscle)) return;
        if (!days.has(exercise.id)) days.set(exercise.id, new Set());
        days.get(exercise.id).add(workout.date);
    });
    return ranked([...days].map(([id, dates]) => ({
        id, name: byId.get(id).name, muscle: byId.get(id).muscle, count: dates.size
    })));
}

/**
 * Rank name-sorted superset combinations, retaining date/group drilldown identities.
 * @param {Array<object>} exercises
 * @param {Array<object>} workouts
 * @param {{start?: string, end?: string}} filters Muscle selection intentionally ignored.
 * @returns {Array<object>}
 */
export function rankSupersets(exercises, workouts, filters = {}) {
    const byId = new Map(exercises.map(exercise => [exercise.id, exercise]));
    const groups = new Map();
    workouts.forEach(workout => {
        if (!workout.supersetGroupId || !byId.has(workout.exerciseId) || !inRange(workout, filters)) return;
        const key = `${workout.date}|${workout.supersetGroupId}`;
        if (!groups.has(key)) groups.set(key, { date: workout.date, groupId: workout.supersetGroupId, ids: new Set() });
        groups.get(key).ids.add(workout.exerciseId);
    });
    const combinations = new Map();
    groups.forEach(({ date, groupId, ids }) => {
        if (ids.size < 2) return;
        const name = [...ids].map(id => byId.get(id).name).sort((a, b) => a.localeCompare(b)).join(' + ');
        if (!combinations.has(name)) combinations.set(name, { days: new Set(), occurrences: [] });
        combinations.get(name).days.add(date);
        combinations.get(name).occurrences.push({ date, groupId });
    });
    return ranked([...combinations].map(([name, combo]) => ({
        name, muscle: null, count: combo.days.size, occurrences: combo.occurrences
    })));
}

function volumeDatasets(exercises, workouts, labels) {
    const byId = new Map(exercises.map(exercise => [exercise.id, exercise]));
    const totals = [new Map(), new Map()];
    const present = [false, false];
    workouts.forEach(workout => {
        const exercise = byId.get(workout.exerciseId);
        if (!exercise) return;
        const index = exercise.requiresWeight ? 0 : 1;
        present[index] = true;
        const value = exercise.requiresWeight ? workout.reps * (workout.weight || 0) : workout.reps;
        totals[index].set(workout.date, (totals[index].get(workout.date) || 0) + value);
    });
    return ['Volume (kg-reps)', 'Reps (unweighted)'].flatMap((label, index) => present[index]
        ? [{ label, values: labels.map(date => totals[index].get(date) || 0) }] : []);
}

/**
 * Build all-history exercise or exact-occurrence superset volume with separate units.
 * @param {Array<object>} exercises
 * @param {Array<object>} workouts
 * @param {{id?: string, occurrences?: Array<{date: string, groupId: string}>}} row
 * @returns {{labels: string[], datasets: Array<object>}}
 */
export function getVolumeSeries(exercises, workouts, row) {
    const keys = new Set((row.occurrences || []).map(item => `${item.date}|${item.groupId}`));
    const selected = workouts.filter(workout => row.id
        ? workout.exerciseId === row.id
        : keys.has(`${workout.date}|${workout.supersetGroupId}`));
    const labels = [...new Set(selected.map(workout => workout.date))].sort();
    return { labels, datasets: volumeDatasets(exercises, selected, labels) };
}

/**
 * Summarize an exercise's most recent training day.
 * @param {object} exercise
 * @param {Array<object>} workouts
 * @returns {{date: string, sets: number, repsMin: number, repsMax: number, topWeight: number|null}|null}
 */
export function summarizeLastSession(exercise, workouts) {
    const sets = workouts.filter(workout => workout.exerciseId === exercise.id);
    if (!sets.length) return null;
    const date = sets.reduce((latest, workout) => workout.date > latest ? workout.date : latest, '');
    const lastSets = sets.filter(workout => workout.date === date);
    const reps = lastSets.map(workout => workout.reps);
    return {
        date,
        sets: lastSets.length,
        repsMin: Math.min(...reps),
        repsMax: Math.max(...reps),
        topWeight: exercise.requiresWeight ? Math.max(...lastSets.map(workout => workout.weight || 0)) : null
    };
}

/**
 * Percent change from the first to the last value, rounded.
 * @param {number[]} values
 * @returns {number|null} Null with fewer than two values or a nonpositive start.
 */
export function getTrendPercent(values) {
    if (values.length < 2 || values[0] <= 0) return null;
    return Math.round((values[values.length - 1] - values[0]) / values[0] * 100);
}

/**
 * Summarize training days and muscle exercise-days within a date range.
 * @param {Array<object>} exercises
 * @param {Array<object>} workouts
 * @param {{start?: string, end?: string}} range
 * @returns {{days: number, unknownSets: number, muscles: Array<object>, weeks: Array<object>}}
 */
export function summarizeWorkouts(exercises, workouts, range = {}) {
    const byId = new Map(exercises.map(exercise => [exercise.id, exercise]));
    const selected = workouts.filter(workout => inRange(workout, range));
    const muscles = new Map();
    let unknownSets = 0;
    const enriched = selected.map(workout => {
        const exercise = byId.get(workout.exerciseId);
        if (!exercise) {
            unknownSets++;
            return { ...workout, weight: 0 };
        }
        const name = exercise.muscle || 'other';
        if (!muscles.has(name)) muscles.set(name, { days: new Set(), occurrences: new Set() });
        muscles.get(name).days.add(workout.date);
        muscles.get(name).occurrences.add(`${workout.date}|${workout.exerciseId}`);
        return { ...workout, muscle: name, exerciseName: exercise.name, weight: exercise.requiresWeight ? workout.weight : 0 };
    });
    return {
        days: new Set(selected.map(workout => workout.date)).size,
        unknownSets,
        muscles: [...muscles].sort(([a], [b]) => a.localeCompare(b)).map(([name, values]) => ({
            name, sessions: values.days.size, exercises: values.occurrences.size
        })),
        weeks: aggregateByWeek(enriched)
    };
}

/**
 * Summarize this week's sets and volume changes against the previous week.
 * Weighted (kg-reps) and unweighted (reps) deltas stay separate; null when unavailable exercises prevent a reliable total.
 * @param {Array<object>} exercises
 * @param {Array<object>} currentWorkouts
 * @param {Array<object>} previousWorkouts
 * @returns {{sets: number, weightedDelta: number|null, unweightedDelta: number|null}}
 */
export function summarizeWeekStats(exercises, currentWorkouts, previousWorkouts) {
    const current = summarizeSession(exercises, currentWorkouts);
    const previous = summarizeSession(exercises, previousWorkouts);
    const delta = key => current[key] === null || previous[key] === null ? null : current[key] - previous[key];
    return {
        sets: current.setCount,
        weightedDelta: delta('weightedVolume'),
        unweightedDelta: delta('unweightedReps')
    };
}

/**
 * Compare a navigated calendar week/month with the immediately preceding one.
 * Muscles are sorted by sessions, matching the main app's sessions-per-muscle card.
 * @param {Array<object>} exercises
 * @param {Array<object>} workouts
 * @param {'weekly'|'monthly'} period
 * @param {number} offset Nonpositive calendar offset.
 * @param {Date} now
 * @returns {{range: object, days: number, previousDays: number, totalSessions: number, muscles: Array<object>}}
 */
export function comparePeriod(exercises, workouts, period, offset = 0, now = new Date()) {
    const range = getPeriodRange(period, offset, now);
    const current = summarizeWorkouts(exercises, workouts, range);
    const previous = summarizeWorkouts(exercises, workouts, getPeriodRange(period, Math.min(0, offset) - 1, now));
    const before = new Map(previous.muscles.map(muscle => [muscle.name, muscle]));
    return {
        range,
        days: current.days,
        previousDays: previous.days,
        totalSessions: current.muscles.reduce((sum, muscle) => sum + muscle.sessions, 0),
        muscles: current.muscles
            .map(muscle => ({
                ...muscle,
                previousSessions: before.get(muscle.name)?.sessions || 0,
                previousExercises: before.get(muscle.name)?.exercises || 0
            }))
            .sort((a, b) => b.sessions - a.sessions || a.name.localeCompare(b.name))
    };
}

/**
 * Get the latest aggregated training weeks with per-muscle exercise/day counts.
 * @param {Array<object>} exercises
 * @param {Array<object>} workouts
 * @param {number} limit
 * @returns {Array<object>}
 */
export function getTrainingWeeks(exercises, workouts, limit = 12) {
    return summarizeWorkouts(exercises, workouts).weeks.slice(-limit);
}

/**
 * Group exercises with history by muscle, ordering exercises by distinct training days.
 * @param {Array<object>} exercises
 * @param {Array<object>} workouts
 * @returns {Array<{muscle: string, exercises: Array<{exercise: object, sessions: number}>}>}
 */
export function groupProgressExercises(exercises, workouts) {
    const days = new Map();
    workouts.forEach(workout => {
        if (!days.has(workout.exerciseId)) days.set(workout.exerciseId, new Set());
        days.get(workout.exerciseId).add(workout.date);
    });
    const groups = new Map();
    exercises.filter(exercise => days.has(exercise.id)).forEach(exercise => {
        const muscle = exercise.muscle || 'other';
        if (!groups.has(muscle)) groups.set(muscle, []);
        groups.get(muscle).push({ exercise, sessions: days.get(exercise.id).size });
    });
    return [...groups].sort(([a], [b]) => a.localeCompare(b)).map(([muscle, items]) => ({
        muscle,
        exercises: items.sort((a, b) => b.sessions - a.sessions || a.exercise.name.localeCompare(b.exercise.name))
    }));
}

/**
 * Build one exercise's all-history daily progress.
 * Relative uses daily volume (reps for unweighted) against the first-three-training-day baseline;
 * weight is the heaviest set per day; reps are daily totals. Unweighted exercises have no weight metric.
 * @param {object} exercise
 * @param {Array<object>} workouts
 * @param {'relative'|'weight'|'reps'} metric
 * @returns {{metric: string, labels: string[], values: number[]}}
 */
export function getExerciseProgress(exercise, workouts, metric = 'relative') {
    if (metric === 'weight' && !exercise.requiresWeight) metric = 'reps';
    const days = new Map();
    workouts.filter(workout => workout.exerciseId === exercise.id).forEach(workout => {
        if (!days.has(workout.date)) days.set(workout.date, []);
        days.get(workout.date).push(workout);
    });
    const labels = [...days.keys()].sort();
    const daily = labels.map(date => days.get(date));
    const values = metric === 'weight'
        ? daily.map(sets => Math.max(...sets.map(set => set.weight || 0)))
        : metric === 'reps'
            ? daily.map(sets => sets.reduce((sum, set) => sum + set.reps, 0))
            : calculateProgressPercentage(daily.map(sets => sets.reduce((sum, set) =>
                sum + (exercise.requiresWeight ? set.reps * (set.weight || 0) : set.reps), 0)));
    return { metric, labels, values };
}
