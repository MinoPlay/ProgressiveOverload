import test from 'node:test';
import assert from 'node:assert/strict';

import { buildDayLayout } from '../ascend/js/history-layout.js';
import { createJournalView, groupTrainingWeeks } from '../ascend/js/journal.js';

const exercises = [
    { id: 'press', name: 'Press', muscle: 'chest', requiresWeight: true },
    { id: 'row', name: 'Row', muscle: 'back', requiresWeight: true },
    { id: 'pull', name: 'Pull', muscle: 'back', requiresWeight: false }
];
const record = (id, exerciseId, sequence, extra = {}) => ({
    id, exerciseId, sequence, date: '2026-11-30', reps: 8, weight: 20, ...extra
});
const ids = () => {
    let value = 0;
    return () => `new-${++value}`;
};

test('whole-day reuse sorts deterministically, deduplicates, and copies layout only', () => {
    const records = [
        record('z', 'row', 2, { sessionId: 'old', goalVolume: 300 }),
        record('b', 'press', 1),
        record('a', 'pull', 1),
        record('c', 'press', 3)
    ];
    const before = structuredClone(records);
    assert.deepEqual(buildDayLayout(records, exercises, ids()), {
        groups: [
            { id: 'new-1', type: 'single', exerciseIds: ['pull'] },
            { id: 'new-2', type: 'single', exerciseIds: ['press'] },
            { id: 'new-3', type: 'single', exerciseIds: ['row'] }
        ],
        warnings: []
    });
    assert.deepEqual(records, before);
});

test('superset rounds form one adjacent pair without copying historical identities', () => {
    const records = [
        record('1', 'press', 1, { sessionId: 's1', supersetGroupId: 'pair' }),
        record('2', 'row', 2, { sessionId: 's1', supersetGroupId: 'pair' }),
        record('3', 'press', 3, { sessionId: 's1', supersetGroupId: 'pair' }),
        record('4', 'row', 4, { sessionId: 's1', supersetGroupId: 'pair' })
    ];
    assert.deepEqual(buildDayLayout(records, exercises, ids()), {
        groups: [{ id: 'new-1', type: 'superset', exerciseIds: ['press', 'row'] }],
        warnings: []
    });
});

test('the same superset ID in different sessions never links unrelated exercises', () => {
    const result = buildDayLayout([
        record('1', 'press', 1, { sessionId: 'morning', supersetGroupId: 'pair' }),
        record('2', 'row', 2, { sessionId: 'evening', supersetGroupId: 'pair' })
    ], exercises, ids());
    assert.ok(result.groups.every(group => group.type === 'single'));
    assert.ok(result.warnings.length > 0);
});

test('different partners across sessions leave all conflicting exercises unpaired with a warning', () => {
    const result = buildDayLayout([
        record('1', 'press', 1, { sessionId: 'a', supersetGroupId: 'pair' }),
        record('2', 'row', 2, { sessionId: 'a', supersetGroupId: 'pair' }),
        record('3', 'press', 3, { sessionId: 'b', supersetGroupId: 'pair' }),
        record('4', 'pull', 4, { sessionId: 'b', supersetGroupId: 'pair' })
    ], exercises, ids());
    assert.deepEqual(result.groups.map(group => group.exerciseIds), [['press'], ['row'], ['pull']]);
    assert.match(result.warnings.join(' '), /pair|partner|superset/i);
});

test('nonconsecutive and three-member superset metadata cannot invent a pair', () => {
    for (const middleGroup of [null, 'pair']) {
        const result = buildDayLayout([
            record('1', 'press', 1, { supersetGroupId: 'pair' }),
            record('2', 'pull', 2, { supersetGroupId: middleGroup }),
            record('3', 'row', 3, { supersetGroupId: 'pair' })
        ], exercises, ids());
        assert.ok(result.groups.every(group => group.type === 'single'));
        assert.ok(result.warnings.length > 0);
    }
});

test('missing exercise references block reuse with a recovery instruction', () => {
    assert.throws(() => buildDayLayout([record('1', 'deleted', 1)], exercises), /deleted.*(restore|library)|(?:restore|library).*deleted/i);
    assert.throws(() => buildDayLayout([record('1', null, 1)], exercises), /missing|unresolved/i);
});

test('weeks cross year boundaries, retain seven Monday-Sunday tiles, and skip empty weeks', () => {
    const result = groupTrainingWeeks([
        record('1', 'press', 1, { date: '2026-01-04' }),
        record('2', 'row', 1, { date: '2025-12-29' }),
        record('3', 'pull', 1, { date: '2025-12-10' })
    ], exercises);
    assert.deepEqual(result.map(week => week.start), ['2025-12-29', '2025-12-08']);
    assert.deepEqual(result[0].days.map(day => day.date), [
        '2025-12-29', '2025-12-30', '2025-12-31', '2026-01-01',
        '2026-01-02', '2026-01-03', '2026-01-04'
    ]);
    assert.equal(result[0].days[1].workouts.length, 0);
    assert.equal(result[0].days[6].exerciseCount, 1);
});

