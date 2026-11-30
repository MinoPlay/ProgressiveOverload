// Pure analytics calculations; rankings retain the original distinct-day semantics.

import {
    aggregateByWeek,
    calculateProgressPercentage,
    estimate1RM,
    findPersonalRecords
} from '../../js/chart-helpers.js';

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
 * Summarize training days, muscle exercise-days, activity and distinct volume units.
 * @param {Array<object>} exercises
 * @param {Array<object>} workouts
 * @param {{start?: string, end?: string}} range
 * @returns {object}
 */
export function summarizeWorkouts(exercises, workouts, range = {}) {
    const byId = new Map(exercises.map(exercise => [exercise.id, exercise]));
    const selected = workouts.filter(workout => inRange(workout, range));
    const muscles = new Map();
    let weightedVolume = 0;
    let unweightedReps = 0;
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
        if (exercise.requiresWeight) weightedVolume += workout.reps * (workout.weight || 0);
        else unweightedReps += workout.reps;
        return { ...workout, muscle: name, exerciseName: exercise.name, weight: exercise.requiresWeight ? workout.weight : 0 };
    });
    return {
        days: new Set(selected.map(workout => workout.date)).size,
        sets: selected.length,
        exercises: new Set(selected.filter(workout => byId.has(workout.exerciseId)).map(workout => workout.exerciseId)).size,
        reps: selected.reduce((sum, workout) => sum + workout.reps, 0),
        weightedVolume,
        unweightedReps,
        unknownSets,
        muscles: [...muscles].sort(([a], [b]) => a.localeCompare(b)).map(([name, values]) => ({
            name, sessions: values.days.size, exercises: values.occurrences.size
        })),
        weeks: aggregateByWeek(enriched),
        activity: [...new Set(selected.map(workout => workout.date))].sort().map(date => ({
            date, sets: selected.filter(workout => workout.date === date).length
        }))
    };
}

/**
 * Build daily exercise/muscle progress, normalizing each exercise before averaging.
 * Relative values use the shared first-three-training-days baseline helper.
 * @param {Array<object>} exercises
 * @param {Array<object>} workouts
 * @param {{exerciseId?: string, muscle?: string, metric?: string, start?: string, end?: string}} options
 * @returns {{labels: string[], datasets: Array<object>, records: Array<object>, estimated1RM: number}}
 */
export function getProgressSeries(exercises, workouts, options = {}) {
    const { exerciseId = '', muscle = '', metric = 'relative' } = options;
    const chosen = exercises.filter(exercise => exerciseId ? exercise.id === exerciseId : !muscle || (exercise.muscle || 'other') === muscle);
    const ids = new Set(chosen.map(exercise => exercise.id));
    const selected = workouts.filter(workout => ids.has(workout.exerciseId) && inRange(workout, options));
    const labels = [...new Set(selected.map(workout => workout.date))].sort();
    let datasets = [];
    if (labels.length && metric === 'relative') {
        const byDate = new Map();
        chosen.forEach(exercise => {
            const series = getVolumeSeries([exercise], selected, { id: exercise.id });
            const values = calculateProgressPercentage(series.datasets[0]?.values || []);
            series.labels.forEach((date, index) => {
                if (!byDate.has(date)) byDate.set(date, []);
                byDate.get(date).push(values[index]);
            });
        });
        datasets = [{ label: 'Progress (% of baseline)', values: labels.map(date => {
            const values = byDate.get(date);
            return values.reduce((sum, value) => sum + value, 0) / values.length;
        }) }];
    } else if (labels.length && metric === 'weight') {
        datasets = volumeDatasets(chosen, selected, labels);
    } else if (labels.length) {
        datasets = [{ label: 'Reps', values: labels.map(date => selected.filter(workout => workout.date === date)
            .reduce((sum, workout) => sum + workout.reps, 0)) }];
    }
    const exercise = chosen.find(item => item.id === exerciseId);
    return {
        labels,
        datasets,
        records: exercise ? findPersonalRecords(selected.map(workout => ({
            ...workout, weight: exercise.requiresWeight ? workout.weight : 0
        }))) : [],
        estimated1RM: exercise?.requiresWeight
            ? Math.max(0, ...selected.filter(workout => workout.reps <= 10).map(workout => estimate1RM(workout.weight, workout.reps)))
            : 0
    };
}
