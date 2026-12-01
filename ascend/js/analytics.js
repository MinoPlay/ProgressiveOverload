// Read-only Statistics and Rankings views over the parent's cached history.

import { element, button, iconButton, openDialog } from './ui.js';
import { createExerciseThumb } from './exercise-thumb.js';
import { MUSCLE_OPTIONS } from '../../js/exercise-options.js';
import { getWeekNumber } from '../../js/utils.js';
import {
    getRankingStart, rankExercises, rankSupersets, getVolumeSeries,
    comparePeriod, getTrainingWeeks, groupProgressExercises, getExerciseProgress
} from './analytics-model.js';

const CHART_URL = 'https://cdn.jsdelivr.net/npm/chart.js@4.4.1/dist/chart.umd.min.js';
const PERIODS = [['1m', '1M'], ['3m', '3M'], ['6m', '6M'], ['1y', '1Y'], ['all', 'All']];
let chartLoading;

function loadChart() {
    if (window.Chart) return Promise.resolve(window.Chart);
    if (!chartLoading) {
        chartLoading = new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = CHART_URL;
            script.async = true;
            script.onload = () => {
                if (window.Chart) resolve(window.Chart);
                else {
                    script.remove();
                    reject(new Error('Chart.js did not initialize.'));
                }
            };
            script.onerror = () => {
                script.remove();
                reject(new Error('Chart.js could not load. Check your connection and retry.'));
            };
            document.head.append(script);
        }).catch(error => {
            chartLoading = null;
            throw error;
        });
    }
    return chartLoading;
}

function formatNumber(value) {
    return new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(value);
}

function chips(parent, values, selected, onChange, disabled = false) {
    const row = element('div', 'analytics-chips');
    row.setAttribute('aria-disabled', String(disabled));
    values.forEach(([value, label]) => {
        const control = button(label, `analytics-chip${selected === value ? ' active' : ''}`, () => onChange(value));
        control.setAttribute('aria-pressed', String(selected === value));
        control.disabled = disabled;
        row.append(control);
    });
    parent.append(row);
    return row;
}

function panel(parent, title) {
    const section = element('section', 'analytics-panel');
    section.append(element('h3', '', title));
    parent.append(section);
    return section;
}

function capitalize(value) {
    return value.charAt(0).toUpperCase() + value.slice(1).replace('-', ' ');
}

function trend(current, previous) {
    const delta = current - previous;
    const node = element('span', `analytics-trend ${delta > 0 ? 'up' : delta < 0 ? 'down' : 'flat'}`,
        `${delta > 0 ? '▲' : delta < 0 ? '▼' : '▶'} ${delta > 0 ? '+' : ''}${delta}`);
    node.title = `vs previous period (${previous})`;
    return node;
}

function weekLabel(weekStart) {
    return `W${String(getWeekNumber(new Date(`${weekStart}T12:00:00`))).padStart(2, '0')}`;
}

function periodLabel(period, offset, range) {
    if (period === 'monthly') return offset === 0 ? 'Current Month'
        : new Date(`${range.start}T12:00:00`).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    if (offset === 0) return 'Current Week';
    const start = new Date(`${range.start}T12:00:00`);
    const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6);
    const format = date => date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    return `${format(start)} – ${format(end)}, ${end.getFullYear()}`;
}

function trophy() {
    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    icon.setAttribute('viewBox', '0 0 24 24');
    icon.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', 'M7 3h10v7a5 5 0 0 1-10 0V3ZM7 5H3v3a5 5 0 0 0 5 5m9-8h4v3a5 5 0 0 1-5 5m-4 2v6m-5 0h10');
    icon.append(path);
    return icon;
}

/**
 * Create themed charts shared by Train and Statistics, cancelling stale renders.
 * @param {{root: HTMLElement}} options
 * @returns {{draw: Function, destroyWithin: Function, dispose: Function}}
 */
