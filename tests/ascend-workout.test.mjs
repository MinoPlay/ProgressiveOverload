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
    get firstChild() { return this.children[0] ?? null; }
    setAttribute(name, value) { this.attributes[name] = value; }
    addEventListener(name, callback) {
        const previous = this.listeners[name];
        this.listeners[name] = previous ? (...args) => { previous(...args); return callback(...args); } : callback;
    }
    append(...nodes) { nodes.forEach(node => { node.parent = this; }); this.children.push(...nodes); }
    prepend(...nodes) { nodes.forEach(node => { node.parent = this; }); this.children.unshift(...nodes); }
    replaceChildren(...nodes) { this.children = []; this.ownText = ''; this.append(...nodes); }
    contains(node) { return this === node || this.children.some(child => child.contains(node)); }
    remove() { this.parent.children = this.parent.children.filter(node => node !== this); }
    showModal() { this.open = true; }
    close() { this.open = false; this.listeners.close?.(); }
    focus() {
        globalThis.document.activeElement = this;
        globalThis.document.focusCalls.push(this);
    }
    scrollIntoView() { this.scrolledIntoView = true; }
    async click() { if (!this.disabled) await this.listeners.click?.(); }
}

function find(root, predicate) {
    return [root, ...root.children.flatMap(child => find(child, predicate))].filter(predicate);
}

function toggleTrainingSummary(root, open = true) {
    const [panel] = find(root, node => node.className === 'training-summary');
    panel.open = open;
    panel.listeners.toggle();
}

async function fixture(t, {
    plannedLayout = [], catalog = exercises, trainingOptions = {}, storage = {}, rerenderOnChange = false
} = {}) {
    const previousDocument = globalThis.document;
    const previousLocalStorage = globalThis.localStorage;
    const previousConfirm = window.confirm;
    const preferences = new Map();
    const body = new Node('body');
    globalThis.document = {
        body,
        focusCalls: [],
        createElement: tag => new Node(tag),
        createElementNS: (_, tag) => new Node(tag)
    };
    globalThis.localStorage = {
        getItem: key => preferences.get(key) ?? null,
        setItem: (key, value) => preferences.set(key, value)
    };
    window.confirm = () => true;
    t.after(() => {
        globalThis.document = previousDocument;
        globalThis.localStorage = previousLocalStorage;
        window.confirm = previousConfirm;
    });
    const records = new Map();
    const journal = {
        async get(key) { return records.get(key); },
        async put(key, value) { records.set(key, structuredClone(value)); },
        async putMany(entries) { for (const [key, value] of entries) await this.put(key, value); },
        async remove(key) { records.delete(key); }
    };
    let view;
    const options = {
        userId: 'test-user', journal,
        onChange: () => { if (rerenderOnChange) view?.render(); },
        storage: {
            async getActiveAscendSession() { return null; },
            async startAscendSession(request) {
                return {
                    session: { ...request, id: request.sessionId, status: 'active', revision: 1 },
                    goals: request.layout.flatMap(group => group.exerciseIds.map(exerciseId => ({ exerciseId, goalVolume: null }))),
                    workouts: []
                };
            },
            ...storage
        }
    };
    const controller = createSessionController(options);
    await controller.load();
    await controller.savePlannerDraft(plannedLayout);
    const root = new Node('main');
    view = createTrainingView({
        root, controller, getExercises: () => catalog,
        notify: () => {},
        getBaselinePreview: async ({ exerciseIds }) => exerciseIds.map(exerciseId => ({
            exerciseId, metric: 'baseline', goalVolume: null
        })),
        ...trainingOptions
    });
    t.after(() => view.dispose());
    view.render();
    const controls = label => find(root, node => node.tagName === 'button' &&
        (node.ownText === label || node.attributes['aria-label'] === label));
    return { body, root, view, controller, journal, options, controls, focusCalls: document.focusCalls };
}

test('an unstarted Journal-loaded workout previews historical goals without creating a session', async t => {
    const calls = [];
    const catalog = [
        { id: 'push', name: 'Push-ups', requiresWeight: false },
        { id: 'unused', name: 'Nordic Hamstring Curl', requiresWeight: false }
    ];
    const { view, root, controller } = await fixture(t, { catalog, trainingOptions: {
        getBaselinePreview: async request => {
            calls.push(request);
            return [
                { exerciseId: 'push', metric: 'reps', goalVolume: 101, baselineDate: '2026-11-12' },
                { exerciseId: 'unused', metric: 'baseline', goalVolume: null }
            ];
        }
    } });
    await view.loadLayout(catalog.map(exercise => ({
        id: exercise.id, type: 'single', exerciseIds: [exercise.id]
    })));
    await new Promise(resolve => setImmediate(resolve));
    const panels = find(root, node => node.className === 'training-panel');
    assert.match(panels[0].textContent, /0 \/ 101 reps/);
    assert.equal(find(panels[0], node => node.tagName === 'strong')[0].textContent, '0%');
    assert.doesNotMatch(panels[0].textContent, /Baseline/);
    assert.match(panels[1].textContent, /Baseline/);
    assert.match(root.textContent, /0 \/ 1 GOALS/);
    assert.equal(controller.snapshot, null);
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].exerciseIds, ['push', 'unused']);
    view.render();
    assert.equal(calls.length, 1);
    const [reps] = find(panels[0], node => node.tagName === 'input');
    reps.value = '10';
    reps.listeners.input();
    assert.match(panels[0].textContent, /10%/);
});

test('workout header summarizes exercises by their assigned muscle and updates with the layout', async t => {
    const catalog = [
        ...exercises,
        { id: 'pull', name: 'Pull-ups', muscle: 'back', requiresWeight: false },
        { id: 'fly', name: 'Fly', muscle: 'chest', requiresWeight: true }
    ];
    const plannedLayout = [
        { id: 'chest-one', type: 'single', exerciseIds: ['press'] },
        { id: 'back-one', type: 'single', exerciseIds: ['pull'] },
        { id: 'chest-two', type: 'single', exerciseIds: ['fly'] }
    ];
    const { root, view } = await fixture(t, {
        catalog,
        plannedLayout,
        trainingOptions: {
            getBaselinePreview: async ({ exerciseIds }) => exerciseIds.map(exerciseId => ({
                exerciseId, metric: 'baseline', goalVolume: null
            }))
        }
    });

    const muscleSummary = () => find(root, node => node.className === 'session-muscles')[0].textContent;
    assert.equal(muscleSummary(), 'BACK ×1 · CHEST ×2');

    await view.loadLayout([{ id: 'updated', type: 'single', exerciseIds: ['fly'] }]);
    assert.equal(muscleSummary(), 'CHEST ×1');
});

test('baseline preview loading and failures are not presented as missing history and can retry', async t => {
    let reject;
    let calls = 0;
    const pending = new Promise((_, fail) => { reject = fail; });
    const { root, view, controls } = await fixture(t, { plannedLayout: layout, trainingOptions: {
        getBaselinePreview: async () => {
            calls++;
            if (calls === 1) return pending;
            return [{ exerciseId: 'press', goalVolume: 500 }];
        }
    } });
    assert.match(root.textContent, /Loading goal/);
    assert.doesNotMatch(root.textContent, /Baseline/);
    reject(new Error('Connection lost'));
    await new Promise(resolve => setImmediate(resolve));
    assert.match(root.textContent, /Connection lost/);
    assert.doesNotMatch(root.textContent, /Baseline/);
    await controls('Retry goals')[0].click();
    await new Promise(resolve => setImmediate(resolve));
    assert.match(root.textContent, /0 \/ 500/);
    assert.equal(calls, 2);
    view.render();
    assert.equal(calls, 2);
});

test('stale preview responses cannot replace a new layout or frozen session goals', async t => {
    let resolvePreview;
    const pending = new Promise(resolve => { resolvePreview = resolve; });
    const catalog = [...exercises, { id: 'pull', name: 'Pull-ups', requiresWeight: false }];
    const { view, root, controller } = await fixture(t, { plannedLayout: layout, catalog, trainingOptions: {
        getBaselinePreview: ({ exerciseIds }) => exerciseIds.includes('press')
            ? pending : Promise.resolve([{ exerciseId: 'pull', goalVolume: 30 }])
    } });
    await view.loadLayout([{ id: 'two', type: 'single', exerciseIds: ['pull'] }]);
    await new Promise(resolve => setImmediate(resolve));
    assert.match(root.textContent, /0 \/ 30 reps/);
    controller.snapshot = {
        session: { id: 'active', status: 'active', layout: controller.plannerDraft },
        goals: [{ exerciseId: 'pull', goalVolume: 45 }],
        workouts: []
    };
    view.render();
    resolvePreview([{ exerciseId: 'press', goalVolume: 999 }]);
    await new Promise(resolve => setImmediate(resolve));
    assert.match(root.textContent, /0 \/ 45 reps/);
    assert.doesNotMatch(root.textContent, /999|0 \/ 30/);
});

