// Exercise catalog and saved-plan controls for Ascend.

import { CONFIG } from '../../js/config.js';
import { MUSCLE_OPTIONS } from '../../js/exercise-options.js';
import { validateExerciseName, validateEquipmentType } from '../../js/utils.js';
import { filterExercises, createFilters } from './exercise-picker.js';
import { createExerciseChip } from './exercise-icons.js';
import { createExerciseThumb } from './exercise-thumb.js';
import { createPlansView, confirmRemoval } from './plans.js';
import { element, button, iconButton, openDialog } from './ui.js';

/**
 * Explain unfinished-session protections; an omitted metric means deletion.
 * @param {object} exercise
 * @param {object|null} snapshot
 * @param {boolean} [requiresWeight]
 * @returns {string}
 */
export function exerciseRestriction(exercise, snapshot, requiresWeight) {
    const session = snapshot?.session;
    if (!session || !['active', 'review'].includes(session.status)) return '';
    const referenced = session.layout?.some(group => group.exerciseIds.includes(exercise.id)) ||
        snapshot.goals?.some(goal => goal.exerciseId === exercise.id);
    if (!referenced || requiresWeight === exercise.requiresWeight) return '';
    return 'Finish the active session before deleting this exercise or changing its weight requirement.';
}

/**
 * Validate and trim catalog input using the shared exercise rules.
 * @param {object} input
 * @returns {object}
 */
export function validateExerciseInput(input) {
    const name = validateExerciseName(input.name, CONFIG.limits.maxExerciseNameLength);
    if (!name.valid) throw new Error(name.error);
    const equipment = validateEquipmentType(input.equipmentType, Object.keys(CONFIG.equipmentTypes));
    if (!equipment.valid) throw new Error(equipment.error);
    if (!MUSCLE_OPTIONS.includes(input.muscle)) throw new Error('Choose a muscle group.');
    return { name: input.name.trim(), equipmentType: input.equipmentType, muscle: input.muscle };
}

/**
 * Create the Library's Exercises/Plans tabs and management dialogs.
 * @param {object} options
 * @returns {{render: Function, savePlan: Function}}
 */
