import test from 'node:test';
import assert from 'node:assert/strict';

import { createSessionController } from '../ascend/js/session-controller.js';

function createJournal() {
    const records = new Map();
    return {
        async get(key) { return records.get(key) || null; },
        async put(key, value) { records.set(key, structuredClone(value)); },
        async remove(key) { records.delete(key); }
    };
}

test('a pre-start layout survives reload, is isolated by account and clears only after start acknowledgement', async () => {
    const journal = createJournal();
    const layout = [{ id: 'one', type: 'single', exerciseIds: ['press'] }];
    const storage = {
        async getActiveAscendSession() { return null; },
        async startAscendSession(request) {
            return { session: { id: request.sessionId, date: request.date, layout: request.layout, status: 'active' }, goals: [], workouts: [] };
        }
    };
    const options = { storage, journal, userId: 'draft-user', deployId: 'demo' };
    const first = createSessionController(options);
    await first.load();
    await first.savePlannerDraft(layout);
    const resumed = createSessionController(options);
    await resumed.load();
    assert.deepEqual(resumed.plannerDraft, layout);
    const other = createSessionController({ ...options, userId: 'someone-else' });
    await other.load();
    assert.deepEqual(other.plannerDraft, []);
    await resumed.start('2026-01-02', layout);
    assert.deepEqual(resumed.plannerDraft, []);
    assert.equal(await journal.get('ascend:preview-demo:draft-user:planner'), null);
});

function createStorage(journal) {
    const saved = new Map();
    const snapshot = {
        session: {
            id: 'session-1',
            date: '2026-01-02',
            status: 'active',
            revision: 1,
            layout: [{ id: 'pair', type: 'superset', exerciseIds: ['press', 'pull'] }]
        },
        goals: [],
        workouts: []
    };
    let loseResponse = false;
    return {
        saved,
        setLoseResponse(value) { loseResponse = value; },
        async getActiveAscendSession() { return structuredClone(snapshot); },
        async getAscendSession() { return structuredClone(snapshot); },
        async logAscendSet(request) {
            assert.ok(await journal.get('ascend:main:user-1'), 'set must be durable before sending');
            if (!saved.has(request.requestId)) {
                const workout = {
                    id: request.requestId,
                    exerciseId: request.exerciseId,
                    reps: request.reps,
                    weight: request.weight
                };
                saved.set(request.requestId, workout);
                snapshot.workouts.push(workout);
                snapshot.session.revision++;
            }
            if (loseResponse) {
                loseResponse = false;
                throw new Error('Connection lost');
            }
            return { workout: saved.get(request.requestId), revision: snapshot.session.revision };
        }
    };
}

test('a set survives a lost acknowledgement and retries with the same identity', async () => {
    const journal = createJournal();
    const storage = createStorage(journal);
    const controller = createSessionController({
        storage, journal, userId: 'user-1', deployId: '', newId: () => 'set-1'
    });
    await controller.load();
    storage.setLoseResponse(true);

    await assert.rejects(controller.logSet('pair', 'press', 5, 50), /Connection lost/);
    assert.equal((await journal.get('ascend:main:user-1')).request.requestId, 'set-1');
    await assert.rejects(controller.logSet('pair', 'pull', 6, null), /pending/i);

    const resumed = createSessionController({
        storage, journal, userId: 'user-1', deployId: '', newId: () => 'set-2'
    });
    await resumed.load();
    await resumed.retryPending();

    assert.equal(storage.saved.size, 1);
    assert.equal(resumed.snapshot.workouts.length, 1);
    assert.equal(resumed.snapshot.session.revision, 2);
    assert.equal(await journal.get('ascend:main:user-1'), null);
});

test('a lost finish response resumes the completed snapshot and retries its original XP receipt', async () => {
    const journal = createJournal();
    const review = {
        session: { id: 'session-1', status: 'review', revision: 3, layout: [] },
        goals: [], workouts: [{ exerciseId: 'press', reps: 5, weight: 50 }]
    };
    const completed = {
        ...review,
        session: { ...review.session, status: 'completed', revision: 4, completionXpAwarded: 125 }
    };
    let serverSnapshot = review;
    let requests = 0;
    const storage = {
        async getActiveAscendSession() {
            return serverSnapshot.session.status === 'completed' ? null : structuredClone(serverSnapshot);
        },
        async getAscendSession() { return structuredClone(serverSnapshot); },
        async finishAscendSession(id, revision) {
            assert.equal(id, 'session-1');
            assert.equal(revision, 3);
            requests++;
            serverSnapshot = completed;
            if (requests === 1) throw new Error('Connection lost');
            return structuredClone(completed);
        }
    };
    const options = { storage, journal, userId: 'user-1' };
    const first = createSessionController(options);
    await first.load();
    await assert.rejects(first.finish(), /Connection lost/);

    const resumed = createSessionController(options);
    await resumed.load();
    assert.equal(resumed.snapshot.session.completionXpAwarded, 125);
    assert.equal(resumed.pending.kind, 'finish');
    await resumed.retryPending();

    assert.equal(resumed.snapshot.session.completionXpAwarded, 125);
    assert.equal(resumed.pending, null);
    assert.equal(await journal.get('ascend:main:user-1'), null);
    assert.equal(requests, 2);
});

test('a pending request is isolated by authenticated user and deploy', async () => {
    const journal = createJournal();
    await journal.put('ascend:main:user-1', {
        kind: 'set',
        request: { sessionId: 'session-1', requestId: 'pending-1' }
    });
    const controller = createSessionController({
        storage: createStorage(journal), journal, userId: 'user-2', deployId: 'preview-x'
    });

    await controller.load();
    assert.equal(controller.pending, null);
});

