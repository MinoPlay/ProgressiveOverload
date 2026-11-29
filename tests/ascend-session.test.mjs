import test from 'node:test';
import assert from 'node:assert/strict';

import {
    buildSetLogPayload,
    buildSessionLayoutPayload,
    buildSessionStartPayload,
    transitionSession
} from '../ascend/js/session.js';

test('session start contract preserves regular and side-by-side superset layout', () => {
    const layout = [
        { id: 'group-1', type: 'single', exerciseIds: ['press'] },
        { id: 'group-2', type: 'superset', exerciseIds: ['row', 'pull-up'] }
    ];

    assert.deepEqual(buildSessionStartPayload({
        sessionId: 'session-1',
        date: '2026-01-02',
        layout
    }), {
        sessionId: 'session-1',
        date: '2026-01-02',
        layout
    });
});

test('session start contract rejects empty or malformed layouts', () => {
    assert.throws(() => buildSessionStartPayload({
        sessionId: 'session-1',
        date: '2026-01-02',
        layout: []
    }), /layout/i);
    assert.throws(() => buildSessionStartPayload({
        sessionId: 'session-1',
        date: '2026-01-02',
        layout: [{ id: 'group-1', type: 'superset', exerciseIds: ['press'] }]
    }), /superset/i);
});

test('session layout changes carry the active revision without tenant identity', () => {
    const layout = [{ id: 'group-2', type: 'single', exerciseIds: ['row'] }];
    const payload = buildSessionLayoutPayload({
        sessionId: 'session-1',
        revision: 4,
        layout
    });

    assert.deepEqual(payload, { sessionId: 'session-1', revision: 4, layout });
    assert.equal('userId' in payload, false);
    assert.throws(() => buildSessionLayoutPayload({
        sessionId: 'session-1',
        revision: 0,
        layout
    }), /revision/i);
});

test('set log contract keeps the same request identity and never sends tenant authority', () => {
    const payload = buildSetLogPayload({
        requestId: 'set-1',
        sessionId: 'session-1',
        exerciseId: 'press',
        date: '2026-01-02',
        reps: 6,
        weight: 80,
        supersetGroupId: null,
        supersetExercises: null,
        supersetGroupId: 'session-1:group-2',
        supersetExercises: ['press', 'pull-up']
    });

    assert.deepEqual(payload, {
        requestId: 'set-1',
        sessionId: 'session-1',
        exerciseId: 'press',
        date: '2026-01-02',
        reps: 6,
        weight: 80,
        supersetGroupId: 'session-1:group-2',
        supersetExercises: ['press', 'pull-up']
    });
    assert.equal('userId' in payload, false);
});

test('set log contract preserves bodyweight as a null weight', () => {
    assert.equal(buildSetLogPayload({
        requestId: 'set-2',
        sessionId: 'session-1',
        exerciseId: 'pull-up',
        date: '2026-01-02',
        reps: 8,
        weight: null,
        supersetGroupId: null,
        supersetExercises: null
    }).weight, null);
});

test('set log rejects weights that the server cannot accept before creating a pending request', () => {
    assert.throws(() => buildSetLogPayload({
        requestId: 'set-2',
        sessionId: 'session-1',
        exerciseId: 'press',
        date: '2026-01-02',
        reps: 8,
        weight: 10000
    }), /weight/i);
});

test('set log contract rejects superset metadata that omits its exercise', () => {
    assert.throws(() => buildSetLogPayload({
        requestId: 'set-3',
        sessionId: 'session-1',
        exerciseId: 'press',
        date: '2026-01-02',
        reps: 8,
        weight: 80,
        supersetGroupId: 'session-1:group-2',
        supersetExercises: ['row', 'pull-up']
    }), /superset metadata/i);
});

test('session review and completion transitions require final-group review', () => {
    assert.deepEqual(transitionSession({ status: 'active' }, 'review', { isFinalGroup: true }), {
        status: 'review'
    });
    assert.throws(
        () => transitionSession({ status: 'active' }, 'review', { isFinalGroup: false }),
        /final group/i
    );
    assert.deepEqual(transitionSession({ status: 'review' }, 'active'), { status: 'active' });
    assert.deepEqual(transitionSession({ status: 'review' }, 'completed'), { status: 'completed' });
    assert.throws(() => transitionSession({ status: 'active' }, 'completed'), /review/i);
    assert.throws(() => transitionSession({ status: 'completed' }, 'active'), /completed/i);
});
