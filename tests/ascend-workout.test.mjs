import test from 'node:test';
import assert from 'node:assert/strict';
import { createSessionController } from '../ascend/js/session-controller.js';

globalThis.window = {};
const { createTrainingView } = await import('../ascend/js/workout.js');
const layout = [{ id: 'one', type: 'single', exerciseIds: ['press'] }];
const exercises = [{ id: 'press', name: 'Press', muscle: 'chest', requiresWeight: true }];

class Node {
    constructor(tag) {
        this.tagName = tag;
        this.children = [];
        this.listeners = {};
        this.attributes = {};
        this.style = {};
        this.classList = { add: name => { this.className = `${this.className || ''} ${name}`; } };
        this.ownText = '';
    }
    set textContent(value) { this.ownText = value; this.children = []; }
    get textContent() { return this.ownText + this.children.map(node => node.textContent).join(' '); }
    setAttribute(name, value) { this.attributes[name] = value; }
    addEventListener(name, callback) { this.listeners[name] = callback; }
    append(...nodes) { nodes.forEach(node => { node.parent = this; }); this.children.push(...nodes); }
    replaceChildren(...nodes) { this.children = []; this.ownText = ''; this.append(...nodes); }
    async click() { if (!this.disabled) await this.listeners.click?.(); }
}

function find(root, predicate) {
    return [root, ...root.children.flatMap(child => find(child, predicate))].filter(predicate);
}

async function fixture(t) {
    const previousDocument = globalThis.document;
    const previousConfirm = window.confirm;
    globalThis.document = {
        createElement: tag => new Node(tag),
        createElementNS: (_, tag) => new Node(tag)
    };
    window.confirm = () => true;
    t.after(() => { globalThis.document = previousDocument; window.confirm = previousConfirm; });
    const records = new Map();
    const journal = {
        async get(key) { return records.get(key); },
        async put(key, value) { records.set(key, structuredClone(value)); },
        async remove(key) { records.delete(key); }
    };
    const options = {
        userId: 'test-user', journal,
        storage: {
            async getActiveAscendSession() { return null; },
            async startAscendSession(request) {
                return { session: { ...request, id: request.sessionId, status: 'active' }, goals: [], workouts: [] };
            }
        }
    };
    const controller = createSessionController(options);
    await controller.load();
    await controller.savePlannerDraft(layout);
    const root = new Node('main');
    const view = createTrainingView({
        root, controller, getExercises: () => exercises,
        notify: () => {}
    });
    view.render();
    const controls = label => find(root, node => node.tagName === 'button' &&
        (node.ownText === label || node.attributes['aria-label'] === label));
    return { root, view, controller, journal, options, controls };
}

test('Start resolves the current local date at click time, not when the planner opened', async t => {
    t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 10, 30, 23, 59).getTime() });
    const { controller, controls, root } = await fixture(t);
    t.mock.timers.setTime(new Date(2026, 11, 1, 0, 1).getTime());
    await controls('Start session')[0].click();
    assert.equal(controller.snapshot.session.date, '2026-12-01');
    assert.equal(find(root, node => node.type === 'date').length, 0);
});

test('Clear confirms, persists an empty draft across reload, and leaves cancelled drafts intact', async t => {
    const { controls, controller, options, view } = await fixture(t);
    window.confirm = () => false;
    await controls('Clear')[0].click();
    assert.deepEqual(controller.plannerDraft, layout);
    window.confirm = () => true;
    await controls('Clear')[0].click();
    assert.deepEqual(controller.plannerDraft, []);
    assert.equal(controls('Clear').length, 0);
    const resumed = createSessionController(options);
    await resumed.load();
    assert.deepEqual(resumed.plannerDraft, []);
    assert.equal(await view.loadLayout(layout), true);
    await controls('Clear')[0].click();
    assert.deepEqual(controller.plannerDraft, []);
});

test('failed clear retains the visible and persisted draft and reports the failure', async t => {
    const { root, controls, controller, journal } = await fixture(t);
    journal.put = async () => { throw new Error('Draft storage unavailable'); };
    await controls('Clear')[0].click();
    assert.deepEqual(controller.plannerDraft, layout);
    assert.match(root.textContent, /Press/);
    assert.match(root.textContent, /Draft storage unavailable/);
});

test('Clear cannot discard an active/review session or bypass pending-operation guards', async t => {
    const { root, view, controller, controls } = await fixture(t);
    controller.pending = { kind: 'start' };
    view.render();
    assert.equal(controls('Clear')[0].disabled, true);
    await controls('Clear')[0].click();
    assert.deepEqual(controller.plannerDraft, layout);
    controller.pending = null;
    for (const status of ['active', 'review']) {
        controller.snapshot = {
            session: { status, id: 'active', date: '2026-11-29', layout },
            goals: [{ exerciseId: 'press', goalVolume: null }], workouts: []
        };
        view.render();
        assert.equal(controls('Clear').length, 0);
        assert.equal(controller.snapshot.session.date, '2026-11-29');
        assert.equal(find(root, node => node.className === 'week-overview').length, 0);
    }
});
