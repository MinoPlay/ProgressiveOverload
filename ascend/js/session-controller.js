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
    const state = {
        snapshot: null,
        pending: null,
        pendingConflict: false,
        drafts: {},
        plannerDraft: [],
        loaded: false,
        draftWrite: Promise.resolve(),
        busy: false,

        async load() {
            this.pending = await journal.get(journalKey);
            this.plannerDraft = await journal.get(`${journalKey}:planner`) || [];
            this.snapshot = await storage.getActiveAscendSession();
            if (!this.snapshot && this.pending && this.pending.kind !== 'start') {
                this.snapshot = await storage.getAscendSession(this.pending.request.sessionId);
            }
            this.drafts = this.snapshot
                ? (await journal.get(`${journalKey}:draft:${this.snapshot.session.id}`) || {})
                : {};
            this.loaded = true;
            onChange();
        },

        async savePlannerDraft(layout) {
            assertLayoutLoadAllowed(this);
            const draft = structuredClone(layout);
            await journal.put(`${journalKey}:planner`, draft);
            this.plannerDraft = draft;
        },

        async saveDraft(exerciseId, values) {
            if (!this.snapshot) throw new Error('A session is required to save input.');
            this.drafts = { ...this.drafts, [exerciseId]: values };
            this.draftWrite = journal.put(`${journalKey}:draft:${this.snapshot.session.id}`, this.drafts);
            await this.draftWrite;
        },

        async start(date, layout) {
            this.assertReady();
            if (this.snapshot && this.snapshot.session.status !== 'completed') {
                throw new Error('Finish the active session before starting another.');
            }
            const request = buildSessionStartPayload({ sessionId: newId(), date, layout });
            await this.submit({ kind: 'start', request });
        },

        async logSet(groupId, exerciseId, reps, weight) {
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
            await this.submit({ kind: 'set', request });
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

        async review() {
            await this.transition('review');
        },

        async returnToTraining() {
            await this.transition('return');
        },

        async finish() {
            await this.transition('finish');
        },

        async transition(kind) {
            this.assertReady();
            if (!this.snapshot) throw new Error('A session is required.');
            await this.submit({
                kind,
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
                await journal.put(journalKey, operation);
                this.pending = operation;
                await this.sendPending();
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
                await this.sendPending();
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
                const snapshot = await storage.getAscendSession(this.pending.request.sessionId);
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
                } else {
                    await journal.remove(journalKey);
                    this.pending = null;
                }
                this.snapshot = snapshot;
                this.pendingConflict = false;
            } finally {
                this.busy = false;
                onChange();
            }
        },

        async sendPending() {
            const { kind, request } = this.pending;
            try {
                if (kind === 'start') {
                    this.snapshot = await storage.startAscendSession(request);
                    this.drafts = {};
                    await journal.remove(`${journalKey}:planner`);
                    this.plannerDraft = [];
                } else if (kind === 'set') {
                    await storage.logAscendSet(request);
                    this.snapshot = await storage.getAscendSession(request.sessionId);
                } else if (kind === 'layout') {
                    this.snapshot = await storage.updateAscendSessionLayout(request);
                } else {
                    const methods = {
                        review: 'reviewAscendSession',
                        return: 'returnToAscendTraining',
                        finish: 'finishAscendSession'
                    };
                    const method = methods[kind];
                    if (!method) throw new Error('Unrecognized pending session operation.');
                    this.snapshot = await storage[method](request.sessionId, request.revision);
                }
            } catch (failure) {
                this.pendingConflict = failure.code === '40001';
                throw failure;
            }
            await journal.remove(journalKey);
            this.pending = null;
            this.pendingConflict = false;
        },

        assertReady() {
            if (this.busy) throw new Error('A session operation is already in progress.');
            if (this.pending) throw new Error('Resolve the pending session operation first.');
        }
    };
    return state;
}
