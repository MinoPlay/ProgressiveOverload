// Compact volume-first planner, logging panels and final session review.

import { calculateVolume, getGoalProgress, summarizeSession } from './volume.js';
import { linkGroups, unlinkGroup, assertLayoutLoadAllowed } from './planner.js';
import { formatDate } from '../../js/utils.js';
import { createExercisePicker } from './exercise-picker.js';
import { createExerciseThumb } from './exercise-thumb.js';
import { element, button, controlArt, openDialog } from './ui.js';
import { getVolumeSeries, summarizeWorkouts, summarizeLastSession, getTrendPercent } from './analytics-model.js';
import { createChartRenderer } from './analytics.js';
import { appendAchievementRewards } from './achievements.js';

function glyph(direction) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 28 28');
    svg.setAttribute('aria-hidden', 'true');
    svg.classList.add('system-glyph');
    const paths = {
        review: ['M7 23V5l7-3 7 3v18M10 23V8l4-2 4 2v15M3 23h22', 'm11 15 3 3 4-5'],
        log: ['M7 23V7l7-4 7 4v16M4 23h20', 'm10 14 3 3 5-6']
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
 * @returns {{render: Function, loadLayout: Function, dispose: Function}}
 */
export function createTrainingView({
    root,
    controller,
    getExercises,
    notify,
    isReadyToStart = () => true,
    onReviewHistory = () => {},
    getHistoryWorkouts = () => [],
    getHistoryStatus = () => 'ready',
    getHistoryError = () => '',
    onRetryHistory = () => {},
    getWeekWorkouts = () => [],
    getWeekStatus = () => 'ready',
    getWeekError = () => '',
    onRetryWeek = () => {},
    isVisible = () => true,
    onSavePlan = () => {}
}) {
    let groups = [];
    let groupIndex = 0;
    let editingSession = false;
    let layoutEditSubmitted = false;
    const tabs = {};
    let error = '';
    let restored = false;
    let completionDialog = null;
    const shownCompletions = new Set();
    const charts = createChartRenderer({ root });
    const weekPreferenceKey = 'ascend:week-balance-collapsed';
    let weekCollapsed = false;
    try {
        weekCollapsed = localStorage.getItem(weekPreferenceKey) === 'true';
    } catch (failure) {
        notify(`Could not restore weekly balance preference: ${failure.message}`, true);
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
        const unit = exercise.requiresWeight ? 'kg·reps' : 'reps';
        const describe = index => `${dates[index]} · ${values[index].toLocaleString()} ${unit}`;
        return { dates, values, unit, describe };
    }

    function renderExerciseProgression(exercise) {
        const overview = element('div', 'exercise-progression');
        overview.setAttribute('aria-label', `${exercise.name} progression`);
        const series = progressionSeries(overview, exercise);
        if (!series) return overview;
        const { dates, values, unit, describe } = series;
        const caption = element('p', 'progression-caption', describe(dates.length - 1));
        const trend = element('div', 'volume-trend');
        trend.setAttribute('role', 'group');
        trend.setAttribute('aria-label', `${exercise.name} daily volume progression`);
        const max = Math.max(1, ...values);
        values.forEach((value, index) => {
            const bar = button('', 'volume-trend-bar', () => {
                caption.textContent = describe(index);
            }, `${dates[index]}: ${value.toLocaleString()} ${unit}`);
            bar.style.height = `${Math.max(4, value / max * 100)}%`;
            trend.append(bar);
        });
        overview.append(element('span', 'training-label', 'VOLUME PROGRESSION'), trend, caption);
        return overview;
    }

    function renderPlannerProgression(exercise) {
        const overview = element('div', 'exercise-progression planner-progression');
        overview.setAttribute('aria-label', `${exercise.name} progression`);
        const series = progressionSeries(overview, exercise);
        if (!series) return overview;
        const { dates, values, unit, describe } = series;
        const percent = getTrendPercent(values);
        if (percent !== null) {
            const sign = percent > 0 ? '+' : percent < 0 ? '−' : '';
            const pill = element('span', `planner-trend${percent > 0 ? ' is-up' : percent < 0 ? ' is-down' : ''}`,
                `${sign}${Math.abs(percent)}%`);
            pill.setAttribute('aria-label', `Volume ${sign}${Math.abs(percent)}% since ${dates[0]}`);
            overview.append(pill);
        }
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
        overview.append(spark, caption);
        return overview;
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
        if (isEditing) heading('SESSION ADJUSTMENT', 'Edit session layout');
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
        if (isEditing) root.append(plannerActions);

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
                    const connector = element('div', 'planner-connector');
                    connector.setAttribute('aria-hidden', 'true');
                    connector.append(controlArt('link'));
                    description.append(connector);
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
            if (group.type === 'superset') {
                controls.append(artAction('link', 'Unlink superset', () => {
                    groups = unlinkGroup(groups, index, crypto.randomUUID());
                }, 'training-icon is-linked'));
            } else if (groups[index + 1]?.type === 'single') {
                controls.append(artAction('link', 'Link with next exercise', () => {
                    groups = linkGroups(groups, index);
                }));
            }
            controls.append(artAction('remove', 'Remove group', () => groups.splice(index, 1)));
            header.append(controls);
            row.append(description);
            list.append(row);
        });
        if (!groups.length) list.append(element('p', 'empty-note', 'Add exercises to start.'));
        root.append(list);
        if (isEditing && groups.length) {
            const secondary = element('div', 'planner-secondary');
            secondary.append(artAction('save', 'Save as plan', () => onSavePlan(structuredClone(groups))));
            root.append(secondary);
        }

        if (!isEditing && !isReadyToStart()) {
            const review = element('div', 'training-message', 'Review and finalize past workout history before starting a new session.');
            review.setAttribute('role', 'status');
            review.append(button('Review history', 'training-button', onReviewHistory));
            root.append(review);
        }
        if (isEditing) {
            root.append(artAction('save', 'Save session layout', async () => {
                layoutEditSubmitted = true;
                await controller.editLayout(groups);
                editingSession = false;
                layoutEditSubmitted = false;
            }, 'training-primary-art'));
            root.append(action('Cancel', () => {
                editingSession = false;
                layoutEditSubmitted = false;
                groups = [];
            }, null, 'training-secondary'));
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
        plannerActions.classList.add('planner-bottom-actions');
        root.append(plannerActions);
    }

    function createInput(exercise, field, initial, labelText) {
        const label = element('label', 'set-field');
        label.append(element('span', '', labelText));
        const input = element('input', 'set-input');
        input.type = 'number';
        input.inputMode = field === 'reps' ? 'numeric' : 'decimal';
        input.min = field === 'reps' ? '1' : '0';
        input.max = field === 'reps' ? '999' : '9999';
        input.step = field === 'reps' ? '1' : 'any';
        input.value = initial ?? '';
        input.setAttribute('aria-label', `${exercise.name} ${labelText.toLowerCase()}`);
        input.addEventListener('input', () => {
            const values = { ...(controller.drafts[exercise.id] || {}), [field]: input.value };
            controller.saveDraft(exercise.id, values).catch(failure => notify(
                `Could not save your input: ${failure.message}`, true
            ));
        });
        label.append(input);
        return { label, input };
    }

    function renderPanel(exerciseId, group, index) {
        const exercise = exerciseById(exerciseId);
        const { session, goals, workouts } = controller.snapshot;
        const goal = goals.find(item => item.exerciseId === exerciseId);
        if (!goal) throw new Error(`No frozen goal exists for ${exercise.name}.`);
        const sets = workouts.filter(item => item.exerciseId === exerciseId);
        const { total, metric } = calculateVolume(exercise, sets);
        const progress = getGoalProgress(total, goal.goalVolume);
        const unit = metric === 'reps' ? 'reps' : 'kg·reps';
        const panel = element('article', 'training-panel');
        const title = element('div', 'training-panel-title');
        title.append(
            element('span', 'training-label', group.type === 'superset' ? `A${index + 1}` : 'EXERCISE'),
            ...[createExerciseThumb(exercise)].filter(Boolean),
            element('h2', '', exercise.name)
        );
        panel.append(title);
        const percentage = progress.percent === null ? '—' : `${Math.round(progress.percent)}%`;
        const sigil = element('div', 'goal-sigil');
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
        const ring = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        ring.setAttribute('viewBox', '0 0 100 100');
        ring.setAttribute('aria-hidden', 'true');
        ['track', 'fill'].forEach(name => {
            const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
            circle.setAttribute('cx', '50');
            circle.setAttribute('cy', '50');
            circle.setAttribute('r', '46');
            circle.classList.add(`goal-ring-${name}`);
            if (name === 'fill') {
                circle.setAttribute('pathLength', '100');
                circle.setAttribute('stroke-dasharray', '100');
                circle.setAttribute('stroke-dashoffset', String(100 - Math.min(progress.percent ?? 0, 100)));
            }
            ring.append(circle);
        });
        const diamond = element('span', 'goal-diamond');
        diamond.setAttribute('aria-hidden', 'true');
        sigil.append(ring, diamond, element('strong', '', percentage));
        panel.append(sigil);
        panel.append(element('p', 'goal-total', `${total.toLocaleString()} / ${progress.status === 'baseline' ? '—' : goal.goalVolume.toLocaleString()} ${unit}`));
        panel.append(element('p', 'goal-remaining',
            progress.status === 'baseline'
                ? 'Establishing baseline'
                : progress.status === 'met'
                    ? 'Previous volume matched'
                    : `${progress.remaining.toLocaleString()} ${unit} left`
        ));
        panel.append(renderExerciseProgression(exercise));

        const tabBar = element('div', 'training-tabs');
        ['log', 'history'].forEach(name => {
            const tab = button(name === 'log' ? 'Log' : 'History', 'training-tab', () => run(() => {
                tabs[exerciseId] = name;
            }));
            tab.setAttribute('aria-pressed', String((tabs[exerciseId] || 'log') === name));
            tabBar.append(tab);
        });
        panel.append(tabBar);
        if (tabs[exerciseId] === 'history') {
            const history = element('div', 'training-history');
            history.append(element('p', '', goal.baselineDate ? `Previous goal: ${goal.baselineDate}` : 'No previous goal'));
            if (!sets.length) history.append(element('p', '', 'No sets logged in this session.'));
            sets.forEach((set, setIndex) => {
                history.append(element('p', '', `Set ${setIndex + 1}: ${set.reps} × ${set.weight === null ? 'BW' : `${set.weight} kg`}`));
            });
            panel.append(history);
            renderPreviousTraining(panel, exercise);
            return panel;
        }

        function renderPreviousTraining(panel, exercise) {
            const previous = previousWorkouts().filter(set => set.exerciseId === exercise.id);
            const days = new Map();
            previous.forEach(set => {
                if (!days.has(set.date)) days.set(set.date, []);
                days.get(set.date).push(set);
            });
            const details = element('div', 'previous-training');
            details.append(element('h3', '', 'Previous training'));
            const recent = [...days.entries()].sort(([a], [b]) => b.localeCompare(a)).slice(0, 10);
            if (!recent.length) details.append(element('p', 'muted', 'No previous training saved.'));
            recent.forEach(([date, savedSets]) => {
                const day = element('details');
                const { total, metric } = calculateVolume(exercise, savedSets);
                day.append(element('summary', '', `${date} · ${total.toLocaleString()} ${metric === 'reps' ? 'reps' : 'kg·reps'}`));
                savedSets.sort((a, b) => (a.sequence || 0) - (b.sequence || 0)).forEach(set => {
                    day.append(element('p', '', `${set.reps} × ${set.weight === null ? 'BW' : `${set.weight} kg`}`));
                });
                details.append(day);
            });
            panel.append(details);
        }

        const fields = element('div', 'training-fields');
        const draft = controller.drafts[exerciseId] || {};
        const lastSet = exercise.lastSets?.[exercise.lastSets.length - 1];
        const reps = createInput(exercise, 'reps', draft.reps ?? lastSet?.reps, 'Reps');
        fields.append(reps.label);
        let weight = null;
        if (exercise.requiresWeight) {
            weight = createInput(exercise, 'weight', draft.weight ?? lastSet?.weight, 'Weight kg');
            fields.append(weight.label);
        }
        panel.append(fields);
        const log = action('', async () => {
            if (!reps.input.value || (weight && !weight.input.value)) throw new Error('Enter reps and weight before logging.');
            await controller.logSet(group.id, exerciseId, Number(reps.input.value), weight ? Number(weight.input.value) : null);
        }, `Log ${exercise.name} set`, 'training-log');
        log.append(glyph('log'));
        panel.append(log);
        panel.append(element('p', 'training-set-count', `${sets.length} saved set${sets.length === 1 ? '' : 's'}`));
        return panel;
    }

    function renderWeekSummary() {
        const summary = element('section', 'week-overview');
        const heading = element('h2');
        const content = element('div');
        content.id = 'week-balance-content';
        const label = 'This week · muscle balance';
        const toggle = button(label, 'week-toggle', () => {
            weekCollapsed = !weekCollapsed;
            try {
                localStorage.setItem(weekPreferenceKey, String(weekCollapsed));
            } catch (failure) {
                notify(`Could not save weekly balance preference: ${failure.message}`, true);
            }
            update();
        }, label);
        toggle.setAttribute('aria-controls', content.id);
        function update() {
            toggle.setAttribute('aria-expanded', String(!weekCollapsed));
            charts.destroyWithin(content);
            content.replaceChildren();
            content.hidden = weekCollapsed;
            if (!weekCollapsed) renderWeekContent(content);
        }
        heading.append(toggle);
        summary.append(heading, content);
        root.append(summary);
        update();
    }

    function renderWeekContent(summary) {
        const status = getWeekStatus();
        if (status !== 'ready') {
            summary.append(element('p', status === 'error' ? 'analytics-error' : 'analytics-empty',
                status === 'error' ? `Could not load this week: ${getWeekError()}` : 'Loading this week…'));
            if (status === 'error') summary.append(button('Retry', 'training-button', onRetryWeek));
            return;
        }
        const { muscles, unknownSets } = summarizeWorkouts(getExercises(), getWeekWorkouts());
        if (unknownSets) summary.append(element('p', 'analytics-note', `${unknownSets} sets reference unavailable exercises and are excluded.`));
        if (!muscles.length) {
            summary.append(element('p', 'analytics-empty', 'No muscle data saved this week.'));
            return;
        }
        const host = element('div', 'analytics-chart');
        summary.append(host);
        if (isVisible()) void charts.draw(host, 'radar', muscles.map(muscle => muscle.name), [
            { label: 'Sessions', values: muscles.map(muscle => muscle.sessions) },
            { label: 'Exercises', values: muscles.map(muscle => muscle.exercises) }
        ], { radar: true });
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
        status.append(artAction('swap', 'Replace session layout', () => {
            groups = structuredClone(session.layout);
            editingSession = true;
        }));
        const title = element('h1', '', group.type === 'superset' ? 'Superset' : 'Exercise');
        title.id = 'training-title';
        top.append(status, title);
        root.append(top);
        const flow = element('div', 'session-flow');
        flow.setAttribute('role', 'group');
        flow.setAttribute('aria-label', 'Session order');
        session.layout.forEach((item, index) => {
            const names = item.exerciseIds.map(id => exerciseById(id).name);
            const step = action('', () => { groupIndex = index; }, `Group ${index + 1}: ${names.join(' and ')}`, 'session-step');
            if (index === groupIndex) step.setAttribute('aria-current', 'step');
            step.append(element('strong', '', names.join(' + ')), element('small', '', item.type === 'superset' ? 'SUPERSET' : 'EXERCISE'));
            flow.append(step);
        });
        root.append(flow);
        const panels = element('div', group.type === 'superset' ? 'training-panels is-superset' : 'training-panels');
        group.exerciseIds.forEach((exerciseId, index) => panels.append(renderPanel(exerciseId, group, index)));
        root.append(panels);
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
        const { session, workouts } = controller.snapshot;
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
        root.append(artAction('swap', 'Replace session layout', () => {
            groups = structuredClone(session.layout);
            editingSession = true;
        }));
        root.append(artAction('save', 'Save as plan', () => onSavePlan(structuredClone(session.layout))));
        root.append(action('Finish session', () => controller.finish(), null, 'button button-primary'));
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
        const { session, workouts } = controller.snapshot;
        if (controller.busy || controller.pending || shownCompletions.has(session.id)) return;

        const summary = summarizeSession(getExercises(), workouts);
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

        const stats = element('div', 'completion-stats');
        const number = (value, maximumSignificantDigits = 15) => value === null
            ? 'Unavailable'
            : value.toLocaleString(undefined, { maximumSignificantDigits });
        [
            ['Weighted volume · kg×reps', number(summary.weightedVolume), 'wide'],
            ['Unweighted reps', number(summary.unweightedReps), 'wide'],
            ['Sets', number(summary.setCount), ''],
            ['Exercises', number(summary.exerciseCount), ''],
            ['XP earned', session.completionXpAwarded == null ? 'Unavailable' : `+${number(session.completionXpAwarded)}`, 'xp']
        ].forEach(([label, value, variant]) => {
            const card = element('div', `completion-stat ${variant}`);
            card.append(element('strong', '', value), element('span', '', label));
            stats.append(card);
        });
        body.append(stats);
        if (session.completionRewards) {
            const receipt = session.completionRewards;
            const breakdown = element('details', 'achievement-xp-lines');
            breakdown.append(element('summary', '', 'XP breakdown'));
            receipt.xpLines.forEach(line => {
                const row = element('p', '');
                row.append(element('span', '', line.label), element('strong', '', `+${number(line.amount)} XP`));
                breakdown.append(row);
            });
            if (!receipt.xpLines.length) {
                breakdown.append(element('p', 'muted', 'Daily rewards already earned. Your sets are saved.'));
            }
            body.append(breakdown);
            if (receipt.essence) body.append(element('p', 'achievement-reward', `+${number(receipt.essence)} Essence crystals`));
            appendAchievementRewards(body, receipt.achievements);
        }
        if (summary.unavailableSets) {
            body.append(element('p', 'completion-note', 'Some saved sets reference unavailable exercise information.'));
        }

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
        body.append(details, action('Continue', () => {
            planAnotherSession();
            close();
        }, null, 'completion-continue'));
        shownCompletions.add(session.id);
    }

    function render() {
        charts.dispose();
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
                renderWeekSummary();
                renderPlanner();
            }
        } catch (failure) {
            const message = element('p', 'training-error', failure.message);
            message.setAttribute('role', 'alert');
            root.append(message);
        }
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
        render, loadLayout,
        dispose: () => {
            charts.dispose();
            if (completionDialog?.open) completionDialog.close();
        }
    };
}
