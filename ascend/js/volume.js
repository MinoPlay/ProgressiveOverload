// Volume metrics and goal progress for the volume-first training flow.

/**
 * Calculate an exercise's volume without combining weighted and rep-only metrics.
 * @param {{requiresWeight: boolean}} exercise
 * @param {Array<{weight: number|null, reps: number}>} sets
 * @returns {{metric: 'kg-reps'|'reps', total: number}}
 */
export function calculateVolume(exercise, sets) {
    if (typeof exercise?.requiresWeight !== 'boolean') {
        throw new TypeError('Exercise must define whether it requires weight.');
    }
    if (!Array.isArray(sets)) {
        throw new TypeError('Sets must be an array.');
    }

    const metric = exercise.requiresWeight ? 'kg-reps' : 'reps';
    const total = sets.reduce((sum, set) => {
        if (!Number.isInteger(set?.reps) || set.reps <= 0) {
            throw new TypeError('Each set must have a positive integer rep count.');
        }
        if (!exercise.requiresWeight) return sum + set.reps;
        if (typeof set.weight !== 'number' || !Number.isFinite(set.weight) || set.weight < 0) {
            throw new TypeError('Each weighted set must have a non-negative numeric weight.');
        }
        return sum + set.weight * set.reps;
    }, 0);

    return { metric, total };
}

/**
 * Describe progress toward a frozen previous-session goal.
 * @param {number} currentVolume
 * @param {number|null} goalVolume Null or zero means no usable baseline exists.
 * @returns {{status: 'baseline'|'in-progress'|'met', percent: number|null, remaining: number|null}}
 */
export function getGoalProgress(currentVolume, goalVolume) {
    if (typeof currentVolume !== 'number' || !Number.isFinite(currentVolume) || currentVolume < 0) {
        throw new TypeError('Current volume must be a non-negative finite number.');
    }
    if (goalVolume !== null &&
        (typeof goalVolume !== 'number' || !Number.isFinite(goalVolume) || goalVolume < 0)) {
        throw new TypeError('Goal volume must be null or a non-negative finite number.');
    }
    if (goalVolume === null || goalVolume === 0) {
        return { status: 'baseline', percent: null, remaining: null };
    }

    const met = currentVolume >= goalVolume;
    return {
        status: met ? 'met' : 'in-progress',
        percent: currentVolume / goalVolume * 100,
        remaining: Math.max(goalVolume - currentVolume, 0)
    };
}