test('unsubmitted inputs are restored only for the same user and session', async () => {
    const journal = createJournal();
    const storage = createStorage(journal);
    const controller = createSessionController({ storage, journal, userId: 'user-1', deployId: '' });
    await controller.load();
    await controller.saveDraft('press', { reps: '8', weight: '82.5' });

    const resumed = createSessionController({ storage, journal, userId: 'user-1', deployId: '' });
    await resumed.load();
    assert.deepEqual(resumed.drafts.press, { reps: '8', weight: '82.5' });

    const otherUser = createSessionController({ storage, journal, userId: 'user-2', deployId: '' });
    await otherUser.load();
    assert.deepEqual(otherUser.drafts, {});
});

test('a stale set can be refreshed and retried without losing another device’s sets', async () => {
    const journal = createJournal();
    const snapshot = {
        session: {
            id: 'session-1', date: '2026-01-02', status: 'active', revision: 1,
            layout: [{ id: 'pair', type: 'superset', exerciseIds: ['press', 'pull'] }]
        },
        goals: [], workouts: []
    };
    const storage = {
        async getActiveAscendSession() { return structuredClone(snapshot); },
        async getAscendSession() { return structuredClone(snapshot); },
        async logAscendSet(request) {
            if (request.revision !== snapshot.session.revision) {
                throw Object.assign(new Error('Session changed'), { code: '40001' });
            }
            const workout = {
                id: request.requestId, exerciseId: request.exerciseId,
                reps: request.reps, weight: request.weight
            };
            snapshot.workouts.push(workout);
            snapshot.session.revision++;
            return { workout, revision: snapshot.session.revision };
        }
    };
    const controller = createSessionController({
        storage, journal, userId: 'user-1', deployId: '', newId: () => 'set-1'
    });
    await controller.load();
    snapshot.workouts.push({ id: 'other-set', exerciseId: 'pull', reps: 6, weight: null });
    snapshot.session.revision++;

    await assert.rejects(controller.logSet('pair', 'press', 5, 50), /Session changed/);
    assert.equal(controller.pendingConflict, true);
    await controller.refreshPending();
    assert.equal(controller.pending.request.revision, 2);
    assert.equal(controller.pending.request.requestId, 'set-1');
    assert.deepEqual(controller.snapshot.workouts.map(set => set.id), ['other-set']);
    await controller.retryPending();
    assert.deepEqual(controller.snapshot.workouts.map(set => set.id), ['other-set', 'set-1']);
    assert.equal(await journal.get('ascend:main:user-1'), null);
});

test('a stale review is discarded after refresh and requires a new review action', async () => {
    const journal = createJournal();
    const storage = createStorage(journal);
    storage.reviewAscendSession = async () => {
        throw Object.assign(new Error('Session changed'), { code: '40001' });
    };
    const controller = createSessionController({ storage, journal, userId: 'user-1', deployId: '' });
    await controller.load();

    await assert.rejects(controller.review(), /Session changed/);
    await controller.refreshPending();
    assert.equal(controller.pending, null);
    assert.equal(controller.snapshot.session.status, 'active');
    assert.equal(await journal.get('ascend:main:user-1'), null);
});

test('a session layout edit survives a lost acknowledgement with its original revision', async () => {
    const journal = createJournal();
    const storage = createStorage(journal);
    const requests = [];
    storage.updateAscendSessionLayout = async request => {
        requests.push(structuredClone(request));
        if (requests.length === 1) throw new Error('Connection lost');
        const snapshot = await storage.getAscendSession(request.sessionId);
        return {
            ...snapshot,
            session: {
                ...snapshot.session,
                id: request.sessionId,
                status: 'active',
                revision: request.revision + 1,
                layout: request.layout
            }
        };
    };
    const controller = createSessionController({
        storage, journal, userId: 'user-1', deployId: ''
    });
    await controller.load();
    const layout = [
        { id: 'group-1', type: 'single', exerciseIds: ['press'] },
        { id: 'group-2', type: 'single', exerciseIds: ['row'] }
    ];

    await assert.rejects(controller.editLayout(layout), /Connection lost/);
    assert.equal((await journal.get('ascend:main:user-1')).kind, 'layout');
    await controller.retryPending();

    assert.deepEqual(requests[0], requests[1]);
    assert.deepEqual(controller.snapshot.session.layout, layout);
    assert.equal(controller.snapshot.session.revision, 2);
    assert.equal(await journal.get('ascend:main:user-1'), null);
});

test('refresh does not silently move a pending set into a changed superset', async () => {
    const journal = createJournal();
    const storage = createStorage(journal);
    storage.logAscendSet = async () => {
        throw Object.assign(new Error('Session changed'), { code: '40001' });
    };
    const originalGet = storage.getAscendSession;
    storage.getAscendSession = async () => {
        const snapshot = await originalGet();
        snapshot.session.layout[0].exerciseIds = ['press', 'row'];
        snapshot.session.revision++;
        return snapshot;
    };
    const controller = createSessionController({
        storage, journal, userId: 'user-1', deployId: '', newId: () => 'set-1'
    });
    await controller.load();
    await assert.rejects(controller.logSet('pair', 'press', 5, 50), /Session changed/);
    await assert.rejects(controller.refreshPending(), /session or exercise changed/i);
    assert.equal((await journal.get('ascend:main:user-1')).request.requestId, 'set-1');
});