test('week day counts retain unresolved sets without rendering muscle summaries', t => {
    const result = groupTrainingWeeks([
        record('1', 'row', 1),
        record('2', 'row', 2),
        record('3', 'row', 1, { date: '2026-12-01' }),
        record('4', 'pull', 2, { date: '2026-12-01' }),
        record('5', 'missing', 3),
        record('6', 'row', 1, { date: '2026-11-09' })
    ], exercises);
    assert.equal(result[0].days[0].workouts.length, 3);
    assert.equal(result[0].days[0].exerciseCount, 2);
    const { root, view } = journalFixture(t);
    view.render();
    assert.doesNotMatch(root.textContent, /Muscle summary/);
});

class TestElement {
    constructor(tag) {
        this.tagName = tag;
        this.children = [];
        this.listeners = {};
        this.attributes = {};
        this.classList = { add: name => { this.className = `${this.className || ''} ${name}`; } };
        this.ownText = '';
    }

    set textContent(value) { this.ownText = value; this.children = []; }
    get textContent() { return this.ownText + this.children.map(child => child.textContent).join(' '); }
    setAttribute(name, value) { this.attributes[name] = value; }
    addEventListener(name, callback) { this.listeners[name] = callback; }
    append(...children) { children.forEach(child => { child.parent = this; }); this.children.push(...children); }
    prepend(...children) { children.forEach(child => { child.parent = this; }); this.children.unshift(...children); }
    replaceChildren(...children) { this.children = []; this.ownText = ''; this.append(...children); }
    showModal() { this.open = true; }
    close() { this.open = false; this.listeners.close?.(); }
    remove() { this.parent.children = this.parent.children.filter(child => child !== this); }
    async click() { if (!this.disabled) await this.listeners.click?.({ target: this }); }
}

function findNodes(root, predicate) {
    return [root, ...root.children.flatMap(child => findNodes(child, predicate))].filter(predicate);
}

function journalFixture(t, overrides = {}) {
    const body = new TestElement('body');
    const previousDocument = globalThis.document;
    globalThis.document = { createElement: tag => new TestElement(tag), body };
    t.after(() => { globalThis.document = previousDocument; });
    const root = new TestElement('main');
    const view = createJournalView({
        root, getExercises: () => exercises,
        getWorkouts: () => [record('1', 'press', 1)],
        getStatus: () => 'ready', getError: () => '', ...overrides
    });
    return { body, root, view };
}

test('journal renders status and invokes explicit retry without fetching during render', async t => {
    let retried = 0;
    const { root, view } = journalFixture(t, {
        getStatus: () => 'error', getError: () => 'Offline'
    });
    view.render({ onRetry: () => { retried++; } });
    assert.match(root.textContent, /Offline/);
    assert.equal(retried, 0);
    await findNodes(root, node => node.tagName === 'button')[0].click();
    assert.equal(retried, 1);
});

test('compact day details retain every set and occurrence but hide technical identifiers', async t => {
    const workouts = [
        record('1', 'press', 1, { sessionId: 'am', source: 'ascend' }),
        record('2', 'press', 2, { sessionId: 'am', source: 'ascend', reps: 6 }),
        record('3', 'press', 3, { sessionId: 'pm', source: 'original', reps: 5 }),
        record('4', 'missing', 4, { weight: null, reps: 12 })
    ];
    const before = structuredClone(workouts);
    const { body, root, view } = journalFixture(t, { getWorkouts: () => workouts });
    view.render();
    assert.equal(findNodes(root, node => node.tagName === 'button').length, 7);
    await findNodes(root, node => node.tagName === 'button' && !node.disabled)[0].click();
    assert.equal(findNodes(body, node => node.tagName === 'li').length, 4);
    assert.match(body.textContent, /Unresolved exercise · missing/);
    assert.equal(findNodes(body, node => node.tagName === 'article').length, 3);
    assert.doesNotMatch(body.textContent, /Session:|Source:/);
    assert.match(body.textContent, /20 kg × 6 reps/);
    assert.deepEqual(workouts, before);
});

test('unresolved day reuse is blocked with an inline recovery instruction', async t => {
    let loaded = false;
    const { body, root, view } = journalFixture(t, {
        getWorkouts: () => [record('1', 'missing', 1)],
        onLoadLayout: () => { loaded = true; }
    });
    view.render();
    await findNodes(root, node => node.tagName === 'button' && !node.disabled)[0].click();
    await findNodes(body, node => node.tagName === 'button' && node.attributes['aria-label'] === 'Load')[0].click();
    assert.equal(loaded, false);
    assert.match(body.textContent, /Restore.*Library/);
});

test('day actions directly send layout-only groups to the caller', async t => {
    let loaded;
    let saved;
    const { body, root, view } = journalFixture(t, {
        onLoadLayout: (groups, warnings) => { loaded = { groups, warnings }; },
        onSavePlan: groups => { saved = groups; }
    });
    view.render();
    await findNodes(root, node => node.tagName === 'button' && !node.disabled)[0].click();
    assert.equal(loaded, undefined);
    assert.equal(findNodes(body, node => node.textContent === 'Review day layout').length, 0);
    assert.equal(saved, undefined);
    await findNodes(body, node => node.tagName === 'button' && node.attributes['aria-label'] === 'Load')[0].click();
    assert.equal(loaded.groups.length, 1);
    assert.deepEqual(loaded.groups[0].exerciseIds, ['press']);
    assert.deepEqual(Object.keys(loaded.groups[0]).sort(), ['exerciseIds', 'id', 'type']);
    assert.deepEqual(loaded.warnings, []);
});

