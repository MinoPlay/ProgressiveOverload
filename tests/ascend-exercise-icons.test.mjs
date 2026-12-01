import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { EXERCISE_ICON_KEYS, resolveExerciseIconKey } from '../ascend/js/exercise-thumb.js';

const iconFor = (name, equipmentType = 'barbell', muscle = '') => resolveExerciseIconKey({ name, equipmentType, muscle });

test('equipment and variations share one movement icon', () => {
    assert.equal(iconFor('Barbell Rows'), 'row');
    assert.equal(iconFor('Bent Over Rows', 'dumbbell'), 'row');
    assert.equal(iconFor('Kettlebell bent-over row', 'kettlebell'), 'row');
    assert.equal(iconFor('Pull-ups', 'bodyweight', 'back'), 'pull-up');
    assert.equal(iconFor('Assisted Pull-ups', 'machines', 'back'), 'pull-up');
    assert.equal(iconFor('Weighted pullups', 'bodyweight+', 'back'), 'pull-up');
    assert.equal(iconFor('Leg extension', 'machines', 'legs'), 'leg-extension');
    assert.equal(iconFor('Single-leg extensions', 'machines', 'legs'), 'leg-extension');
});

test('presses share an icon per equipment, with shoulder presses kept apart', () => {
    assert.equal(iconFor('Bench Press', 'barbell', 'chest'), 'bench-press');
    assert.equal(iconFor('Inclined barbell press', 'barbell', 'chest'), 'incline-press');
    assert.equal(iconFor('Decline bench press', 'barbell', 'chest'), 'incline-press');
    assert.equal(iconFor('Dumbbell Press', 'dumbbell', 'chest'), 'dumbbell-press');
    assert.equal(iconFor('Declined Dumbbell Press', 'dumbbell', 'chest'), 'dumbbell-press');
    assert.equal(iconFor('Chest press', 'machines', 'chest'), 'chest-press');
    assert.equal(iconFor('Seated Dumbbell Press', 'dumbbell', 'shoulders'), 'shoulder-press');
    assert.equal(iconFor('Overhead Press', 'barbell', 'shoulders'), 'shoulder-press');
    assert.equal(iconFor('Leg press', 'machines', 'legs'), 'leg-press');
});

test('more specific movements win over generic keywords', () => {
    assert.equal(iconFor('Calf raise', 'machines', 'legs'), 'calf-raise');
    assert.equal(iconFor('Lateral Raise', 'dumbbell', 'shoulders'), 'lateral-raise');
    assert.equal(iconFor('Bent over shoulder raises', 'dumbbell', 'shoulders'), 'cable-inverted-fly');
    assert.equal(iconFor('Face Pulls', 'machines', 'shoulders'), 'face-pull');
    assert.equal(iconFor('Pulldowns', 'machines', 'back'), 'pulldown');
    assert.equal(iconFor('Seated Cable Rows', 'machines', 'back'), 'low-row');
    assert.equal(iconFor('Chest-Supported Dumbbell Rows', 'dumbbell', 'back'), 'chest-supported-row');
    assert.equal(iconFor('Upright row'), 'upright-row');
    assert.equal(iconFor('Leg curl', 'machines', 'legs'), 'leg-curl');
    assert.equal(iconFor('Bicep Curls', 'dumbbell', 'biceps'), 'curl');
    assert.equal(iconFor('Front Squats', 'barbell', 'legs'), 'front-squat');
    assert.equal(iconFor('Bulgarian split squat', 'dumbbell', 'legs'), 'bulgarian-split-squat');
    assert.equal(iconFor('Single leg deadlift', 'dumbbell', 'legs'), 'single-leg-deadlift');
    assert.equal(iconFor('Suitcase carry', 'kettlebell', 'core'), 'suitcase-carry');
    assert.equal(iconFor('Cable flies', 'machines', 'chest'), 'cable-fly');
    assert.equal(iconFor('Inclined Dumbbell Flies', 'dumbbell', 'chest'), 'dumbbell-fly');
    assert.equal(iconFor('Neck Harness', 'bodyweight+', 'neck'), 'neck-harness');
    assert.equal(iconFor('Neck Turns', 'bodyweight', 'neck'), 'neck-turns');
});

test('unknown movements resolve to no icon', () => {
    assert.equal(iconFor('Around the world', 'kettlebell', 'shoulders'), null);
    assert.equal(iconFor(''), null);
});

test('every resolvable icon has an asset', () => {
    for (const key of EXERCISE_ICON_KEYS) {
        assert.ok(existsSync(new URL(`../ascend/assets/exercise-icons/${key}.webp`, import.meta.url)), key);
    }
});
