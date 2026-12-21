// Shared searchable equipment/muscle picker for training and Library.

import { CONFIG } from '../../js/config.js';
import { MUSCLE_OPTIONS } from '../../js/exercise-options.js';
import { filterExercises } from './exercise-filter.js';
import { createExerciseChip } from './exercise-icons.js';
import { createExerciseThumb } from './exercise-thumb.js';
import { element, button, openDialog } from './ui.js';

export { filterExercises };

/** Render compact filter chips and search, preserving the caller's filter state. */
export function createFilters({ root, exercises, filters, onChange, searchable = true }) {
    root.replaceChildren();
    if (searchable) {
        const search = element('input', 'search-input');
        search.type = 'search';
        search.value = filters.query || '';
        search.placeholder = 'Name, muscle or equipment';
        search.setAttribute('aria-label', 'Search exercises');
        search.addEventListener('input', () => {
            filters.query = search.value;
            onChange();
        });
        root.append(search);
    }
    function row(name, options, field) {
        const group = element('div', 'filter-chips exercise-categories exercise-filter-row');
        group.setAttribute('role', 'group');
        group.setAttribute('aria-label', name);
        options.forEach(([value, label]) => {
            const chip = createExerciseChip(value, label, () => {
                filters[field] = filters[field] === value ? '' : value;
                createFilters({ root, exercises, filters, onChange, searchable });
                onChange();
            });
            chip.setAttribute('aria-pressed', String(filters[field] === value));
            group.append(chip);
        });
        root.append(group);
    }
    row('Equipment', Object.entries(CONFIG.equipmentTypes).map(([value, details]) => [value, details.label]), 'equipment');
    const muscles = [...new Set([...MUSCLE_OPTIONS, ...exercises.map(item => item.muscle).filter(Boolean)])];
    row('Muscle group', muscles.map(muscle => [muscle, muscle[0].toUpperCase() + muscle.slice(1)]), 'muscle');
    root.append(button('Reset filters', 'text-action', () => {
        Object.assign(filters, { query: '', equipment: '', muscle: '' });
        createFilters({ root, exercises, filters, onChange, searchable });
        onChange();
    }));
}

/** Open a filtered exercise picker; selection may return false to keep it open for multiple additions. */
export function createExercisePicker({ exercises, excludeIds = [], onSelect, onSelectPair, title = 'Choose exercise' }) {
    const { dialog, body, close } = openDialog(title);
    const filters = { equipment: '', muscle: '', query: '' };
    const excluded = new Set(excludeIds);
    const controls = element('div');
    const results = element('div', 'picker-results');
    const message = element('p', 'training-error');
    message.hidden = true;
    message.setAttribute('role', 'alert');
    let pairing = false;
    let first = null;
    const pairStatus = element('p', 'muted');
    pairStatus.hidden = true;
    pairStatus.setAttribute('role', 'status');
    const updatePairStatus = () => {
        pairStatus.hidden = !pairing;
        pairStatus.textContent = first ? `${first.name} selected. Choose the second exercise.` : 'Choose the first exercise.';
    };
    if (onSelectPair) {
        const toggle = button('Add as superset', 'training-button', () => {
            pairing = !pairing;
            first = null;
            toggle.setAttribute('aria-pressed', String(pairing));
            message.hidden = true;
            updatePairStatus();
            renderResults();
        });
        toggle.setAttribute('aria-pressed', 'false');
        body.append(toggle, pairStatus);
    }
    body.append(controls, message, results);
    const renderResults = () => {
        results.replaceChildren();
        const matches = filterExercises(exercises, filters).filter(item => !excluded.has(item.id) && item.id !== first?.id);
        if (!matches.length) results.append(element('p', 'empty-note', 'No exercises match. Change or reset the filters.'));
        matches.forEach(exercise => {
            const choose = button(exercise.name, 'training-button', async () => {
                choose.disabled = true;
                try {
                    if (pairing) {
                        if (!first) {
                            first = exercise;
                            updatePairStatus();
                            renderResults();
                        } else {
                            await onSelectPair(first, exercise);
                            close();
                        }
                    } else if (await onSelect(exercise) !== false) close();
                    else {
                        excluded.add(exercise.id);
                        renderResults();
                    }
                } catch (error) {
                    message.textContent = error.message;
                    message.hidden = false;
                    choose.disabled = false;
                }
            });
            const thumb = createExerciseThumb(exercise);
            if (thumb) choose.prepend(thumb);
            results.append(choose);
        });
    };
    createFilters({ root: controls, exercises, filters, onChange: renderResults, searchable: false });
    renderResults();
    return { dialog, close };
}
