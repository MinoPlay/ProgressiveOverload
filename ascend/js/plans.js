// Layout-first plan management using the original nested template format.

import { layoutFromTemplate, linkGroups, unlinkGroup } from './planner.js';
import { createExercisePicker } from './exercise-picker.js';
import { element, button, iconButton, controlArt, openDialog } from './ui.js';

/**
 * Serialize a layout, preserving existing row/item metadata but never copying session data.
 * @param {Array<object>} groups
 * @param {Array<object>} sourceRows
 * @returns {Array<object>}
 */
export function rowsFromLayout(groups, sourceRows = []) {
    if (!Array.isArray(groups) || !groups.length) throw new Error('Add an exercise to the plan.');
    const seenExercises = new Set();
    const seenGroups = new Set();
    const items = new Map();
    sourceRows.forEach(row => {
        (row.type === 'single' ? [row] : row.exercises || []).forEach(item => {
            items.set(item.exerciseId, item);
        });
    });
    return groups.map(group => {
        const ids = group.exerciseIds;
        if (!group.id || seenGroups.has(group.id) ||
            !['single', 'superset'].includes(group.type) || !Array.isArray(ids) ||
            ids.length !== (group.type === 'single' ? 1 : 2) ||
            ids.some(id => typeof id !== 'string' || !id || seenExercises.has(id)) ||
            new Set(ids).size !== ids.length) {
            throw new Error('The plan has a missing, repeated or invalid exercise.');
        }
        seenGroups.add(group.id);
        ids.forEach(id => seenExercises.add(id));
        if (group.type === 'single') {
            const source = structuredClone(items.get(ids[0]) || {});
            delete source.exercises;
            return { ...source, id: group.id, type: 'single', exerciseId: ids[0] };
        }
        const source = sourceRows.find(row => row.id === group.id && row.type === 'superset');
        return {
            ...structuredClone(source || {}),
            id: group.id,
            type: 'superset',
            exercises: ids.map((exerciseId, index) => {
                const item = items.get(exerciseId);
                const nested = structuredClone(item || {});
                delete nested.type;
                return {
                    ...nested,
                    id: item && !item.type ? item.id : `${group.id}-exercise-${index + 1}`,
                    exerciseId
                };
            })
        };
    });
}

/**
 * Confirm a persisted removal and keep authoritative errors visible for retry.
 * @param {object} options
 * @returns {void}
 */
export function confirmRemoval({ title, message, onConfirm, onChanged, notify }) {
    const { body, close } = openDialog(title);
    body.append(element('p', 'library-note', message));
    const error = element('p', 'training-error');
    error.setAttribute('role', 'alert');
    const actions = element('div', 'library-actions');
    const cancel = button('Cancel', 'training-button', close);
    const remove = iconButton('remove', 'Delete', 'training-icon library-danger', async () => {
        remove.disabled = true;
        cancel.disabled = true;
        error.textContent = '';
        try {
            await onConfirm();
            await onChanged();
            close();
            notify('Deleted.');
        } catch (failure) {
            error.textContent = failure.message;
        } finally {
            remove.disabled = false;
            cancel.disabled = false;
        }
    });
    actions.append(cancel, remove);
    body.append(error, actions);
}

/**
 * Create the saved-plan list and copy-on-edit dialog.
 * @param {object} options
 * @returns {{render: Function, savePlan: Function}}
 */