test('starting during a preview request uses the frozen goal and ignores its late response', async t => {
    let resolvePreview;
    const pending = new Promise(resolve => { resolvePreview = resolve; });
    const { view, root, controller } = await fixture(t, { plannedLayout: layout, trainingOptions: {
        getBaselinePreview: () => pending
    } });
    controller.snapshot = {
        session: { id: 'active', status: 'active', layout },
        goals: [{ exerciseId: 'press', goalVolume: 250 }],
        workouts: []
    };
    view.render();
    resolvePreview([{ exerciseId: 'press', goalVolume: 500 }]);
    await new Promise(resolve => setImmediate(resolve));
    assert.match(root.textContent, /0 \/ 250/);
    assert.doesNotMatch(root.textContent, /500|Preview/);
});

test('refreshing a baseline preserves drafted input and restored plans fetch fresh previews', async t => {
    let calls = 0;
    const getBaselinePreview = async () => [{ exerciseId: 'press', goalVolume: ++calls * 100 }];
    const { view, root, controller, options } = await fixture(t, {
        plannedLayout: layout, trainingOptions: { getBaselinePreview }
    });
    await new Promise(resolve => setImmediate(resolve));
    const [row] = controller.getRows('press');
    await controller.saveRow('press', row.id, { reps: '6', weight: '40' });
    view.invalidateBaselinePreview();
    view.render();
    await new Promise(resolve => setImmediate(resolve));
    assert.match(root.textContent, /0 \/ 200/);
    const restored = createSessionController(options);
    await restored.load();
    const restoredRoot = new Node('main');
    const restoredView = createTrainingView({
        root: restoredRoot, controller: restored, getExercises: () => exercises,
        getBaselinePreview, notify: () => {}
    });
    t.after(() => restoredView.dispose());
    restoredView.render();
    await new Promise(resolve => setImmediate(resolve));
    assert.match(restoredRoot.textContent, /0 \/ 300/);
    const inputs = find(restoredRoot, node => node.tagName === 'input');
    assert.deepEqual(inputs.slice(0, 2).map(input => input.value), ['6', '40']);
    assert.equal(restored.snapshot, null);
});

test('saved rows stay checked, retain other edits and restore by deselecting the latest row', async t => {
    let acknowledge;
    let failUndo = true;
    const response = new Promise(resolve => { acknowledge = resolve; });
    const plannedLayout = [...layout, { id: 'two', type: 'single', exerciseIds: ['pull'] }];
    const snapshot = {
        session: { id: 'active', status: 'active', date: '2026-12-01', revision: 1, layout: plannedLayout },
        goals: [{ exerciseId: 'press', goalVolume: 1200 }, { exerciseId: 'pull', goalVolume: null }], workouts: []
    };
    const { root, view, controller, controls, focusCalls } = await fixture(t, {
        catalog: [...exercises, { id: 'pull', name: 'Pull-ups', requiresWeight: false }],
        rerenderOnChange: true,
        trainingOptions: { getHistoryWorkouts: () => [
            { id: 'old-1', exerciseId: 'press', sessionId: 'old', date: '2026-11-29', sequence: 1, reps: 8, weight: 50 },
            { id: 'old-2', exerciseId: 'press', sessionId: 'old', date: '2026-11-29', sequence: 2, reps: 6, weight: 55 }
        ] },
        storage: {
            async logAscendSet(request) {
                await response;
                snapshot.workouts.push({
                    id: request.requestId, exerciseId: request.exerciseId, reps: request.reps, weight: request.weight
                });
                snapshot.session.revision++;
            },
            async getAscendSession() { return structuredClone(snapshot); },
            async undoAscendSet() {
                if (failUndo) throw new Error('Connection lost.');
                snapshot.workouts.pop();
                snapshot.session.revision++;
                return structuredClone(snapshot);
            }
        }
    });
    controller.snapshot = structuredClone(snapshot);
    view.render();
    const rowNodes = () => find(root, node => node.className?.trim().split(/\s+/).includes('training-set-row') &&
        !node.className.includes('is-bodyweight'));
    assert.equal(rowNodes().length, 3);
    const pressInputs = find(root, node => node.tagName === 'input' && node.attributes['aria-label'].startsWith('Press'));
    assert.deepEqual(pressInputs.map(input => input.value), ['8', '50', '6', '55', '', '']);
    const rows = controller.getRows('press');
    await controller.saveRow('press', rows[1].id, { reps: '7' });
    view.render();
    const focusCount = focusCalls.length;
    const saving = controls('Complete Press set 1')[0].click();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(rowNodes().length, 3);
    assert.equal(controls('Complete Press set 1')[0].disabled, true);
    assert.equal(controls('Increase reps for Press set 1')[0].disabled, true);
    assert.equal(controls('Decrease reps for Press set 1')[0].disabled, true);
    assert.equal(focusCalls.length, focusCount);
    acknowledge();
    await saving;
    view.render();
    assert.equal(focusCalls.length, focusCount);
    assert.equal(rowNodes().length, 3);
    assert.equal(controls('Increase reps for Press set 1').length, 0);
    assert.equal(controller.getRows('press')[1].reps, '7');
    assert.equal(controls('Complete Press set 1')[0].attributes['aria-pressed'], 'true');
    assert.deepEqual(find(rowNodes()[0], node => node.tagName === 'input').map(input => [input.value, input.disabled]),
        [['8', true], ['50', true]]);
    assert.equal(find(rowNodes()[0], node => node.className === 'set-volume-percent')[0].textContent, '33%');
    assert.equal(controls('Undo last set').length, 0);
    assert.equal(controls('Complete Pull-ups set 1').length, 1);
    await controls('Complete Press set 1')[0].click();
    assert.equal(controls('Complete Press set 1')[0].attributes['aria-pressed'], 'true');
    assert.equal(controls('Complete Press set 1')[0].disabled, true);
    assert.match(root.textContent, /Connection lost/);
    failUndo = false;
    await controls('Retry')[0].click();
    assert.ok(focusCalls.length > focusCount);
    assert.equal(document.activeElement.tagName, 'input');
    assert.equal(rowNodes().length, 3);
    assert.equal(controls('Undo last set').length, 0);
    assert.equal(snapshot.workouts.length, 0);
    assert.equal(controller.getRows('press')[0].reps, '8');
    assert.equal(controls('Complete Press set 1')[0].attributes['aria-pressed'], 'false');
    assert.equal(controls('Complete Pull-ups set 1').length, 1);
});

test('a superset marker tracks both exercises, and Complete finishes directly even with an unlogged row', async t => {
    const pair = [{ id: 'pair', type: 'superset', exerciseIds: ['press', 'pull'] }];
    const catalog = [...exercises, { id: 'pull', name: 'Pull-ups', requiresWeight: false }];
    const snapshot = {
        session: { id: 'active', status: 'active', date: '2026-12-01', revision: 1, layout: pair },
        goals: [{ exerciseId: 'press', goalVolume: null }, { exerciseId: 'pull', goalVolume: null }],
        workouts: []
    };
    const transitions = [];
    const { root, view, controller, controls, focusCalls } = await fixture(t, {
        catalog,
        storage: {
            async reviewAscendSession(_, revision) {
                transitions.push(['review', revision]);
                return { ...snapshot, session: { ...snapshot.session, status: 'review', revision: 2 } };
            },
            async finishAscendSession(_, revision) {
                transitions.push(['finish', revision]);
                return { ...snapshot, session: { ...snapshot.session, status: 'completed', revision: 3 } };
            }
        }
    });
    controller.snapshot = snapshot;
    view.render();
    const completedGroups = () => find(root, node => node.className?.includes('is-complete'));
    assert.equal(completedGroups().length, 0);
    for (const id of ['press', 'pull']) {
        controller.getRows(id).forEach((row, index) => {
            row.workoutId = `${id}-${index}`;
            snapshot.workouts.push({ id: row.workoutId, exerciseId: id, reps: 8, weight: id === 'pull' ? null : 50 });
        });
        view.render();
        if (id === 'press') assert.equal(completedGroups().length, 0);
    }
    assert.equal(completedGroups().length, 1);
    const focusCount = focusCalls.length;
    await controls('Add Press set')[0].click();
    assert.ok(focusCalls.length > focusCount);
    assert.equal(completedGroups().length, 0);
    await controls('Complete workout')[0].click();
    assert.equal(controller.snapshot.session.status, 'completed');
    assert.deepEqual(transitions, [['review', 1], ['finish', 2]]);
    assert.equal(controller.snapshot.workouts.length, 6);
});

