// Compact volume-first planner, logging panels and final session review.

import { calculateVolume, getGoalProgress } from './volume.js';
import { layoutFromTemplate, linkGroups, unlinkGroup } from './planner.js';

function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
}

function button(text, className, action, label) {
    const node = element('button', className, text);
    node.type = 'button';
    if (label) {
        node.setAttribute('aria-label', label);
        node.title = label;
    }
    node.addEventListener('click', action);
    return node;
}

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
 * @returns {{render: Function}}
 */
export function createTrainingView({
    root,
    controller,
    getExercises,
    getTemplates,
    notify,
    isReadyToStart = () => true,
    onReviewHistory = () => {}
}) {
    let groups = [];
    let groupIndex = 0;
    let editingSession = false;
    let layoutEditSubmitted = false;
    const tabs = {};
    let error = '';

    function exerciseById(id) {
        const exercise = getExercises().find(item => item.id === id);
        if (!exercise) throw new Error('An exercise in this session is no longer available.');
        return exercise;
    }

    async function run(action) {
        error = '';
        try {
            await action();
        } catch (failure) {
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
        heading(
            isEditing ? 'SESSION ADJUSTMENT' : 'SESSION PLANNER',
            isEditing ? 'Edit session layout' : 'Prepare your session'
        );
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
                    groups = layoutFromTemplate(template, getExercises().map(item => item.id));
                });
            });
            label.append(select);
            form.append(label);
            root.append(form);
        }

        const add = element('div', 'planner-picker');
        const label = element('label', '', 'Add exercise');
        const select = element('select', 'training-select');
        const placeholder = element('option', '', 'Choose an exercise');
        placeholder.value = '';
        select.append(placeholder);
        getExercises().forEach(exercise => {
            const option = element('option', '', exercise.name);
            option.value = exercise.id;
            select.append(option);
        });
        label.append(select);
        add.append(label, action('Add', () => {
            if (!select.value) throw new Error('Choose an exercise first.');
            groups.push({ id: crypto.randomUUID(), type: 'single', exerciseIds: [select.value] });
        }, 'Add selected exercise'));
        root.append(add);

        const list = element('div', 'planner-list');
        groups.forEach((group, index) => {
            const row = element('div', 'planner-row');
            const description = element('div', 'planner-row-title');
            description.append(
                element('small', '', group.type === 'superset' ? 'SUPERSET' : 'EXERCISE'),
                element('strong', '', group.exerciseIds.map(id => exerciseById(id).name).join(' + '))
            );
            const controls = element('div', 'planner-controls');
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
            const now = new Date();
            const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
            await controller.start(date, groups);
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
            const tab = button(name === 'log' ? 'Log' : 'History', 'training-tab', () => {
                tabs[exerciseId] = name;
                render();
            });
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
            return panel;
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
        } catch (failure) {
            const message = element('p', 'training-error', failure.message);
            message.setAttribute('role', 'alert');
            root.append(message);
        }
    }

    return { render };
}
