import test from 'node:test';
import assert from 'node:assert/strict';

import { createSessionController } from '../ascend/js/session-controller.js';

function createJournal() {
    const records = new Map();
    return {
        async get(key) { return records.get(key) || null; },
        async put(key, value) { records.set(key, structuredClone(value)); },
        async putMany(entries) { for (const [key, value] of entries) await this.put(key, value); },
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
        },
        async undoAscendSet(request) {
            const index = snapshot.workouts.findIndex(set => set.id === request.workoutId);
            if (index >= 0) {
                snapshot.workouts.splice(index, 1);
                saved.delete(request.workoutId);
                snapshot.session.revision++;
            }
            if (loseResponse) {
                loseResponse = false;
                throw new Error('Connection lost');
            }
            return structuredClone(snapshot);
        }
    };
}

test('three independent rows prefill corresponding previous sets and keep missing values blank', async () => {
    const journal = createJournal();
    const storage = createStorage(journal);
    const options = { storage, journal, userId: 'user-1' };
    const controller = createSessionController(options);
    await controller.load();
    const rows = controller.getRows('press', [{ reps: 8, weight: 50 }, { reps: 6, weight: 55 }]);
    assert.deepEqual(rows.map(({ reps, weight }) => [reps, weight]), [['8', '50'], ['6', '55'], ['', '']]);
    await controller.saveRow('press', rows[1].id, { reps: '7' });
    const resumed = createSessionController(options);
    await resumed.load();
    assert.deepEqual(resumed.getRows('press').map(row => row.reps), ['8', '7', '']);
    await resumed.addRow('press');
    assert.equal(resumed.getRows('press').length, 4);
    assert.equal(resumed.getRows('press')[3].reps, '');
});

test('old single-entry drafts retain the next input even after three sets were already saved', async () => {
    const journal = createJournal();
    const storage = createStorage(journal);
    const options = { storage, journal, userId: 'user-1' };
    const first = createSessionController(options);
    await first.load();
    for (let index = 0; index < 3; index++) {
        await first.logSet('pair', 'press', 8, 50);
    }
    await journal.put('ascend:main:user-1:draft:session-1', { press: { reps: '9', weight: '55' } });
    const controller = createSessionController(options);
    await controller.load();
    const rows = controller.getRows('press');
    assert.equal(rows.length, 4);
    assert.equal(rows[3].reps, '9');
    assert.equal(rows[3].weight, '55');
    assert.equal(rows[3].workoutId, null);
});

test('acknowledged rows retain their identity and one-step undo survives navigation and reload', async () => {
    const journal = createJournal();
    const storage = createStorage(journal);
    const options = { storage, journal, userId: 'user-1' };
    const controller = createSessionController(options);
    await controller.load();
    const rows = controller.getRows('press', [{ reps: 8, weight: 50 }]);
    await controller.saveRow('press', rows[1].id, { reps: '6', weight: '55' });
    await controller.logSet('pair', 'press', 8, 50, rows[0].id);
    assert.ok(controller.getRows('press')[0].workoutId);
    assert.equal(controller.getRows('press')[1].reps, '6');
    const resumed = createSessionController(options);
    await resumed.load();
    assert.equal(resumed.undoTarget.rowId, rows[0].id);
    await resumed.undoSet();
    assert.equal(resumed.snapshot.workouts.length, 0);
    assert.equal(resumed.getRows('press')[0].workoutId, null);
    assert.equal(resumed.getRows('press')[0].reps, '8');
    assert.equal(resumed.undoTarget, null);
    const reloaded = createSessionController(options);
    await reloaded.load();
    assert.equal(reloaded.undoTarget, null);
    await assert.rejects(reloaded.undoSet(), /no set to undo/i);
});

test('a refreshed snapshot restores rows removed on another device without losing their input', async () => {
    const journal = createJournal();
    const storage = createStorage(journal);
    const controller = createSessionController({ storage, journal, userId: 'user-1' });
    await controller.load();
    const row = controller.getRows('press')[0];
    await controller.logSet('pair', 'press', 8, 50, row.id);
    controller.snapshot = { ...controller.snapshot, workouts: [] };
    const restored = controller.getRows('press')[0];
    assert.equal(restored.workoutId, null);
    assert.equal(restored.reps, '8');
    assert.equal(controller.undoTarget, null);
});

