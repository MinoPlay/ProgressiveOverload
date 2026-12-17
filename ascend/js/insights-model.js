// Pure training insight calculations for the Insights tab.

import { getPeriodRange } from './analytics-model.js';
import { getWeightedSetVolume } from './volume.js';
import { summarizeWorkoutDurations } from '../../js/workout-duration.js';

function parseDate(value) {
    const [year, month, day] = value.split('-').map(Number);
    return new Date(year, month - 1, day);
}

function weekStart(date) {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate() - ((date.getDay() + 6) % 7));
}

function dailyVolume(exercise, sets) {
    return sets.reduce((sum, set) => sum + (exercise.requiresWeight ? getWeightedSetVolume(set) : set.reps), 0);
}

function groupByExercise(exercises, workouts) {
    const byId = new Map(exercises.map(exercise => [exercise.id, exercise]));
    const groups = new Map();
    workouts.forEach(workout => {
        const exercise = byId.get(workout.exerciseId);
        if (!exercise) return;
        if (!groups.has(exercise.id)) groups.set(exercise.id, { exercise, sets: [] });
        groups.get(exercise.id).sets.push(workout);
    });
    return [...groups.values()];
}

function totals(byId, workouts) {
    return {
        days: new Set(workouts.map(workout => workout.date)).size,
        sets: workouts.length,
        volume: workouts.reduce((sum, workout) => byId.get(workout.exerciseId)?.requiresWeight
            ? sum + getWeightedSetVolume(workout) : sum, 0),
        reps: workouts.reduce((sum, workout) => sum + workout.reps, 0),
        exercises: new Set(workouts.filter(workout => byId.has(workout.exerciseId)).map(workout => workout.exerciseId)).size
    };
}

/**
 * Get the current calendar month as an inclusive range.
 * @param {Date} now
 * @returns {{start: string, end: string}}
 */
export function getInsightRange(now = new Date()) {
    const { start, end } = getPeriodRange('monthly', 0, now);
    return { start, end };
}

/**
 * Summarize training using recorded seconds and the midpoint of each estimate.
 * @param {object[]} workouts
 * @param {string} end - Inclusive local calendar date.
 * @returns {object}
 */
export function getDurationStats(workouts, end) {
    const sessions = [];
    const ungrouped = [];
    let firstDate = end;
    for (const set of workouts) {
        if (set.date > end) continue;
        if (set.date < firstDate) firstDate = set.date;
        (set.sessionId ? sessions : ungrouped).push(set);
    }

    const { timedSessions, timedTotal, estimated: estimatedSessions } = summarizeWorkoutDurations(sessions);
    const { estimated: estimatedDays } = summarizeWorkoutDurations(ungrouped);
    const sessionCount = timedSessions.length + (estimatedSessions?.sessions ?? 0);
    if (!sessionCount && !estimatedDays) return null;

    const midpoint = estimate => estimate ? (estimate.minimum + estimate.maximum) / 2 : 0;
    const estimatedSessionTime = midpoint(estimatedSessions);
    const estimatedDayTime = midpoint(estimatedDays);
    const estimatedTotal = estimatedSessionTime + estimatedDayTime;
    const total = timedTotal + estimatedTotal;
    const monthIndex = date => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7));
    const months = monthIndex(end) - monthIndex(firstDate) + 1;
    const ungroupedDays = estimatedDays?.days ?? 0;

    return {
        total,
        monthlyAverage: total / months,
        sessionAverage: sessionCount ? (timedTotal + estimatedSessionTime) / sessionCount : estimatedDayTime / ungroupedDays,
        sessionCount,
        ungroupedDays,
        timedCount: timedSessions.length,
        timedTotal,
        estimatedTotal
    };
}

/**
 * Compare the all-time duration with the figures at the end of last month.
 * @param {object[]} workouts
 * @param {{end: string}} range - Current calendar month through today.
 * @returns {object|null}
 */
export function getDurationTrend(workouts, range) {
    const duration = getDurationStats(workouts, range.end);
    if (!duration) return null;

    const { end: previousEnd } = getPeriodRange('monthly', -1, parseDate(range.end));
    const previous = getDurationStats(workouts, previousEnd);
    const comparableSessionAverage = previous && Boolean(previous.sessionCount) === Boolean(duration.sessionCount);

    return {
        ...duration,
        change: {
            total: duration.total - (previous?.total ?? 0),
            sessionAverage: comparableSessionAverage ? duration.sessionAverage - previous.sessionAverage : null,
            monthlyAverage: previous ? duration.monthlyAverage - previous.monthlyAverage : null
        }
    };
}

/**
 * Summarize all-time totals and how much of each was added within the range.
 * Volume counts weighted exercises only; exercise change counts exercises first trained in the range.
 * @param {Array<object>} exercises
 * @param {Array<object>} workouts
 * @param {{start: string, end: string}} range
 * @returns {{total: object, change: object}}
 */
export function summarizeTotals(exercises, workouts, range) {
    const byId = new Map(exercises.map(exercise => [exercise.id, exercise]));
    const history = workouts.filter(workout => workout.date <= range.end);
    const before = new Set(history.filter(workout => workout.date < range.start).map(workout => workout.exerciseId));
    const change = totals(byId, history.filter(workout => workout.date >= range.start));
    change.exercises = new Set(history
        .filter(workout => workout.date >= range.start && byId.has(workout.exerciseId) && !before.has(workout.exerciseId))
        .map(workout => workout.exerciseId)).size;
    return { total: totals(byId, history), change };
}

