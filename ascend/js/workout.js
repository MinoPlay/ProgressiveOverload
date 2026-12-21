// Workout timeline, row-based set logging and session layout editing.

import { calculateVolume, getGoalProgress, summarizeSession } from './volume.js';
import { linkGroups, unlinkGroup, assertLayoutLoadAllowed } from './planner.js';
import { formatDate } from '../../js/utils.js';
import { createExercisePicker } from './exercise-picker.js';
import { createExerciseThumb } from './exercise-thumb.js';
import { element, button, controlArt, iconButton, openDialog } from './ui.js';
import { getVolumeSeries, summarizeWorkouts, summarizeLastSession, getTrendPercent } from './analytics-model.js';
import { createChartRenderer } from './analytics.js';
import { appendAchievementRewards } from './achievements.js';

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
    getBaselinePreview,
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
    let editingSession = false;
    let layoutEditSubmitted = false;
    let error = '';
    let completionDialog = null;
    let xpDialog = null;
    let historyDialog = null;
    let focusRowId = null;
    let focusedSetInputId = null;
    let focusTarget = null;
    let focusGroupId = null;
    let exercisePicker = null;
    let announcement = '';
    let trainingSummary = null;
    let baselinePreview = { key: '', status: 'not-loaded', goals: [], error: '' };
    let baselineRequest = 0;
    const shownCompletions = new Set();
    const dismissedAchievementSessions = new Set();
    const charts = createChartRenderer({ root });

    function invalidateBaselinePreview() {
        baselineRequest++;
        baselinePreview = { key: '', status: 'not-loaded', goals: [], error: '' };
    }

    function baselinePreviewRequest() {
        return {
            date: formatDate(new Date()),
            exerciseIds: [...new Set(controller.plannerDraft.flatMap(group => group.exerciseIds))].sort()
        };
    }

    async function loadBaselinePreview(request, key) {
        const version = ++baselineRequest;
        baselinePreview = { key, status: 'loading', goals: [], error: '' };
        try {
            const goals = await getBaselinePreview(request);
            if (version !== baselineRequest || controller.snapshot ||
                JSON.stringify(baselinePreviewRequest()) !== key) return;
            if (!Array.isArray(goals) || request.exerciseIds.some(id => !goals.some(goal => goal.exerciseId === id))) {
                throw new Error('The goal preview is incomplete. Retry before using it.');
            }
            baselinePreview = { key, status: 'ready', goals, error: '' };
        } catch (failure) {
            if (version !== baselineRequest || controller.snapshot ||
                JSON.stringify(baselinePreviewRequest()) !== key) return;
            baselinePreview = { key, status: 'error', goals: [], error: failure.message };
        }
        render();
    }

    function ensureBaselinePreview() {
        if (!isVisible() || controller.snapshot || !controller.plannerDraft.length) {
            if (baselinePreview.key) invalidateBaselinePreview();
            return;
        }
        const request = baselinePreviewRequest();
        const key = JSON.stringify(request);
        if (baselinePreview.key === key) return;
        if (typeof getBaselinePreview !== 'function') {
            baselinePreview = { key, status: 'error', goals: [], error: 'Goal previews are unavailable. Reload the app.' };
            return;
        }
        loadBaselinePreview(request, key);
    }

    function currentGoals() {
        return controller.snapshot?.goals || baselinePreview.goals;
    }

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

    function announceRestoredSet({ exerciseId, rowId }) {
        const rowIndex = controller.drafts[exerciseId].rows.findIndex(row => row.id === rowId);
        focusRowId = rowId;
        announcement = `${exerciseById(exerciseId).name} set ${rowIndex + 1} restored.`;
    }

    function showPending() {
        if (!controller.pending) return;
        const panel = element('div', 'training-message', controller.pendingConflict
            ? 'The session changed on another device. Refresh it before continuing.'
            : 'An operation has not been acknowledged. Retry it before continuing.');
        panel.setAttribute('role', 'status');
        const retry = controller.pendingConflict
            ? button('Refresh session', 'training-button', () => run(() => controller.refreshPending()))
            : button('Retry', 'training-button', () => run(async () => {
                const { kind, request, finishAfterReview } = controller.pending;
                await controller.retryPending();
                if (kind === 'undo') announceRestoredSet(request);
                if (finishAfterReview) await completeSession();
            }));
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

    async function clearWorkout() {
        if (!window.confirm('Clear this unstarted workout and its set inputs?')) return false;
        await controller.savePlannerDraft([]);
        return true;
    }

    function renderLayoutEditor(isDraft) {
        const exerciseCatalog = new Map(getExercises().map(exercise => [exercise.id, exercise]));
        const header = element('div', 'training-heading');
        header.append(element('p', 'eyebrow', isDraft ? 'EDIT WORKOUT' : 'SESSION ADJUSTMENT'));
        root.append(header);
        const plannerActions = element('div', 'planner-actions');

        plannerActions.append(artAction('add-exercise', 'Add exercise', () => {
            createExercisePicker({
                exercises: getExercises(),
                excludeIds: groups.flatMap(group => group.exerciseIds),
                onSelect: async exercise => {
                    if (controller.busy || controller.pending) throw new Error('Resolve the pending session operation first.');
                    groups.push({ id: crypto.randomUUID(), type: 'single', exerciseIds: [exercise.id] });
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
        plannerActions.classList.add('planner-bottom-actions');
        plannerActions.append(artAction('confirm', 'Apply changes', async () => {
            if (isDraft) {
                if (groups.length) await controller.savePlannerDraft(groups);
                else if (!await clearWorkout()) return;
            } else {
                layoutEditSubmitted = true;
                await controller.editLayout(groups);
            }
            editingSession = false;
            layoutEditSubmitted = false;
        }));
        plannerActions.append(artAction('cancel', 'Cancel', () => {
            editingSession = false;
            layoutEditSubmitted = false;
            groups = [];
        }));
        if (!isDraft) plannerActions.append(artAction('remove', 'Delete session', async () => {
            if (!window.confirm('Delete this session and all sets logged in it?')) return;
            await controller.deleteSession();
            editingSession = false;
            layoutEditSubmitted = false;
            groups = [];
        }, 'training-icon library-danger'));
        root.append(plannerActions);
    }

    function createInput(exercise, row, setNumber, field, labelText, onInput, readOnly) {
        const label = element('label', 'set-field');
        const input = element('input', 'set-input');
        input.id = `set-${row.id}-${field}`;
        input.type = 'number';
        input.inputMode = field === 'reps' ? 'numeric' : 'decimal';
        input.min = field === 'reps' ? '1' : '0';
        input.max = field === 'reps' ? '999' : '9999';
        input.step = field === 'reps' ? '1' : 'any';
        input.value = row[field] ?? '';
        input.disabled = readOnly || controller.busy || !!controller.pending;
        const setName = `${exercise.name} set ${setNumber}`;
        input.setAttribute('aria-label', `${setName} ${labelText.toLowerCase()}`);
        if (input.id === focusedSetInputId || (field === 'reps' && row.id === focusRowId)) focusTarget = input;
        const save = () => {
            onInput?.();
            return controller.saveRow(exercise.id, row.id, { [field]: input.value }).catch(failure => notify(
                `Could not save your input: ${failure.message}`, true
            ));
        };
        input.addEventListener('input', save);
        label.append(input);
        if (field !== 'reps' || row.workoutId) return { control: label, input };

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
            const node = button(increase ? '↑' : '↓', 'training-log set-reps-step', change, `${description} reps for ${setName}`);
            node.disabled = input.disabled;
            return node;
        };
        arrows.append(stepButton('up'), stepButton('down'));
        control.append(label, arrows);
        return { control, input };
    }

    function renderPanel(exerciseId, group, readOnly) {
        const exercise = exerciseById(exerciseId);
        const goals = currentGoals();
        const workouts = controller.snapshot?.workouts || [];
        const goal = goals.find(item => item.exerciseId === exerciseId);
        if (controller.snapshot && !goal) throw new Error(`No frozen goal exists for ${exercise.name}.`);
        const previewPending = !controller.snapshot && baselinePreview.status !== 'ready';
        const goalVolume = goal?.goalVolume ?? null;
        const sets = workouts.filter(item => item.exerciseId === exerciseId);
        if (controller.drafts[exerciseId]?.rows) controller.getRows(exerciseId);
        const { total, metric } = calculateVolume(exercise, sets);
        const progress = getGoalProgress(total, goalVolume);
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
        sigil.setAttribute('aria-label', `${exercise.name} ${controller.snapshot ? 'volume goal' : 'goal preview'}`);
        sigil.setAttribute('aria-valuemin', '0');
        sigil.setAttribute('aria-valuemax', '100');
        if (previewPending) {
            sigil.setAttribute('aria-valuetext', baselinePreview.status === 'error' ? 'Goal unavailable' : 'Loading goal');
        } else if (progress.percent !== null) {
            sigil.setAttribute('aria-valuenow', String(Math.min(progress.percent, 100)));
            sigil.setAttribute('aria-valuetext', `${controller.snapshot ? '' : 'Preview: '}${Math.round(progress.percent)}% of goal`);
        } else {
            sigil.setAttribute('aria-valuetext', 'Establishing baseline');
        }
        sigil.append(
            element('strong', '', previewPending
                ? (baselinePreview.status === 'error' ? 'Unavailable' : 'Loading goal…')
                : (progress.status === 'baseline' ? 'Baseline' : percentage)),
            element('small', '', `${total.toLocaleString()} / ${progress.status === 'baseline' ? '—' : goalVolume.toLocaleString()} ${unit}`)
        );
        if (!controller.snapshot && !previewPending) {
            sigil.setAttribute('title', goal.baselineDate
                ? `Preview from ${goal.baselineDate}. Goal is set when the workout starts.`
                : 'No previous completed training. Goal is set when the workout starts.');
        }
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
                if (!goalVolume || reps.input.value === '' ||
                    !Number.isInteger(repsValue) || repsValue <= 0 ||
                    (weight && (weight.input.value === '' || !Number.isFinite(weightValue) || weightValue < 0))) {
                    return null;
                }
                return calculateVolume(exercise, [{ reps: repsValue, weight: weightValue }]).total;
            });
            // Match the database's six-decimal volume comparisons.
            const projectedVolume = Math.round(volumes.reduce((sum, volume) => sum + (volume ?? 0), total) * 1e6);
            const goalUnits = Math.round(goalVolume * 1e6);
            const projection = projectedVolume > goalUnits ? 'above'
                : projectedVolume < goalUnits ? 'below' : '';
            entries.forEach(({ contribution }, index) => {
                const volume = volumes[index];
                contribution.textContent = volume === null ? '—' : `${Math.round(volume / goalVolume * 100)}%`;
                contribution.setAttribute('data-projection', volume === null ? '' : projection);
            });
        };
        rows.forEach((row, rowIndex) => {
            const saved = sets.find(set => set.id === row.workoutId);
            const fields = element('div', 'training-set-row');
            if (!exercise.requiresWeight) fields.classList.add('is-bodyweight');
            if (row.workoutId) fields.classList.add('is-saved');
            let weight = null;
            const contribution = element('small', 'set-volume-percent', saved && goalVolume
                ? `${Math.round(calculateVolume(exercise, [saved]).total / goalVolume * 100)}%` : '—');
            const values = saved ? { ...row, reps: String(saved.reps), weight: String(saved.weight ?? '') } : row;
            const locked = readOnly || !!row.workoutId;
            const reps = createInput(exercise, values, rowIndex + 1, 'reps', 'Reps', updateContributions, locked);
            fields.append(contribution, reps.control);
            if (exercise.requiresWeight) {
                weight = createInput(exercise, values, rowIndex + 1, 'weight', 'kg', updateContributions, locked);
                fields.append(weight.control);
            }
            if (!row.workoutId) entries.push({ reps, weight, contribution });
            const log = action('✓', async () => {
                if (row.workoutId) {
                    await controller.undoSet();
                    announceRestoredSet({ exerciseId, rowId: row.id });
                    return;
                }
                if (reps.input.value === '' || (weight && weight.input.value === '')) {
                    throw new Error('Enter reps and weight before completing the set.');
                }
                const repsValue = Number(reps.input.value);
                const weightValue = weight ? Number(weight.input.value) : null;
                if (!controller.snapshot) await startSession(controller.plannerDraft);
                await controller.logSet(group.id, exerciseId, repsValue, weightValue, row.id);
                announcement = `${exercise.name} set ${rowIndex + 1} saved.`;
            }, `Complete ${exercise.name} set ${rowIndex + 1}`, 'training-log');
            log.setAttribute('aria-pressed', String(!!row.workoutId));
            log.disabled ||= readOnly || (!!row.workoutId && controller.undoTarget?.workoutId !== row.workoutId);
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
            if (!readOnly) panel.append(add);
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

    async function startSession(layout) {
        if (!isReadyToStart()) throw new Error('Review your workout history before starting a new session.');
        layout.flatMap(group => group.exerciseIds).forEach(exerciseById);
        await controller.start(formatDate(new Date()), layout);
    }

    async function completeSession() {
        if (controller.snapshot.session.status === 'active') await controller.review(true);
        await controller.finish();
    }

    function openTimelinePicker(layout) {
        const appendGroup = async exerciseIds => {
            if (controller.busy || controller.pending) throw new Error('Resolve the pending session operation first.');
            const current = controller.snapshot?.session.layout || controller.plannerDraft;
            const duplicate = exerciseIds.find(id => current.some(group => group.exerciseIds.includes(id)));
            if (duplicate) throw new Error(`${exerciseById(duplicate).name} is already in this workout.`);
            const group = { id: crypto.randomUUID(), type: exerciseIds.length === 2 ? 'superset' : 'single', exerciseIds };
            const next = [...current, group];
            error = '';
            focusGroupId = group.id;
            try {
                if (controller.snapshot) await controller.editLayout(next);
                else await startSession(next);
            } catch (failure) {
                if (!controller.pending) {
                    focusGroupId = null;
                    throw failure;
                }
                error = failure.message;
                notify(failure.message, true);
            }
        };
        exercisePicker = createExercisePicker({
            exercises: getExercises(),
            excludeIds: layout.flatMap(group => group.exerciseIds),
            onSelect: exercise => appendGroup([exercise.id]),
            onSelectPair: (first, second) => appendGroup([first.id, second.id])
        });
        exercisePicker.dialog.addEventListener('close', () => {
            exercisePicker = null;
            render();
        }, { once: true });
    }

    function renderTimeline() {
        const { session, workouts } = controller.snapshot || { workouts: [] };
        const goals = currentGoals();
        const layout = session?.layout || controller.plannerDraft;
        const waitingForHistory = !session && !isReadyToStart();
        const readOnly = session?.status === 'review' || waitingForHistory;
        const catalog = new Map(getExercises().map(exercise => [exercise.id, exercise]));
        const top = element('div', 'training-session-heading');
        const status = element('div', 'session-status');
        const muscleCounts = new Map();
        layout.flatMap(group => group.exerciseIds).forEach(exerciseId => {
            const muscle = catalog.get(exerciseId)?.muscle || 'other';
            muscleCounts.set(muscle, (muscleCounts.get(muscle) || 0) + 1);
        });
        const muscleSummary = Array.from(muscleCounts.entries())
            .sort(([first], [second]) => first.localeCompare(second))
            .map(([muscle, count]) => `${muscle.replace(/-/g, ' ').toUpperCase()} ×${count}`)
            .join(' · ');
        const summary = element('div', 'session-summary');
        summary.setAttribute('role', 'group');
        summary.setAttribute('aria-label', 'Workout summary');
        const exerciseIds = new Set(layout.flatMap(group => group.exerciseIds));
        const eligible = goals.filter(goal => exerciseIds.has(goal.exerciseId) && goal.goalVolume > 0);
        const matched = eligible.filter(goal => {
            const sets = workouts.filter(workout => workout.exerciseId === goal.exerciseId);
            return getGoalProgress(calculateVolume(exerciseById(goal.exerciseId), sets).total, goal.goalVolume).status === 'met';
        }).length;
        const title = element('h1', 'eyebrow', 'Workout');
        title.id = 'training-title';
        status.append(title);
        if (muscleSummary) summary.append(element('span', 'session-muscles', muscleSummary));
        if (eligible.length) {
            const overall = element('div', 'session-overall', `${matched} / ${eligible.length} GOALS`);
            overall.setAttribute('role', 'progressbar');
            overall.setAttribute('aria-label', 'Session goals matched');
            overall.setAttribute('aria-valuemin', '0');
            overall.setAttribute('aria-valuemax', String(eligible.length));
            overall.setAttribute('aria-valuenow', String(matched));
            summary.append(overall);
        } else if (session) {
            summary.append(element('span', 'session-overall', 'ESTABLISHING BASELINES'));
        }
        if (summary.children.length) status.append(summary);
        top.append(status);
        root.append(top);
        if (!session && layout.length && baselinePreview.status === 'error') {
            const message = element('div', 'training-error', `Could not load goals: ${baselinePreview.error}`);
            message.setAttribute('role', 'alert');
            message.append(button('Retry goals', 'training-button', () => {
                invalidateBaselinePreview();
                render();
            }));
            root.append(message);
        }
        const timeline = element('ol', 'training-timeline');
        timeline.setAttribute('role', 'list');
        timeline.setAttribute('aria-label', 'Workout exercises');
        layout.forEach(group => {
            const entry = element('li', 'timeline-entry');
            entry.tabIndex = -1;
            const isSuperset = group.type === 'superset';
            const names = group.exerciseIds.map(id => catalog.get(id)?.name);
            const label = names.map(name => name || 'Unavailable exercise').join(' and ');
            entry.setAttribute('aria-label', isSuperset ? `Superset: ${label}` : label);
            if (names.some(name => name === undefined)) {
                entry.append(element('p', 'training-error', 'An exercise in this group is no longer available.'));
                if (!session) {
                    entry.append(action('Remove group', () =>
                        controller.savePlannerDraft(layout.filter(item => item.id !== group.id))));
                }
                timeline.append(entry);
                return;
            }
            const panels = element('div', isSuperset ? 'training-panels is-superset' : 'training-panels');
            group.exerciseIds.forEach(exerciseId => panels.append(renderPanel(exerciseId, group, readOnly)));
            if (group.exerciseIds.every(id => {
                const rows = controller.drafts[id]?.rows;
                return rows?.length && rows.every(row => row.workoutId);
            })) entry.classList.add('is-complete');
            entry.append(panels);
            if (group.id === focusGroupId && !exercisePicker) focusTarget = entry;
            timeline.append(entry);
        });
        if (layout.length) root.append(timeline);
        else root.append(element('p', 'empty-note', 'Add an exercise to start.'));
        if (waitingForHistory) {
            const review = element('div', 'training-message', 'Review and finalize past workout history before starting a new session.');
            review.setAttribute('role', 'status');
            review.append(button('Review history', 'training-button', () => {
                trainingSummary.open = true;
                trainingSummary.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }));
            root.append(review);
        }
        const actions = element('div', 'timeline-actions');
        const add = button('+', 'training-log', () => openTimelinePicker(layout), 'Add exercise');
        add.disabled = readOnly || controller.busy || !!controller.pending;
        const complete = action('✓', completeSession, 'Complete workout', 'training-log');
        complete.disabled ||= !session;
        actions.append(add, complete);
        if (!session && layout.length) actions.append(action('Clear workout', clearWorkout));
        root.append(actions);
    }

    function planAnotherSession() {
        controller.snapshot = null;
        controller.drafts = {};
        groups = [];
    }

    function renderCompleted() {
        heading('SESSION COMPLETE', 'Work saved.');
        root.append(element('p', 'intro-copy', `${controller.snapshot.workouts.length} sets saved. Your goals did not need to be met to finish.`));
        root.append(action('Continue', planAnotherSession, null, 'button button-primary'));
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
        ensureBaselinePreview();
        charts.dispose();
        focusTarget = null;
        const active = document.activeElement;
        focusedSetInputId = active && root.contains(active) ? active.id : null;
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
            if (editingSession) renderLayoutEditor(!status);
            else if (status === 'completed') {
                renderCompleted();
                showCompletion();
            } else {
                if (!status) {
                    const snapshot = getLastSession();
                    renderAchievementNotification(snapshot);
                    renderTrainingSummary(snapshot);
                }
                renderTimeline();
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
            focusTarget.focus({ preventScroll: !!focusedSetInputId && focusTarget.id === focusedSetInputId });
            focusRowId = null;
            focusGroupId = null;
        }
        if (historyDialog?.dialog.open) renderHistory();
    }

    /** Open the layout editor without discarding an open edit. */
    function editSession() {
        const status = controller.snapshot?.session.status;
        if (editingSession || controller.busy || controller.pending) return;
        const layout = ['active', 'review'].includes(status) ? controller.snapshot.session.layout
            : !status ? controller.plannerDraft : [];
        if (!layout.length) return;
        groups = structuredClone(layout);
        editingSession = true;
        render();
    }

    async function loadLayout(layout, warnings = []) {
        assertLayoutLoadAllowed(controller);
        if (!layout.length) throw new Error('The layout has no exercises.');
        const ids = layout.flatMap(group => group.exerciseIds);
        if (new Set(ids).size !== ids.length) throw new Error('Each exercise can appear only once in a plan.');
        ids.forEach(exerciseById);
        if (controller.plannerDraft.length && !window.confirm('Replace the exercises in your unstarted workout?')) return false;
        await controller.savePlannerDraft(layout);
        controller.snapshot = null;
        editingSession = false;
        error = warnings.join(' ');
        render();
        return true;
    }

    return {
        render, loadLayout, editSession, invalidateBaselinePreview,
        dispose: () => {
            charts.dispose();
            closeHistory();
            if (exercisePicker?.dialog.open) exercisePicker.close();
            if (completionDialog?.open) completionDialog.close();
            if (xpDialog?.open) xpDialog.close();
            invalidateBaselinePreview();
        }
    };
}