test('failed layout loading keeps the day dialog usable with an inline error and no toast', async t => {
    let attempts = 0;
    const notifications = [];
    const { body, root, view } = journalFixture(t, {
        notify: message => notifications.push(message),
        onLoadLayout: async () => {
            attempts++;
            if (attempts === 1) throw new Error('Finish your active session before loading another layout.');
        }
    });
    view.render();
    await findNodes(root, node => node.tagName === 'button' && !node.disabled)[0].click();
    const dialogs = findNodes(body, node => node.tagName === 'dialog');
    assert.equal(dialogs.length, 1);
    const review = dialogs[0];
    const load = findNodes(review, node => node.tagName === 'button' && node.attributes['aria-label'] === 'Load')[0];
    await load.click();
    assert.equal(review.open, true);
    assert.match(review.textContent, /Finish your active session/);
    assert.equal(load.disabled, false);
    assert.deepEqual(notifications, []);
    assert.equal(findNodes(body, node => node.tagName === 'dialog').length, 1);
    await load.click();
    assert.equal(attempts, 2);
    assert.equal(findNodes(body, node => node.tagName === 'dialog').length, 0);
});

test('declining replacement keeps the day open and cancellation closes its only dialog', async t => {
    const { body, root, view } = journalFixture(t, { onLoadLayout: () => false });
    view.render();
    await findNodes(root, node => node.tagName === 'button' && !node.disabled)[0].click();
    await findNodes(body, node => node.tagName === 'button' && node.attributes['aria-label'] === 'Load')[0].click();
    const dialogs = findNodes(body, node => node.tagName === 'dialog');
    assert.equal(dialogs.length, 1);
    assert.equal(dialogs[0].open, true);
    await findNodes(body, node => node.tagName === 'button' && node.attributes['aria-label'] === 'Cancel')[0].click();
    assert.equal(findNodes(body, node => node.tagName === 'dialog').length, 0);
});

test('session dialog actions use artwork without visible text and retain accessible labels', async t => {
    const { body, root, view } = journalFixture(t, { onLoadLayout: () => {} });
    view.render();
    for (const closingLabel of ['Close dialog', 'Cancel']) {
        await findNodes(root, node => node.tagName === 'button' && !node.disabled)[0].click();
        for (const [label, icon] of [['Close dialog', 'remove'], ['Load', 'train'], ['Cancel', 'remove']]) {
            const action = findNodes(body, node => node.tagName === 'button' && node.attributes['aria-label'] === label)[0];
            assert.equal(action.textContent, '');
            assert.equal(action.title, label);
            const image = findNodes(action, node => node.tagName === 'img')[0];
            assert.ok(image.src.endsWith(`/assets/controls/${icon}.png`));
            assert.equal(image.alt, '');
            assert.equal(image.attributes['aria-hidden'], 'true');
        }
        await findNodes(body, node => node.tagName === 'button' && node.attributes['aria-label'] === closingLabel)[0].click();
        assert.equal(findNodes(body, node => node.tagName === 'dialog').length, 0);
    }
});

test('day details join valid superset pairs without joining different sessions', async t => {
    const { body, root, view } = journalFixture(t, {
        getWorkouts: () => [
            record('1', 'press', 1, { sessionId: 'am', supersetGroupId: 'pair' }),
            record('2', 'row', 2, { sessionId: 'am', supersetGroupId: 'pair' }),
            record('3', 'press', 3, { sessionId: 'pm', supersetGroupId: 'pair' }),
            record('4', 'row', 4, { sessionId: 'evening', supersetGroupId: 'pair' })
        ]
    });
    view.render();
    await findNodes(root, node => node.tagName === 'button' && !node.disabled)[0].click();
    const pairs = findNodes(body, node => node.className === 'journal-superset');
    assert.equal(pairs.length, 1);
    assert.equal(findNodes(pairs[0], node => node.tagName === 'article').length, 2);
    assert.match(pairs[0].textContent, /Superset/);
    assert.equal(findNodes(body, node => node.tagName === 'li').length, 4);
});

test('Save directly opens the existing plan flow without copying saved values', async t => {
    let saved;
    const { body, root, view } = journalFixture(t, { onSavePlan: groups => { saved = groups; } });
    view.render();
    await findNodes(root, node => node.tagName === 'button' && !node.disabled)[0].click();
    await findNodes(body, node => node.tagName === 'button' && node.attributes['aria-label'] === 'Save as plan')[0].click();
    assert.deepEqual(saved.map(group => group.exerciseIds), [['press']]);
    assert.deepEqual(Object.keys(saved[0]).sort(), ['exerciseIds', 'id', 'type']);
});