test('lost log and Undo acknowledgements reconcile the original row exactly once after reload', async () => {
    const journal = createJournal();
    const storage = createStorage(journal);
    const options = { storage, journal, userId: 'user-1' };
    const first = createSessionController(options);
    await first.load();
    const row = first.getRows('press', [{ reps: 8, weight: 50 }])[0];
    storage.setLoseResponse(true);
    await assert.rejects(first.logSet('pair', 'press', 8, 50, row.id), /Connection lost/);
    const resumed = createSessionController(options);
    await resumed.load();
    assert.equal(resumed.getRows('press').filter(row => row.workoutId).length, 0);
    await resumed.retryPending();
    assert.equal(resumed.getRows('press').length, 3);
    assert.equal(resumed.getRows('press').filter(row => row.workoutId).length, 1);
    storage.setLoseResponse(true);
    await assert.rejects(resumed.undoSet(), /Connection lost/);
    const retry = createSessionController(options);
    await retry.load();
    await retry.retryPending();
    assert.equal(retry.getRows('press').length, 3);
    assert.equal(retry.getRows('press').filter(row => row.workoutId).length, 0);
    assert.equal(retry.undoTarget, null);
});

test('a double completion cannot start a second request while its row draft is being saved', async () => {
    const journal = createJournal();
    const storage = createStorage(journal);
    const controller = createSessionController({ storage, journal, userId: 'user-1' });
    await controller.load();
    const row = controller.getRows('press')[0];
    const saving = controller.logSet('pair', 'press', 8, 50, row.id);
    await assert.rejects(controller.logSet('pair', 'press', 8, 50, row.id), /already in progress|already been completed/);
    await saving;
    assert.equal(storage.saved.size, 1);
});

test('a failed local acknowledgement write keeps the pending row retryable after reload', async () => {
    const journal = createJournal();
    const storage = createStorage(journal);
    const options = { storage, journal, userId: 'user-1' };
    const controller = createSessionController(options);
    await controller.load();
    const row = controller.getRows('press')[0];
    const put = journal.put;
    journal.put = async (key, value) => {
        if (value.version === 2 && value.undoTarget) throw new Error('Local write failed');
        return put(key, value);
    };
    await assert.rejects(controller.logSet('pair', 'press', 8, 50, row.id), /Local write failed/);
    assert.equal(controller.pending.kind, 'set');
    journal.put = put;
    const resumed = createSessionController(options);
    await resumed.load();
    await resumed.retryPending();
    assert.equal(resumed.getRows('press').length, 3);
    assert.equal(resumed.undoTarget.rowId, row.id);
    assert.equal(storage.saved.size, 1);
});

test('a stale Undo cannot undo another device’s newer set', async () => {
    const journal = createJournal();
    const storage = createStorage(journal);
    const controller = createSessionController({ storage, journal, userId: 'user-1' });
    await controller.load();
    const row = controller.getRows('press')[0];
    await controller.logSet('pair', 'press', 8, 50, row.id);
    const getSnapshot = storage.getAscendSession;
    storage.undoAscendSet = async () => { throw Object.assign(new Error('Session changed'), { code: '40001' }); };
    storage.getAscendSession = async () => {
        const snapshot = await getSnapshot();
        snapshot.workouts.push({ id: 'newer', exerciseId: 'pull', reps: 6, weight: null });
        snapshot.session.revision++;
        return snapshot;
    };
    await assert.rejects(controller.undoSet(), /latest saved set changed/i);
    assert.equal(controller.pending, null);
    assert.equal(controller.undoTarget, null);
    assert.equal(controller.snapshot.workouts.length, 2);
});