test('completing weighted and bodyweight sets retains their fields without moving focus', async t => {
    const pair = [{ id: 'pair', type: 'superset', exerciseIds: ['press', 'pull'] }];
    const catalog = [...exercises, { id: 'pull', name: 'Pull-ups', requiresWeight: false }];
    const snapshot = {
        session: { id: 'active', status: 'active', date: '2026-12-01', revision: 1, layout: pair },
        goals: [{ exerciseId: 'press', goalVolume: null }, { exerciseId: 'pull', goalVolume: null }],
        workouts: []
    };
    const { root, view, controller, controls, focusCalls } = await fixture(t, {
        catalog,
        rerenderOnChange: true,
        storage: {
            async logAscendSet(request) {
                snapshot.workouts.push({
                    id: request.requestId, exerciseId: request.exerciseId, reps: request.reps, weight: request.weight
                });
                snapshot.session.revision++;
            },
            async getAscendSession() { return structuredClone(snapshot); }
        }
    });
    controller.snapshot = structuredClone(snapshot);
    view.render();
    await controller.saveRow('press', controller.getRows('press')[0].id, { reps: '8', weight: '50' });
    await controller.saveRow('pull', controller.getRows('pull')[0].id, { reps: '8' });

    const focusCount = focusCalls.length;
    await controls('Complete Press set 1')[0].click();
    assert.equal(focusCalls.length, focusCount);
    await controls('Complete Pull-ups set 1')[0].click();
    assert.equal(focusCalls.length, focusCount);
    assert.equal(controls('Complete Pull-ups set 1')[0].attributes['aria-pressed'], 'true');
    const savedInputs = find(root, node => node.tagName === 'input' &&
        node.attributes['aria-label'].startsWith('Pull-ups set 1 '));
    assert.deepEqual(savedInputs.map(input => [input.attributes['aria-label'], input.value, input.disabled]),
        [['Pull-ups set 1 reps', '8', true]]);
});

test('set percentages precede reps and indicate whether saving the set would exceed the goal', async t => {
    const pair = [{ id: 'pair', type: 'superset', exerciseIds: ['press', 'pull'] }];
    const catalog = [...exercises, { id: 'pull', name: 'Pull-ups', requiresWeight: false }];
    const { root, view, controller } = await fixture(t, { catalog });
    controller.snapshot = {
        session: { id: 'active', status: 'active', date: '2026-12-01', revision: 1, layout: pair },
        goals: [{ exerciseId: 'press', goalVolume: 1200 }, { exerciseId: 'pull', goalVolume: 12 }],
        workouts: [
            { id: 'press-saved', exerciseId: 'press', reps: 16, weight: 50 },
            { id: 'pull-saved', exerciseId: 'pull', reps: 5, weight: null }
        ]
    };
    view.render();

    const pressReps = find(root, node => node.attributes['aria-label'] === 'Press set 2 reps')[0];
    const pressWeight = find(root, node => node.attributes['aria-label'] === 'Press set 2 kg')[0];
    const pullReps = find(root, node => node.attributes['aria-label'] === 'Pull-ups set 2 reps')[0];
    const rowFor = input => find(root, node => node.className?.startsWith('training-set-row') && node.contains(input))[0];
    const [pressContribution, pullContribution] = [rowFor(pressReps), rowFor(pullReps)].map(row => {
        assert.equal(row.children[0].className, 'set-volume-percent');
        return row.children[0];
    });
    assert.deepEqual([pressContribution.textContent, pullContribution.textContent], ['—', '—']);
    pressReps.value = '8';
    pressReps.listeners.input();
    assert.equal(pressContribution.textContent, '—');
    for (const [weight, percentage, projection] of [
        ['48', '32%', 'below'],
        ['50', '33%', ''],
        ['50.01', '33%', 'above'],
        ['', '—', '']
    ]) {
        pressWeight.value = weight;
        pressWeight.listeners.input();
        assert.equal(pressContribution.textContent, percentage);
        assert.equal(pressContribution.attributes['data-projection'], projection);
    }
    pullReps.value = '8';
    pullReps.listeners.input();
    assert.equal(pullContribution.textContent, '67%');
    assert.equal(pullContribution.attributes['data-projection'], 'above');
});

test('rep arrows update only their row within the allowed range and persist the edited reps', async t => {
    const { root, view, controller, options, controls } = await fixture(t);
    const snapshot = {
        session: { id: 'active', status: 'active', date: '2026-12-01', revision: 1, layout },
        goals: [{ exerciseId: 'press', goalVolume: 100 }], workouts: []
    };
    controller.snapshot = snapshot;
    const [first] = controller.getRows('press');
    await controller.saveRow('press', first.id, { weight: '25' });
    view.render();
    const [reps] = find(root, node => node.attributes['aria-label'] === 'Press set 1 reps');
    const [up] = controls('Increase reps for Press set 1');
    const [down] = controls('Decrease reps for Press set 1');
    await down.click();
    assert.equal(reps.value, '');
    await up.click();
    assert.equal(reps.value, '1');
    await down.click();
    assert.equal(reps.value, '1');
    await up.click();
    assert.equal(reps.value, '2');
    assert.equal(find(root, node => node.className === 'set-volume-percent')[0].textContent, '50%');

    reps.value = '999';
    await reps.listeners.input();
    await up.click();
    assert.equal(reps.value, '999');
    await down.click();
    assert.equal(reps.value, '998');

    const reopened = createSessionController({
        ...options,
        storage: { ...options.storage, getActiveAscendSession: async () => snapshot }
    });
    await reopened.load();
    const [restoredFirst, restoredSecond] = reopened.getRows('press');
    assert.deepEqual([restoredFirst.reps, restoredFirst.weight, restoredSecond.reps], ['998', '25', '']);
});

test('all entered sets share the combined projected color and update without moving focus', async t => {
    const { root, view, controller, focusCalls } = await fixture(t);
    controller.snapshot = {
        session: { id: 'active', status: 'active', date: '2026-12-01', revision: 1, layout },
        goals: [{ exerciseId: 'press', goalVolume: 1000 }],
        workouts: [{ id: 'saved', exerciseId: 'press', reps: 10, weight: 20 }]
    };
    view.render();
    const inputs = find(root, node => node.tagName === 'input' && !node.disabled);
    const pendingContributions = () => find(root, node => node.className === 'set-volume-percent' &&
        node.attributes['data-projection'] !== undefined);
    const contributions = pendingContributions();
    const enter = (input, value) => {
        input.value = value;
        input.listeners.input();
    };
    enter(inputs[0], '8');
    enter(inputs[1], '50');
    enter(inputs[2], '8');
    enter(inputs[3], '48');
    assert.deepEqual(contributions.map(node => node.attributes['data-projection']), ['below', 'below']);
    enter(inputs[3], '50');
    assert.deepEqual(contributions.map(node => node.textContent), ['40%', '40%']);
    assert.deepEqual(contributions.map(node => node.attributes['data-projection']), ['', '']);
    enter(inputs[3], '51');
    assert.deepEqual(contributions.map(node => node.attributes['data-projection']), ['above', 'above']);
    enter(inputs[3], '0');
    assert.equal(contributions[1].textContent, '1%');
    enter(inputs[3], '');
    assert.deepEqual(contributions.map(node => node.attributes['data-projection']), ['below', '']);
    assert.equal(contributions[1].textContent, '—');
    assert.equal(focusCalls.length, 0);
    view.render();
    assert.deepEqual(pendingContributions().map(node => node.attributes['data-projection']), ['below', '']);
});

