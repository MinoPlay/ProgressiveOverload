// Shared duration estimates and summaries for Workout History and Ascend Insights.

const REP_SECONDS = [2, 4];
const REST_SECONDS = [120, 180];

export const durationEstimateNote = 'Estimates assume 2–4 seconds per rep and 2–3 minutes between sets. Superset rest includes the second exercise.';

function pairSuperset(sets) {
    const first = sets.filter(set => set.exerciseId === sets[0].exerciseId);
    const second = sets.filter(set => set.exerciseId !== sets[0].exerciseId);
    if (!second.length || second.some(set => set.exerciseId !== second[0].exerciseId)) {
        return sets.map(set => [set]);
    }

    const hasRounds = sets.every(set => Number.isInteger(set.supersetRound));
    if (hasRounds) {
        const rounds = new Map();
        for (const set of [...first, ...second]) {
            if (!rounds.has(set.supersetRound)) rounds.set(set.supersetRound, []);
            rounds.get(set.supersetRound).push(set);
        }
        return [...rounds.keys()].sort((a, b) => a - b).flatMap(round => {
            const pair = rounds.get(round);
            return pair.length === 2 && pair[0].exerciseId !== pair[1].exerciseId ? [pair] : pair.map(set => [set]);
        });
    }

    return Array.from({ length: Math.max(first.length, second.length) }, (_, index) =>
        [first[index], second[index]].filter(Boolean));
}

function estimateDuration(sets) {
    const ordered = sets.filter(set => Number.isFinite(set.reps) && set.reps > 0)
        .sort((a, b) => a.sequence - b.sequence);
    const rounds = [];
    for (let index = 0; index < ordered.length;) {
        const set = ordered[index++];
        const group = [set];
        while (set.supersetGroupId && ordered[index]?.supersetGroupId === set.supersetGroupId) {
            group.push(ordered[index++]);
        }
        rounds.push(...pairSuperset(group));
    }
    if (!rounds.length) return null;

    return REP_SECONDS.map((seconds, bound) => rounds.reduce((total, [first, second], index) => {
        const secondWork = (second?.reps ?? 0) * seconds;
        // The next-set interval already contains the second exercise of a superset.
        const interval = index === rounds.length - 1 ? secondWork : Math.max(secondWork, REST_SECONDS[bound]);
        return total + first.reps * seconds + interval;
    }, 0));
}

/**
 * Summarize timed sessions and untimed training independently.
 * @param {object[]} workouts
 * @returns {object}
 */
export function summarizeWorkoutDurations(workouts) {
    const groups = new Map();
    for (const set of workouts) {
        const key = JSON.stringify([set.date, set.sessionId || null]);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(set);
    }

    const timedSessions = [];
    const estimated = { minimum: 0, maximum: 0, sessions: 0, days: 0 };
    for (const sets of groups.values()) {
        const { sessionId, source, elapsedSeconds } = sets[0];
        if (sessionId && source !== 'ascend' && Number.isSafeInteger(elapsedSeconds) && elapsedSeconds >= 0
            && sets.every(set => set.elapsedSeconds === elapsedSeconds)) {
            timedSessions.push(elapsedSeconds);
            continue;
        }
        const estimate = estimateDuration(sets);
        if (!estimate) continue;
        estimated.minimum += estimate[0];
        estimated.maximum += estimate[1];
        if (sessionId) estimated.sessions++;
        else estimated.days++;
    }
    return {
        timedSessions,
        timedTotal: timedSessions.reduce((total, elapsed) => total + elapsed, 0),
        estimated: estimated.sessions || estimated.days ? estimated : null
    };
}

/**
 * Format elapsed seconds for display in History and Insights.
 * @param {number} seconds
 * @returns {string}
 */
export function formatWorkoutDuration(seconds) {
    if (seconds === 0) return '0 min';
    const minutes = Math.round(seconds / 60);
    if (!minutes) return '<1 min';
    const hours = Math.floor(minutes / 60);
    const remainder = minutes % 60;
    return [hours ? `${hours} h` : '', remainder ? `${remainder} min` : ''].filter(Boolean).join(' ');
}

/**
 * Format an estimated duration range, rounding outward.
 * @param {{minimum: number, maximum: number}} estimate
 * @returns {string}
 */
export function formatEstimatedDuration({ minimum, maximum }) {
    const low = Math.floor(minimum / 60) * 60;
    const high = Math.ceil(maximum / 60) * 60;
    return low === high ? formatWorkoutDuration(low) : `${formatWorkoutDuration(low)} – ${formatWorkoutDuration(high)}`;
}
