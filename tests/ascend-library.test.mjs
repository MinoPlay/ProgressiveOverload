import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = {};
const { exerciseRestriction, validateExerciseInput } = await import('../ascend/js/library.js');
const { confirmRemoval } = await import('../ascend/js/ui.js');

test('unfinished layout and frozen-goal references protect delete and metric changes, not renames', () => {
    const exercise = { id: 'press', requiresWeight: true };
    for (const status of ['active', 'review']) {
        const snapshot = { session: { status, layout: [{ exerciseIds: ['press'] }] }, goals: [] };
        assert.match(exerciseRestriction(exercise, snapshot), /finish/i);
        assert.match(exerciseRestriction(exercise, snapshot, false), /finish/i);
        assert.equal(exerciseRestriction(exercise, snapshot, true), '');
    }
    const snapshot = {
        session: { status: 'active', layout: [{ exerciseIds: ['other'] }] },
        goals: [{ exerciseId: 'press' }]
    };
    assert.match(exerciseRestriction(exercise, snapshot, false), /finish/i);
    snapshot.session.status = 'completed';
    assert.equal(exerciseRestriction(exercise, snapshot), '');
    assert.equal(exerciseRestriction({ id: 'unused' }, { session: { status: 'active', layout: [] } }), '');
});

test('exercise validation reuses catalog rules and accepts the actual forearms muscle option', () => {
    const result = validateExerciseInput({ name: '  Wrist curl ', equipmentType: 'dumbbell', muscle: 'forearms' });
    assert.deepEqual(result, { name: 'Wrist curl', equipmentType: 'dumbbell', muscle: 'forearms' });
    assert.throws(() => validateExerciseInput({ name: ' ', equipmentType: 'barbell', muscle: 'back' }), /empty|required/);
    assert.throws(() => validateExerciseInput({ name: 'Curl', equipmentType: 'invented', muscle: 'biceps' }), /equipment/);
    assert.throws(() => validateExerciseInput({ name: '<Curl>', equipmentType: 'barbell', muscle: 'biceps' }), /invalid/);
});

test('exercise deletion confirmation keeps failures visible and permits a successful retry', async t => {
    const nodes = [];
    class Node {
        constructor(tag) { this.tag = tag; this.children = []; this.events = {}; nodes.push(this); }
        append(...children) { this.children.push(...children); }
        setAttribute() {}
        addEventListener(name, callback) { this.events[name] = callback; }
        showModal() { this.open = true; }
        close() { this.open = false; this.events.close(); }
        remove() { this.removed = true; }
    }
    const previousDocument = globalThis.document;
    globalThis.document = { createElement: tag => new Node(tag), body: new Node('body') };
    t.after(() => { globalThis.document = previousDocument; });
    let attempts = 0;
    let refreshed = 0;
    const notifications = [];
    confirmRemoval({
        title: 'Delete exercise?', message: 'Delete Press?',
        onConfirm: async () => { if (++attempts === 1) throw new Error('Exercise is still referenced.'); },
        onChanged: async () => { refreshed++; },
        notify: message => notifications.push(message)
    });
    const dialog = nodes.find(node => node.tag === 'dialog');
    const remove = nodes.find(node => node.title === 'Delete');
    await remove.events.click();
    assert.equal(dialog.open, true);
    assert.ok(nodes.some(node => node.textContent === 'Exercise is still referenced.'));
    assert.equal(remove.disabled, false);
    assert.equal(refreshed, 0);
    await remove.events.click();
    assert.equal(dialog.removed, true);
    assert.equal(refreshed, 1);
    assert.deepEqual(notifications, ['Deleted.']);
});