test('decimal volume equal to the goal remains neutral', async t => {
    const { root, view, controller } = await fixture(t);
    controller.snapshot = {
        session: { id: 'active', status: 'active', date: '2026-12-01', revision: 1, layout },
        goals: [{ exerciseId: 'press', goalVolume: 0.3 }],
        workouts: [{ id: 'saved', exerciseId: 'press', reps: 1, weight: 0.1 }]
    };
    view.render();
    const inputs = find(root, node => node.tagName === 'input' && !node.disabled);
    inputs[0].value = '1';
    inputs[0].listeners.input();
    inputs[1].value = '0.2';
    inputs[1].listeners.input();
    const contribution = find(root, node => node.className === 'set-volume-percent' &&
        node.attributes['data-projection'] !== undefined)[0];
    assert.equal(contribution.textContent, '67%');
    assert.equal(contribution.attributes['data-projection'], '');
});

test('invalid input stays editable and a weighted zero is accepted without creating an invalid pending request', async t => {
    const snapshot = {
        session: { id: 'active', status: 'active', date: '2026-12-01', revision: 1, layout },
        goals: [{ exerciseId: 'press', goalVolume: null }], workouts: []
    };
    const { root, view, controller, controls } = await fixture(t, {
        storage: {
            async logAscendSet(request) {
                snapshot.workouts.push({ id: request.requestId, exerciseId: 'press', reps: request.reps, weight: request.weight });
            },
            async getAscendSession() { return structuredClone(snapshot); }
        }
    });
    controller.snapshot = snapshot;
    view.render();
    await controls('Complete Press set 1')[0].click();
    assert.match(root.textContent, /Enter reps and weight/);
    assert.ok(!controller.pending);
    const row = controller.getRows('press')[0];
    await controller.saveRow('press', row.id, { reps: '1.5', weight: '0' });
    view.render();
    await controls('Complete Press set 1')[0].click();
    assert.ok(!controller.pending);
    assert.equal(snapshot.workouts.length, 0);
    await controller.saveRow('press', row.id, { reps: '8' });
    view.render();
    await controls('Complete Press set 1')[0].click();
    assert.equal(snapshot.workouts[0].weight, 0);
    assert.equal(find(root, node => node.className === 'training-set-row').length, 2);
});

test('Training Summary renders weekly states and charts only while expanded', async t => {
    let status = 'loading';
    let reads = 0;
    let retries = 0;
    const { root, view, controls } = await fixture(t, {
        trainingOptions: {
            getWeekStatus: () => status,
            getWeekError: () => 'Weekly data unavailable',
            getWeekWorkouts: () => { reads++; return [{ exerciseId: 'press', date: '2026-12-01', reps: 5, weight: 50 }]; },
            onRetryWeek: () => { retries++; }
        }
    });
    assert.doesNotMatch(root.textContent, /Loading this week/);
    toggleTrainingSummary(root);
    assert.match(root.textContent, /Loading this week/);
    status = 'error';
    view.render();
    assert.match(root.textContent, /Weekly data unavailable/);
    await controls('Retry')[0].click();
    assert.equal(retries, 1);
    toggleTrainingSummary(root, false);
    for (status of ['error', 'ready']) {
        view.render();
        assert.doesNotMatch(root.textContent, /Loading this week|Weekly data unavailable|No muscle data|Loading chart/);
        assert.equal(find(root, node => node.tagName === 'canvas').length, 0);
    }
    assert.equal(reads, 0);
    toggleTrainingSummary(root);
    assert.equal(reads, 1);
    assert.equal(find(root, node => node.tagName === 'canvas').length, 1);
    toggleTrainingSummary(root, false);
    assert.equal(find(root, node => node.tagName === 'canvas').length, 0);
});

test('Train ends with Add exercise and Complete; only adding is available before a workout starts', async t => {
    let ready = false;
    const { root, view, controls } = await fixture(t, {
        trainingOptions: { isReadyToStart: () => ready }
    });
    const add = controls('Add exercise')[0];
    const complete = controls('Complete workout')[0];
    assert.equal(root.children.at(-1), add.parent);
    assert.deepEqual(add.parent.children, [add, complete]);
    assert.equal(add.disabled, true);
    assert.equal(complete.disabled, true);
    ready = true;
    view.render();
    assert.equal(controls('Add exercise')[0].disabled, false);
    assert.equal(controls('Complete workout')[0].disabled, true);
});

test('single exercises still append to the timeline and can be linked in the layout editor', async t => {
    t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 10, 30, 23, 59).getTime() });
    const catalog = [...exercises, { id: 'pull', name: 'Pull-ups', requiresWeight: false }];
    const { controller, controls, root, body, focusCalls, view } = await fixture(t, {
        catalog,
        rerenderOnChange: true,
        storage: {
            async updateAscendSessionLayout(request) {
                assert.equal(request.sessionId, controller.snapshot.session.id);
                assert.equal(request.revision, controller.snapshot.session.revision);
                return {
                    ...controller.snapshot,
                    session: { ...controller.snapshot.session, layout: request.layout, revision: request.revision + 1 },
                    goals: catalog.map(({ id }) => ({ exerciseId: id, goalVolume: null }))
                };
            }
        }
    });
    const pick = name => find(body, node => node.tagName === 'button' && node.ownText === name);
    await controls('Add exercise')[0].click();
    assert.equal(controller.snapshot, null);
    t.mock.timers.setTime(new Date(2026, 11, 1, 0, 1).getTime());
    await pick('Press')[0].click();
    assert.equal(controller.snapshot.session.date, '2026-12-01');
    assert.equal(controls('Complete workout')[0].disabled, false);
    await controls('Add exercise')[0].click();
    assert.equal(pick('Press').length, 0);
    await pick('Pull-ups')[0].click();
    assert.deepEqual(controller.snapshot.session.layout.map(group => group.exerciseIds), [['press'], ['pull']]);
    assert.equal(focusCalls.at(-1).attributes['aria-label'], 'Pull-ups');
    assert.equal(controls('Link with next exercise').length, 0);
    view.editSession();
    await controls('Link with next exercise')[0].click();
    await controls('Apply changes')[0].click();
    assert.deepEqual(controller.snapshot.session.layout.map(group => group.exerciseIds), [['press', 'pull']]);
    const entries = find(root, node => node.className === 'timeline-entry');
    assert.deepEqual(entries.map(entry => entry.attributes['aria-label']), ['Superset: Press and Pull-ups']);
    assert.equal(controls('Complete Press set 1').length, 1);
    assert.equal(controls('Complete Pull-ups set 1').length, 1);
    assert.equal(controls('Unlink superset').length, 0);
});

test('editing a loaded draft preserves retained inputs and clearing persists without starting a session', async t => {
    const pair = { id: 'pair', type: 'superset', exerciseIds: ['press', 'pull'] };
    const catalog = [...exercises, { id: 'pull', name: 'Pull-ups', requiresWeight: false },
        { id: 'dip', name: 'Dips', requiresWeight: false }];
    const { view, controller, controls, body, options } = await fixture(t, { catalog });
    await view.loadLayout([pair]);
    const enter = async (id, value) => controller.saveRow(id, controller.getRows(id)[0].id, { reps: value });
    await enter('press', '12');
    await enter('pull', '5');
    view.editSession();
    assert.equal(controls('Delete session').length, 0);
    await controls('Remove group')[0].click();
    await controls('Cancel')[0].click();
    assert.deepEqual(controller.plannerDraft, [pair]);
    view.editSession();
    await controls('Replace Press')[0].click();
    await find(body, node => node.tagName === 'button' && node.ownText === 'Dips')[0].click();
    await controls('Apply changes')[0].click();
    assert.equal(controller.snapshot, null);
    const resumed = createSessionController(options);
    await resumed.load();
    assert.deepEqual(resumed.plannerDraft, [{ ...pair, exerciseIds: ['dip', 'pull'] }]);
    assert.equal(resumed.getRows('pull')[0].reps, '5');
    assert.equal(resumed.drafts.press, undefined);
    window.confirm = () => false;
    await controls('Clear workout')[0].click();
    assert.equal(controller.plannerDraft.length, 1);
    window.confirm = () => true;
    await controls('Clear workout')[0].click();
    await resumed.load();
    assert.deepEqual(resumed.plannerDraft, []);
    assert.deepEqual(resumed.drafts, {});
});