export function createChartRenderer({ root }) {
    const charts = new Map();
    let generation = 0;

    function destroyWithin(container) {
        charts.forEach((chart, canvas) => {
            if (container.contains(canvas)) {
                chart.destroy();
                charts.delete(canvas);
            }
        });
    }

    function dispose() {
        generation++;
        charts.forEach(chart => chart.destroy());
        charts.clear();
    }

    function colors() {
        const css = getComputedStyle(root);
        return {
            ink: css.getPropertyValue('--ink').trim(),
            muted: css.getPropertyValue('--muted').trim(),
            line: css.getPropertyValue('--line').trim(),
            series: ['--cyan', '--lilac', '--gold', '--danger'].map(name => css.getPropertyValue(name).trim())
        };
    }

    async function draw(host, type, labels, datasets, { radar = false, max } = {}) {
        if (!labels.length || !datasets.length) {
            host.append(element('p', 'analytics-empty', 'No training data for this selection.'));
            return;
        }
        const canvas = element('canvas');
        canvas.setAttribute('role', 'img');
        canvas.setAttribute('aria-label', `${datasets.map(dataset => dataset.label).join(', ')} chart`);
        const status = element('p', 'analytics-empty', 'Loading chart…');
        host.append(canvas, status);
        const token = generation;
        try {
            const Chart = await loadChart();
            if (generation !== token || !canvas.isConnected) return;
            status.remove();
            const palette = colors();
            const mixed = datasets.length > 1 && !radar;
            const chartDatasets = datasets.map((dataset, index) => ({
                label: dataset.label,
                data: dataset.values,
                borderColor: palette.series[index % palette.series.length],
                backgroundColor: type === 'bar' ? palette.series[index % palette.series.length] : 'transparent',
                borderWidth: 2,
                pointRadius: type === 'line' ? 3 : 0,
                pointHitRadius: 12,
                tension: 0.2,
                ...(mixed ? { yAxisID: index === 0 ? 'y' : 'y1' } : {})
            }));
            const axis = {
                beginAtZero: true,
                ticks: { color: palette.muted },
                grid: { color: palette.line }
            };
            const chart = new Chart(canvas, {
                type,
                data: { labels, datasets: chartDatasets },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    color: palette.ink,
                    plugins: {
                        legend: { display: datasets.length > 1, labels: { color: palette.ink, boxWidth: 10 } },
                        tooltip: {
                            callbacks: {
                                label: context => `${context.dataset.label}: ${formatNumber(context.parsed.y ?? context.parsed.r)}`
                            }
                        }
                    },
                    scales: radar ? {
                        r: {
                            ...axis,
                            angleLines: { color: palette.line },
                            pointLabels: { color: palette.ink },
                            ticks: { color: palette.muted, backdropColor: 'transparent', precision: 0 }
                        }
                    } : {
                        x: { ticks: { color: palette.muted, maxTicksLimit: 7 }, grid: { display: false } },
                        y: { ...axis, max, title: { display: true, text: datasets[0].label, color: palette.muted } },
                        ...(mixed ? {
                            y1: {
                                ...axis, position: 'right', grid: { display: false },
                                title: { display: true, text: datasets[1].label, color: palette.muted }
                            }
                        } : {})
                    }
                }
            });
            charts.set(canvas, chart);
        } catch (error) {
            if (generation !== token || !canvas.isConnected) return;
            window.Chart?.getChart?.(canvas)?.destroy();
            canvas.remove();
            status.className = 'analytics-error';
            status.setAttribute('role', 'alert');
            status.textContent = error.message || 'Chart could not render.';
            host.append(status, button('Retry chart', 'analytics-chip', () => {
                destroyWithin(host);
                host.replaceChildren();
                void draw(host, type, labels, datasets, { radar, max });
            }));
        }
    }

    return { draw, destroyWithin, dispose };
}

/**
 * Create lazy Chart.js analytics without fetching or mutating the shared history.
 * The parent calls render after history/theme changes and dispose when leaving.
 * @param {{root: HTMLElement, getExercises: Function, getWorkouts: Function, notify: Function, preferenceKey: string}} options
 * @returns {{render: Function, dispose: Function}}
 */
