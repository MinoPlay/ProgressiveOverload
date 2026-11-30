// Read-only Statistics and Rankings views over the parent's cached history.

import { element, button, openDialog } from './ui.js';
import { MUSCLE_OPTIONS } from '../../js/exercise-options.js';
import { calculateLinearRegression, calculatePercentChange } from '../../js/chart-helpers.js';
import {
    getPeriodRange, getRankingStart, rankExercises, rankSupersets,
    summarizeWorkouts, getProgressSeries, getVolumeSeries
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

function choose(parent, label, values, current, onChange) {
    const wrapper = element('label', 'analytics-field');
    wrapper.append(element('span', '', label));
    const select = element('select', 'analytics-select');
    select.setAttribute('aria-label', label);
    values.forEach(([value, name]) => {
        const option = element('option', '', name);
        option.value = value;
        select.append(option);
    });
    select.value = current;
    select.addEventListener('change', () => onChange(select.value));
    wrapper.append(select);
    parent.append(wrapper);
    return select;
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
 * @param {{root: HTMLElement, getPoints?: Function}} options
 * @returns {{draw: Function, destroyWithin: Function, dispose: Function}}
 */
export function createChartRenderer({ root, getPoints = () => true }) {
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

    async function draw(host, type, labels, datasets, { radar = false, trend = false } = {}) {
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
                pointRadius: getPoints() ? 3 : 0,
                pointHitRadius: 12,
                tension: 0.2,
                ...(mixed ? { yAxisID: index === 0 ? 'y' : 'y1' } : {})
            }));
            if (trend && labels.length > 1 && datasets.length === 1) {
                const fit = calculateLinearRegression(datasets[0].values.map((y, x) => ({ x, y })));
                chartDatasets.push({
                    label: 'Trend',
                    type: 'line',
                    data: labels.map((_, index) => fit.predict(index)),
                    borderColor: palette.muted,
                    borderDash: [4, 4],
                    borderWidth: 1,
                    pointRadius: 0
                });
            }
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
                        legend: { display: datasets.length > 1 || trend, labels: { color: palette.ink, boxWidth: 10 } },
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
                        y: { ...axis, title: { display: true, text: datasets[0].label, color: palette.muted } },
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
                void draw(host, type, labels, datasets, { radar, trend });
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
        points: saved.points !== false,
        trend: saved.trend === true,
        scope: valid(saved.scope, ['exercise', 'muscle'], 'exercise'),
        exerciseId: typeof saved.exerciseId === 'string' ? saved.exerciseId : '',
        progressMuscle: typeof saved.progressMuscle === 'string' ? saved.progressMuscle : '',
        rankingMode: valid(saved.rankingMode, ['exercises', 'supersets'], 'exercises'),
        rankingPeriod: valid(saved.rankingPeriod, PERIODS.map(([value]) => value), 'all'),
        rankingMuscle: typeof saved.rankingMuscle === 'string' ? saved.rankingMuscle : '',
        search: ''
    };
    const renderer = createChartRenderer({ root, getPoints: () => state.points });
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

    function chartHost(parent) {
        const host = element('div', 'analytics-chart');
        parent.append(host);
        return host;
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

    function renderActivity(parent, summary, range) {
        const section = panel(parent, 'Training activity');
        const end = new Date(`${range.end}T12:00:00`);
        const start = range.start ? new Date(`${range.start}T12:00:00`) : new Date(end.getFullYear(), end.getMonth(), end.getDate() - 83);
        if (!range.start) section.append(element('p', 'analytics-note', 'Last 12 weeks · each square is one day'));
        const days = new Map(summary.activity.map(day => [day.date, day.sets]));
        const grid = element('div', 'analytics-activity');
        for (const date = new Date(start); date <= end; date.setDate(date.getDate() + 1)) {
            const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
            const count = days.get(key) || 0;
            const cell = element('span', `analytics-activity-day${count ? ' trained' : ''}`, String(date.getDate()));
            cell.title = `${key}: ${count} sets`;
            cell.setAttribute('aria-label', cell.title);
            grid.append(cell);
        }
        section.append(grid);
    }

    function renderProgress(exercises, workouts, range) {
        const section = panel(root, 'Progress');
        const controls = element('div', 'analytics-controls');
        section.append(controls);
        const results = element('div');
        const muscles = [...new Set(exercises.map(exercise => exercise.muscle || 'other'))].sort();
        if (!exercises.some(exercise => exercise.id === state.exerciseId)) state.exerciseId = exercises[0]?.id || '';
        if (state.progressMuscle && !muscles.includes(state.progressMuscle)) state.progressMuscle = '';
        const update = () => {
            save();
            destroyWithin(results);
            results.replaceChildren();
            const series = getProgressSeries(exercises, workouts, {
                ...(state.scope === 'exercise' ? { exerciseId: state.exerciseId } : { muscle: state.progressMuscle }),
                metric: state.metric,
                ...range
            });
            results.append(element('p', 'analytics-note', state.metric === 'relative'
                ? '100% = average of the first three training days in this period. Muscle progress averages normalized exercises.'
                : state.metric === 'weight'
                    ? 'Weighted volume is kg-reps. Unweighted reps use a separate axis.'
                    : 'Total repetitions per training day.'));
            void draw(chartHost(results), state.chartType, series.labels, series.datasets, { trend: state.trend });
            if (series.labels.length > 1 && series.datasets.length === 1) {
                const values = series.datasets[0].values;
                results.append(element('p', 'analytics-note', `${calculatePercentChange(values[0], values.at(-1)).formatted} · first to latest day`));
            }
            if (state.scope === 'exercise' && series.records.length) {
                const records = element('details', 'analytics-records');
                records.append(element('summary', '', `Personal records · ${series.records.length} record sets`));
                if (series.estimated1RM) records.append(element('p', 'analytics-note',
                    `Estimated 1RM: ${formatNumber(series.estimated1RM)} kg · Brzycki, sets of 10 reps or fewer`));
                series.records.slice().reverse().forEach(record => {
                    const exercise = exercises.find(item => item.id === state.exerciseId);
                    records.append(element('p', '', `${record.date} · ${record.reps} reps${exercise?.requiresWeight ? ` × ${formatNumber(record.weight)} kg` : ''} · ${record.type.replaceAll('+', ', ')}`));
                });
                results.append(records);
            }
        };
        choose(controls, 'Show', [['exercise', 'Exercise'], ['muscle', 'Muscle']], state.scope, value => {
            state.scope = value;
            exerciseField.hidden = value !== 'exercise';
            muscleField.hidden = value !== 'muscle';
            update();
        });
        const exerciseControl = choose(controls, 'Exercise', exercises.slice().sort((a, b) => a.name.localeCompare(b.name))
            .map(exercise => [exercise.id, exercise.name]), state.exerciseId, value => {
            state.exerciseId = value;
            update();
        });
        const exerciseField = exerciseControl.parentElement;
        const muscleControl = choose(controls, 'Muscle', [['', 'All muscles'], ...muscles.map(muscle => [muscle, muscle])],
            state.progressMuscle, value => {
                state.progressMuscle = value;
                update();
            });
        const muscleField = muscleControl.parentElement;
        exerciseField.hidden = state.scope !== 'exercise';
        muscleField.hidden = state.scope !== 'muscle';
        const searchField = element('label', 'analytics-field');
        searchField.append(element('span', '', 'Find exercise'));
        const search = element('input', 'analytics-input');
        search.type = 'search';
        search.value = state.search;
        search.placeholder = 'Exercise name';
        searchField.append(search);
        controls.append(searchField);
        const filterOptions = () => {
            const query = state.search.trim().toLocaleLowerCase();
            [...exerciseControl.options].forEach(option => {
                option.hidden = !option.textContent.toLocaleLowerCase().includes(query);
            });
        };
        search.addEventListener('input', () => {
            state.search = search.value;
            filterOptions();
        });
        filterOptions();
        choose(controls, 'Metric', [['relative', 'Relative %'], ['weight', 'Weight / volume'], ['reps', 'Reps']],
            state.metric, value => { state.metric = value; update(); });
        choose(controls, 'Chart', [['line', 'Line'], ['bar', 'Bar']], state.chartType,
            value => { state.chartType = value; update(); });
        for (const [key, label] of [['points', 'Show points'], ['trend', 'Show trend']]) {
            const field = element('label', 'analytics-checkbox');
            const checkbox = element('input');
            checkbox.type = 'checkbox';
            checkbox.checked = state[key];
            checkbox.addEventListener('change', () => { state[key] = checkbox.checked; update(); });
            field.append(checkbox, element('span', '', label));
            controls.append(field);
        }
        section.append(results);
        update();
    }

    function renderStatistics(exercises, workouts) {
        root.append(element('h2', 'analytics-heading', 'Training statistics'));
        chips(root, [['weekly', 'Weekly'], ['monthly', 'Monthly'], ['overall', 'Overall']], state.period, value => {
            state.period = value;
            save();
            render(mode);
        });
        const range = getPeriodRange(state.period, state.offsets[state.period]);
        const navigation = element('div', 'analytics-period');
        const previous = button('‹', 'analytics-chip', () => {
            state.offsets[state.period]--;
            render(mode);
        }, 'Previous period');
        const next = button('›', 'analytics-chip', () => {
            state.offsets[state.period]++;
            render(mode);
        }, 'Next period');
        previous.disabled = state.period === 'overall';
        next.disabled = !range.canNext;
        navigation.append(previous, element('strong', '', range.start ? `${range.start} — ${range.end}` : 'All training history'), next);
        root.append(navigation);
        const summary = summarizeWorkouts(exercises, workouts, range);
        const kpis = element('div', 'analytics-kpis');
        for (const [label, value] of [
            ['Training days', summary.days], ['Sets', summary.sets], ['Exercises', summary.exercises],
            ['Total reps', summary.reps], ['Volume · kg-reps', summary.weightedVolume], ['Unweighted reps', summary.unweightedReps]
        ]) {
            const kpi = element('div', 'analytics-kpi');
            kpi.append(element('strong', '', formatNumber(value)), element('span', '', label));
            kpis.append(kpi);
        }
        root.append(kpis);
        if (summary.unknownSets) root.append(element('p', 'analytics-note',
            `${summary.unknownSets} sets reference unavailable exercises; included in days, sets and reps, excluded from muscle and volume totals.`));
        const radar = panel(root, 'Muscle balance');
        radar.append(element('p', 'analytics-note', 'Sessions = distinct days. Exercises = distinct exercise/day pairs.'));
        void draw(chartHost(radar), 'radar', summary.muscles.map(muscle => muscle.name), [
            { label: 'Sessions', values: summary.muscles.map(muscle => muscle.sessions) },
            { label: 'Exercises', values: summary.muscles.map(muscle => muscle.exercises) }
        ], { radar: true });
        const frequency = panel(root, 'Weekly frequency');
        void draw(chartHost(frequency), 'bar', summary.weeks.map(week => week.weekStart), [
            { label: 'Training days', values: summary.weeks.map(week => week.frequency) }
        ]);
        renderActivity(root, summary, range);
        renderProgress(exercises, workouts, range);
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