test('the timeline picker commits a pair only after both exercises are selected', async t => {
    const catalog = [...exercises, { id: 'pull', name: 'Pull-ups', requiresWeight: false },
        { id: 'dip', name: 'Dips', requiresWeight: false }];
    const { body, controller, controls, root, view } = await fixture(t, { catalog });
    await view.loadLayout(layout);
    const pick = label => find(body, node => node.tagName === 'button' &&
        (node.ownText === label || node.attributes['aria-label'] === label))[0];
    const begin = async () => {
        await controls('Add exercise')[0].click();
        await pick('Add as superset').click();
        assert.equal(pick('Press'), undefined);
        await pick('Pull-ups').click();
        assert.equal(pick('Pull-ups'), undefined);
    };
    await begin();
    await pick('Close dialog').click();
    assert.equal(controller.snapshot, null);
    assert.deepEqual(controller.plannerDraft, layout);
    await begin();
    await pick('Dips').click();
    assert.deepEqual(controller.snapshot.session.layout.map(({ type, exerciseIds }) => [type, exerciseIds]), [
        ['single', ['press']], ['superset', ['pull', 'dip']]
    ]);
    assert.equal(find(root, node => node.attributes['aria-label'] === 'Superset: Pull-ups and Dips').length, 1);
});
test('a Journal-loaded timeline retains drafted sets on reload and starts when the first set is logged', async t => {
    const requests = [];
    let active;
    const { view, controller, options } = await fixture(t, {
        storage: {
            async logAscendSet(request) { requests.push(request); },
            async getAscendSession() {
                return { ...active.snapshot, workouts: requests.map(request => ({ ...request, id: request.requestId })) };
            }
        }
    });
    assert.equal(await view.loadLayout(layout), true);
    const [row] = controller.getRows('press');
    await controller.saveRow('press', row.id, { reps: '6', weight: '40' });
    const root = new Node('main');
    active = createSessionController(options);
    await active.load();
    createTrainingView({ root, controller: active, getExercises: () => exercises, notify: () => {} }).render();
    await find(root, node => node.attributes['aria-label'] === 'Complete Press set 1')[0].click();
    assert.deepEqual(active.snapshot.session.layout, layout);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].rowId, row.id);
    assert.deepEqual([requests[0].reps, requests[0].weight], [6, 40]);
    assert.deepEqual(active.plannerDraft, []);
});

test('idle Train shows an achievement notice above the progression, workout and muscle balance disclosure', async t => {
    const lastSession = {
        session: {
            id: 'last', date: '2026-12-09', status: 'completed', layout, completionXpAwarded: 125,
            completionRewards: { totalXp: 125, essence: 16,
                achievements: [{ name: 'Strong start', category: 'training', xp: 25, essence: 16 }],
                xpLines: [{ key: 'day:2026-12-09', label: 'Training day', amount: 100 }] }
        },
        goals: [], workouts: [{ exerciseId: 'press', reps: 5, weight: 82.5 }, { exerciseId: 'press', reps: 4, weight: 80 }]
    };
    const { body, root, view, controller, controls } = await fixture(t, { trainingOptions: {
        getLastSession: () => lastSession,
        isReadyToStart: () => false,
        renderProgression: panel => panel.append(new Node('p'))
    } });
    const sections = root.children.map(node => node.className);
    assert.deepEqual(sections.slice(0, 2), ['achievement-reveal achievement-notification', 'training-summary']);
    assert.ok(sections.indexOf('timeline-actions') > 1);
    const [achievements, overview] = root.children;
    assert.equal(overview.tagName, 'details');
    assert.equal(overview.open, false);
    assert.equal(overview.children[0].tagName, 'summary');
    assert.deepEqual(find(overview, node => node.tagName === 'details'), [overview]);
    const [progression, summary, week] = overview.children[1].children;
    assert.deepEqual(find(root, node => node.className === 'week-overview'), [week]);
    assert.match(week.textContent, /THIS WEEK · MUSCLE BALANCE/);
    assert.match(achievements.textContent, /ACHIEVEMENT UNLOCKED.*Strong start/);
    assert.equal(find(achievements, node => node.tagName === 'h3')[0].textContent, 'Strong start');
    assert.match(progression.textContent, /PERSONAL PROGRESSION/);
    assert.match(summary.textContent, /PREVIOUS WORKOUT · 2026-12-09/);
    assert.match(summary.textContent, /732\.5.*Weighted volume/);
    assert.match(summary.textContent, /2.*Sets/);
    assert.match(summary.textContent, /\+125.*XP earned/);
    assert.doesNotMatch(summary.textContent, /XP breakdown|Training day|View details|Strong start/);
    const [essence] = find(summary, node => node.className === 'completion-stat essence');
    assert.equal(essence.tagName, 'div');
    assert.equal(essence.textContent.trim(), '+16 Essence crystals');
    assert.equal(progression.children[1].children.length, 1);
    assert.equal(find(body, node => node.tagName === 'dialog').length, 0);

    await controls('Review history')[0].click();
    assert.equal(overview.open, true);
    assert.equal(overview.scrolledIntoView, true);
    view.render();
    assert.equal(root.children[1].open, true);
    assert.match(root.children[1].textContent, /No muscle data saved this week/);
    const xp = find(root, node => node.attributes['aria-label'] === 'XP earned: view breakdown')[0];
    assert.equal(xp.tagName, 'button');
    assert.equal(xp.attributes['aria-haspopup'], 'dialog');
    await xp.click();
    const popup = find(body, node => node.tagName === 'dialog')[0];
    assert.equal(popup.open, true);
    assert.match(popup.textContent, /XP breakdown.*Training day.*\+100 XP/);
    view.dispose();
    assert.equal(popup.open, false);

    root.children[1].open = false;
    view.render();
    assert.equal(root.children[1].open, false);
    controller.snapshot = { session: { status: 'active', id: 'active', date: '2026-12-11', layout },
        goals: [{ exerciseId: 'press', goalVolume: null }], workouts: [] };
    view.render();
    assert.equal(find(root, node => node.className === 'training-summary').length, 0);
});

test('dismissing a Train achievement notice persists for that workout but does not hide later unlocks', async t => {
    let session = {
        id: 'last', date: '2026-12-09', completionXpAwarded: 100,
        completionRewards: { xpLines: [], essence: 1,
            achievements: [{ name: 'Strong start', category: 'training', xp: 100, essence: 1 }] }
    };
    const trainingOptions = { getLastSession: () => ({ session, workouts: [] }) };
    const { root, view, controller, controls } = await fixture(t, { trainingOptions });
    const notices = () => controls('Dismiss achievement notification');
    assert.equal(notices()[0].ownText, '×');
    await notices()[0].click();
    assert.equal(notices().length, 0);
    assert.equal(document.activeElement, root.children[0].firstChild);
    view.render();
    assert.equal(notices().length, 0);

    const reopened = createTrainingView({ root, controller, getExercises: () => exercises, notify: () => {}, ...trainingOptions });
    reopened.render();
    assert.equal(notices().length, 0);
    session = { ...session, id: 'next', date: '2026-12-10', completionRewards: {
        ...session.completionRewards, achievements: [{ name: 'Next milestone', category: 'training', xp: 100, essence: 1 }]
    } };
    reopened.render();
    assert.equal(notices().length, 1);
    assert.match(root.children[0].textContent, /Next milestone/);
});

test('previous workout XP popup explains already-earned daily rewards and does not invent old receipts', async t => {
    const lastSession = {
        session: { id: 'last', date: '2026-12-09', completionXpAwarded: 0,
            completionRewards: { xpLines: [], achievements: [], essence: 0 } },
        workouts: []
    };
    const { body, root, view } = await fixture(t, { trainingOptions: { getLastSession: () => lastSession } });
    assert.equal(find(root, node => node.className === 'achievement-reveal').length, 0);
    assert.equal(find(root, node => node.className === 'completion-stat essence').length, 0);
    const xp = () => find(root, node => node.attributes['aria-label'] === 'XP earned: view breakdown');
    await xp()[0].click();
    const popup = find(body, node => node.tagName === 'dialog')[0];
    assert.match(popup.textContent, /Daily rewards already earned/);
    popup.close();
    lastSession.session.completionRewards = null;
    lastSession.session.completionXpAwarded = null;
    view.render();
    assert.equal(xp().length, 0);
    assert.match(root.textContent, /Unavailable.*XP earned/);
});

