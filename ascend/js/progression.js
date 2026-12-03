// Historical session grouping and deterministic personal XP rules.

import { calculateVolume } from './volume.js';

/**
 * Group saved sets into explicit sessions or one legacy session per date.
 * @param {Array<object>} workouts
 * @param {string} exerciseId
 * @param {{requiresWeight: boolean}} exercise
 * @returns {Array<{key: string, sessionId: string|null, date: string, sets: Array<object>, volume: number}>}
 */
export function groupExerciseSessions(workouts, exerciseId, exercise) {
    if (!Array.isArray(workouts)) {
        throw new TypeError('Workout history must be an array.');
    }

    const groups = new Map();
    workouts.forEach(workout => {
        if (workout.exerciseId !== exerciseId) return;
        if (typeof workout.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(workout.date)) {
            throw new TypeError('Each workout must have a YYYY-MM-DD date.');
        }
        const sessionId = typeof workout.sessionId === 'string' && workout.sessionId.length
            ? workout.sessionId
            : null;
        const key = sessionId ? `session:${sessionId}` : `legacy:${workout.date}`;
        let group = groups.get(key);
        if (!group) {
            group = { key, sessionId, date: workout.date, sets: [] };
            groups.set(key, group);
        } else if (group.date !== workout.date) {
            throw new Error(`Session ${sessionId} contains workouts from more than one date.`);
        }
        group.sets.push(workout);
    });

    return [...groups.values()]
        .map(group => ({
            ...group,
            sets: group.sets.sort((a, b) => (a.sequence || 0) - (b.sequence || 0)),
            volume: calculateVolume(exercise, group.sets).total
        }))
        .sort((a, b) => a.date.localeCompare(b.date) || a.key.localeCompare(b.key));
}

/**
 * Select the latest completed historical baseline strictly before a workout date.
 * Only completed session snapshots should be passed for new-app sessions.
 * @param {Array<{date: string, volume: number, key: string}>} sessions
 * @param {string|{date: string, startedAt?: string}} cutoff
 * @returns {{date: string, volume: number, key: string}|null}
 */
export function selectPreviousBaseline(sessions, cutoff) {
    if (!Array.isArray(sessions)) {
        throw new TypeError('Sessions must be an array.');
    }
    const beforeDate = typeof cutoff === 'string' ? cutoff : cutoff?.date;
    if (typeof beforeDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(beforeDate)) {
        throw new TypeError('Baseline cutoff must be a YYYY-MM-DD date.');
    }
    const startedAt = typeof cutoff === 'object' && cutoff !== null ? cutoff.startedAt : null;

    return sessions
        .filter(session => {
            if (session.date < beforeDate) return true;
            return session.date === beforeDate &&
                typeof startedAt === 'string' &&
                typeof session.completedAt === 'string' &&
                Date.parse(session.completedAt) < Date.parse(startedAt);
        })
        .sort((a, b) =>
            b.date.localeCompare(a.date) ||
            (b.completedAt || '').localeCompare(a.completedAt || '') ||
            b.key.localeCompare(a.key)
        )[0] || null;
}

/**
 * Create stable daily XP entitlements from finalized training sessions.
 * Multiple completed sessions on one date share the daily and exercise-match caps.
 * @param {Array<{date: string, completed: boolean, exercises: Array<{exerciseId: string, goalMet?: boolean, volume?: number|null, baseline?: number|null}>}>} sessions
 * @param {'v1'|'v2'} rulesVersion
 * @returns {Array<{key: string, date: string, type: string, amount: number}>}
 */
