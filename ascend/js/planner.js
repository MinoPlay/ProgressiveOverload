// Edit regular/superset session groups.

/** Refuse replacing an unfinished session or an operation awaiting acknowledgement. */
export function assertLayoutLoadAllowed(controller) {
    if (controller.busy) throw new Error('A session operation is in progress.');
    if (controller.pending) throw new Error('Resolve the pending session operation first.');
    if (['active', 'review'].includes(controller.snapshot?.session.status)) {
        throw new Error('Finish the current session before loading another layout.');
    }
}

/**
 * Link adjacent single-exercise groups.
 * @param {Array<object>} groups
 * @param {number} index
 * @returns {Array<object>}
 */
export function linkGroups(groups, index) {
    const first = groups[index];
    const second = groups[index + 1];
    if (first?.type !== 'single' || second?.type !== 'single') {
        throw new Error('Only adjacent single exercises can be linked.');
    }
    if (first.exerciseIds[0] === second.exerciseIds[0]) {
        throw new Error('Superset exercises must be different.');
    }
    const result = groups.slice();
    result.splice(index, 2, {
        id: first.id,
        type: 'superset',
        exerciseIds: [first.exerciseIds[0], second.exerciseIds[0]]
    });
    return result;
}

/**
 * Split a superset group into two independent exercises.
 * @param {Array<object>} groups
 * @param {number} index
 * @param {string} secondId
 * @returns {Array<object>}
 */
export function unlinkGroup(groups, index, secondId) {
    const group = groups[index];
    if (group?.type !== 'superset' || !secondId) {
        throw new Error('A superset and new group ID are required.');
    }
    const result = groups.slice();
    result.splice(index, 1,
        { id: group.id, type: 'single', exerciseIds: [group.exerciseIds[0]] },
        { id: secondId, type: 'single', exerciseIds: [group.exerciseIds[1]] }
    );
    return result;
}