test('previous workout reports loading, empty and failed reads with retry without blocking training', async t => {
    let status = 'loading';
    let retries = 0;
    const { root, view, controls } = await fixture(t, { trainingOptions: {
        getLastSessionStatus: () => status,
        getLastSessionError: () => 'Network down',
        onRetryLastSession: () => { retries++; }
    } });
    const summary = () => find(root, node => node.className === 'last-session')[0];
    assert.match(summary().textContent, /Loading previous workout/);
    status = 'ready';
    view.render();
    assert.match(summary().textContent, /No completed workouts yet/);
    status = 'error';
    view.render();
    assert.match(summary().textContent, /Could not load previous workout: Network down/);
    await find(summary(), node => node.tagName === 'button' && node.ownText === 'Retry')[0].click();
    assert.equal(retries, 1);
    assert.equal(controls('Add exercise')[0].disabled, false);
});

test('supersets keep progression in the layout editor but show compact headers in the timeline', async t => {
    const plannedLayout = [{ id: 'pair', type: 'superset', exerciseIds: ['press', 'pull'] }];
    const catalog = [...exercises, { id: 'pull', name: 'Pull-ups', muscle: 'back', requiresWeight: false }];
    const history = [
        { exerciseId: 'press', date: '2026-11-27', reps: 10, weight: 20 },
        { exerciseId: 'press', date: '2026-11-28', reps: 10, weight: 30, sessionId: 'morning' },
        { exerciseId: 'press', date: '2026-11-28', reps: 5, weight: 40, sessionId: 'evening' },
        { exerciseId: 'pull', date: '2026-11-28', reps: 12, weight: null },
        { exerciseId: 'press', date: '2026-12-01', reps: 10, weight: 99, sessionId: 'active' },
        { exerciseId: 'press', date: '2026-12-02', reps: 10, weight: 99 }
    ];
    t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 1, 12).getTime() });
    const { root, view, controller, controls } = await fixture(t, {
        catalog, trainingOptions: { getHistoryWorkouts: () => history }
    });
    controller.snapshot = {
        session: { id: 'editor', status: 'active', date: '2026-12-01', layout: plannedLayout },
        goals: [{ exerciseId: 'press', goalVolume: 500 }, { exerciseId: 'pull', goalVolume: 12 }],
        workouts: []
    };
    view.editSession();
    const plannerRows = find(root, node => node.className === 'planner-exercise');
    assert.equal(plannerRows.length, 2);
    assert.match(plannerRows[0].textContent, /Press/);
    assert.doesNotMatch(plannerRows[0].textContent, /Pull-ups/);
    assert.match(plannerRows[1].textContent, /Pull-ups/);
    assert.match(find(root, node => node.className === 'planner-heading')[0].textContent, /Superset 1 chest • back/);
    assert.deepEqual(find(root, node => node.className === 'planner-stats').map(node => node.textContent),
        ['1 × 10 reps • 99 kg', '1 × 12 reps • BW']);
    assert.deepEqual(find(root, node => node.className?.startsWith('planner-trend')).map(node => node.textContent), ['+395%']);
    assert.equal(find(root, node => node.className === 'exercise-progression planner-progression').length, 2);
    const spark = find(plannerRows[0], node => node.className === 'planner-sparkline')[0];
    assert.equal(find(spark, node => node.attributes.class === 'planner-spark-area').length, 1);
    assert.equal(find(spark, node => node.tagName === 'polyline').length, 1);
    assert.equal(find(spark, node => node.className === 'planner-spark-dot').length, 0);
    assert.match(plannerRows[0].textContent, /2026-12-01 · 990 kg·reps/);
    await controls('Cancel')[0].click();
    const panels = find(root, node => node.className === 'training-panel');
    assert.equal(panels.length, 2);
    assert.equal(find(root, node => node.className === 'exercise-progression').length, 0);
    assert.equal(find(root, node => node.className?.includes('volume-trend-bar')).length, 0);
    for (const panel of panels) {
        const header = find(panel, node => node.className === 'training-panel-header')[0];
        assert.ok(find(header, node => node.tagName === 'h2').length);
        assert.equal(find(header, node => node.attributes.role === 'progressbar').length, 1);
    }
    assert.equal(find(panels[0], node => node.tagName === 'input').length, 6);
    assert.equal(find(panels[1], node => node.tagName === 'input').length, 3);
});

test('exercise progression distinguishes loading, failed history with retry, and no prior training', async t => {
    let status = 'loading';
    let retries = 0;
    const { root, view, controller } = await fixture(t, {
        trainingOptions: {
            getHistoryStatus: () => status,
            getHistoryError: () => 'History unavailable',
            onRetryHistory: () => { retries++; }
        }
    });
    controller.snapshot = {
        session: { id: 'active', status: 'active', date: '2026-12-01', layout },
        goals: [{ exerciseId: 'press', goalVolume: null }], workouts: []
    };
    view.editSession();
    assert.match(root.textContent, /Loading progression/);
    assert.doesNotMatch(root.textContent, /No previous training/);
    status = 'error';
    view.render();
    assert.match(root.textContent, /History unavailable/);
    const retry = find(root, node => node.tagName === 'button' && node.ownText === 'Retry progression')[0];
    await retry.click();
    assert.equal(retries, 1);
    status = 'ready';
    view.render();
    assert.match(root.textContent, /No previous training/);
});

test('planner groups put layout controls in the header and replacement on each exercise thumbnail', async t => {
    const plannedLayout = [
        { id: 'pair', type: 'superset', exerciseIds: ['press', 'pull'] },
        { id: 'single', type: 'single', exerciseIds: ['curl'] }
    ];
    const catalog = [...exercises,
        { id: 'pull', name: 'Pull-ups', muscle: 'back', requiresWeight: false },
        { id: 'curl', name: 'Curl', muscle: 'biceps', requiresWeight: true }
    ];
    const { root, controls, controller, view } = await fixture(t, { catalog });
    controller.snapshot = {
        session: { id: 'active', status: 'active', date: '2026-12-01', layout: plannedLayout },
        goals: [], workouts: []
    };
    view.editSession();
    const rows = find(root, node => node.className?.split(' ').includes('planner-row'));
    for (const [index, row] of rows.entries()) {
        const header = find(row, node => node.className === 'planner-row-header')[0];
        assert.ok(header);
        assert.equal(row.children[0].children[0], header);
        assert.equal(find(header, node => node.className === 'planner-badge')[0].textContent,
            plannedLayout[index].type === 'superset' ? 'S' : 'E');
        assert.equal(find(header, node => node.attributes['aria-label']?.startsWith('Replace ')).length, 0);
        const exerciseRows = find(row, node => node.className === 'planner-exercise');
        assert.equal(exerciseRows.length, plannedLayout[index].exerciseIds.length);
        for (const exerciseRow of exerciseRows) {
            const title = find(exerciseRow, node => node.className === 'planner-exercise-title')[0];
            const name = title.children.find(node => node.tagName === 'strong').textContent;
            const media = find(exerciseRow, node => node.className === 'planner-media')[0];
            const replace = find(media, node => node.attributes['aria-label'] === `Replace ${name}`)[0];
            assert.ok(replace);
            assert.match(replace.children[0].src, /\/controls\/swap\.png$/);
        }
    }
    assert.equal(controls('Move group up')[0].disabled, true);
    assert.equal(controls('Move group down')[1].disabled, true);
    await controls('Move group down')[0].click();
    const groupNames = () => find(root, node => node.className === 'planner-row-title')
        .map(row => find(row, node => node.className === 'planner-exercise-title').map(title => title.children[0].ownText));
    assert.deepEqual(groupNames(), [['Curl'], ['Press', 'Pull-ups']]);
    const connectors = () => find(root, node => node.className?.includes('planner-connector'))
        .map(node => [node.attributes['aria-label'], node.className.includes('is-unlinked')]);
    assert.deepEqual(connectors(), [['Unlink superset', false]]);
    await controls('Unlink superset')[0].click();
    assert.deepEqual(groupNames(), [['Curl'], ['Press'], ['Pull-ups']]);
    assert.deepEqual(connectors(), [['Link with next exercise', true], ['Link with next exercise', true]]);
    await controls('Link with next exercise')[1].click();
    assert.deepEqual(groupNames(), [['Curl'], ['Press', 'Pull-ups']]);
    await controls('Unlink superset')[0].click();
    await controls('Remove group')[0].click();
    assert.deepEqual(groupNames(), [['Press'], ['Pull-ups']]);
    assert.deepEqual(controller.snapshot.session.layout, plannedLayout);
    controller.pending = { kind: 'start' };
    view.render();
    for (const label of ['Replace Press', 'Move group down', 'Remove group']) {
        assert.equal(controls(label)[0].disabled, true);
    }
});

