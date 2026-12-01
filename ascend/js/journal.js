// Compact read-only Journal with whole-day layout reuse.

import { element, button, iconButton, openDialog } from './ui.js';
import { createExerciseThumb } from './exercise-thumb.js';
import { buildDayLayout, getDayOccurrences, getOccurrencePairs } from './history-layout.js';

function dateValue(date) {
    return new Date(`${date}T12:00:00`);
}

function dateKey(date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function shiftedDate(date, offset) {
    const value = dateValue(date);
    value.setDate(value.getDate() + offset);
    return dateKey(value);
}

function readableDate(date) {
    return dateValue(date).toLocaleDateString(undefined, {
        day: 'numeric', month: 'short', year: 'numeric'
    });
}

/**
 * Aggregate activity weeks newest first with distinct exercises per day.
 * @param {Array<object>} workouts
 * @returns {Array<object>}
 */
export function groupTrainingWeeks(workouts) {
    const weeks = new Map();
    workouts.forEach(workout => {
        const date = workout.date;
        const offset = (dateValue(date).getDay() + 6) % 7;
        const start = shiftedDate(date, -offset);
        if (!weeks.has(start)) {
            weeks.set(start, {
                start,
                days: Array.from({ length: 7 }, (_, index) => ({
                    date: shiftedDate(start, index), workouts: [], exerciseCount: 0
                }))
            });
        }
        weeks.get(start).days[offset].workouts.push(workout);
    });
    const result = [...weeks.values()].sort((first, second) => second.start.localeCompare(first.start));
    result.forEach(week => {
        week.days.forEach(day => {
            const ids = new Set(day.workouts.map(workout => workout.exerciseId));
            day.exerciseCount = ids.size;
        });
    });
    return result;
}

/**
 * Create the Journal. Fetching, guarded planner replacement and persistence belong to the caller.
 * render({onRetry}) may supply an optional retry callback; onRetry can also be supplied here.
 * Action callback rejections are displayed inline; false keeps the day open without an error.
 * @param {object} options
 * @returns {{render: Function}}
 */
export function createJournalView({
    root, getExercises, getWorkouts, getStatus, getError,
    onLoadLayout, onSavePlan, onRetry
}) {
    function showFailure(error, target) {
        const message = error instanceof Error ? error.message : String(error);
        target.textContent = message;
        target.hidden = false;
    }

    function appendDayActions(day, body, close) {
        const errorMessage = element('p', 'journal-error');
        errorMessage.setAttribute('role', 'alert');
        errorMessage.hidden = true;
        let layout;
        try {
            layout = buildDayLayout(day.workouts, getExercises());
        } catch (error) {
            showFailure(error, errorMessage);
        }
        layout?.warnings.forEach(warning => body.append(element('p', 'journal-warning', warning)));
        body.append(errorMessage);
        const actions = element('div', 'journal-actions');
        const actionButtons = [];
        function addAction(text, callback, icon) {
            const run = async () => {
                actionButtons.forEach(control => { control.disabled = true; });
                errorMessage.hidden = true;
                errorMessage.textContent = '';
                try {
                    const groups = layout.groups.map(group => ({ ...group, exerciseIds: [...group.exerciseIds] }));
                    const result = await callback(groups, [...layout.warnings]);
                    if (result === false) return;
                    close();
                } catch (error) {
                    showFailure(error, errorMessage);
                } finally {
                    actionButtons.forEach(control => { control.disabled = false; });
                }
            };
            const action = icon ? iconButton(icon, text, 'journal-action', run) : button(text, 'journal-action', run);
            action.disabled = !layout;
            actionButtons.push(action);
            actions.append(action);
        }
        if (onLoadLayout) addAction('Load', onLoadLayout);
        if (onSavePlan) addAction('Save as plan', groups => onSavePlan(groups), 'save');
        actions.append(button('Cancel', 'journal-action', close));
        body.append(actions);
    }

    function openDay(day) {
        const { body, close } = openDialog(readableDate(day.date));
        body.classList.add('journal-sheet');
        const exerciseById = new Map(getExercises().map(exercise => [exercise.id, exercise]));
        const occurrences = getDayOccurrences(day.workouts);
        const pairs = getOccurrencePairs(occurrences);
        function occurrenceCard(occurrence, paired) {
            const exercise = exerciseById.get(occurrence.exerciseId);
            const card = element('article', 'journal-occurrence');
            const heading = element('h3', '', exercise?.name || `Unresolved exercise · ${occurrence.exerciseId || 'missing ID'}`);
            const thumb = exercise && createExerciseThumb(exercise);
            if (thumb) heading.prepend(thumb);
            card.append(heading);
            if (occurrence.supersetGroupId && !paired) {
                card.append(element('p', 'journal-meta', 'Unresolved superset grouping'));
            }
            const sets = element('ol', 'journal-sets');
            occurrence.sets.forEach(set => {
                const weight = set.weight !== null && set.weight !== undefined ? `${set.weight} kg × ` : '';
                sets.append(element('li', '', `${weight}${set.reps ?? '—'} reps`));
            });
            card.append(sets);
            return card;
        }
        occurrences.forEach((occurrence, index) => {
            const partner = pairs.get(index);
            if (partner !== undefined && partner < index) return;
            if (partner !== undefined) {
                const group = element('div', 'journal-superset');
                group.append(element('p', 'journal-superset-label', 'Superset'),
                    occurrenceCard(occurrence, true), occurrenceCard(occurrences[partner], true));
                body.append(group);
            } else {
                body.append(occurrenceCard(occurrence, false));
            }
        });
        if (onLoadLayout || onSavePlan) {
            appendDayActions(day, body, close);
        }
    }

    function render(options = {}) {
        root.replaceChildren();
        root.classList.add('journal-weeks');
        const status = getStatus();
        if (status !== 'ready') {
            const message = status === 'error' ? `Could not load workout history: ${getError()}` :
                status === 'loading' ? 'Loading workout history…' : 'Workout history has not loaded yet.';
            root.append(element('p', status === 'error' ? 'journal-error' : 'journal-note', message));
            const retry = typeof options === 'function' ? options : options.onRetry || onRetry;
            if (retry && status !== 'loading') {
                root.append(button(status === 'error' ? 'Retry' : 'Load history', 'journal-action', retry));
            }
            return;
        }
        const weeks = groupTrainingWeeks(getWorkouts());
        if (!weeks.length) {
            root.append(element('p', 'journal-note', 'No saved workouts yet. Log a session to see your training weeks.'));
        }
        const today = dateKey(new Date());
        weeks.forEach(week => {
            const section = element('section', 'journal-week');
            section.append(element('h2', 'journal-week-title', `${readableDate(week.start)} – ${readableDate(week.days[6].date)}`));
            const grid = element('div', 'journal-days');
            week.days.forEach(day => {
                const active = day.workouts.length > 0;
                const isToday = day.date === today;
                const tile = button('', `journal-day${active ? ' has-activity' : ''}${isToday ? ' is-today' : ''}`,
                    () => openDay(day),
                    `${readableDate(day.date)}${isToday ? ', today' : ''}: ${day.exerciseCount} exercises`);
                tile.disabled = !active;
                if (isToday) tile.setAttribute('aria-current', 'date');
                tile.append(
                    element('span', 'journal-weekday', dateValue(day.date).toLocaleDateString(undefined, { weekday: 'short' })),
                    element('strong', 'journal-day-number', String(dateValue(day.date).getDate())),
                    element('span', 'journal-day-count', active ? `${day.exerciseCount} ex` : '—')
                );
                if (isToday) tile.append(element('span', 'journal-today-label', 'Today'));
                grid.append(tile);
            });
            section.append(grid);
            root.append(section);
        });
    }

    return { render };
}