/**
 * Describe training consistency up to today.
 * The weekly streak counts consecutive Monday-based weeks with training, still alive if only the current week is empty.
 * @param {Array<object>} workouts
 * @param {Date} now
 * @returns {{weekStreak: number, daysPerWeek: number, daysSinceLast: number|null}}
 */
export function getConsistency(workouts, now = new Date()) {
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const dates = [...new Set(workouts.map(workout => workout.date))].map(parseDate).filter(date => date <= today);
    if (!dates.length) return { weekStreak: 0, daysPerWeek: 0, daysSinceLast: null };
    const weeks = new Set(dates.map(date => weekStart(date).getTime()));
    const cursor = weekStart(today);
    if (!weeks.has(cursor.getTime())) cursor.setDate(cursor.getDate() - 7);
    let weekStreak = 0;
    while (weeks.has(cursor.getTime())) {
        weekStreak++;
        cursor.setDate(cursor.getDate() - 7);
    }
    const windowStart = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 27);
    const last = new Date(Math.max(...dates));
    return {
        weekStreak,
        daysPerWeek: Math.round(dates.filter(date => date >= windowStart).length / 4 * 10) / 10,
        daysSinceLast: Math.round((today - last) / 86400000)
    };
}

/**
 * Count sets and training days per muscle in the range, listing previously trained muscles left untouched.
 * @param {Array<object>} exercises
 * @param {Array<object>} workouts
 * @param {{start: string, end: string}} range
 * @returns {{muscles: Array<{name: string, sets: number, days: number}>, neglected: string[]}}
 */
export function getMuscleBalance(exercises, workouts, range) {
    const byId = new Map(exercises.map(exercise => [exercise.id, exercise]));
    const trained = new Set();
    const muscles = new Map();
    workouts.forEach(workout => {
        const exercise = byId.get(workout.exerciseId);
        if (!exercise || workout.date > range.end) return;
        const name = exercise.muscle || 'other';
        trained.add(name);
        if (workout.date < range.start) return;
        if (!muscles.has(name)) muscles.set(name, { sets: 0, days: new Set() });
        muscles.get(name).sets++;
        muscles.get(name).days.add(workout.date);
    });
    return {
        muscles: [...muscles]
            .map(([name, value]) => ({ name, sets: value.sets, days: value.days.size }))
            .sort((a, b) => b.sets - a.sets || a.name.localeCompare(b.name)),
        neglected: [...trained].filter(name => !muscles.has(name)).sort((a, b) => a.localeCompare(b))
    };
}

/**
 * Find exercises whose best single set in the range beats all earlier history.
 * Weighted exercises compare heaviest weight; unweighted compare most reps. First-ever sessions are not records.
 * @param {Array<object>} exercises
 * @param {Array<object>} workouts
 * @param {{start: string, end: string}} range
 * @returns {Array<{id: string, name: string, unit: 'kg'|'reps', value: number, previous: number, date: string}>}
 */
export function getRecentRecords(exercises, workouts, range) {
    return groupByExercise(exercises, workouts).flatMap(({ exercise, sets }) => {
        const unit = exercise.requiresWeight ? 'kg' : 'reps';
        const score = set => exercise.requiresWeight ? set.weight || 0 : set.reps;
        const earlier = sets.filter(set => set.date < range.start);
        const current = sets.filter(set => set.date >= range.start && set.date <= range.end);
        if (!earlier.length || !current.length) return [];
        const previous = Math.max(...earlier.map(score));
        const value = Math.max(...current.map(score));
        if (value <= previous) return [];
        const date = current.filter(set => score(set) === value).map(set => set.date).sort()[0];
        return [{ id: exercise.id, name: exercise.name, unit, value, previous, date }];
    }).sort((a, b) => b.date.localeCompare(a.date) || a.name.localeCompare(b.name));
}

/**
 * Compare each exercise's average daily volume in the range with its last three earlier training days.
 * Volume is kg-reps for weighted exercises and reps otherwise.
 * @param {Array<object>} exercises
 * @param {Array<object>} workouts
 * @param {{start: string, end: string}} range
 * @param {number} limit
 * @returns {{improving: Array<object>, stalling: Array<object>}}
 */
export function getTopMovers(exercises, workouts, range, limit = 3) {
    const movers = groupByExercise(exercises, workouts).flatMap(({ exercise, sets }) => {
        const days = new Map();
        sets.filter(set => set.date <= range.end).forEach(set => {
            if (!days.has(set.date)) days.set(set.date, []);
            days.get(set.date).push(set);
        });
        const dates = [...days.keys()].sort();
        const current = dates.filter(date => date >= range.start);
        const baseline = dates.filter(date => date < range.start).slice(-3);
        if (!current.length || !baseline.length) return [];
        const average = list => list.reduce((sum, date) => sum + dailyVolume(exercise, days.get(date)), 0) / list.length;
        const before = average(baseline);
        if (before <= 0) return [];
        return [{ id: exercise.id, name: exercise.name, change: Math.round((average(current) - before) / before * 100) }];
    });
    return {
        improving: movers.filter(item => item.change > 0)
            .sort((a, b) => b.change - a.change || a.name.localeCompare(b.name)).slice(0, limit),
        stalling: movers.filter(item => item.change <= 0)
            .sort((a, b) => a.change - b.change || a.name.localeCompare(b.name)).slice(0, limit)
    };
}
