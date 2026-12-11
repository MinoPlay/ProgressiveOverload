// Insights tab: totals, consistency, muscle balance, records and movers from shared workout history.

import { button, element } from './ui.js';
import {
    getInsightRange,
    summarizeTotals,
    getConsistency,
    getMuscleBalance,
    getRecentRecords,
    getTopMovers
} from './insights-model.js';

function section(root, title) {
    const panel = element('section', 'system-panel insight-panel');
    panel.append(element('p', 'eyebrow', title));
    root.append(panel);
    return panel;
}

function stat(value, label, delta) {
    const node = element('div', 'progression-stat');
    node.append(element('strong', '', value), element('small', '', label));
    if (delta !== undefined) node.append(element('span', 'insight-delta', delta));
    return node;
}

function list(panel, rows, empty) {
    if (!rows.length) {
        panel.append(element('p', 'muted', empty));
        return;
    }
    const items = element('ul', 'insight-list');
    rows.forEach(([name, value, className = '']) => {
        const item = element('li', '');
        item.append(element('span', 'insight-name', name), element('span', `insight-value ${className}`.trim(), value));
        items.append(item);
    });
    panel.append(items);
}

/**
 * Create the Insights view.
 * @param {{root: HTMLElement, getExercises: Function, getWorkouts: Function, getStatus: Function, getError: Function, onRetry: Function}} options
 * @returns {{render: Function}}
 */
export function createInsightsView({ root, getExercises, getWorkouts, getStatus, getError, onRetry }) {
    function render() {
        root.replaceChildren(element('p', 'eyebrow', 'TRAINING INSIGHTS · THIS MONTH'));
        if (getStatus() !== 'ready') {
            const error = getStatus() === 'error';
            const message = element('p', error ? 'training-error' : 'muted',
                error ? `Could not load history: ${getError()}` : 'Loading training history…');
            if (error) message.setAttribute('role', 'alert');
            root.append(message);
            if (error) root.append(button('Retry', 'training-button', onRetry));
            return;
        }
        const exercises = getExercises();
        const workouts = getWorkouts();
        const now = new Date();
        const range = getInsightRange(now);

        const { total, change } = summarizeTotals(exercises, workouts, range);
        const stats = element('div', 'progression-stats');
        [
            ['days', 'TRAINING DAYS'],
            ['sets', 'SETS'],
            ['volume', 'VOLUME (KG-REPS)'],
            ['reps', 'REPS'],
            ['exercises', 'EXERCISES']
        ].forEach(([key, label]) => stats.append(stat(total[key].toLocaleString(), label,
            `+${change[key].toLocaleString()} this month`)));
        section(root, 'TOTALS').append(stats);

        const consistency = getConsistency(workouts, now);
        const habits = element('div', 'progression-stats');
        habits.append(
            stat(String(consistency.weekStreak), 'WEEK STREAK'),
            stat(String(consistency.daysPerWeek), 'DAYS / WEEK (4 WK)'),
            stat(consistency.daysSinceLast === null ? '—' : String(consistency.daysSinceLast), 'DAYS SINCE LAST'));
        section(root, 'CONSISTENCY').append(habits);

        const balance = getMuscleBalance(exercises, workouts, range);
        const muscles = section(root, 'MUSCLE BALANCE');
        muscles.classList.add('insight-muscles');
        list(muscles, balance.muscles.map(muscle =>
            [muscle.name, `${muscle.sets} set${muscle.sets === 1 ? '' : 's'} · ${muscle.days} day${muscle.days === 1 ? '' : 's'}`]),
        'No training logged this month.');
        if (balance.neglected.length) muscles.append(element('p', 'insight-warning', `Not trained this month: ${balance.neglected.join(', ')}`));

        list(section(root, 'PERSONAL RECORDS'), getRecentRecords(exercises, workouts, range).map(record =>
            [record.name, `${record.value} ${record.unit} (was ${record.previous}) · ${record.date.slice(5)}`, 'is-up']),
        'No new records this month yet.');

        const movers = getTopMovers(exercises, workouts, range);
        list(section(root, 'TOP MOVERS'), [
            ...movers.improving.map(item => [item.name, `+${item.change}%`, 'is-up']),
            ...movers.stalling.map(item => [item.name, `${item.change}%`, 'is-down'])
        ], 'Train an exercise again this month to compare it with your previous sessions.');
    }

    return { render };
}
