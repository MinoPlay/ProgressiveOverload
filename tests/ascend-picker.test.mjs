import test from 'node:test';
import assert from 'node:assert/strict';
import { filterExercises } from '../ascend/js/exercise-filter.js';
import { assertLayoutLoadAllowed } from '../ascend/js/planner.js';

globalThis.window = {};
const { createFilters } = await import('../ascend/js/exercise-picker.js');

const exercises = [
    { id: 'press', name: 'Bench Press', equipmentType: 'barbell', muscle: 'chest' },
    { id: 'fly', name: 'Chest Fly', equipmentType: 'dumbbell', muscle: 'chest' },
    { id: 'curl', name: 'Wrist Curl', equipmentType: 'dumbbell', muscle: 'forearms' }
];

test('equipment, muscle and text filters intersect without changing the catalog', () => {
    assert.deepEqual(filterExercises(exercises, {
        equipment: 'dumbbell', muscle: 'chest', query: ' FLY '
    }).map(item => item.id), ['fly']);
    assert.equal(filterExercises(exercises, { equipment: 'barbell', muscle: 'forearms' }).length, 0);
    assert.equal(filterExercises(exercises, {}).length, 3);
    assert.equal(exercises.length, 3);
});

test('layout loading is permitted only without unfinished or pending work', () => {
    assert.doesNotThrow(() => assertLayoutLoadAllowed({ snapshot: null }));
    assert.doesNotThrow(() => assertLayoutLoadAllowed({ snapshot: { session: { status: 'completed' } } }));
    for (const status of ['active', 'review']) {
        assert.throws(() => assertLayoutLoadAllowed({ snapshot: { session: { status } } }), /finish/i);
    }
    assert.throws(() => assertLayoutLoadAllowed({ pending: { kind: 'start' } }), /pending/i);
    assert.throws(() => assertLayoutLoadAllowed({ busy: true }), /progress/i);
});

test('category filters show accessible icons and retain toggle and reset behavior', t => {
    class Node {
        constructor(tag) {
            this.tagName = tag;
            this.children = [];
            this.attributes = {};
            this.listeners = {};
            this.textContent = '';
            this.style = { setProperty: (name, value) => { this.style[name] = value; } };
        }
        append(...nodes) { this.children.push(...nodes); }
        replaceChildren() { this.children = []; }
        setAttribute(name, value) { this.attributes[name] = value; }
        addEventListener(name, handler) { this.listeners[name] = handler; }
    }
    const previousDocument = globalThis.document;
    globalThis.document = {
        createElement: tag => new Node(tag)
    };
    t.after(() => { globalThis.document = previousDocument; });
    const root = new Node('div');
    const filters = {};
    let changes = 0;
    createFilters({ root, exercises, filters, onChange: () => changes++ });
    assert.equal(root.children.some(node => node.tagName === 'label'), false);
    assert.equal(root.children[0].tagName, 'input');
    assert.equal(root.children[0].attributes['aria-label'], 'Search exercises');
    const chips = () => root.children.filter(node => node.attributes.role === 'group')
        .flatMap(group => group.children);
    assert.equal(chips().length, 16);
    assert.deepEqual(root.children.filter(node => node.attributes.role === 'group')
        .map(group => group.attributes['aria-label']), ['Equipment', 'Muscle group']);
    for (const chip of chips()) {
        assert.ok(chip.attributes['aria-label']);
        assert.equal(chip.title, chip.attributes['aria-label']);
        assert.equal(chip.textContent, '');
        assert.equal(chip.children[0]?.tagName, 'img');
        assert.match(chip.children[0].src, /assets\/exercises\/[\w-]+\.png$/);
        assert.equal(chip.children[0].attributes['aria-hidden'], 'true');
    }
    const findChip = label => chips().find(chip => chip.attributes['aria-label'] === label);
    findChip('Dumbbell').listeners.click();
    findChip('Forearms').listeners.click();
    assert.deepEqual(filters, { equipment: 'dumbbell', muscle: 'forearms' });
    assert.equal(findChip('Dumbbell').attributes['aria-pressed'], 'true');
    findChip('Dumbbell').listeners.click();
    assert.equal(filters.equipment, '');
    root.children.at(-1).listeners.click();
    assert.deepEqual(filters, { equipment: '', muscle: '', query: '' });
    assert.equal(changes, 4);
    createFilters({ root, exercises, filters, onChange: () => changes++, searchable: false });
    const hasSearch = () => root.children.some(node => node.tagName === 'input');
    assert.equal(hasSearch(), false);
    findChip('Dumbbell').listeners.click();
    assert.equal(hasSearch(), false);
    assert.equal(findChip('Dumbbell').attributes['aria-pressed'], 'true');
    root.children.at(-1).listeners.click();
    assert.equal(hasSearch(), false);
    assert.deepEqual(filters, { equipment: '', muscle: '', query: '' });
});