export function createLibraryView({ root, storage, getExercises, getTemplates, getSession, onChanged, onLoadLayout, notify }) {
    let activeTab = 'exercises';
    const filters = { equipment: '', muscle: '', query: '' };
    const tabs = element('div', 'library-tabs');
    tabs.setAttribute('role', 'group');
    tabs.setAttribute('aria-label', 'Library category');
    const exercisesPanel = element('div', 'library-panel');
    const plansPanel = element('div', 'library-panel');
    const add = iconButton('add-exercise', 'Add exercise', 'training-icon', () => openEditor());
    const filterRoot = element('div', 'library-filters');
    const results = element('div', 'library-results');
    const count = element('p', 'library-note');
    exercisesPanel.append(add, filterRoot, count, results);
    root.replaceChildren(tabs, exercisesPanel, plansPanel);
    const changed = async () => {
        await onChanged();
        render();
    };
    const plans = createPlansView({
        root: plansPanel, storage, getExercises, getTemplates,
        onChanged: changed, onLoadLayout, notify
    });
    const exerciseTab = button('Exercises', 'filter-chip', () => selectTab('exercises'));
    const planTab = button('Plans', 'filter-chip', () => selectTab('plans'));
    tabs.append(exerciseTab, planTab);

    function selectTab(tab) {
        activeTab = tab;
        render();
    }

    function openEditor(exercise = null) {
        const { body, close } = openDialog(exercise ? 'Edit exercise' : 'Add exercise');
        const form = element('form', 'library-form');
        const fields = element('fieldset', 'library-fields');
        const nameLabel = element('label', 'library-field', 'Exercise name');
        const name = element('input', 'search-input');
        name.required = true;
        name.maxLength = CONFIG.limits.maxExerciseNameLength;
        name.value = exercise?.name || '';
        name.name = 'name';
        nameLabel.append(name);
        function iconField(title, options, value) {
            const group = element('fieldset', 'library-field library-icon-field');
            const legend = element('legend', '', title);
            const choices = element('div', 'filter-chips exercise-categories');
            choices.style.setProperty('--per-row', Math.ceil(options.length / 2));
            const input = element('input');
            input.type = 'hidden';
            input.value = value || '';
            options.forEach(([key, text]) => {
                const chip = createExerciseChip(key, text, () => {
                    input.value = key;
                    [...choices.children].forEach(choice => {
                        choice.setAttribute('aria-pressed', String(choice === chip));
                    });
                });
                chip.setAttribute('aria-pressed', String(key === input.value));
                choices.append(chip);
            });
            group.append(legend, choices, input);
            fields.append(group);
            return input;
        }
        fields.append(nameLabel);
        const equipment = iconField('Equipment', Object.entries(CONFIG.equipmentTypes)
            .map(([key, details]) => [key, details.label]), exercise?.equipmentType);
        const muscle = iconField('Muscle group', MUSCLE_OPTIONS.map(value =>
            [value, value[0].toUpperCase() + value.slice(1)]), exercise?.muscle);
        const restriction = exercise ? exerciseRestriction(exercise, getSession()) : '';
        if (restriction) fields.append(element('p', 'library-note', `${restriction} Renaming is allowed.`));
        const error = element('p', 'training-error');
        error.setAttribute('role', 'alert');
        const actions = element('div', 'library-actions');
        const save = iconButton('save', 'Save exercise', 'training-primary-art', null);
        save.type = 'submit';
        actions.append(button('Cancel', 'training-button', close), save);
        fields.append(error, actions);
        form.append(fields);
        body.append(form);
        form.addEventListener('submit', async event => {
            event.preventDefault();
            error.textContent = '';
            try {
                const input = validateExerciseInput({
                    name: name.value, equipmentType: equipment.value, muscle: muscle.value
                });
                if (exercise) {
                    const reason = exerciseRestriction(exercise, getSession(), CONFIG.equipmentTypes[input.equipmentType].requiresWeight);
                    if (reason) throw new Error(reason);
                }
                fields.disabled = true;
                if (exercise) await storage.updateExercise(exercise.id, input);
                else await storage.addExercise(input);
                await changed();
                close();
                notify('Exercise saved.');
            } catch (failure) {
                error.textContent = failure.message;
            } finally {
                fields.disabled = false;
            }
        });
        name.focus();
    }

    function renderResults() {
        const exercises = filterExercises(getExercises(), filters);
        count.textContent = `${exercises.length} of ${getExercises().length} exercises`;
        results.replaceChildren();
        if (!exercises.length) results.append(element('p', 'empty-note', 'No exercises match. Change or reset the filters.'));
        exercises.forEach(exercise => {
            const card = element('article', 'library-card');
            const info = element('div', 'library-card-info');
            info.append(
                element('h3', '', exercise.name),
                element('p', 'library-note', `${CONFIG.equipmentTypes[exercise.equipmentType]?.label || exercise.equipmentType} · ${exercise.muscle || 'No muscle group'}`)
            );
            const actions = element('div', 'library-actions');
            actions.append(
                iconButton('swap', `Replace ${exercise.name}`, 'training-icon', () => openEditor(exercise)),
                iconButton('remove', `Delete ${exercise.name}`, 'training-icon library-danger', () => {
                    const reason = exerciseRestriction(exercise, getSession());
                    if (reason) {
                        notify(reason, true);
                        return;
                    }
                    confirmRemoval({
                        title: 'Delete exercise?',
                        message: `Delete “${exercise.name}”? Exercises with logged workouts or session references cannot be deleted.`,
                        onConfirm: async () => {
                            const currentReason = exerciseRestriction(exercise, getSession());
                            if (currentReason) throw new Error(currentReason);
                            await storage.deleteExercise(exercise.id);
                        },
                        onChanged: changed,
                        notify
                    });
                })
            );
            card.append(info, actions);
            const thumb = createExerciseThumb(exercise);
            if (thumb) card.prepend(thumb);
            results.append(card);
        });
    }

    createFilters({ root: filterRoot, exercises: getExercises(), filters, onChange: renderResults, searchable: false });
    function render() {
        exercisesPanel.hidden = activeTab !== 'exercises';
        plansPanel.hidden = activeTab !== 'plans';
        exerciseTab.setAttribute('aria-pressed', String(activeTab === 'exercises'));
        planTab.setAttribute('aria-pressed', String(activeTab === 'plans'));
        renderResults();
        plans.render();
    }
    return { render, savePlan: plans.savePlan };
}