test('editSession opens layout editing for active and review sessions without discarding open edits', async t => {
    const { root, view, controller, controls } = await fixture(t);
    view.editSession();
    assert.equal(controls('Apply changes').length, 0);
    for (const status of ['active', 'review']) {
        controller.snapshot = {
            session: { status, id: 'active', date: '2026-12-01', layout },
            goals: [{ exerciseId: 'press', goalVolume: null }], workouts: []
        };
        view.render();
        assert.equal(controls('Replace session layout').length, 0);
        assert.equal(controls('Apply changes').length, 0);
        view.editSession();
        assert.doesNotMatch(root.textContent, /Edit session layout/);
        const actions = controls('Add exercise')[0].parent;
        assert.equal(root.children.at(-1), actions);
        assert.deepEqual(actions.children.map(node => node.attributes['aria-label']), ['Add exercise', 'Apply changes', 'Cancel', 'Delete session']);
        assert.equal(find(root, node => node.className === 'planner-exercise-title').length, 1);
        await controls('Remove group')[0].click();
        view.editSession();
        assert.equal(find(root, node => node.className === 'planner-exercise-title').length, 0);
        await controls('Cancel')[0].click();
        assert.equal(controller.snapshot.session.status, status);
        assert.deepEqual(controller.snapshot.session.layout, layout);
    }
    controller.pending = { kind: 'log' };
    view.editSession();
    assert.equal(controls('Apply changes').length, 0);
});

test('active logging opens a volume curve for the same latest 10 dates as the exercise history', async t => {
    const plannedLayout = [{ id: 'pair', type: 'superset', exerciseIds: ['press', 'pull'] }];
    const catalog = [...exercises, { id: 'pull', name: 'Pull-ups', requiresWeight: false }];
    const history = [
        { exerciseId: 'press', sessionId: 'a', date: '2026-11-20', sequence: 2, reps: 18, weight: 35 },
        { exerciseId: 'press', sessionId: 'a', date: '2026-11-20', sequence: 1, reps: 20, weight: 30 },
        { exerciseId: 'press', sessionId: 'a', date: '2026-11-20', sequence: 3, reps: 15, weight: 22.5 },
        { exerciseId: 'press', sessionId: 'b', date: '2026-11-21', sequence: 1, reps: 10, weight: 0 },
        ...Array.from({ length: 10 }, (_, index) => ({
            exerciseId: 'press', sessionId: `old-${index}`, date: `2026-10-${String(index + 10)}`, sequence: 1, reps: 5, weight: 10
        })),
        { exerciseId: 'press', sessionId: 'active', date: '2026-12-01', sequence: 1, reps: 1, weight: 1 },
        { exerciseId: 'press', sessionId: 'future', date: '2026-12-02', sequence: 1, reps: 1, weight: 1 },
        { exerciseId: 'pull', sessionId: 'a', date: '2026-11-20', sequence: 1, reps: 20, weight: null },
        { exerciseId: 'pull', sessionId: 'a', date: '2026-11-20', sequence: 2, reps: 14, weight: null }
    ];
    let status = 'loading';
    const { root, body, view, controller, controls } = await fixture(t, {
        catalog,
        trainingOptions: { getHistoryWorkouts: () => history, getHistoryStatus: () => status }
    });
    status = 'ready';
    controller.snapshot = {
        session: { id: 'active', status: 'active', date: '2026-12-01', layout: plannedLayout },
        goals: [{ exerciseId: 'press', goalVolume: null }, { exerciseId: 'pull', goalVolume: null }], workouts: []
    };
    view.render();
    assert.doesNotMatch(root.textContent, /Superset|Exercise|SUPERSET|EXERCISE|Reps|kg |Log|History/);
    assert.equal(find(root, node => node.className === 'set-number').length, 0);
    assert.equal(find(root, node => node.tagName === 'input')[0].attributes['aria-label'], 'Press set 1 reps');
    const rows = () => find(body, node => node.className === 'exercise-history-row').map(node => node.textContent);
    const points = () => find(body, node => node.className === 'history-volume-point');
    const caption = () => find(body, node => node.className === 'progression-caption')[0].textContent;
    const pointLabel = (date, value, unit) => `${date} · ${value.toLocaleString()} ${unit}`;
    status = 'loading';
    await controls('Press history')[0].click();
    assert.match(body.textContent, /Loading history/);
    assert.equal(points().length, 0);
    status = 'ready';
    view.render();
    assert.deepEqual(rows(), [
        '[2026-11-21] 10x0',
        '[2026-11-20] 20x30 18x35 15x22.5',
        ...Array.from({ length: 8 }, (_, index) => `[2026-10-${19 - index}] 5x10`)
    ]);
    assert.deepEqual(points().map(point => point.attributes['aria-label']), [
        ...Array.from({ length: 8 }, (_, index) => pointLabel(`2026-10-${12 + index}`, 50, 'kg·reps')),
        pointLabel('2026-11-20', 1567.5, 'kg·reps'),
        pointLabel('2026-11-21', 10, 'kg·reps')
    ]);
    const [curve] = find(body, node => node.tagName === 'polyline');
    const coordinates = curve.attributes.points.split(' ').map(point => point.split(',').map(Number));
    assert.equal(coordinates.length, 10);
    const [[peakX, peakY], [lastX, lastY]] = coordinates.slice(-2);
    assert.ok(peakX < lastX && peakY < lastY, 'the curve drops from the peak to the latest date');
    assert.equal(caption(), pointLabel('2026-11-21', 10, 'kg·reps'));
    await points().at(-2).click();
    assert.equal(caption(), pointLabel('2026-11-20', 1567.5, 'kg·reps'));
    view.dispose();
    assert.equal(rows().length, 0);
    await controls('Pull-ups history')[0].click();
    assert.deepEqual(rows(), ['[2026-11-20] 20x 14x']);
    assert.deepEqual(points().map(point => point.attributes['aria-label']), [pointLabel('2026-11-20', 34, 'reps')]);
});

test('completion opens one saved-session summary after acknowledgement and Continue resets the timeline', async t => {
    const catalog = [
        ...exercises,
        { id: 'pull', name: 'Pull-ups', muscle: 'back', requiresWeight: false },
        { id: 'band', name: 'Band rows', muscle: 'back', requiresWeight: false }
    ];
    const review = {
        session: {
            id: 'completed-1', date: '2026-12-01', status: 'review', revision: 4,
            layout: [{ id: 'pair', type: 'superset', exerciseIds: ['press', 'pull'] }]
        },
        goals: [{ exerciseId: 'press', goalVolume: null }, { exerciseId: 'pull', goalVolume: null }],
        workouts: [
            { exerciseId: 'press', reps: 5, weight: 82.5 },
            { exerciseId: 'pull', reps: 7, weight: null },
            { exerciseId: 'press', reps: 4, weight: 80 },
            { exerciseId: 'band', reps: 11, weight: null }
        ]
    };
    let acknowledge;
    const response = new Promise(resolve => { acknowledge = resolve; });
    const { body, root, controller, view, controls } = await fixture(t, {
        catalog,
        storage: { async finishAscendSession() { return response; } },
        rerenderOnChange: true
    });
    controller.snapshot = review;
    view.render();
    const finishing = controls('Complete workout')[0].click();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(find(body, node => node.tagName === 'dialog').length, 0);
    assert.equal(controller.busy, true);

    acknowledge({ ...review, session: {
        ...review.session, status: 'completed', revision: 5, completionXpAwarded: 225,
        completionRewards: {
            totalXp: 225, essence: 1,
            xpLines: [{ key: 'day:2026-12-01', label: 'Training day', amount: 100 },
                { key: 'exercise-day:2026-12-01:press', label: 'Matched volume', amount: 25 },
                { key: 'achievement:first-workout', label: 'Strong start', amount: 100 }],
            achievements: [{ key: 'first-workout', name: 'Strong start', category: 'training', xp: 100, essence: 1 }]
        }
    } });
    await finishing;
    const dialogs = find(body, node => node.tagName === 'dialog');
    assert.equal(dialogs.length, 1);
    const dialog = dialogs[0];
    assert.match(dialog.textContent, /Workout complete/);
    assert.match(dialog.textContent, /732\.5.*Weighted volume/);
    assert.match(dialog.textContent, /18.*Unweighted reps/);
    assert.match(dialog.textContent, /4.*Sets/);
    assert.match(dialog.textContent, /3.*Exercises/);
    assert.match(dialog.textContent, /\+225.*XP earned/);
    assert.match(dialog.textContent, /Matched volume.*\+25/);
    assert.match(dialog.textContent, /ACHIEVEMENT UNLOCKED/);
    assert.match(dialog.textContent, /Strong start/);
    assert.match(dialog.textContent, /\+1 Essence/);
    assert.match(dialog.textContent, /View details/);
    assert.match(dialog.textContent, /Press.*5.*82\.5.*4.*80/);
    assert.match(dialog.textContent, /Pull-ups.*7/);
    assert.match(dialog.textContent, /Band rows.*11/);
    view.render();
    assert.equal(find(body, node => node.tagName === 'dialog')[0], dialog);

    await find(dialog, node => node.tagName === 'button' && node.ownText === 'Continue')[0].click();
    assert.equal(find(body, node => node.tagName === 'dialog').length, 0);
    assert.equal(controller.snapshot, null);
    assert.deepEqual(controller.plannerDraft, []);
    assert.doesNotMatch(root.textContent, /Work saved/);
});

