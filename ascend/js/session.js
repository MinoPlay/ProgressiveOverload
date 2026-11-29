// Session request contracts and training-screen lifecycle.

const SESSION_STATUSES = new Set(['active', 'review', 'completed']);

function validateLayout(layout) {
    if (!Array.isArray(layout) || layout.length === 0) {
        throw new TypeError('Session layout must include at least one group.');
    }

    layout.forEach(group => {
        if (!group || typeof group.id !== 'string' || !group.id.trim()) {
            throw new TypeError('Every session group needs an ID.');
        }
        if (!['single', 'superset'].includes(group.type) || !Array.isArray(group.exerciseIds)) {
            throw new TypeError('Every session group needs a supported type and exercise IDs.');
        }
        const expectedCount = group.type === 'single' ? 1 : 2;
        if (group.exerciseIds.length !== expectedCount ||
            group.exerciseIds.some(id => typeof id !== 'string' || !id.trim())) {
            throw new TypeError(`${group.type === 'single' ? 'Regular' : 'Superset'} group has invalid exercise IDs.`);
        }
    });
}

/**
 * Validate and return the minimal start-session request.
 * User ownership is always derived from the authenticated Supabase session.
 * @param {{sessionId: string, date: string, layout: Array<object>}} request
 * @returns {{sessionId: string, date: string, layout: Array<object>}}
 */
export function buildSessionStartPayload({ sessionId, date, layout }) {
    if (typeof sessionId !== 'string' || !sessionId.trim()) {
        throw new TypeError('Session ID is required.');
    }
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        throw new TypeError('Session date must use YYYY-MM-DD format.');
    }
    validateLayout(layout);
    return { sessionId: sessionId.trim(), date, layout };
}

/**
 * Validate a revision-bound session layout change.
 * @param {{sessionId: string, revision: number, layout: Array<object>}} request
 * @returns {{sessionId: string, revision: number, layout: Array<object>}}
 */
export function buildSessionLayoutPayload({ sessionId, revision, layout }) {
    if (typeof sessionId !== 'string' || !sessionId.trim()) {
        throw new TypeError('Session ID is required.');
    }
    if (!Number.isInteger(revision) || revision < 1) {
        throw new TypeError('Session revision must be a positive integer.');
    }
    validateLayout(layout);
    return { sessionId: sessionId.trim(), revision, layout };
}

/**
 * Validate the stable identity and data for one immediately saved set.
 * Reuse the same requestId after a timeout so the server can acknowledge retries.
 * @param {{requestId: string, sessionId: string, exerciseId: string, date: string, reps: number, weight: number|null, supersetGroupId?: string|null, supersetExercises?: string[]|null}} request
 * @returns {{requestId: string, sessionId: string, exerciseId: string, date: string, reps: number, weight: number|null, supersetGroupId: string|null, supersetExercises: string[]|null}}
 */
export function buildSetLogPayload({
    requestId,
    sessionId,
    exerciseId,
    date,
    reps,
    weight,
    supersetGroupId = null,
    supersetExercises = null
}) {
    if (typeof requestId !== 'string' || !requestId.trim()) {
        throw new TypeError('Set request ID is required.');
    }
    if (typeof sessionId !== 'string' || !sessionId.trim() ||
        typeof exerciseId !== 'string' || !exerciseId.trim()) {
        throw new TypeError('Session and exercise IDs are required.');
    }
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        throw new TypeError('Set date must use YYYY-MM-DD format.');
    }
    if (!Number.isInteger(reps) || reps < 1 || reps > 999) {
        throw new TypeError('Reps must be an integer from 1 to 999.');
    }
    if (weight !== null && (typeof weight !== 'number' || !Number.isFinite(weight) || weight < 0 || weight > 9999)) {
        throw new TypeError('Weight must be null or a number from 0 to 9999.');
    }
    if (supersetGroupId !== null && (typeof supersetGroupId !== 'string' || !supersetGroupId.trim())) {
        throw new TypeError('Superset group ID must be null or a non-empty string.');
    }
    if (supersetExercises !== null &&
        (!Array.isArray(supersetExercises) ||
            supersetExercises.length !== 2 ||
            supersetExercises.some(id => typeof id !== 'string' || !id.trim()))) {
        throw new TypeError('Superset exercises must be null or two exercise IDs.');
    }
    if ((supersetGroupId === null) !== (supersetExercises === null) ||
        (supersetExercises && !supersetExercises.includes(exerciseId))) {
        throw new TypeError('Superset metadata must identify the logged exercise and its pair.');
    }

    return {
        requestId: requestId.trim(),
        sessionId: sessionId.trim(),
        exerciseId: exerciseId.trim(),
        date,
        reps,
        weight,
        supersetGroupId: supersetGroupId?.trim() || null,
        supersetExercises
    };
}

/**
 * Transition the training UI without discarding session contents.
 * The server remains authoritative for persisted session transitions.
 * @param {{status: string}} session
 * @param {'active'|'review'|'completed'} nextStatus
 * @param {{isFinalGroup?: boolean}} [context]
 * @returns {{status: string}}
 */
export function transitionSession(session, nextStatus, { isFinalGroup = false } = {}) {
    if (!session || !SESSION_STATUSES.has(session.status)) {
        throw new TypeError('Session has an invalid status.');
    }
    if (!SESSION_STATUSES.has(nextStatus)) {
        throw new TypeError('Requested session status is invalid.');
    }
    if (session.status === 'completed') {
        throw new Error('Completed sessions cannot be changed.');
    }
    if (nextStatus === 'review' && (!isFinalGroup || session.status !== 'active')) {
        throw new Error('Session review is available only from the final group.');
    }
    if (nextStatus === 'active' && session.status !== 'review') {
        throw new Error('Return to training is available only from review.');
    }
    if (nextStatus === 'completed' && session.status !== 'review') {
        throw new Error('Session must be reviewed before it can be completed.');
    }

    return { status: nextStatus };
}
