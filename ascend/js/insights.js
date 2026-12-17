// Insights tab: totals, consistency, muscle balance, records and movers from shared workout history.

import { button, element, openDialog } from './ui.js';
import { durationEstimateNote, formatWorkoutDuration } from '../../js/workout-duration.js';
import {
    getInsightRange,
    getDurationTrend,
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

function stat(value, label, { delta, help } = {}) {
    const node = element('div', 'progression-stat');
    const caption = element('small', '', label.toUpperCase());
    node.append(element('strong', '', value));
    if (help) {
        const labelRow = element('div', 'insight-stat-label');
        const info = button('ⓘ', 'insight-info', () => {
            const { body } = openDialog(label);
            body.append(element('p', '', help));
        }, `How ${label.toLowerCase()} is calculated`);
        labelRow.append(caption, info);
        node.append(labelRow);
    } else {
        node.append(caption);
    }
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

function formatTime(seconds) {
    const rounded = Math.round(seconds);
    return rounded > 0 && rounded < 60 ? `${rounded} sec` : formatWorkoutDuration(rounded);
}

function formatTimeInDays(seconds) {
    const days = seconds / 86400;
    return `${days.toLocaleString(undefined, { maximumFractionDigits: days < 0.01 ? 5 : 2 })} d`;
}

function formatMonthlyChange(seconds, format = formatTime) {
    if (seconds === null) return 'No comparable prior average';
    const magnitude = Math.round(Math.abs(seconds));
    return `${seconds < 0 && magnitude > 0 ? '-' : '+'}${format(magnitude)} this month`;
}

function renderWorkoutTime(root, workouts, range) {
    const panel = section(root, 'WORKOUT TIME · ALL TIME');
    const duration = getDurationTrend(workouts, range);
    if (!duration) {
        panel.append(element('p', 'muted', 'Log a workout to see your training time.'));
        return;
    }

    const { change } = duration;
    const averageComparison = 'The monthly change compares this average with its value at the end of last month.';
    const sessionHelp = duration.sessionCount
        ? `Time in identified sessions divided by the number of sessions.${duration.ungroupedDays ? ' Older logs without session IDs are excluded.' : ''}`
        : 'Estimated workout time divided by the number of logged days, because these logs do not identify separate sessions.';
    const stats = element('div', 'progression-stats');
    stats.append(
        stat(formatTime(duration.total), 'Total time', {
            delta: formatMonthlyChange(change.total),
            help: `Adds time recorded from entering Execute to the last completed set and the midpoint of the estimated range for untimed workouts. ${durationEstimateNote}`
        }),
        stat(formatTimeInDays(duration.total), 'Total in days', {
            delta: formatMonthlyChange(change.total, formatTimeInDays),
            help: 'Total workout time divided by 24 hours. This is equivalent time, not the number of days you trained.'
        }),
        stat(formatTime(duration.sessionAverage), duration.sessionCount ? 'Avg. per session' : 'Avg. per logged day', {
            delta: formatMonthlyChange(change.sessionAverage),
            help: `${sessionHelp} ${averageComparison}`
        }),
        stat(formatTime(duration.monthlyAverage), 'Avg. per month', {
            delta: formatMonthlyChange(change.monthlyAverage),
            help: `Total workout time divided by every calendar month from your first log through this month, including months with no workouts. ${averageComparison}`
        }));
    panel.append(stats);
    if (duration.estimatedTotal) {
        const estimate = formatTime(duration.estimatedTotal);
        const coverage = duration.timedCount ? `Timed: ${formatTime(duration.timedTotal)} · Estimated: ${estimate}` : `Estimated from logged sets: ${estimate}`;
        panel.append(element('small', 'muted', coverage));
    }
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
        ].forEach(([key, label]) => stats.append(stat(total[key].toLocaleString(), label, {
            delta: `+${change[key].toLocaleString()} this month`
        })));
        section(root, 'TOTALS').append(stats);

        renderWorkoutTime(root, workouts, range);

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
