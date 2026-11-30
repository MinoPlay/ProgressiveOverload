// Weekly read-only Journal with explicit whole-day layout review.

import { element, button, openDialog } from './ui.js';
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
 * Aggregate activity weeks newest first with distinct date/exercise muscle counts.
 * Comparisons refer to the prior displayed activity week, even across a gap.
 * @param {Array<object>} workouts
 * @param {Array<object>} exercises
 * @returns {Array<object>}
 */
export function groupTrainingWeeks(workouts, exercises) {
    const exerciseById = new Map(exercises.map(exercise => [exercise.id, exercise]));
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
        week.muscles = {};
        week.days.forEach(day => {
            const ids = new Set(day.workouts.map(workout => workout.exerciseId));
            day.exerciseCount = ids.size;
            ids.forEach(id => {
                const exercise = exerciseById.get(id);
                const muscle = exercise ? exercise.muscle || 'other' : 'unresolved';
                week.muscles[muscle] = (week.muscles[muscle] || 0) + 1;
            });
        });
    });
    result.forEach((week, index) => {
        week.previousMuscles = result[index + 1]?.muscles ?? null;
    });
    return result;
}

/**
 * Create the Journal. Fetching, guarded planner replacement and persistence belong to the caller.
 * render({onRetry}) may supply an optional retry callback; onRetry can also be supplied here.
 * Action callback rejections are displayed inline; false keeps review open without an error.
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

    function reviewDay(day, closeDay, dayError) {
        let layout;
        try {
            layout = buildDayLayout(day.workouts, getExercises());
        } catch (error) {
            showFailure(error, dayError);
            return;
        }
        closeDay();
        const { body, close } = openDialog('Review day layout');
        body.classList.add('journal-sheet');
        body.append(element('p', 'journal-note', 'Only exercise order and clear superset pairs are reused. No saved sets, values or goals are copied.'));
        const exerciseById = new Map(getExercises().map(exercise => [exercise.id, exercise]));
        layout.groups.forEach(group => {
            body.append(element('p', 'journal-layout-row',
                group.exerciseIds.map(id => exerciseById.get(id).name).join(' + ')));
        });
        layout.warnings.forEach(warning => body.append(element('p', 'journal-warning', warning)));
        const errorMessage = element('p', 'journal-error');
        errorMessage.setAttribute('role', 'alert');
        errorMessage.hidden = true;
        body.append(errorMessage);
        const actions = element('div', 'journal-actions');
        const actionButtons = [];
        function addAction(text, callback) {
            const action = button(text, 'journal-action', async () => {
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
            });
            actionButtons.push(action);
            actions.append(action);
        }
        if (onLoadLayout) addAction('Load into planner', onLoadLayout);
        if (onSavePlan) addAction('Save as plan', groups => onSavePlan(groups));
        actions.append(button('Cancel', 'journal-action', close));
        body.append(actions);
    }

    function openDay(day) {
        const { body, close } = openDialog(readableDate(day.date));
        body.classList.add('journal-sheet');
        const exerciseById = new Map(getExercises().map(exercise => [exercise.id, exercise]));
        const occurrences = getDayOccurrences(day.workouts);
        const pairs = getOccurrencePairs(occurrences);
        occurrences.forEach((occurrence, index) => {
            const exercise = exerciseById.get(occurrence.exerciseId);
            const card = element('article', `journal-occurrence${pairs.has(index) ? ' is-superset' : ''}`);
            card.append(element('h3', '', exercise?.name || `Unresolved exercise · ${occurrence.exerciseId || 'missing ID'}`));
            const identity = [
                occurrence.source ? `Source: ${occurrence.source}` : 'Source: unspecified',
                occurrence.sessionId ? `Session: ${occurrence.sessionId}` : 'Session: unspecified'
            ];
            if (pairs.has(index)) {
                const partner = occurrences[pairs.get(index)];
                identity.push(`Superset with ${exerciseById.get(partner.exerciseId)?.name || partner.exerciseId || 'unresolved exercise'}`);
            } else if (occurrence.supersetGroupId) {
                identity.push('Unresolved superset grouping');
            }
            card.append(element('p', 'journal-meta', identity.join(' · ')));
            const sets = element('ol', 'journal-sets');
            occurrence.sets.forEach(set => {
                const weight = set.weight !== null && set.weight !== undefined ? `${set.weight} kg × ` : '';
                sets.append(element('li', '', `${weight}${set.reps ?? '—'} reps`));
            });
            card.append(sets);
            body.append(card);
        });
        if (onLoadLayout || onSavePlan) {
            const dayError = element('p', 'journal-error');
            dayError.setAttribute('role', 'alert');
            dayError.hidden = true;
            body.append(dayError, button('Review day layout', 'journal-action', () => reviewDay(day, close, dayError)));
        }
    }

    function renderSummary(week) {
        const details = element('details', 'journal-summary');
        details.append(element('summary', '', 'Muscle summary'));
        details.append(element('p', 'journal-note', 'Distinct day/exercise counts · compared with the prior displayed week.'));
        const entries = Object.entries(week.muscles)
            .sort(([first, a], [second, b]) => b - a || first.localeCompare(second));
        entries.forEach(([muscle, count]) => {
            const previous = week.previousMuscles?.[muscle];
            const delta = previous == null ? 'No prior data' :
                count === previous ? 'Same' : `${count > previous ? '+' : ''}${count - previous}`;
            const row = element('div', 'journal-muscle');
            row.append(element('span', '', muscle), element('strong', '', String(count)), element('small', '', delta));
            if (previous != null) row.title = `Prior displayed week: ${previous}`;
            details.append(row);
        });
        return details;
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
        const weeks = groupTrainingWeeks(getWorkouts(), getExercises());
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
            section.append(grid, renderSummary(week));
            root.append(section);
        });
    }

    return { render };
}
