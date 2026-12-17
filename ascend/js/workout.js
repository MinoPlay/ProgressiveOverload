// Session planner, row-based set logging and final session review.

import { calculateVolume, getGoalProgress, summarizeSession } from './volume.js';
import { linkGroups, unlinkGroup, assertLayoutLoadAllowed } from './planner.js';
import { formatDate } from '../../js/utils.js';
import { createExercisePicker } from './exercise-picker.js';
import { createExerciseThumb } from './exercise-thumb.js';
import { element, button, controlArt, iconButton, openDialog } from './ui.js';
import { getVolumeSeries, summarizeWorkouts, summarizeLastSession, getTrendPercent } from './analytics-model.js';
import { createChartRenderer } from './analytics.js';
import { appendAchievementRewards } from './achievements.js';

function glyph(direction) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 28 28');
    svg.setAttribute('aria-hidden', 'true');
    svg.classList.add('system-glyph');
    const paths = {
        review: ['M7 23V5l7-3 7 3v18M10 23V8l4-2 4 2v15M3 23h22', 'm11 15 3 3 4-5']
    };
    paths[direction].forEach(data => {
        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        path.setAttribute('d', data);
        svg.append(path);
    });
    return svg;
}

/**
 * Create the training screen.
 * @param {object} options
 * @returns {{render: Function, loadLayout: Function, editSession: Function, dispose: Function}}
 */