test('a stale Undo rebases on the current revision when its set is still the latest', async () => {
    const journal = createJournal();
    const storage = createStorage(journal);
    const controller = createSessionController({ storage, journal, userId: 'user-1' });
    await controller.load();
    const row = controller.getRows('press')[0];
    await controller.logSet('pair', 'press', 8, 50, row.id);
    const current = (await storage.getAscendSession()).session.revision;
    const undo = storage.undoAscendSet;
    const revisions = [];
    storage.undoAscendSet = async request => {
        revisions.push(request.revision);
        if (request.revision !== current) throw Object.assign(new Error('Session changed'), { code: '40001' });
        return undo(request);
    };
    controller.snapshot.session.revision--;
    await controller.undoSet();
    assert.deepEqual(revisions, [current - 1, current]);
    assert.equal(controller.pending, null);
    assert.equal(controller.snapshot.workouts.length, 0);
});

test('a session moved to review on another device can refresh a rejected Undo without trapping pending work', async () => {
    const journal = createJournal();
    const storage = createStorage(journal);
    const controller = createSessionController({ storage, journal, userId: 'user-1' });
    await controller.load();
    const row = controller.getRows('press')[0];
    await controller.logSet('pair', 'press', 8, 50, row.id);
    const review = { ...controller.snapshot, session: { ...controller.snapshot.session, status: 'review' } };
    storage.undoAscendSet = async () => { throw Object.assign(new Error('Only an active session can undo sets'), { code: '55000' }); };
    storage.getAscendSession = async () => structuredClone(review);
    await assert.rejects(controller.undoSet(), /active session/);
    assert.equal(controller.pendingConflict, true);
    await assert.rejects(controller.refreshPending(), /no longer active/);
    assert.equal(controller.pending, null);
    assert.equal(controller.undoTarget, null);
    assert.equal(controller.snapshot.session.status, 'review');
});

test('a pending Undo for a deleted session is discarded on retry and reload', async () => {
    const journal = createJournal();
    const storage = createStorage(journal);
    const controller = createSessionController({ storage, journal, userId: 'user-1' });
    await controller.load();
    const row = controller.getRows('press')[0];
    await controller.logSet('pair', 'press', 8, 50, row.id);
    const missing = async () => { throw Object.assign(new Error('Session not found'), { code: 'P0002' }); };
    storage.undoAscendSet = missing;
    await assert.rejects(controller.undoSet(), /no longer exists/);
    assert.equal(controller.pending, null);
    assert.equal(controller.snapshot, null);
    assert.equal(await journal.get('ascend:main:user-1'), null);
    assert.equal(await journal.get('ascend:main:user-1:draft:session-1'), null);

    await journal.put('ascend:main:user-1', { kind: 'undo', request: { sessionId: 'session-1' } });
    storage.getActiveAscendSession = async () => null;
    storage.getAscendSession = missing;
    const reloaded = createSessionController({ storage, journal, userId: 'user-1' });
    await reloaded.load();
    assert.equal(reloaded.pending, null);
    assert.equal(reloaded.snapshot, null);
});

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

test('deleting an unfinished session retries durably and clears its local draft', async () => {
    const journal = createJournal();
    const storage = createStorage(journal);
    const deleted = [];
    let failOnce = true;
    storage.deleteAscendSession = async (sessionId, revision) => {
        assert.ok(await journal.get('ascend:main:user-1'), 'delete must be durable before sending');
        if (failOnce) {
            failOnce = false;
            throw new Error('Connection lost');
        }
        deleted.push([sessionId, revision]);
    };
    const controller = createSessionController({ storage, journal, userId: 'user-1' });
    await controller.load();
    await controller.saveRow('press', controller.getRows('press')[0].id, { reps: '5' });
    await assert.rejects(controller.deleteSession(), /Connection lost/);
    assert.equal(controller.pending.kind, 'delete');
    await controller.retryPending();
    assert.deepEqual(deleted, [['session-1', 1]]);
    assert.equal(controller.snapshot, null);
    assert.equal(controller.pending, null);
    assert.equal(await journal.get('ascend:main:user-1:draft:session-1'), null);
    await assert.rejects(controller.deleteSession(), /Only an unfinished session/);
});