export function createPlansView({ root, storage, getExercises, getTemplates, onChanged, onLoadLayout, notify }) {
    function openEditor(template = null, initialGroups = null) {
        let groups;
        const sourceRows = structuredClone(template?.rows || []);
        try {
            groups = initialGroups
                ? layoutFromTemplate({ rows: rowsFromLayout(initialGroups) }, getExercises().map(exercise => exercise.id))
                : template
                    ? layoutFromTemplate(template, sourceRows.flatMap(row =>
                        row.type === 'single' ? [row.exerciseId] : (row.exercises || []).map(item => item.exerciseId)))
                    : [];
        } catch (error) {
            notify(error.message, true);
            return;
        }
        const { body, close } = openDialog(template ? 'Edit plan' : 'Save as plan');
        const form = element('form', 'library-form');
        const fields = element('fieldset', 'library-fields');
        const label = element('label', 'library-field', 'Plan name');
        const name = element('input', 'search-input');
        name.name = 'name';
        name.required = true;
        name.value = template?.name || '';
        label.append(name);
        const list = element('div', 'library-plan-rows');
        const error = element('p', 'training-error');
        error.setAttribute('role', 'alert');
        const renderRows = () => {
            list.replaceChildren();
            if (!groups.length) list.append(element('p', 'empty-note', 'Add exercises, then link adjacent singles for a superset.'));
            const exerciseIds = () => groups.flatMap(group => group.exerciseIds);
            groups.forEach((group, index) => {
                const row = element('div', 'library-plan-row');
                row.append(element('span', 'library-row-number', `${index + 1}`));
                const content = element('div', 'library-row-content');
                if (group.type === 'superset') {
                    const note = element('small', 'library-note planner-kind', 'Superset');
                    note.prepend(controlArt('superset'));
                    content.append(note);
                }
                group.exerciseIds.forEach((id, itemIndex) => {
                    const exercise = getExercises().find(item => item.id === id);
                    content.append(button(exercise?.name || `Missing exercise (${id})`, 'library-exercise-swap', () => {
                        createExercisePicker({
                            exercises: getExercises(),
                            excludeIds: exerciseIds().filter(value => value !== id),
                            title: 'Replace exercise',
                            onSelect: selected => {
                                groups[index].exerciseIds[itemIndex] = selected.id;
                                renderRows();
                            }
                        });
                    }, `Replace ${exercise?.name || 'missing exercise'}`));
                });
                const actions = element('div', 'library-actions');
                const move = direction => {
                    [groups[index], groups[index + direction]] = [groups[index + direction], groups[index]];
                    renderRows();
                };
                const up = iconButton('arrow-up', 'Move row up', 'training-icon', () => move(-1));
                const down = iconButton('arrow-down', 'Move row down', 'training-icon', () => move(1));
                up.disabled = index === 0;
                down.disabled = index === groups.length - 1;
                actions.append(up, down);
                if (group.type === 'superset') {
                    actions.append(iconButton('link', 'Unlink superset', 'training-icon is-linked', () => {
                        groups = unlinkGroup(groups, index, crypto.randomUUID());
                        renderRows();
                    }));
                } else if (groups[index + 1]?.type === 'single') {
                    actions.append(iconButton('link', 'Link with next exercise', 'training-icon', () => {
                        groups = linkGroups(groups, index);
                        renderRows();
                    }));
                }
                actions.append(iconButton('remove', 'Remove row', 'training-icon', () => {
                    groups.splice(index, 1);
                    renderRows();
                }));
                content.append(actions);
                row.append(content);
                list.append(row);
            });
        };
        const add = iconButton('add-exercise', 'Add exercise', 'training-icon', () => {
            createExercisePicker({
                exercises: getExercises(),
                excludeIds: groups.flatMap(group => group.exerciseIds),
                onSelect: exercise => {
                    groups.push({ id: crypto.randomUUID(), type: 'single', exerciseIds: [exercise.id] });
                    renderRows();
                    return false;
                }
            });
        });
        const actions = element('div', 'library-actions');
        const save = iconButton('save', 'Save plan', 'training-primary-art', null);
        save.type = 'submit';
        actions.append(button('Cancel', 'training-button', close), save);
        fields.append(label, list, add, error, actions);
        form.append(fields);
        body.append(form);
        renderRows();
        form.addEventListener('submit', async event => {
            event.preventDefault();
            error.textContent = '';
            try {
                const rows = rowsFromLayout(groups, sourceRows);
                layoutFromTemplate({ rows }, getExercises().map(exercise => exercise.id));
                if (!name.value.trim()) throw new Error('Plan name is required.');
                fields.disabled = true;
                const payload = { name: name.value.trim(), rows };
                if (template) await storage.updateSessionTemplate(template.id, payload);
                else await storage.addSessionTemplate(payload);
                await onChanged();
                close();
                notify('Plan saved.');
            } catch (failure) {
                error.textContent = failure.message;
            } finally {
                fields.disabled = false;
            }
        });
        name.focus();
    }

    function render() {
        root.replaceChildren();
        root.append(button('New plan', 'training-button', () => openEditor()));
        const templates = getTemplates();
        if (!templates.length) root.append(element('p', 'empty-note', 'No plans yet. Create one or save a training layout.'));
        templates.forEach(template => {
            const card = element('article', 'library-card');
            const info = element('div', 'library-card-info');
            info.append(element('h3', '', template.name));
            const count = (template.rows || []).reduce((total, row) =>
                total + (row.type === 'superset' ? (row.exercises?.length || 0) : 1), 0);
            info.append(element('p', 'library-note', `${count} exercises · ${template.rows?.length || 0} rows`));
            const actions = element('div', 'library-actions');
            actions.append(
                button('Load', 'training-button', async () => {
                    try {
                        const groups = layoutFromTemplate(template, getExercises().map(exercise => exercise.id));
                        await onLoadLayout(groups);
                    } catch (error) {
                        notify(error.message, true);
                    }
                }),
                iconButton('swap', `Replace ${template.name}`, 'training-icon', () => openEditor(template)),
                iconButton('remove', `Delete ${template.name}`, 'training-icon library-danger', () => confirmRemoval({
                    title: 'Delete plan?',
                    message: `Delete “${template.name}”? Logged training is not affected.`,
                    onConfirm: () => storage.deleteSessionTemplate(template.id),
                    onChanged,
                    notify
                }))
            );
            card.append(info, actions);
            root.append(card);
        });
    }
    return { render, savePlan: groups => openEditor(null, structuredClone(groups)) };
}