test('a lost finish response waits for retry after reload and does not reopen after dismissal', async t => {
    const review = {
        session: { id: 'session-retry', date: '2026-12-01', status: 'review', revision: 1, layout },
        goals: [{ exerciseId: 'press', goalVolume: null }],
        workouts: [{ exerciseId: 'press', reps: 5, weight: 50 }]
    };
    const completed = {
        ...review,
        session: { ...review.session, status: 'completed', revision: 2, completionXpAwarded: 100 }
    };
    let attempts = 0;
    const { body, controller, view, options, controls } = await fixture(t, {
        storage: {
            async getAscendSession() { return completed; },
            async finishAscendSession() {
                if (++attempts === 1) throw new Error('Connection lost');
                return completed;
            }
        },
        rerenderOnChange: true
    });
    controller.snapshot = review;
    view.render();
    await controls('Complete workout')[0].click();
    assert.equal(find(body, node => node.tagName === 'dialog').length, 0);
    assert.equal(controller.pending.kind, 'finish');

    const resumedRoot = new Node('main');
    let resumedView;
    const resumed = createSessionController({ ...options, onChange: () => resumedView.render() });
    resumedView = createTrainingView({
        root: resumedRoot, controller: resumed, getExercises: () => exercises, notify: () => {}
    });
    await resumed.load();
    assert.equal(resumed.snapshot.session.status, 'completed');
    assert.equal(find(body, node => node.tagName === 'dialog').length, 0);
    await find(resumedRoot, node => node.tagName === 'button' && node.ownText === 'Retry')[0].click();
    const dialog = find(body, node => node.tagName === 'dialog')[0];
    assert.match(dialog.textContent, /\+100.*XP earned/);
    dialog.close();
    resumedView.render();
    assert.equal(find(body, node => node.tagName === 'dialog').length, 0);
    assert.match(resumedRoot.textContent, /Work saved/);
});

test('retry resumes a Complete request interrupted during its review transition', async t => {
    const active = {
        session: { id: 'review-retry', date: '2026-12-01', status: 'active', revision: 1, layout },
        goals: [{ exerciseId: 'press', goalVolume: null }], workouts: []
    };
    const review = { ...active, session: { ...active.session, status: 'review', revision: 2 } };
    let attempts = 0;
    const finishes = [];
    const { controller, view, controls, options } = await fixture(t, {
        storage: {
            async getAscendSession() { return review; },
            async reviewAscendSession() {
                if (++attempts === 1) throw new Error('Review acknowledgement lost');
                return review;
            },
            async finishAscendSession(_, revision) {
                finishes.push(revision);
                return { ...review, session: { ...review.session, status: 'completed', revision: 3 } };
            }
        }
    });
    controller.snapshot = active;
    view.render();
    await controls('Complete workout')[0].click();
    assert.deepEqual(finishes, []);

    const root = new Node('main');
    const resumed = createSessionController(options);
    await resumed.load();
    createTrainingView({ root, controller: resumed, getExercises: () => exercises, notify: () => {} }).render();
    assert.equal(resumed.snapshot.session.status, 'review');
    await find(root, node => node.tagName === 'button' && node.ownText === 'Retry')[0].click();
    assert.equal(resumed.snapshot.session.status, 'completed');
    assert.deepEqual(finishes, [2]);
});

test('completion shows unavailable metrics when historical receipts or exercise metadata are missing', async t => {
    const { body, controller, view } = await fixture(t);
    controller.snapshot = {
        session: { id: 'older-session', status: 'completed', layout: [], completionXpAwarded: null },
        goals: [], workouts: [{ exerciseId: 'missing-id', reps: 8, weight: null }]
    };
    view.render();
    const dialog = find(body, node => node.tagName === 'dialog')[0];
    assert.match(dialog.textContent, /Unavailable.*Weighted volume/);
    assert.match(dialog.textContent, /Unavailable.*Unweighted reps/);
    assert.match(dialog.textContent, /Unavailable.*XP earned/);
    assert.match(dialog.textContent, /Unavailable exercise.*missing-id/);
    assert.match(dialog.textContent, /8 reps/);
});

test('completion preserves decimal weights and volume', async t => {
    const { body, controller, view } = await fixture(t);
    controller.snapshot = {
        session: { id: 'precise-session', status: 'completed', layout: [], completionXpAwarded: 0 },
        goals: [], workouts: [
            { exerciseId: 'press', reps: 3, weight: 1.2345 },
            { exerciseId: 'press', reps: 3, weight: 0.1 }
        ]
    };
    view.render();
    const dialog = find(body, node => node.tagName === 'dialog')[0];
    assert.match(dialog.textContent, /4\.0035.*Weighted volume/);
    assert.match(dialog.textContent, /1\.2345 kg/);
});

test('completion details preserve the saved weight precision', async t => {
    const { body, controller, view } = await fixture(t);
    controller.snapshot = {
        session: { id: 'precise-weight-session', status: 'completed', layout: [], completionXpAwarded: 0 },
        goals: [], workouts: [{ exerciseId: 'press', reps: 1, weight: 1.2345678901234567 }]
    };
    view.render();
    const dialog = find(body, node => node.tagName === 'dialog')[0];
    assert.match(dialog.textContent, /1\.2345678901234567 kg/);
});

test('completion does not expose floating-point noise in volume', async t => {
    const { body, controller, view } = await fixture(t);
    controller.snapshot = {
        session: { id: 'roundoff-session', status: 'completed', layout: [], completionXpAwarded: 0 },
        goals: [], workouts: [{ exerciseId: 'press', reps: 3, weight: 0.1 }]
    };
    view.render();
    const dialog = find(body, node => node.tagName === 'dialog')[0];
    assert.match(dialog.textContent, /0\.3 Weighted volume/);
});

test('weekly balance plots only sessions and shows sets, training XP and this week\'s volume', async t => {
    const catalog = [...exercises, { id: 'pull', name: 'Pull-ups', muscle: 'back', requiresWeight: false }];
    const { root } = await fixture(t, {
        catalog,
        trainingOptions: {
            getWeekWorkouts: () => [
                { exerciseId: 'press', date: '2026-12-01', reps: 5, weight: 50 },
                { exerciseId: 'press', date: '2026-12-02', reps: 5, weight: 50 },
                { exerciseId: 'press', date: '2026-12-02', reps: 3, weight: 20.5 },
                { exerciseId: 'pull', date: '2026-12-01', reps: 8, weight: null }
            ],
            getWeekXp: () => 1250
        }
    });
    toggleTrainingSummary(root);
    const canvas = find(root, node => node.tagName === 'canvas');
    assert.equal(canvas.length, 1);
    assert.equal(canvas[0].attributes['aria-label'], 'Sessions chart');
    const stats = find(root, node => node.className === 'week-stats')[0];
    assert.match(stats.textContent, /Sets\s+4/);
    assert.match(stats.textContent, /Training XP\s+1,250/);
    assert.match(stats.textContent, /Volume\s+570$/);
});

test('weekly stats render without chart data and report unavailable volume instead of partial totals', async t => {
    const { root } = await fixture(t, {
        trainingOptions: { getWeekWorkouts: () => [{ exerciseId: 'gone', date: '2026-12-01', reps: 5, weight: 50 }] }
    });
    toggleTrainingSummary(root);
    assert.match(root.textContent, /No muscle data saved this week/);
    const stats = find(root, node => node.className === 'week-stats')[0];
    assert.match(stats.textContent, /Sets\s+1/);
    assert.match(stats.textContent, /Volume\s+n\/a/);
});