export function createAnalyticsView({ root, getExercises, getWorkouts, notify, preferenceKey }) {
    let saved = {};
    try {
        saved = JSON.parse(localStorage.getItem(preferenceKey) || '{}') || {};
    } catch {
        saved = {};
    }
    const valid = (value, options, fallback) => options.includes(value) ? value : fallback;
    const state = {
        period: valid(saved.period, ['weekly', 'monthly', 'overall'], 'weekly'),
        offsets: { weekly: 0, monthly: 0 },
        metric: valid(saved.metric, ['relative', 'weight', 'reps'], 'relative'),
        chartType: valid(saved.chartType, ['line', 'bar'], 'line'),
        activityChartType: valid(saved.activityChartType, ['line', 'bar'], 'bar'),
        open: saved.open && typeof saved.open === 'object' ? saved.open : {},
        rankingMode: valid(saved.rankingMode, ['exercises', 'supersets'], 'exercises'),
        rankingPeriod: valid(saved.rankingPeriod, PERIODS.map(([value]) => value), 'all'),
        rankingMuscle: typeof saved.rankingMuscle === 'string' ? saved.rankingMuscle : ''
    };
    const renderer = createChartRenderer({ root });
    const { draw, destroyWithin } = renderer;
    const dialogs = new Set();
    let mode = 'statistics';

    function save() {
        try {
            localStorage.setItem(preferenceKey, JSON.stringify(state));
        } catch {
            notify?.('Analytics preferences could not be saved.');
        }
    }

    function dispose() {
        renderer.dispose();
        dialogs.forEach(sheet => sheet.close());
        dialogs.clear();
    }

    function showVolume(row, exercises, workouts) {
        const sheet = openDialog(row.name);
        dialogs.add(sheet);
        sheet.dialog.classList.add('analytics-dialog');
        sheet.dialog.addEventListener('close', () => {
            destroyWithin(sheet.dialog);
            dialogs.delete(sheet);
        }, { once: true });
        sheet.body.append(element('p', 'analytics-note', row.id
            ? 'Daily volume · all history'
            : 'Daily volume · matching superset occurrences in the selected period'));
        const series = getVolumeSeries(exercises, workouts, row);
        void draw(chartHost(sheet.body), 'bar', series.labels, series.datasets);
    }

    function renderRankings(exercises, workouts) {
        root.append(element('h2', 'analytics-heading', 'Most trained'));
        root.append(element('p', 'analytics-note', 'Ranked by distinct training days, not sets or XP.'));
        chips(root, [['exercises', 'Exercises'], ['supersets', 'Supersets']], state.rankingMode, value => {
            state.rankingMode = value;
            save();
            render(mode);
        });
        const muscles = [...new Set([...MUSCLE_OPTIONS, ...exercises.map(exercise => exercise.muscle).filter(Boolean)])];
        const filters = panel(root, 'Filters');
        chips(filters, muscles.map(muscle => [muscle, muscle]), state.rankingMuscle, value => {
            state.rankingMuscle = state.rankingMuscle === value ? '' : value;
            save();
            render(mode);
        }, state.rankingMode === 'supersets');
        chips(filters, PERIODS, state.rankingPeriod, value => {
            state.rankingPeriod = state.rankingPeriod === value ? 'all' : value;
            save();
            render(mode);
        });
        const list = element('div', 'analytics-rankings');
        root.append(list);
        const rows = (state.rankingMode === 'supersets' ? rankSupersets : rankExercises)(exercises, workouts, {
            start: getRankingStart(state.rankingPeriod),
            muscle: state.rankingMuscle
        });
        if (!rows.length) list.append(element('p', 'analytics-empty', 'No training data for these filters.'));
        rows.forEach(row => {
            const control = button('', 'analytics-ranking', () => showVolume(row, exercises, workouts),
                `${row.name}, ${row.count} training days. Open volume trend`);
            const rank = element('span', `analytics-tier tier-${row.tier}`, row.tier < 3 ? '' : String(row.tier + 1));
            if (row.tier < 3) rank.append(trophy());
            rank.setAttribute('aria-label', `Rank ${row.tier + 1}`);
            const info = element('span', 'analytics-ranking-info');
            info.append(element('strong', '', row.name));
            if (row.muscle) info.append(element('small', '', row.muscle));
            control.append(rank, info, element('span', 'analytics-day-count', `${row.count} ${row.count === 1 ? 'day' : 'days'} ›`));
            list.append(control);
        });
    }

    function chartHost(parent, size = '') {
        const host = element('div', `analytics-chart${size ? ` ${size}` : ''}`);
        parent.append(host);
        return host;
    }

    /**
     * A native disclosure whose open state persists and whose content is built only while open.
     * onToggle runs only for user changes, not the toggle event queued by the initial open state.
     */
    function disclosure(parent, key, fallback, summary, build, { className = 'analytics-disclosure', onToggle } = {}) {
        const details = element('details', className);
        details.dataset.key = key;
        const head = element('summary');
        head.append(...summary);
        const body = element('div', 'analytics-disclosure-body');
        details.append(head, body);
        let built = false;
        const sync = () => {
            if (details.open === built) return false;
            built = details.open;
            destroyWithin(body);
            body.replaceChildren();
            if (built) build(body);
            return true;
        };
        details.open = state.open[key] ?? fallback;
        details.addEventListener('toggle', () => {
            if (!sync()) return;
            state.open[key] = details.open;
            save();
            onToggle?.();
        });
        parent.append(details);
        sync();
    }

    function renderKpis(exercises, workouts) {
        const kpis = element('div', 'analytics-kpis');
        for (const [period, name, unit] of [['monthly', 'Monthly', 'month'], ['weekly', 'Weekly', 'week']]) {
            const result = comparePeriod(exercises, workouts, period, state.offsets[period]);
            const kpi = element('div', 'analytics-kpi');
            const comparison = element('small', '');
            comparison.append(trend(result.days, result.previousDays), ` vs prev ${unit} (${result.previousDays})`);
            kpi.append(element('span', '', name), element('strong', '', String(result.days)), comparison);
            kpi.title = `Unique training days · ${periodLabel(period, state.offsets[period], result.range)}`;
            kpis.append(kpi);
        }
        root.append(kpis);
    }

    function renderMuscleSessions(parent, result, period) {
        disclosure(parent, `sessions:${period}`, false, [
            element('span', '', 'Sessions per muscle'),
            element('small', 'analytics-badge', period === 'weekly' ? 'Week' : 'Month')
        ], body => {
            if (!result.muscles.length) {
                body.append(element('p', 'analytics-empty', 'No sessions logged yet'));
                return;
            }
            const table = element('div', 'analytics-muscle-table');
            const header = element('div', 'analytics-muscle-row analytics-muscle-header');
            header.append(element('span', '', 'Muscle group'), element('span', '', 'Days'), element('span', '', 'Exercises'));
            table.append(header);
            result.muscles.forEach(muscle => {
                const row = element('div', 'analytics-muscle-row');
                const sessions = element('span', '', String(muscle.sessions));
                sessions.append(trend(muscle.sessions, muscle.previousSessions));
                const count = element('span', '', String(muscle.exercises));
                count.append(trend(muscle.exercises, muscle.previousExercises));
                row.append(element('span', '', capitalize(muscle.name)), sessions, count);
                table.append(row);
            });
            body.append(table, element('p', 'analytics-note', `Sessions: ${result.totalSessions} total`));
        }, { className: 'analytics-disclosure analytics-panel' });
    }

    function renderRadar(parent, title, muscles, key, label, empty) {
        const section = panel(parent, title);
        if (!muscles.length) {
            section.append(element('p', 'analytics-empty', empty));
            return;
        }
        const sorted = muscles.slice().sort((a, b) => a.name.localeCompare(b.name));
        void draw(chartHost(section), 'radar', sorted.map(muscle => `${capitalize(muscle.name)} (${muscle[key]})`),
            [{ label, values: sorted.map(muscle => muscle[key]) }], { radar: true });
    }

    function renderPeriod(exercises, workouts, period) {
        const offset = state.offsets[period];
        const result = comparePeriod(exercises, workouts, period, offset);
        const unit = period === 'weekly' ? 'week' : 'month';
        const navigation = element('div', 'analytics-period');
        const previous = iconButton('arrow-left', `Previous ${unit}`, 'analytics-arrow', () => {
            state.offsets[period]--;
            render(mode);
        });
        const next = iconButton('arrow-right', `Next ${unit}`, 'analytics-arrow', () => {
            state.offsets[period]++;
            render(mode);
        });
        next.disabled = !result.range.canNext;
        navigation.append(previous, element('strong', '', periodLabel(period, offset, result.range)), next);
        root.append(navigation);
        renderMuscleSessions(root, result, period);
        renderRadar(root, 'Muscle Balance', result.muscles, 'sessions', 'Sessions', 'No sessions this period');
        renderRadar(root, 'Muscle Exercise Balance', result.muscles, 'exercises', 'Exercises', 'No exercises this period');
    }

    function chartTypeChips(parent, selected, onChange) {
        return chips(parent, [['bar', 'Bar'], ['line', 'Line']], selected, onChange);
    }

    function renderProgress(card, exercises, workouts) {
        destroyWithin(card);
        card.replaceChildren(element('h3', '', 'Progressive Overload'));
        const groups = groupProgressExercises(exercises, workouts);
        const isOpenUnweighted = () => groups.some(group => group.exercises.some(({ exercise }) =>
            !exercise.requiresWeight && state.open[`ex:${exercise.id}`] === true));
        if (state.metric === 'weight' && isOpenUnweighted()) {
            state.metric = 'reps';
            save();
        }
        const refresh = () => renderProgress(card, exercises, workouts);
        const controls = element('div', 'analytics-controls');
        const metrics = chips(controls, [['relative', 'Relative %'], ['weight', 'Weight'], ['reps', 'Reps']], state.metric, value => {
            state.metric = value;
            save();
            refresh();
        });
        const weight = metrics.children[1];
        weight.title = 'Heaviest set per day (kg)';
        if (isOpenUnweighted()) {
            weight.disabled = true;
            weight.title = 'Weight is unavailable while a bodyweight exercise is open';
        }
        chartTypeChips(controls, state.chartType, value => {
            state.chartType = value;
            save();
            refresh();
        });
        card.append(controls);
        if (!groups.length) {
            card.append(element('p', 'analytics-empty', 'No training data for this selection.'));
            return;
        }
        const labels = { relative: 'Progress (% of baseline)', weight: 'Max weight (kg)', reps: 'Reps' };
        groups.forEach((group, index) => {
            disclosure(card, `muscle:${group.muscle}`, index === 0, [
                element('span', '', capitalize(group.muscle)),
                element('small', 'analytics-badge', `${group.exercises.length} exercise${group.exercises.length === 1 ? '' : 's'}`)
            ], body => {
                group.exercises.forEach(({ exercise, sessions }) => {
                    const key = `ex:${exercise.id}`;
                    disclosure(body, key, false, [
                        ...[createExerciseThumb(exercise)].filter(Boolean),
                        element('span', '', exercise.name),
                        element('small', 'analytics-badge', `${sessions} session${sessions === 1 ? '' : 's'}`)
                    ], host => {
                        const series = getExerciseProgress(exercise, workouts, state.metric);
                        void draw(chartHost(host, 'compact'), state.chartType, series.labels,
                            [{ label: labels[series.metric], values: series.values }]);
                    }, {
                        className: 'analytics-disclosure analytics-exercise',
                        onToggle: exercise.requiresWeight ? null : () => {
                            refresh();
                            [...card.querySelectorAll('details')].find(item => item.dataset.key === key)
                                ?.querySelector('summary').focus();
                        }
                    });
                });
            });
        });
    }

    function renderActivity(parent, weeks, labels) {
        const section = panel(parent, 'Weekly Muscle Activity');
        const grid = element('div', 'analytics-activity');
        chartTypeChips(section, state.activityChartType, value => {
            state.activityChartType = value;
            save();
            destroyWithin(grid);
            grid.replaceChildren();
            renderActivityCharts(grid, weeks, labels);
        });
        section.append(grid);
        renderActivityCharts(grid, weeks, labels);
    }

    function renderActivityCharts(grid, weeks, labels) {
        const muscles = [...new Set(weeks.flatMap(week => Object.keys(week.muscleGroupCounts)))].sort();
        if (!muscles.length) grid.append(element('p', 'analytics-empty', 'No training data for this selection.'));
        muscles.forEach(muscle => disclosure(grid, `activity:${muscle}`, true, [element('span', '', capitalize(muscle))], body => {
            void draw(chartHost(body, 'small'), state.activityChartType, labels,
                [{ label: 'Exercises', values: weeks.map(week => week.muscleGroupCounts[muscle] || 0) }]);
        }));
    }

    function renderOverall(exercises, workouts) {
        const weeks = getTrainingWeeks(exercises, workouts);
        const labels = weeks.map(week => weekLabel(week.weekStart));
        const frequency = panel(root, 'Training Frequency');
        void draw(chartHost(frequency, 'small'), 'bar', labels,
            [{ label: 'Training days', values: weeks.map(week => week.frequency) }], { max: 7 });
        const progress = element('section', 'analytics-panel');
        root.append(progress);
        renderProgress(progress, exercises, workouts);
        renderActivity(root, weeks, labels);
    }

    function renderStatistics(exercises, workouts) {
        root.append(element('h2', 'analytics-heading', 'Training statistics'));
        renderKpis(exercises, workouts);
        chips(root, [['weekly', 'Weekly'], ['monthly', 'Monthly'], ['overall', 'Overall']], state.period, value => {
            state.period = value;
            save();
            render(mode);
        });
        if (state.period === 'overall') renderOverall(exercises, workouts);
        else renderPeriod(exercises, workouts, state.period);
    }

    /** Render either analytics mode from the current parent-owned snapshots. */
    function render(nextMode = 'statistics') {
        dispose();
        mode = nextMode === 'rankings' ? 'rankings' : 'statistics';
        root.classList.add('analytics-view');
        root.replaceChildren();
        const exercises = getExercises();
        const workouts = getWorkouts();
        if (mode === 'rankings') renderRankings(exercises, workouts);
        else renderStatistics(exercises, workouts);
    }

    return { render, dispose };
}
