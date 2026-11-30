// Compact volume-first planner, logging panels and final session review.

import { calculateVolume, getGoalProgress } from './volume.js';
import { layoutFromTemplate, linkGroups, unlinkGroup, assertLayoutLoadAllowed } from './planner.js';
import { formatDate, parseDate } from '../../js/utils.js';
import { createExercisePicker } from './exercise-picker.js';
import { element, button } from './ui.js';

function glyph(direction) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 28 28');
    svg.setAttribute('aria-hidden', 'true');
    svg.classList.add('system-glyph');
    const paths = {
        back: ['M18 4 8 14l10 10M23 8l-6 6 6 6M3 8v12'],
        next: ['M10 4 20 14 10 24M5 8l6 6-6 6M25 8v12'],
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
 * @returns {{render: Function, loadLayout: Function}}
 */
export function createTrainingView({
    root,
    controller,
    getExercises,
    getTemplates,
    notify,
    isReadyToStart = () => true,
    onReviewHistory = () => {},
    getHistory = async () => [],
    getWeekWorkouts = () => [],
    onSavePlan = () => {}
}) {
    let groups = [];
    let groupIndex = 0;
    let editingSession = false;
    let layoutEditSubmitted = false;
    const tabs = {};
    let error = '';
    let restored = false;
    let selectedDate = formatDate(new Date());
    let history = [];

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

    function renderPlanner(isEditing = false) {
        const exerciseCatalog = new Map(getExercises().map(exercise => [exercise.id, exercise]));
        heading(
            isEditing ? 'SESSION ADJUSTMENT' : 'SESSION PLANNER',
            isEditing ? 'Edit session layout' : 'Prepare your session'
        );
        if (!isEditing) {
            const dateLabel = element('label', 'search-label', 'Training date');
            const date = element('input', 'training-select');
            date.type = 'date';
            date.value = selectedDate;
            date.setAttribute('aria-label', 'Training date');
            date.addEventListener('change', () => { selectedDate = date.value; });
            dateLabel.append(date);
            root.append(dateLabel);
        }
        const templates = getTemplates();
        if (!isEditing && templates.length) {
            const form = element('div', 'planner-picker');
            const label = element('label', '', 'Saved plan');
            const select = element('select', 'training-select');
            const empty = element('option', '', 'Choose a saved plan');
            empty.value = '';
            select.append(empty);
            templates.forEach(template => {
                const option = element('option', '', template.name);
                option.value = template.id;
                select.append(option);
            });
            select.addEventListener('change', () => {
                if (!select.value) return;
                run(() => {
                    const template = templates.find(item => item.id === select.value);
                    const layout = layoutFromTemplate(template, getExercises().map(item => item.id));
                    assertLayoutLoadAllowed(controller);
                    if (groups.length && !window.confirm('Replace the exercises in your unstarted plan?')) return;
                    groups = layout;
                });
            });
            label.append(select);
            form.append(label);
            root.append(form);
        }

        root.append(action('Add exercise', () => {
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
        groups.forEach((group, index) => {
            const row = element('div', 'planner-row');
            const description = element('div', 'planner-row-title');
            const names = group.exerciseIds.map(id => exerciseCatalog.get(id)?.name || 'Unavailable exercise');
            description.append(
                element('small', '', group.type === 'superset' ? 'SUPERSET' : 'EXERCISE'),
                element('strong', '', names.join(' + '))
            );
            if (group.exerciseIds.some(id => !exerciseCatalog.has(id))) {
                description.append(element('small', 'training-error', 'Replace or remove the unavailable exercise before starting.'));
            }
            const controls = element('div', 'planner-controls');
            group.exerciseIds.forEach((exerciseId, exerciseIndex) => {
                controls.append(action('Swap', () => createExercisePicker({
                    title: `Replace ${names[exerciseIndex]}`,
                    exercises: getExercises(),
                    excludeIds: groups.flatMap(item => item.exerciseIds),
                    onSelect: async exercise => {
                            const nextGroups = structuredClone(groups);
                            nextGroups[index].exerciseIds[exerciseIndex] = exercise.id;
                            if (!isEditing) await controller.savePlannerDraft(nextGroups);
                            groups = nextGroups;
                        render();
                    }
                }), `Replace ${names[exerciseIndex]}`));
            });
            const up = action('↑', () => {
                [groups[index - 1], groups[index]] = [groups[index], groups[index - 1]];
            }, 'Move group up', 'training-icon');
            up.disabled ||= index === 0;
            const down = action('↓', () => {
                [groups[index], groups[index + 1]] = [groups[index + 1], groups[index]];
            }, 'Move group down', 'training-icon');
            down.disabled ||= index === groups.length - 1;
            controls.append(up, down);
            if (group.type === 'superset') {
                controls.append(action('Unlink', () => {
                    groups = unlinkGroup(groups, index, crypto.randomUUID());
                }));
            } else if (groups[index + 1]?.type === 'single') {
                controls.append(action('Link', () => {
                    groups = linkGroups(groups, index);
                }, 'Link with next exercise'));
            }
            controls.append(action('×', () => groups.splice(index, 1), 'Remove group', 'training-icon'));
            row.append(description, controls);
            list.append(row);
        });
        if (!groups.length) list.append(element('p', 'empty-note', 'Add exercises or choose a saved plan.'));
        root.append(list);
        if (groups.length) root.append(action('Save as plan', () => onSavePlan(structuredClone(groups))));

        if (!isEditing && !isReadyToStart()) {
            const review = element('div', 'training-message', 'Review and finalize past workout history before starting a new session.');
            review.setAttribute('role', 'status');
            review.append(button('Review history', 'training-button', onReviewHistory));
            root.append(review);
        }
        if (isEditing) {
            root.append(action('Save session layout', async () => {
                layoutEditSubmitted = true;
                await controller.editLayout(groups);
                editingSession = false;
                layoutEditSubmitted = false;
            }, null, 'button button-primary'));
            root.append(action('Cancel', () => {
                editingSession = false;
                layoutEditSubmitted = false;
                groups = [];
            }, null, 'training-secondary'));
            return;
        }

        const start = action('Start session', async () => {
            if (!parseDate(selectedDate)) throw new Error('Choose a valid training date.');
            groups.flatMap(group => group.exerciseIds).forEach(exerciseById);
            await controller.start(selectedDate, groups);
            groups = [];
            groupIndex = 0;
        }, null, 'button button-primary');
        start.disabled ||= groups.length === 0 || !isReadyToStart();
        root.append(start);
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

        const tabBar = element('div', 'training-tabs');
        ['log', 'history'].forEach(name => {
            const tab = button(name === 'log' ? 'Log' : 'History', 'training-tab', () => run(async () => {
                if (name === 'history') history = await getHistory();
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
            const previous = history.filter(set => set.exerciseId === exercise.id &&
                set.sessionId !== controller.snapshot.session.id && set.date <= controller.snapshot.session.date);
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
            const trend = element('div', 'volume-trend');
            trend.setAttribute('aria-label', `${exercise.name} daily volume trend`);
            const series = recent.slice().reverse().map(([date, sets]) => ({
                date, total: calculateVolume(exercise, sets).total
            }));
            const max = Math.max(1, ...series.map(point => point.total));
            series.forEach(point => {
                const bar = element('span', 'volume-trend-bar');
                bar.style.height = `${Math.max(4, point.total / max * 100)}%`;
                bar.title = `${point.date}: ${point.total.toLocaleString()} ${exercise.requiresWeight ? 'kg·reps' : 'reps'}`;
                bar.setAttribute('aria-label', bar.title);
                bar.tabIndex = 0;
                trend.append(bar);
            });
            details.append(trend);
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
        const exerciseById = new Map(getExercises().map(exercise => [exercise.id, exercise]));
        const muscles = new Map();
        getWeekWorkouts().forEach(set => {
            const muscle = exerciseById.get(set.exerciseId)?.muscle;
            if (!muscle) return;
            if (!muscles.has(muscle)) muscles.set(muscle, new Set());
            muscles.get(muscle).add(`${set.date}:${set.exerciseId}`);
        });
        const summary = element('details', 'week-overview');
        summary.append(element('summary', '', 'This week · muscle balance'));
        if (!muscles.size) summary.append(element('p', 'muted', 'No training saved this week.'));
        muscles.forEach((days, muscle) => {
            summary.append(element('p', '', `${muscle} · ${days.size} exercise-days`));
        });
        root.append(summary);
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
        status.append(action('Edit', () => {
            groups = structuredClone(session.layout);
            editingSession = true;
        }, 'Edit session layout', 'training-icon'));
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
        const previous = action('', () => { groupIndex--; }, 'Previous exercise', 'session-arrow');
        previous.append(glyph('back'));
        previous.disabled ||= groupIndex === 0;
        navigation.append(previous);
        navigation.append(element('span', 'session-position', `${groupIndex + 1} / ${session.layout.length}`));
        const isLast = groupIndex === session.layout.length - 1;
        const next = isLast
            ? action('', () => controller.review(), 'Review session', 'session-next')
            : action('', () => { groupIndex++; }, 'Next exercise', 'session-arrow');
        next.append(glyph(isLast ? 'review' : 'next'));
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
        root.append(action('Edit session layout', () => {
            groups = structuredClone(session.layout);
            editingSession = true;
        }, null, 'training-secondary'));
        root.append(action('Save as plan', () => onSavePlan(structuredClone(session.layout))));
        root.append(action('Finish session', () => controller.finish(), null, 'button button-primary'));
        root.append(action('Return to training', () => controller.returnToTraining(), null, 'training-secondary'));
    }

    function renderCompleted() {
        heading('SESSION COMPLETE', 'Work saved.');
        root.append(element('p', 'intro-copy', `${controller.snapshot.workouts.length} sets saved. Your goals did not need to be met to finish.`));
        root.append(action('Plan another session', () => {
            controller.snapshot = null;
            groups = [];
            groupIndex = 0;
        }, null, 'button button-primary'));
    }

    function render() {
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
            else if (status === 'completed') renderCompleted();
            else renderPlanner();
            renderWeekSummary();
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

    return { render, loadLayout };
}
