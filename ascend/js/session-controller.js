// Coordinates session snapshots and durable, explicitly retried operations.

import {
    buildSessionLayoutPayload,
    buildSessionStartPayload,
    buildSetLogPayload
} from './session.js';
import { assertLayoutLoadAllowed } from './planner.js';

/**
 * Create the training-session coordinator.
 * @param {object} options
 * @returns {object}
 */
export function createSessionController({
    storage,
    journal,
    userId,
    deployId,
    newId = () => crypto.randomUUID(),
    onChange = () => {}
}) {
    if (!userId) throw new Error('Sign in before opening a training session.');
    const journalKey = `ascend:${deployId ? `preview-${deployId}` : 'main'}:${userId}`;
    function createRow(values, workoutId = null) {
        return {
            id: newId(),
            reps: values?.reps == null ? '' : String(values.reps),
            weight: values?.weight == null ? '' : String(values.weight),
            workoutId
        };
    }
    const state = {
        snapshot: null,
        pending: null,
        pendingConflict: false,
        drafts: {},
        undoTarget: null,
        plannerDraft: [],
        loaded: false,
        draftWrite: Promise.resolve(),
        busy: false,

        async load() {
            this.pending = await journal.get(journalKey);
            this.plannerDraft = await journal.get(`${journalKey}:planner`) || [];
            this.snapshot = await storage.getActiveAscendSession();
            if (!this.snapshot && this.pending && this.pending.kind !== 'start') {
                try {
                    this.snapshot = await storage.getAscendSession(this.pending.request.sessionId);
                } catch (failure) {
                    if (failure.code !== 'P0002') throw failure;
                    await this.discardMissingSession();
                }
            }
            const draft = this.snapshot
                ? (await journal.get(`${journalKey}:draft:${this.snapshot.session.id}`) ||
                    (this.pending?.kind === 'start' && await journal.get(`${journalKey}:draft:planner`)) || {})
                : (await journal.get(`${journalKey}:draft:planner`) || {});
            this.drafts = draft.version === 2 ? draft.exercises : draft;
            this.undoTarget = draft.version === 2 ? draft.undoTarget : null;
            if (this.snapshot && !this.pending && this.undoTarget &&
                (this.snapshot.session.status === 'completed' ||
                    this.snapshot.workouts.at(-1)?.id !== this.undoTarget.workoutId)) {
                this.undoTarget = null;
            }
            this.loaded = true;
            onChange();
        },

        /**
         * Reconcile stable entry rows with the authoritative saved sets.
         * @param {string} exerciseId
         * @param {Array<object>} previousSets
         * @returns {Array<object>}
         */
        getRows(exerciseId, previousSets = []) {
            if (!this.snapshot && !this.plannerDraft.some(group => group.exerciseIds.includes(exerciseId))) {
                throw new Error('An exercise must be in the workout to prepare sets.');
            }
            if (this.snapshot && !this.pending && this.undoTarget &&
                this.snapshot.workouts.at(-1)?.id !== this.undoTarget.workoutId) this.undoTarget = null;
            const saved = this.snapshot?.workouts.filter(set => set.exerciseId === exerciseId) || [];
            const draft = this.drafts[exerciseId] || {};
            if (!Array.isArray(draft.rows)) {
                draft.rows = saved.map(set => createRow(set, set.id));
                while (draft.rows.length < 3) {
                    draft.rows.push(createRow(previousSets[draft.rows.length]));
                }
                let first = draft.rows.find(row => !row.workoutId);
                if (!first && (draft.reps !== undefined || draft.weight !== undefined)) {
                    first = createRow();
                    draft.rows.push(first);
                }
                if (first) {
                    if (draft.reps !== undefined) first.reps = draft.reps;
                    if (draft.weight !== undefined) first.weight = draft.weight;
                }
                delete draft.reps;
                delete draft.weight;
                this.drafts[exerciseId] = draft;
            }
            draft.rows.forEach(row => {
                if (row.workoutId && !saved.some(set => set.id === row.workoutId) &&
                    !(this.pending?.kind === 'undo' && this.pending.request.workoutId === row.workoutId)) {
                    if (this.undoTarget?.workoutId === row.workoutId) this.undoTarget = null;
                    row.workoutId = null;
                    delete row.requestId;
                }
            });
            saved.forEach(set => {
                const row = draft.rows.find(row => row.workoutId === set.id || row.requestId === set.id);
                if (row) {
                    if (this.pending?.kind !== 'set' || this.pending.request.requestId !== set.id) row.workoutId = set.id;
                } else {
                    draft.rows.push(createRow(set, set.id));
                }
            });
            return draft.rows;
        },

        /**
         * Persist one row without replacing neighboring edits.
         * @param {string} exerciseId
         * @param {string} rowId
         * @param {{reps?: string, weight?: string}} values
         * @returns {Promise<void>}
         */
        async saveRow(exerciseId, rowId, values) {
            if (!this.snapshot && this.busy) throw new Error('The workout draft is being saved.');
            const rows = this.getRows(exerciseId);
            const row = rows.find(row => row.id === rowId);
            if (!row || row.workoutId) throw new Error('This set row is not available for editing.');
            Object.assign(row, values);
            await this.persistDraft();
        },

        /**
         * Append an entry using the corresponding previous set, when available.
         * @param {string} exerciseId
         * @param {Array<object>} previousSets
         * @returns {Promise<void>}
         */
        async addRow(exerciseId, previousSets = []) {
            this.assertReady();
            const rows = this.getRows(exerciseId, previousSets);
            rows.push(createRow(previousSets[rows.length]));
            await this.persistDraft();
        },

        /** @returns {Promise<void>} */
        async persistDraft() {
            const key = `${journalKey}:draft:${this.snapshot?.session.id || 'planner'}`;
            const draft = structuredClone({ version: 2, exercises: this.drafts, undoTarget: this.undoTarget });
            const write = () => journal.put(key, draft);
            this.draftWrite = this.draftWrite.then(write, write);
            await this.draftWrite;
        },

        async savePlannerDraft(layout) {
            assertLayoutLoadAllowed(this);
            this.busy = true;
            const write = async () => {
                const nextLayout = structuredClone(layout);
                const ids = new Set(nextLayout.flatMap(group => group.exerciseIds));
                const exercises = this.snapshot ? {} : Object.fromEntries(
                    Object.entries(this.drafts).filter(([id]) => ids.has(id))
                );
                await journal.putMany([
                    [`${journalKey}:planner`, nextLayout],
                    [`${journalKey}:draft:planner`, { version: 2, exercises, undoTarget: null }]
                ]);
                this.plannerDraft = nextLayout;
                this.drafts = exercises;
            };
            this.draftWrite = this.draftWrite.then(write, write);
            try {
                await this.draftWrite;
            } finally {
                this.busy = false;
            }
        },

        async saveDraft(exerciseId, values) {
            if (!this.snapshot) throw new Error('A session is required to save input.');
            this.drafts = { ...this.drafts, [exerciseId]: values };
            await this.persistDraft();
        },

        async start(date, layout) {
            this.assertReady();
            if (this.snapshot && this.snapshot.session.status !== 'completed') {
                throw new Error('Finish the active session before starting another.');
            }
            const request = buildSessionStartPayload({ sessionId: newId(), date, layout });
            await this.submit({ kind: 'start', request });
        },

        async logSet(groupId, exerciseId, reps, weight, rowId = null) {
            this.assertReady();
            if (!this.snapshot || this.snapshot.session.status !== 'active') {
                throw new Error('An active session is required to log a set.');
            }
            const { session } = this.snapshot;
            const group = session.layout.find(item => item.id === groupId);
            if (!group || !group.exerciseIds.includes(exerciseId)) {
                throw new Error('Exercise is not in this session group.');
            }
            const request = buildSetLogPayload({
                requestId: newId(),
                sessionId: session.id,
                exerciseId,
                date: session.date,
                reps,
                weight,
                supersetGroupId: group.type === 'superset' ? `${session.id}:${group.id}` : null,
                supersetExercises: group.type === 'superset' ? group.exerciseIds : null
            });
            request.groupId = groupId;
            request.revision = session.revision;
            if (rowId) {
                const row = this.getRows(exerciseId).find(row => row.id === rowId);
                if (!row || row.workoutId) throw new Error('This set row has already been completed.');
                request.rowId = rowId;
                row.reps = String(reps);
                row.weight = weight === null ? '' : String(weight);
                row.requestId = request.requestId;
            }
            await this.submit({ kind: 'set', request });
        },

        /**
         * Reverse the latest acknowledged completion once, using a durable request.
         * @returns {Promise<void>}
         */
        async undoSet() {
            this.assertReady();
            if (!this.undoTarget) throw new Error('There is no set to undo.');
            const session = this.snapshot?.session;
            if (session?.status !== 'active') throw new Error('Return to training before undoing a set.');
            await this.submit({
                kind: 'undo',
                request: {
                    sessionId: session.id, revision: session.revision,
                    requestId: newId(), ...this.undoTarget
                }
            });
        },

        async editLayout(layout) {
            this.assertReady();
            if (!this.snapshot ||
                !['active', 'review'].includes(this.snapshot.session.status)) {
                throw new Error('An active session is required to edit its layout.');
            }
            const request = buildSessionLayoutPayload({
                sessionId: this.snapshot.session.id,
                revision: this.snapshot.session.revision,
                layout
            });
            await this.submit({ kind: 'layout', request });
        },

        async review(finishAfterReview = false) {
            await this.transition('review', finishAfterReview);
        },

        async returnToTraining() {
            await this.transition('return');
        },

        async finish() {
            await this.transition('finish');
        },

        /** Delete the unfinished session together with its logged sets. */
        async deleteSession() {
            if (!['active', 'review'].includes(this.snapshot?.session.status)) {
                throw new Error('Only an unfinished session can be deleted.');
            }
            await this.transition('delete');
        },

        async transition(kind, finishAfterReview = false) {
            this.assertReady();
            if (!this.snapshot) throw new Error('A session is required.');
            await this.submit({
                kind,
                ...(finishAfterReview ? { finishAfterReview } : {}),
                request: {
                    sessionId: this.snapshot.session.id,
                    revision: this.snapshot.session.revision
                }
            });
        },

        async submit(operation) {
            this.busy = true;
            onChange();
            try {
                if (operation.kind === 'set' && operation.request.rowId) await this.persistDraft();
                await journal.put(journalKey, operation);
                this.pending = operation;
                await this.sendPendingRebased();
            } finally {
                this.busy = false;
                onChange();
            }
        },

        async retryPending() {
            if (this.busy) throw new Error('A session operation is already in progress.');
            if (!this.pending) throw new Error('There is no pending session operation.');
            this.busy = true;
            onChange();
            try {
                await this.sendPendingRebased();
            } finally {
                this.busy = false;
                onChange();
            }
        },

        async refreshPending() {
            if (this.busy) throw new Error('A session operation is already in progress.');
            if (!this.pending || !this.pendingConflict) throw new Error('There is no conflicting operation to refresh.');
            this.busy = true;
            onChange();
            try {
                await this.syncPending();
            } finally {
                this.busy = false;
                onChange();
            }
        },

        /** Send the pending operation, rebasing an Undo once when only the session revision is stale. */
        async sendPendingRebased() {
            try {
                await this.sendPending();
            } catch (failure) {
                if (failure.code !== '40001' || this.pending?.kind !== 'undo') throw failure;
                await this.syncPending();
                await this.sendPending();
            }
        },

        /** Rebase the pending operation on the authoritative session, or discard it when it no longer applies. */
        async syncPending() {
            let snapshot;
            try {
                snapshot = await storage.getAscendSession(this.pending.request.sessionId);
            } catch (failure) {
                if (failure.code !== 'P0002') throw failure;
                await this.discardMissingSession();
                throw new Error('This session no longer exists. The pending operation was discarded.');
            }
            if (this.pending.kind === 'set') {
                const request = this.pending.request;
                const group = snapshot.session.layout.find(item => item.id === request.groupId);
                const exercises = request.supersetExercises || [request.exerciseId];
                if (snapshot.session.status !== 'active' || !group ||
                    group.type !== (request.supersetExercises ? 'superset' : 'single') ||
                    group.exerciseIds.length !== exercises.length ||
                    group.exerciseIds.some((id, index) => id !== exercises[index])) {
                    throw new Error('This set cannot be retried because the session or exercise changed.');
                }
                const pending = {
                    ...this.pending,
                    request: { ...this.pending.request, revision: snapshot.session.revision }
                };
                await journal.put(journalKey, pending);
                this.pending = pending;
            } else if (this.pending.kind === 'undo') {
                if (snapshot.session.status !== 'active' ||
                    snapshot.workouts.at(-1)?.id !== this.pending.request.workoutId) {
                    await journal.remove(journalKey);
                    this.pending = null;
                    this.pendingConflict = false;
                    this.snapshot = snapshot;
                    this.undoTarget = null;
                    await this.persistDraft();
                    throw new Error(snapshot.session.status !== 'active'
                        ? 'This session is no longer active. Undo is no longer available.'
                        : 'The latest saved set changed. Undo is no longer available.');
                }
                const pending = {
                    ...this.pending,
                    request: { ...this.pending.request, revision: snapshot.session.revision }
                };
                await journal.put(journalKey, pending);
                this.pending = pending;
            } else {
                await journal.remove(journalKey);
                this.pending = null;
            }
            this.snapshot = snapshot;
            this.pendingConflict = false;
        },

        async sendPending() {
            const { kind, request } = this.pending;
            try {
                if (kind === 'start') {
                    this.snapshot = await storage.startAscendSession(request);
                    const exerciseIds = new Set(request.layout.flatMap(group => group.exerciseIds));
                    this.drafts = Object.fromEntries(Object.entries(this.drafts).filter(([id]) => exerciseIds.has(id)));
                    this.undoTarget = null;
                    if (Object.keys(this.drafts).length) await this.persistDraft();
                    await journal.remove(`${journalKey}:draft:planner`);
                    await journal.remove(`${journalKey}:planner`);
                    this.plannerDraft = [];
                } else if (kind === 'set') {
                    await storage.logAscendSet(request);
                    this.snapshot = await storage.getAscendSession(request.sessionId);
                    if (request.rowId) {
                        const row = this.drafts[request.exerciseId]?.rows?.find(row => row.id === request.rowId);
                        if (!row) throw new Error('The saved set row could not be restored. Reload before retrying.');
                        row.workoutId = request.requestId;
                        this.undoTarget = {
                            workoutId: request.requestId, exerciseId: request.exerciseId, rowId: request.rowId
                        };
                        await this.persistDraft();
                    }
                } else if (kind === 'undo') {
                    this.snapshot = await storage.undoAscendSet(request);
                    const row = this.drafts[request.exerciseId]?.rows?.find(row => row.id === request.rowId);
                    if (!row) throw new Error('The undone set row could not be restored. Reload before retrying.');
                    row.workoutId = null;
                    delete row.requestId;
                    this.undoTarget = null;
                    await this.persistDraft();
                } else if (kind === 'layout') {
                    this.snapshot = await storage.updateAscendSessionLayout(request);
                    if (this.undoTarget && !this.snapshot.session.layout.some(group =>
                        group.exerciseIds.includes(this.undoTarget.exerciseId))) {
                        this.undoTarget = null;
                        await this.persistDraft();
                    }
                } else if (kind === 'delete') {
                    await storage.deleteAscendSession(request.sessionId, request.revision);
                    await journal.remove(`${journalKey}:draft:${request.sessionId}`);
                    this.snapshot = null;
                    this.drafts = {};
                    this.undoTarget = null;
                } else {
                    const methods = {
                        review: 'reviewAscendSession',
                        return: 'returnToAscendTraining',
                        finish: 'finishAscendSession'
                    };
                    const method = methods[kind];
                    if (!method) throw new Error('Unrecognized pending session operation.');
                    this.snapshot = await storage[method](request.sessionId, request.revision);
                    if (kind === 'finish') {
                        this.undoTarget = null;
                        await this.persistDraft();
                    }
                }
            } catch (failure) {
                if (failure.code === 'P0002' && kind !== 'start') {
                    await this.discardMissingSession();
                    throw new Error('This session no longer exists. The pending operation was discarded.');
                }
                this.pendingConflict = failure.code === '40001' ||
                    (kind === 'undo' && ['22023', '55000'].includes(failure.code));
                throw failure;
            }
            await journal.remove(journalKey);
            this.pending = null;
            this.pendingConflict = false;
        },

        assertReady() {
            if (this.busy) throw new Error('A session operation is already in progress.');
            if (this.pending) throw new Error('Resolve the pending session operation first.');
        },

        /** Drop local state for a pending operation whose session no longer exists on the server. */
        async discardMissingSession() {
            const sessionId = this.pending.request.sessionId;
            await journal.remove(journalKey);
            await journal.remove(`${journalKey}:draft:${sessionId}`);
            this.pending = null;
            this.pendingConflict = false;
            this.snapshot = null;
            this.drafts = {};
            this.undoTarget = null;
        }
    };
    return state;
}