export function buildXpEntitlements(sessions, rulesVersion = 'v1') {
    if (!Array.isArray(sessions)) {
        throw new TypeError('Sessions must be an array.');
    }

    const byDate = new Map();
    sessions.forEach(session => {
        if (!session.completed) return;
        if (typeof session.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(session.date)) {
            throw new TypeError('Completed sessions must have a YYYY-MM-DD date.');
        }
        if (rulesVersion === 'v2' && !session.exercises.length) return;
        if (!byDate.has(session.date)) byDate.set(session.date, new Map());
        session.exercises.forEach(exercise => {
            if (!exercise.exerciseId) return;
            const score = rulesVersion === 'v2'
                ? scoreExerciseVolume(exercise.volume, exercise.baseline)
                : { amount: exercise.goalMet ? 25 : 0 };
            const best = byDate.get(session.date);
            if (score.amount > (best.get(exercise.exerciseId)?.amount || 0)) best.set(exercise.exerciseId, score);
        });
    });

    return [...byDate.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .flatMap(([date, exerciseIds]) => [
            { key: `day:${date}`, date, type: 'training-day', amount: 100 },
            ...[...exerciseIds].sort(([a], [b]) => a.localeCompare(b)).map(([exerciseId, score]) => ({
                key: `exercise-day:${date}:${exerciseId}`,
                date,
                type: rulesVersion === 'v2' ? 'exercise-performance' : 'goal-match',
                amount: score.amount
            }))
        ]);
}

/**
 * Score a valid completed exercise against its frozen previous-session volume.
 * @param {number|null} volume Null means unavailable weighted data.
 * @param {number|null} baseline
 * @returns {{outcome: string, amount: number}}
 */
export function scoreExerciseVolume(volume, baseline) {
    if (volume === null) return { outcome: 'unavailable', amount: 0 };
    if (!Number.isFinite(volume) || volume < 0 ||
        (baseline !== null && (!Number.isFinite(baseline) || baseline < 0))) {
        throw new TypeError('Exercise volumes must be non-negative numbers or null.');
    }
    if (baseline === null || baseline === 0) return { outcome: 'baseline', amount: 15 };
    // Match the database's six-decimal volume comparisons.
    const current = Math.round(volume * 1e6);
    const previous = Math.round(baseline * 1e6);
    if (current < previous) return { outcome: 'lower', amount: 10 };
    if (current === previous) return { outcome: 'matched', amount: 25 };
    return { outcome: 'increased', amount: 50 };
}

/**
 * Derive first-time milestones from completed session dates and exercise matches.
 * @param {Array<{date: string, completed: boolean, exercises: Array<{exerciseId: string, goalMet: boolean}>}>} sessions
 * @returns {Array<{key: string, earnedDate: string}>}
 */
export function buildAchievementUnlocks(sessions) {
    if (!Array.isArray(sessions)) {
        throw new TypeError('Sessions must be an array.');
    }

    const completedDays = new Map();
    sessions.forEach(session => {
        if (!session.completed) return;
        if (typeof session.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(session.date)) {
            throw new TypeError('Completed sessions must have a YYYY-MM-DD date.');
        }
        if (!completedDays.has(session.date)) completedDays.set(session.date, new Set());
        session.exercises.forEach(exercise => {
            if (exercise.goalMet && exercise.exerciseId) {
                completedDays.get(session.date).add(exercise.exerciseId);
            }
        });
    });

    let distinctGoalMatches = 0;
    const unlocks = [];
    [...completedDays.entries()].sort(([a], [b]) => a.localeCompare(b))
        .forEach(([date, exerciseIds], index) => {
            if (index === 0) unlocks.push({ key: 'first-workout', earnedDate: date });
            const firstGoalMatch = distinctGoalMatches === 0 && exerciseIds.size > 0;
            if (firstGoalMatch) unlocks.push({ key: 'first-goal-match', earnedDate: date });
            distinctGoalMatches += exerciseIds.size;

            const completedDayCount = index + 1;
            if (completedDayCount === 10) unlocks.push({ key: 'ten-training-days', earnedDate: date });
            if (completedDayCount === 25) unlocks.push({ key: 'twenty-five-training-days', earnedDate: date });
            if (distinctGoalMatches >= 10 && distinctGoalMatches - exerciseIds.size < 10) {
                unlocks.push({ key: 'ten-goal-matches', earnedDate: date });
            }
        });

    return unlocks;
}

const RANK_TIERS = [
    [600, 'Absolute'],
    [400, 'Ruler'],
    [250, 'Shadow Monarch'],
    [150, 'Monarch'],
    [100, 'National'],
    [70, 'S'],
    [50, 'A'],
    [35, 'B'],
    [20, 'C'],
    [10, 'D'],
    [1, 'E']
];

/**
 * Derive level and rank from total XP. Level L costs 250 + (L - 1) XP.
 * @param {number} totalXp
 * @returns {{level: number, rank: string, xpIntoLevel: number, xpForLevel: number}}
 */
export function describeLevel(totalXp) {
    if (typeof totalXp !== 'number' || !Number.isFinite(totalXp) || totalXp < 0) {
        throw new TypeError('Total XP must be a non-negative number.');
    }
    let level = 1;
    let remaining = totalXp;
    let cost = 250;
    while (remaining >= cost) {
        remaining -= cost;
        level++;
        cost += 1;
    }
    return {
        level,
        rank: RANK_TIERS.find(([minLevel]) => level >= minLevel)[1],
        xpIntoLevel: remaining,
        xpForLevel: cost
    };
}
