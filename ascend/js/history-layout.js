// Read-only historical ordering and conversion to fresh, layout-only planner groups.

function compareRecords(first, second) {
    const firstSequence = Number.isFinite(first.sequence) ? first.sequence : Infinity;
    const secondSequence = Number.isFinite(second.sequence) ? second.sequence : Infinity;
    if (firstSequence !== secondSequence) return firstSequence < secondSequence ? -1 : 1;
    const firstId = String(first.id ?? '');
    const secondId = String(second.id ?? '');
    return firstId < secondId ? -1 : firstId > secondId ? 1 : 0;
}

/**
 * Collect ordered exercise occurrences without merging distinct sessions or sources.
 * Every saved record remains in its occurrence's sets array.
 * @param {Array<object>} workouts
 * @returns {Array<object>}
 */
export function getDayOccurrences(workouts) {
    const occurrences = new Map();
    [...workouts].sort(compareRecords).forEach(workout => {
        const key = JSON.stringify([
            workout.sessionId ?? null, workout.source ?? null,
            workout.supersetGroupId ?? null, workout.exerciseId ?? null
        ]);
        if (!occurrences.has(key)) {
            occurrences.set(key, {
                exerciseId: workout.exerciseId,
                sessionId: workout.sessionId,
                source: workout.source,
                supersetGroupId: workout.supersetGroupId,
                sets: []
            });
        }
        occurrences.get(key).sets.push(workout);
    });
    return [...occurrences.values()];
}

function findPairs(occurrences) {
    const buckets = new Map();
    occurrences.forEach((occurrence, index) => {
        if (!occurrence.supersetGroupId) return;
        const key = JSON.stringify([
            occurrence.sessionId ?? null, occurrence.source ?? null, occurrence.supersetGroupId
        ]);
        if (!buckets.has(key)) buckets.set(key, []);
        buckets.get(key).push(index);
    });
    const pairs = new Map();
    const warnings = [];
    buckets.forEach(indices => {
        if (indices.length !== 2 || indices[1] !== indices[0] + 1 ||
            occurrences[indices[0]].exerciseId === occurrences[indices[1]].exerciseId) {
            warnings.push('A historical superset is incomplete or nonconsecutive. Review its exercises as singles.');
            return;
        }
        pairs.set(indices[0], indices[1]);
        pairs.set(indices[1], indices[0]);
    });
    return { pairs, warnings };
}

/**
 * Identify valid consecutive superset occurrences for read-only day details.
 * @param {Array<object>} occurrences Ordered output of getDayOccurrences.
 * @returns {Map<number, number>}
 */
export function getOccurrencePairs(occurrences) {
    return findPairs(occurrences).pairs;
}

/**
 * Reuse a complete day as unique exercises and unambiguous consecutive pairs only.
 * Unresolved references throw with recovery guidance; historical values are never copied.
 * @param {Array<object>} workouts Records for one day.
 * @param {Array<object>} exercises Current exercise catalog.
 * @param {Function} newId Fresh planner group ID factory.
 * @returns {{groups: Array<object>, warnings: string[]}}
 */
export function buildDayLayout(workouts, exercises, newId = () => crypto.randomUUID()) {
    const available = new Set(exercises.map(exercise => exercise.id));
    const missing = [...new Set(workouts.filter(workout => !available.has(workout.exerciseId))
        .map(workout => workout.exerciseId || '(missing ID)'))];
    if (missing.length) {
        throw new Error(`Unresolved exercises: ${missing.join(', ')}. Restore these exercises in Library before reusing this day.`);
    }
    const occurrences = getDayOccurrences(workouts);
    const { pairs, warnings } = findPairs(occurrences);
    const order = [...new Set(occurrences.map(occurrence => occurrence.exerciseId))];
    const partners = new Map(order.map(id => [id, new Set()]));
    occurrences.forEach((occurrence, index) => {
        const partner = pairs.has(index) ? occurrences[pairs.get(index)].exerciseId : null;
        partners.get(occurrence.exerciseId).add(partner);
    });
    const groups = [];
    for (let index = 0; index < order.length; index++) {
        const id = order[index];
        const choices = partners.get(id);
        const partner = [...choices][0];
        const partnerChoices = partners.get(partner);
        const paired = choices.size === 1 && partner &&
            partnerChoices?.size === 1 && partnerChoices.has(id) && order[index + 1] === partner;
        groups.push({
            id: newId(),
            type: paired ? 'superset' : 'single',
            exerciseIds: paired ? [id, partner] : [id]
        });
        if (paired) index++;
        else if ([...choices].some(choice => choice !== null)) {
            warnings.push(`Conflicting or nonadjacent superset for ${id}; review it as a single exercise.`);
        }
    }
    return { groups, warnings: [...new Set(warnings)] };
}