export function createTrainingView({
    root,
    controller,
    getExercises,
    notify,
    isReadyToStart = () => true,
    getHistoryWorkouts = () => [],
    getHistoryStatus = () => 'ready',
    getHistoryError = () => '',
    onRetryHistory = () => {},
    getWeekWorkouts = () => [],
    getWeekXp = () => 0,
    getWeekStatus = () => 'ready',
    getWeekError = () => '',
    onRetryWeek = () => {},
    getLastSession = () => null,
    getLastSessionStatus = () => 'ready',
    getLastSessionError = () => '',
    onRetryLastSession = () => {},
    renderProgression = () => {},
    isVisible = () => true
}) {
    let groups = [];
    let groupIndex = 0;
    let editingSession = false;
    let layoutEditSubmitted = false;
    let error = '';
    let restored = false;
    let completionDialog = null;
    let xpDialog = null;
    let historyDialog = null;
    let focusRowId = null;
    let focusTarget = null;
    let announcement = '';
    let trainingSummary = null;
    const shownCompletions = new Set();
    const dismissedAchievementSessions = new Set();
    const charts = createChartRenderer({ root });

    function exerciseById(id) {
        const exercise = getExercises().find(item => item.id === id);
        if (!exercise) throw new Error('An exercise in this session is no longer available.');
        return exercise;
    }

    async function run(action) {
        const previousGroups = structuredClone(groups);
        error = '';
        try {
            await action();
            if (!editingSession && !['active', 'review'].includes(controller.snapshot?.session.status) &&
                !controller.pending && !controller.busy) {
                await controller.savePlannerDraft(groups);
            }
        } catch (failure) {
            groups = previousGroups;
            error = failure.message;
            notify(failure.message, true);
        }
        render();
    }

    function action(text, handler, label, className = 'training-button') {
        const node = button(text, className, () => run(handler), label);
        node.disabled = controller.busy || !!controller.pending;
        return node;
    }

    function artAction(icon, label, handler, className = 'training-icon') {
        const node = action('', handler, label, `${className} art-button`);
        node.append(controlArt(icon));
        return node;
    }

    function showPending() {
        if (!controller.pending) return;
        const panel = element('div', 'training-message', controller.pendingConflict
            ? 'The session changed on another device. Refresh it before continuing.'
            : 'An operation has not been acknowledged. Retry it before continuing.');
        panel.setAttribute('role', 'status');
        const retry = controller.pendingConflict
            ? button('Refresh session', 'training-button', () => run(() => controller.refreshPending()))
            : button('Retry', 'training-button', () => run(() => controller.retryPending()));
        retry.disabled = controller.busy;
        panel.append(retry);
        root.append(panel);
    }

    function heading(kicker, title) {
        const header = element('div', 'training-heading');
        const titleNode = element('h1', '', title);
        titleNode.id = 'training-title';
        header.append(element('p', 'eyebrow', kicker), titleNode);
        root.append(header);
    }

    function previousWorkouts() {
        const session = controller.snapshot?.session;
        const cutoff = session?.date || formatDate(new Date());
        return getHistoryWorkouts().filter(set => set.date <= cutoff &&
            (!session || set.sessionId !== session.id));
    }

    /** Append loading/error/empty states, returning the latest 15 daily volumes when history exists. */
    function progressionSeries(overview, exercise) {
        const status = getHistoryStatus();
        if (status !== 'ready') {
            overview.append(element('p', status === 'error' ? 'analytics-error' : 'analytics-empty',
                status === 'error' ? `Could not load progression: ${getHistoryError()}` : 'Loading progression…'));
            if (status === 'error') overview.append(button('Retry progression', 'training-button', onRetryHistory));
            return null;
        }
        const { labels, datasets } = getVolumeSeries([exercise], previousWorkouts(), { id: exercise.id });
        if (!labels.length) {
            overview.append(element('p', 'muted', 'No previous training saved.'));
            return null;
        }
        const dates = labels.slice(-15);
        const values = datasets[0].values.slice(-15);
        return { dates, values };
    }

    function renderPlannerProgression(exercise) {
        const overview = element('div', 'exercise-progression planner-progression');
        overview.setAttribute('aria-label', `${exercise.name} progression`);
        const series = progressionSeries(overview, exercise);
        if (!series) return overview;
        const { dates, values } = series;
        const percent = getTrendPercent(values);
        if (percent !== null) {
            const sign = percent > 0 ? '+' : percent < 0 ? '−' : '';
            const pill = element('span', `planner-trend${percent > 0 ? ' is-up' : percent < 0 ? ' is-down' : ''}`,
                `${sign}${Math.abs(percent)}%`);
            pill.setAttribute('aria-label', `Volume ${sign}${Math.abs(percent)}% since ${dates[0]}`);
            overview.append(pill);
        }
        appendVolumeCurve(overview, exercise, dates, values);
        return overview;
    }

    function appendVolumeCurve(overview, exercise, dates, values, inspectable = false) {
        const unit = exercise.requiresWeight ? 'kg·reps' : 'reps';
        const describe = index => `${dates[index]} · ${values[index].toLocaleString()} ${unit}`;
        const caption = element('p', 'progression-caption', describe(dates.length - 1));
        const spark = element('div', 'planner-sparkline');
        spark.setAttribute('role', 'group');
        spark.setAttribute('aria-label', `${exercise.name} daily volume progression`);
        const min = Math.min(...values);
        const max = Math.max(...values);
        const points = values.map((value, index) => [
            values.length === 1 ? 50 : 4 + index / (values.length - 1) * 92,
            max === min ? 50 : 88 - (value - min) / (max - min) * 76
        ]);
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('viewBox', '0 0 100 100');
        svg.setAttribute('preserveAspectRatio', 'none');
        svg.setAttribute('aria-hidden', 'true');
        const area = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
        area.setAttribute('class', 'planner-spark-area');
        area.setAttribute('points', [
            `${points[0][0]},100`,
            ...points.map(point => point.join(',')),
            `${points[points.length - 1][0]},100`
        ].join(' '));
        svg.append(area);
        const line = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
        line.setAttribute('points', points.map(point => point.join(',')).join(' '));
        line.setAttribute('vector-effect', 'non-scaling-stroke');
        svg.append(line);
        spark.append(svg);
        if (inspectable) {
            caption.setAttribute('aria-live', 'polite');
            points.forEach(([x, y], index) => {
                const label = describe(index);
                const inspect = () => { caption.textContent = label; };
                const point = button('', 'history-volume-point', inspect, label);
                point.style.left = `${x}%`;
                point.style.top = `${y}%`;
                point.addEventListener('focus', inspect);
                point.addEventListener('pointerenter', inspect);
                spark.append(point);
            });
        }
        overview.append(spark, caption);
    }

    function plannerStats(exercise) {
        if (getHistoryStatus() !== 'ready') return null;
        const last = summarizeLastSession(exercise, previousWorkouts());
        if (!last) return null;
        const reps = last.repsMin === last.repsMax ? last.repsMin : `${last.repsMin}–${last.repsMax}`;
        const load = last.topWeight === null ? 'BW' : `${last.topWeight.toLocaleString()} kg`;
        return element('p', 'planner-stats', `${last.sets} × ${reps} reps • ${load}`);
    }

    function renderPlanner(isEditing = false) {
        const exerciseCatalog = new Map(getExercises().map(exercise => [exercise.id, exercise]));
        if (isEditing) {
            const header = element('div', 'training-heading');
            header.append(element('p', 'eyebrow', 'SESSION ADJUSTMENT'));
            root.append(header);
        }
        const plannerActions = element('div', 'planner-actions');

        plannerActions.append(artAction('add-exercise', 'Add exercise', () => {
            createExercisePicker({
                exercises: getExercises(),
                excludeIds: groups.flatMap(group => group.exerciseIds),
                onSelect: async exercise => {
                    if (controller.busy || controller.pending) throw new Error('Resolve the pending session operation first.');
                    groups.push({ id: crypto.randomUUID(), type: 'single', exerciseIds: [exercise.id] });
                    if (!isEditing) await controller.savePlannerDraft(groups);
                    render();
                    return false;
                }
            });
        }));

        const list = element('div', 'planner-list');
        const counts = { single: 0, superset: 0 };
        groups.forEach((group, index) => {
            const isSuperset = group.type === 'superset';
            const row = element('div', `planner-row${isSuperset ? ' is-superset' : ''}`);
            const description = element('div', 'planner-row-title');
            const names = group.exerciseIds.map(id => exerciseCatalog.get(id)?.name || 'Unavailable exercise');
            const header = element('div', 'planner-row-header');
            const badge = element('span', 'planner-badge', isSuperset ? 'S' : 'E');
            badge.setAttribute('aria-hidden', 'true');
            const headingText = element('div', 'planner-heading');
            headingText.append(element('strong', '', `${isSuperset ? 'Superset' : 'Exercise'} ${++counts[group.type]}`));
            const muscles = [...new Set(group.exerciseIds.map(id => exerciseCatalog.get(id)?.muscle).filter(Boolean))];
            if (muscles.length) headingText.append(element('small', 'planner-meta', muscles.join(' • ')));
            header.append(badge, headingText);
            description.append(header);
            group.exerciseIds.forEach((id, exerciseIndex) => {
                if (exerciseIndex > 0) {
                    description.append(artAction('link', 'Unlink superset', () => {
                        groups = unlinkGroup(groups, index, crypto.randomUUID());
                    }, 'planner-connector'));
                }
                const exercise = exerciseCatalog.get(id);
                const exerciseRow = element('div', 'planner-exercise');
                const media = element('div', 'planner-media');
                if (exercise) media.append(...[createExerciseThumb(exercise)].filter(Boolean));
                media.append(artAction('swap', `Replace ${names[exerciseIndex]}`, () => createExercisePicker({
                    title: `Replace ${names[exerciseIndex]}`,
                    exercises: getExercises(),
                    excludeIds: groups.flatMap(item => item.exerciseIds),
                    onSelect: async replacement => {
                        const nextGroups = structuredClone(groups);
                        nextGroups[index].exerciseIds[exerciseIndex] = replacement.id;
                        if (!isEditing) await controller.savePlannerDraft(nextGroups);
                        groups = nextGroups;
                        render();
                    }
                }), 'planner-replace'));
                const info = element('div', 'planner-exercise-info');
                const title = element('div', 'planner-exercise-title');
                title.append(element('strong', '', names[exerciseIndex]));
                if (exercise?.muscle) title.append(element('span', 'muscle-chip', exercise.muscle));
                info.append(title);
                if (exercise) info.append(...[plannerStats(exercise)].filter(Boolean));
                exerciseRow.append(media, info);
                if (exercise) exerciseRow.append(renderPlannerProgression(exercise));
                description.append(exerciseRow);
            });
            if (group.exerciseIds.some(id => !exerciseCatalog.has(id))) {
                description.append(element('small', 'training-error', 'Replace or remove the unavailable exercise before starting.'));
            }
            const controls = element('div', 'planner-controls');
            const up = artAction('arrow-up', 'Move group up', () => {
                [groups[index - 1], groups[index]] = [groups[index], groups[index - 1]];
            });
            up.disabled ||= index === 0;
            const down = artAction('arrow-down', 'Move group down', () => {
                [groups[index], groups[index + 1]] = [groups[index + 1], groups[index]];
            });
            down.disabled ||= index === groups.length - 1;
            controls.append(up, down);
            controls.append(artAction('remove', 'Remove group', () => groups.splice(index, 1)));
            header.append(controls);
            row.append(description);
            list.append(row);
            if (group.type === 'single' && groups[index + 1]?.type === 'single') {
                list.append(artAction('link', 'Link with next exercise', () => {
                    groups = linkGroups(groups, index);
                }, 'planner-connector is-unlinked'));
            }
        });
        if (!groups.length) list.append(element('p', 'empty-note', 'Add exercises to start.'));
        root.append(list);
        if (!isEditing && !isReadyToStart()) {
            const review = element('div', 'training-message', 'Review and finalize past workout history before starting a new session.');
            review.setAttribute('role', 'status');
            review.append(button('Review history', 'training-button', () => {
                trainingSummary.open = true;
                trainingSummary.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }));
            root.append(review);
        }
        plannerActions.classList.add('planner-bottom-actions');
        if (isEditing) {
            plannerActions.append(artAction('confirm', 'Apply changes', async () => {
                layoutEditSubmitted = true;
                await controller.editLayout(groups);
                editingSession = false;
                layoutEditSubmitted = false;
            }, 'training-primary-art'));
            plannerActions.append(artAction('cancel', 'Cancel', () => {
                editingSession = false;
                layoutEditSubmitted = false;
                groups = [];
            }));
            plannerActions.append(artAction('remove', 'Delete session', async () => {
                if (!window.confirm('Delete this session and all sets logged in it?')) return;
                await controller.deleteSession();
                editingSession = false;
                layoutEditSubmitted = false;
                groups = [];
                groupIndex = 0;
            }, 'training-icon library-danger'));
            root.append(plannerActions);
            return;
        }

        const start = artAction('start-session', 'Start session', async () => {
            groups.flatMap(group => group.exerciseIds).forEach(exerciseById);
            await controller.start(formatDate(new Date()), groups);
            groups = [];
            groupIndex = 0;
        }, 'training-primary-art');
        start.disabled ||= groups.length === 0 || !isReadyToStart();
        plannerActions.append(start);
        if (groups.length) plannerActions.append(artAction('clear', 'Clear', () => {
            assertLayoutLoadAllowed(controller);
            if (window.confirm('Clear the exercises in your unstarted plan?')) groups = [];
        }));
        root.append(plannerActions);
    }

    function createInput(exercise, row, setNumber, field, labelText, onInput) {
        const label = element('label', 'set-field');
        const input = element('input', 'set-input');
        input.type = 'number';
        input.inputMode = field === 'reps' ? 'numeric' : 'decimal';
        input.min = field === 'reps' ? '1' : '0';
        input.max = field === 'reps' ? '999' : '9999';
        input.step = field === 'reps' ? '1' : 'any';
        input.value = row[field] ?? '';
        input.disabled = controller.busy || !!controller.pending;
        const setName = `${exercise.name} set ${setNumber}`;
        input.setAttribute('aria-label', `${setName} ${labelText.toLowerCase()}`);
        if (field === 'reps' && row.id === focusRowId) focusTarget = input;
        const save = () => {
            onInput?.();
            return controller.saveRow(exercise.id, row.id, { [field]: input.value }).catch(failure => notify(
                `Could not save your input: ${failure.message}`, true
            ));
        };
        input.addEventListener('input', save);
        label.append(input);
        if (field !== 'reps') return { control: label, input };

        const control = element('div', 'set-reps-control');
        const arrows = element('div', 'set-reps-arrows');
        const stepButton = direction => {
            const increase = direction === 'up';
            const change = () => {
                const previous = input.value;
                if (!increase && previous === '') return;
                const min = Number(input.min);
                const current = previous === '' ? min - 1 : Number(previous);
                const stepped = increase ? Math.floor(current) + 1 : Math.ceil(current) - 1;
                const next = Math.min(Number(input.max), Math.max(min, stepped));
                if (next === current) return;
                input.value = String(next);
                return save();
            };
            const description = increase ? 'Increase' : 'Decrease';
            const node = iconButton(`arrow-${direction}`, `${description} reps for ${setName}`, 'set-reps-step', change);
            node.disabled = input.disabled;
            return node;
        };
        arrows.append(stepButton('up'), stepButton('down'));
        control.append(label, arrows);
        return { control, input };
    }

    function renderPanel(exerciseId, group) {
        const exercise = exerciseById(exerciseId);
        const { goals, workouts } = controller.snapshot;
        const goal = goals.find(item => item.exerciseId === exerciseId);
        if (!goal) throw new Error(`No frozen goal exists for ${exercise.name}.`);
        const sets = workouts.filter(item => item.exerciseId === exerciseId);
        if (controller.drafts[exerciseId]?.rows) controller.getRows(exerciseId);
        const { total, metric } = calculateVolume(exercise, sets);
        const progress = getGoalProgress(total, goal.goalVolume);
        const unit = metric === 'reps' ? 'reps' : 'kg·reps';
        const panel = element('article', 'training-panel');
        const header = element('div', 'training-panel-header');
        const title = element('div', 'training-panel-title');
        const name = element('h2');
        name.append(button(exercise.name, 'training-name', () => openHistory(exercise), `${exercise.name} history`));
        title.append(...[createExerciseThumb(exercise)].filter(Boolean), name);
        const percentage = progress.percent === null ? '—' : `${Math.round(progress.percent)}%`;
        const sigil = element('div', 'goal-compact');
        sigil.setAttribute('role', 'progressbar');
        sigil.setAttribute('aria-label', `${exercise.name} volume goal`);
        sigil.setAttribute('aria-valuemin', '0');
        sigil.setAttribute('aria-valuemax', '100');
        if (progress.percent !== null) {
            sigil.setAttribute('aria-valuenow', String(Math.min(progress.percent, 100)));
            sigil.setAttribute('aria-valuetext', `${Math.round(progress.percent)}% of goal`);
        } else {
            sigil.setAttribute('aria-valuetext', 'Establishing baseline');
        }
        sigil.append(
            element('strong', '', progress.status === 'baseline' ? 'Baseline' : percentage),
            element('small', '', `${total.toLocaleString()} / ${progress.status === 'baseline' ? '—' : goal.goalVolume.toLocaleString()} ${unit}`)
        );
        header.append(title, sigil);
        panel.append(header);

        if (!controller.drafts[exerciseId]?.rows && getHistoryStatus() !== 'ready') {
            panel.append(element('p', 'muted', getHistoryStatus() === 'error'
                ? `Could not load previous sets: ${getHistoryError()}` : 'Loading previous sets…'));
            if (getHistoryStatus() === 'error') panel.append(button('Retry history', 'training-button', onRetryHistory));
            return panel;
        }
        const rows = controller.getRows(exerciseId, previousSetsFor(exerciseId));
        const entries = [];
        const updateContributions = () => {
            const volumes = entries.map(({ reps, weight }) => {
                const repsValue = Number(reps.input.value);
                const weightValue = weight ? Number(weight.input.value) : null;
                if (!goal.goalVolume || reps.input.value === '' ||
                    !Number.isInteger(repsValue) || repsValue <= 0 ||
                    (weight && (weight.input.value === '' || !Number.isFinite(weightValue) || weightValue < 0))) {
                    return null;
                }
                return calculateVolume(exercise, [{ reps: repsValue, weight: weightValue }]).total;
            });
            // Match the database's six-decimal volume comparisons.
            const projectedVolume = Math.round(volumes.reduce((sum, volume) => sum + (volume ?? 0), total) * 1e6);
            const goalVolume = Math.round(goal.goalVolume * 1e6);
            const projection = projectedVolume > goalVolume ? 'above'
                : projectedVolume < goalVolume ? 'below' : '';
            entries.forEach(({ contribution }, index) => {
                const volume = volumes[index];
                contribution.textContent = volume === null ? '—' : `${Math.round(volume / goal.goalVolume * 100)}%`;
                contribution.setAttribute('data-projection', volume === null ? '' : projection);
            });
        };
        rows.forEach((row, rowIndex) => {
            if (row.workoutId) return;
            const fields = element('div', 'training-set-row');
            if (!exercise.requiresWeight) fields.classList.add('is-bodyweight');
            let weight = null;
            const contribution = element('small', 'set-volume-percent', '—');
            const reps = createInput(exercise, row, rowIndex + 1, 'reps', 'Reps', updateContributions);
            fields.append(contribution, reps.control);
            if (exercise.requiresWeight) {
                weight = createInput(exercise, row, rowIndex + 1, 'weight', 'kg', updateContributions);
                fields.append(weight.control);
            }
            entries.push({ reps, weight, contribution });
            const log = action('✓', async () => {
                if (reps.input.value === '' || (weight && weight.input.value === '')) {
                    throw new Error('Enter reps and weight before completing the set.');
                }
                await controller.logSet(group.id, exerciseId, Number(reps.input.value),
                    weight ? Number(weight.input.value) : null, row.id);
                announcement = `${exercise.name} set ${rowIndex + 1} saved.`;
            }, `Complete ${exercise.name} set ${rowIndex + 1}`, 'training-log');
            fields.append(log);
            panel.append(fields);
        });
        updateContributions();
        if (rows.every(row => row.workoutId)) {
            panel.append(element('p', 'training-set-count', `${sets.length} sets saved`));
            const add = action('Add set', async () => {
                await controller.addRow(exerciseId, previousSetsFor(exerciseId));
                focusRowId = controller.getRows(exerciseId).at(-1).id;
            }, `Add ${exercise.name} set`);
            panel.append(add);
        }
        return panel;
    }

    function previousSetsFor(exerciseId) {
        const previous = previousWorkouts().filter(set => set.exerciseId === exerciseId)
            .sort((a, b) => b.date.localeCompare(a.date) || (b.sequence || 0) - (a.sequence || 0));
        if (!previous.length) return [];
        const latest = previous[0];
        return previous.filter(set => set.date === latest.date && set.sessionId === latest.sessionId)
            .sort((a, b) => (a.sequence || 0) - (b.sequence || 0));
    }

    function renderHistory() {
        const { exercise, body } = historyDialog;
        body.replaceChildren();
        const status = getHistoryStatus();
        if (status !== 'ready') {
            body.append(element('p', 'muted', status === 'error'
                ? `Could not load history: ${getHistoryError()}` : 'Loading history…'));
            if (status === 'error') body.append(button('Retry history', 'training-button', onRetryHistory));
            return;
        }
        const days = new Map();
        previousWorkouts().filter(set => set.exerciseId === exercise.id).forEach(set => {
            if (!days.has(set.date)) days.set(set.date, []);
            days.get(set.date).push(set);
        });
        const recent = [...days.entries()].sort(([a], [b]) => b.localeCompare(a)).slice(0, 10);
        if (!recent.length) {
            body.append(element('p', 'muted', 'No previous training saved.'));
            return;
        }
        const list = element('div', 'exercise-history');
        recent.forEach(([date, sets]) => {
            const values = sets.sort((a, b) => (a.sequence || 0) - (b.sequence || 0))
                .map(set => `${set.reps}x${set.weight ?? ''}`);
            list.append(element('p', 'exercise-history-row', `[${date}] ${values.join(' ')}`));
        });
        const { labels, datasets } = getVolumeSeries([exercise], recent.flatMap(([, sets]) => sets), { id: exercise.id });
        const overview = element('div', 'exercise-progression history-progression');
        overview.append(element('p', 'eyebrow', 'Daily volume'));
        appendVolumeCurve(overview, exercise, labels, datasets[0].values, true);
        body.append(overview, list);
    }

    function openHistory(exercise) {
        const { dialog, body } = openDialog(exercise.name);
        historyDialog = { dialog, body, exercise };
        renderHistory();
    }

    function closeHistory() {
        if (historyDialog?.dialog.open) historyDialog.dialog.close();
        historyDialog = null;
    }

    function renderWeekContent(summary) {
        const status = getWeekStatus();
        if (status !== 'ready') {
            summary.append(element('p', status === 'error' ? 'analytics-error' : 'analytics-empty',
                status === 'error' ? `Could not load this week: ${getWeekError()}` : 'Loading this week…'));
            if (status === 'error') summary.append(button('Retry', 'training-button', onRetryWeek));
            return;
        }
        const workouts = getWeekWorkouts();
        const { muscles, unknownSets } = summarizeWorkouts(getExercises(), workouts);
        if (unknownSets) summary.append(element('p', 'analytics-note', `${unknownSets} sets reference unavailable exercises and are excluded.`));
        const body = element('div', 'week-body');
        if (muscles.length) {
            const host = element('div', 'analytics-chart');
            body.append(host);
            if (isVisible()) void charts.draw(host, 'radar', muscles.map(muscle => muscle.name), [
                { label: 'Sessions', values: muscles.map(muscle => muscle.sessions) }
            ], { radar: true });
        } else {
            body.append(element('p', 'analytics-empty', 'No muscle data saved this week.'));
        }
        body.append(renderWeekStats(workouts));
        summary.append(body);
    }

    function renderWeekStats(workouts) {
        const { setCount, weightedVolume, unweightedReps } = summarizeSession(getExercises(), workouts);
        const volume = weightedVolume === null ? 'n/a' : Math.round(weightedVolume + unweightedReps).toLocaleString();
        const list = element('dl', 'week-stats');
        [
            ['Sets', setCount.toLocaleString()],
            ['Training XP', getWeekXp().toLocaleString()],
            ['Volume', volume]
        ].forEach(([label, value]) => {
            const row = element('div', 'week-stat');
            row.append(element('dt', '', label), element('dd', '', value));
            list.append(row);
        });
        return list;
    }

    function renderActive() {
        const { session, goals, workouts } = controller.snapshot;
        groupIndex = Math.min(groupIndex, session.layout.length - 1);
        const group = session.layout[groupIndex];
        const top = element('div', 'training-session-heading');
        const status = element('div', 'session-status');
        const eligible = goals.filter(goal => goal.goalVolume !== null && goal.goalVolume > 0);
        const matched = eligible.filter(goal => {
            const sets = workouts.filter(workout => workout.exerciseId === goal.exerciseId);
            return getGoalProgress(calculateVolume(exerciseById(goal.exerciseId), sets).total, goal.goalVolume).status === 'met';
        }).length;
        status.append(element('p', 'eyebrow', `SESSION · ${groupIndex + 1} / ${session.layout.length}`));
        if (eligible.length) {
            const overall = element('div', 'session-overall', `${matched} / ${eligible.length} GOALS`);
            overall.setAttribute('role', 'progressbar');
            overall.setAttribute('aria-label', 'Session goals matched');
            overall.setAttribute('aria-valuemin', '0');
            overall.setAttribute('aria-valuemax', String(eligible.length));
            overall.setAttribute('aria-valuenow', String(matched));
            status.append(overall);
        } else {
            status.append(element('span', 'session-overall', 'ESTABLISHING BASELINES'));
        }
        top.append(status);
        root.append(top);
        const flow = element('div', 'session-flow');
        flow.setAttribute('role', 'group');
        flow.setAttribute('aria-label', 'Session order');
        session.layout.forEach((item, index) => {
            const names = item.exerciseIds.map(id => exerciseById(id).name);
            const step = action('', () => { groupIndex = index; }, `Group ${index + 1}: ${names.join(' and ')}`, 'session-step');
            if (index === groupIndex) step.setAttribute('aria-current', 'step');
            step.append(element('strong', '', names.join(' + ')));
            flow.append(step);
        });
        root.append(flow);
        const panels = element('div', group.type === 'superset' ? 'training-panels is-superset' : 'training-panels');
        group.exerciseIds.forEach(exerciseId => panels.append(renderPanel(exerciseId, group)));
        root.append(panels);
        if (controller.undoTarget) {
            const target = controller.undoTarget;
            const undo = element('div', 'session-undo');
            const setNumber = controller.drafts[target.exerciseId].rows.findIndex(row => row.id === target.rowId) + 1;
            undo.append(element('span', '', `${exerciseById(target.exerciseId).name} · set ${setNumber} saved`));
            undo.append(action('Undo', async () => {
                await controller.undoSet();
                const index = controller.snapshot.session.layout.findIndex(item => item.exerciseIds.includes(target.exerciseId));
                if (index >= 0) groupIndex = index;
                focusRowId = target.rowId;
                announcement = 'Set restored.';
            }, 'Undo last set'));
            root.append(undo);
        }
        const complete = group.exerciseIds.every(id => {
            const rows = controller.drafts[id]?.rows;
            return rows?.length && rows.every(row => row.workoutId);
        });
        if (complete) {
            root.append(action('Complete', async () => {
                if (groupIndex === session.layout.length - 1) await controller.review();
                else groupIndex++;
            }, group.type === 'superset' ? 'Complete superset' : 'Complete exercise', 'button button-primary'));
        }
        const navigation = element('div', 'session-navigation');
        const previous = artAction('arrow-left', 'Previous exercise', () => { groupIndex--; }, 'session-arrow');
        previous.disabled ||= groupIndex === 0;
        navigation.append(previous);
        navigation.append(element('span', 'session-position', `${groupIndex + 1} / ${session.layout.length}`));
        const isLast = groupIndex === session.layout.length - 1;
        const next = isLast
            ? action('', () => controller.review(), 'Review session', 'session-next')
            : artAction('arrow-right', 'Next exercise', () => { groupIndex++; }, 'session-arrow');
        if (isLast) next.append(glyph('review'));
        navigation.append(next);
        root.append(navigation);
    }

    function renderReview() {
        const { workouts } = controller.snapshot;
        heading('FINAL GROUP COMPLETE', 'Review session');
        const list = element('div', 'review-list');
        if (!workouts.length) list.append(element('p', 'empty-note', 'No sets logged. An empty session earns no XP.'));
        workouts.forEach((set, index) => {
            const exercise = exerciseById(set.exerciseId);
            list.append(element('p', 'review-row',
                `${index + 1}. ${exercise.name} · ${set.reps} × ${set.weight === null ? 'BW' : `${set.weight} kg`}`
            ));
        });
        root.append(list);
        root.append(action('Finish session', () => controller.finish(), null, 'button button-primary session-finish'));
        root.append(action('Return to training', () => controller.returnToTraining(), null, 'training-secondary'));
    }

    function planAnotherSession() {
        controller.snapshot = null;
        groups = [];
        groupIndex = 0;
    }

    function renderCompleted() {
        heading('SESSION COMPLETE', 'Work saved.');
        root.append(element('p', 'intro-copy', `${controller.snapshot.workouts.length} sets saved. Your goals did not need to be met to finish.`));
        root.append(action('Plan another session', planAnotherSession, null, 'button button-primary'));
    }

    function showCompletion() {
        const { session } = controller.snapshot;
        if (controller.busy || controller.pending || shownCompletions.has(session.id)) return;

        const { dialog, body, close } = openDialog('Workout complete');
        completionDialog = dialog;
        dialog.classList.add('completion-dialog');
        const hero = element('div', 'completion-hero');
        const sigil = element('div', 'completion-sigil');
        sigil.setAttribute('aria-hidden', 'true');
        sigil.append(element('span', '', 'A'));
        hero.append(sigil);
        dialog.prepend(hero);
        body.append(element('p', 'completion-subtitle', 'Session saved'));
        appendSessionSummary(body, controller.snapshot);
        body.append(action('Continue', () => {
            planAnotherSession();
            close();
        }, null, 'completion-continue'));
        shownCompletions.add(session.id);
    }

    function appendXpLines(body, receipt, number) {
        receipt.xpLines.forEach(line => {
            const row = element('p', '');
            row.append(element('span', '', line.label), element('strong', '', `+${number(line.amount)} XP`));
            body.append(row);
        });
        if (!receipt.xpLines.length) {
            body.append(element('p', 'muted', 'Daily rewards already earned. Your sets are saved.'));
        }
    }

    /** Append the saved-session totals, rewards and set details shared by the completion popup and Train. */
    function appendSessionSummary(body, { session, workouts }, previousWorkout = false) {
        const summary = summarizeSession(getExercises(), workouts);
        const receipt = session.completionRewards;
        const stats = element('div', 'completion-stats');
        const number = (value, maximumSignificantDigits = 15) => value === null
            ? 'Unavailable'
            : value.toLocaleString(undefined, { maximumSignificantDigits });
        const cards = [
            ['Weighted volume · kg×reps', number(summary.weightedVolume), 'wide'],
            ['Unweighted reps', number(summary.unweightedReps), 'wide'],
            ['Sets', number(summary.setCount), ''],
            ['Exercises', number(summary.exerciseCount), ''],
            ['XP earned', session.completionXpAwarded == null ? 'Unavailable' : `+${number(session.completionXpAwarded)}`, 'xp']
        ];
        if (previousWorkout && receipt?.essence) {
            cards.push(['Essence crystals', `+${number(receipt.essence)}`, 'essence']);
        }
        cards.forEach(([label, value, variant]) => {
            const card = previousWorkout && variant === 'xp' && receipt
                ? button('', 'completion-stat xp', () => {
                    if (xpDialog?.open) xpDialog.close();
                    const popup = openDialog('XP breakdown');
                    xpDialog = popup.dialog;
                    const lines = element('div', 'achievement-xp-lines');
                    appendXpLines(lines, receipt, number);
                    popup.body.append(lines);
                }, 'XP earned: view breakdown')
                : element('div', `completion-stat ${variant}`);
            if (card.tagName.toLowerCase() === 'button') card.setAttribute('aria-haspopup', 'dialog');
            card.append(element('strong', '', value), element('span', '', label));
            stats.append(card);
        });
        body.append(stats);
        if (!previousWorkout && receipt) {
            const breakdown = element('details', 'achievement-xp-lines');
            breakdown.append(element('summary', '', 'XP breakdown'));
            appendXpLines(breakdown, receipt, number);
            body.append(breakdown);
            if (receipt.essence) body.append(element('p', 'achievement-reward', `+${number(receipt.essence)} Essence crystals`));
            appendAchievementRewards(body, receipt.achievements);
        }
        if (summary.unavailableSets) {
            body.append(element('p', 'completion-note', 'Some saved sets reference unavailable exercise information.'));
        }

        if (previousWorkout) return;
        const details = element('details', 'completion-details');
        details.append(element('summary', '', 'View details'));
        const list = element('div', 'completion-sets');
        if (!summary.exercises.length) list.append(element('p', '', 'No sets logged.'));
        summary.exercises.forEach(({ exerciseId, exercise, sets }) => {
            const row = element('p', 'completion-exercise');
            const name = exercise?.name || `Unavailable exercise · ${exerciseId}`;
            const values = sets.map(set => set.weight === null
                ? `${set.reps} reps`
                : `${set.reps} × ${number(set.weight, 21)} kg`);
            row.append(element('strong', '', name), element('span', '', values.join(', ')));
            list.append(row);
        });
        details.append(list);
        body.append(details);
    }

    function renderLastSession(snapshot) {
        const panel = element('section', 'last-session');
        panel.setAttribute('aria-label', 'Previous workout');
        const status = getLastSessionStatus();
        const date = snapshot?.session.date;
        panel.append(element('h2', 'eyebrow', date ? `PREVIOUS WORKOUT · ${date}` : 'PREVIOUS WORKOUT'));
        if (status === 'error') {
            const message = element('p', 'training-error', `Could not load previous workout: ${getLastSessionError()}`);
            message.setAttribute('role', 'alert');
            panel.append(message, button('Retry', 'training-button', onRetryLastSession));
        } else if (!snapshot) {
            panel.append(element('p', 'muted', status === 'ready'
                ? 'No completed workouts yet.' : 'Loading previous workout…'));
        } else {
            appendSessionSummary(panel, snapshot, true);
        }
        return panel;
    }

    function renderAchievementNotification(snapshot) {
        const session = snapshot?.session;
        const achievements = session?.completionRewards?.achievements;
        if (!achievements?.length || dismissedAchievementSessions.has(session.id)) return;

        const key = `ascend:achievement-notification-dismissed:${session.id}`;
        try {
            if (localStorage.getItem(key) === 'true') return;
        } catch (failure) {
            notify(`Could not read achievement notification dismissal: ${failure.message}`, true);
        }
        appendAchievementRewards(root, achievements, () => {
            dismissedAchievementSessions.add(session.id);
            try {
                localStorage.setItem(key, 'true');
            } catch (failure) {
                notify(`Could not save achievement notification dismissal: ${failure.message}`, true);
            }
            trainingSummary.firstChild.focus();
        });
    }

    function renderTrainingSummary(snapshot) {
        const panel = element('details', 'training-summary');
        panel.open = trainingSummary?.open ?? false;
        trainingSummary = panel;
        panel.append(element('summary', 'training-summary-toggle eyebrow', 'TRAINING SUMMARY'));
        const content = element('div', 'training-summary-content');

        const progression = element('section', 'training-progression');
        const progressionContent = element('div', 'progression-panel');
        progressionContent.setAttribute('aria-live', 'polite');
        renderProgression(progressionContent);
        progression.append(element('h2', 'eyebrow', 'PERSONAL PROGRESSION'), progressionContent);

        const week = element('section', 'week-overview');
        const weekContent = element('div');
        week.append(element('h2', 'eyebrow', 'THIS WEEK · MUSCLE BALANCE'), weekContent);
        content.append(progression, renderLastSession(snapshot), week);
        panel.append(content);
        root.append(panel);
        function updateWeek() {
            if (!root.contains(panel)) return;
            if (panel.open) {
                if (!weekContent.firstChild) renderWeekContent(weekContent);
            } else {
                charts.destroyWithin(weekContent);
                weekContent.replaceChildren();
            }
        }
        panel.addEventListener('toggle', updateWeek);
        if (panel.open) updateWeek();
    }

    function render() {
        charts.dispose();
        focusTarget = null;
        if (!restored && controller.loaded) {
            groups = structuredClone(controller.plannerDraft);
            restored = true;
        }
        root.replaceChildren();
        if (editingSession && layoutEditSubmitted && controller.snapshot &&
            JSON.stringify(groups) === JSON.stringify(controller.snapshot.session.layout) &&
            !controller.pending) {
            editingSession = false;
            layoutEditSubmitted = false;
        }
        if (error) {
            const message = element('p', 'training-error', error);
            message.setAttribute('role', 'alert');
            root.append(message);
        }
        showPending();
        try {
            const status = controller.snapshot?.session.status;
            if (editingSession) renderPlanner(true);
            else if (status === 'active') renderActive();
            else if (status === 'review') renderReview();
            else if (status === 'completed') {
                renderCompleted();
                showCompletion();
            }
            else {
                const snapshot = getLastSession();
                renderAchievementNotification(snapshot);
                renderTrainingSummary(snapshot);
                renderPlanner();
            }
        } catch (failure) {
            const message = element('p', 'training-error', failure.message);
            message.setAttribute('role', 'alert');
            root.append(message);
        }
        if (announcement) {
            const live = element('p', 'training-announcement', announcement);
            live.setAttribute('role', 'status');
            live.setAttribute('aria-live', 'polite');
            root.append(live);
        }
        if (focusTarget && !controller.busy && !controller.pending) {
            focusTarget.focus();
            focusRowId = null;
        }
        if (historyDialog?.dialog.open) renderHistory();
    }

    /** Open the session layout editor for an active or review session without discarding an open edit. */
    function editSession() {
        const status = controller.snapshot?.session.status;
        if (editingSession || controller.busy || controller.pending || !['active', 'review'].includes(status)) return;
        groups = structuredClone(controller.snapshot.session.layout);
        editingSession = true;
        render();
    }

    async function loadLayout(layout, warnings = []) {
        assertLayoutLoadAllowed(controller);
        if (!layout.length) throw new Error('The layout has no exercises.');
        const ids = layout.flatMap(group => group.exerciseIds);
        if (new Set(ids).size !== ids.length) throw new Error('Each exercise can appear only once in a plan.');
        ids.forEach(exerciseById);
        if (groups.length && !window.confirm('Replace the exercises in your unstarted plan?')) return false;
        await controller.savePlannerDraft(layout);
        groups = structuredClone(layout);
        controller.snapshot = null;
        editingSession = false;
        error = warnings.join(' ');
        restored = true;
        render();
        return true;
    }

    return {
        render, loadLayout, editSession,
        dispose: () => {
            charts.dispose();
            closeHistory();
            if (completionDialog?.open) completionDialog.close();
            if (xpDialog?.open) xpDialog.close();
        }
    };
}
