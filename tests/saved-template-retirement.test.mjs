import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const board = source('../workout.html');

function boardFunction(name) {
    const start = board.indexOf(`function ${name}(`);
    assert.notEqual(start, -1, `${name} remains available for session reuse`);
    return board.slice(start, board.indexOf('\n}', start) + 2);
}

test('history rows retain ordered supersets and previous bodyweight sets without saved templates', () => {
    const context = vm.createContext({
        _parentExerciseMap: {
            press: { id: 'press', name: 'Press', muscle: 'chest', requiresWeight: true, lastSets: [{ reps: 6, weight: 30 }] },
            pull: { id: 'pull', name: 'Pull', muscle: 'back', requiresWeight: false, lastSets: [{ reps: 9, weight: null }] }
        }
    });
    vm.runInContext(`${boardFunction('_resolveSessionSets')}\n${boardFunction('_buildSessionRows')}`, context);
    const result = vm.runInContext(`_buildSessionRows([{
        type: 'superset', exercises: [{ exerciseId: 'press' }, { exerciseId: 'pull' }]
    }])`, context);
    assert.deepEqual(JSON.parse(JSON.stringify(result)), [
        { exerciseId: 'press', name: 'Press', muscle: 'Chest', sets: [{ reps: 6, weight: 30 }], _linkedToNext: true },
        { exerciseId: 'pull', name: 'Pull', muscle: 'Back', sets: [{ reps: 9, weight: 'BW' }] }
    ]);
});

test('History Load still dispatches ordered singles and supersets without saving a template', () => {
    let loaded;
    let closed = false;
    const context = vm.createContext({
        window: { dispatchEvent: event => { loaded = event.detail.rows; } },
        CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options.detail; } }
    });
    vm.runInContext(source('../js/history.js').replace(/^import .*;\r?$/gm, '').replace('export const History', 'globalThis.History'), context);
    context.History._supersetGroups = [{ exerciseId: 'press' }, { exerciseId: 'pull' }, { exerciseId: 'row' }];
    context.History._supersetLinks = new Set([0]);
    context.History.closeDayModal = () => { closed = true; };
    context.History.loadDayIntoWorkout();
    assert.equal(closed, true);
    assert.deepEqual(JSON.parse(JSON.stringify(loaded)), [
        { type: 'superset', exercises: [{ exerciseId: 'press' }, { exerciseId: 'pull' }] },
        { type: 'single', exerciseId: 'row' }
    ]);
});

test('Manage always opens the exercise editor even with an old Templates tab preference', () => {
    let addExercise;
    let opened = false;
    const context = vm.createContext({
        document: { getElementById: id => id === 'manageAddBtn' ? { addEventListener: (name, handler) => { addExercise = handler; } } : null },
        window: { addEventListener: () => {} },
        localStorage: { getItem: () => 'templates' }
    });
    vm.runInContext(source('../js/exercises.js').replace(/^import .*;\r?$/gm, '').replace('export const Exercises', 'globalThis.Exercises'), context);
    context.Exercises.initToggleGroups = () => {};
    context.Exercises.render = () => {};
    context.Exercises.showForm = () => { opened = true; };
    context.Exercises.init();
    addExercise();
    assert.equal(opened, true);
});

test('draft restoration preserves edited completed sets and superset links after template retirement', () => {
    const saved = {
        rows: [{
            type: 'superset',
            exercises: [
                { exerciseId: 'press', sets: [{ reps: 7, weight: 0, completed: true }, { reps: 5, weight: 32, completed: false }] },
                { exerciseId: 'pull', sets: [{ reps: 11, weight: null, completed: false }] }
            ]
        }]
    };
    const cards = new Map();
    const restored = [];
    let persisted = 0;
    const context = vm.createContext({
        localStorage: { getItem: key => key === 'draft' ? JSON.stringify(saved) : null, removeItem: () => {} },
        SESSION_KEY: 'draft',
        EMBED_MODE: true,
        _parentExerciseMap: { press: {}, pull: {} },
        getExerciseMetaById: id => ({ name: id, bodyweight: id === 'pull' }),
        document: {
            getElementById: id => cards.get(id),
            querySelectorAll: () => [{}]
        },
        renderSessionExercises: () => cards.clear(),
        addExercise: exerciseId => {
            const id = `card-${exerciseId}`;
            cards.set(id, { dataset: {} });
            return id;
        },
        applyCardState: (id, state) => restored.push({ id, state }),
        updateSubmit: () => {},
        refreshExerciseSelectOptions: () => {},
        updateLinkVisuals: () => {},
        refreshLinkButtons: () => {},
        saveDesign1State: () => { persisted++; }
    });
    vm.runInContext(boardFunction('applySavedDesign1State'), context);
    context.applySavedDesign1State();
    assert.equal(cards.get('card-press').dataset.linkedWith, 'card-pull');
    assert.equal(cards.get('card-pull').dataset.linkedWith, 'card-press');
    assert.deepEqual(JSON.parse(JSON.stringify(restored[0].state.sets)), [
        { repsValue: '7', repsPlaceholder: '7', weightValue: '0', weightPlaceholder: '0', isBodyweight: false, ticked: true },
        { repsValue: '5', repsPlaceholder: '5', weightValue: '32', weightPlaceholder: '32', isBodyweight: false, ticked: false }
    ]);
    assert.equal(restored[1].state.sets[0].weightPlaceholder, 'BW');
    assert.equal(persisted, 1);
});

