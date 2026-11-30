// Ascend companion shell, authentication and shared-data views.

import { SupabaseAuth } from '../../js/supabase-auth.js';
import { getSupabaseClient } from '../../js/supabase-client.js';
import { Storage } from '../../js/storage.js';
import { isSupabaseConfigured } from '../../js/config.js';
import { calculateVolume } from './volume.js';
import { describeLevel } from './progression.js';
import { createSessionController } from './session-controller.js';
import { openPendingJournal } from './pending-journal.js';
import { createTrainingView } from './workout.js';

const state = {
    activeScreen: 'training',
    exercises: [],
    templates: [],
    workouts: [],
    journalStatus: 'not-loaded',
    journalError: '',
    journalRequest: 0,
    progression: null,
    progressionStatus: 'not-loaded',
    progressionError: '',
    progressionRequest: 0,
    toastTimer: null,
    controller: null,
    trainingView: null
};

const authView = document.getElementById('auth-view');
const loadingView = document.getElementById('loading-view');
const appView = document.getElementById('app-view');
const authMessage = document.getElementById('auth-message');
let accountChanged = false;

function showToast(message, isError = false) {
    const toast = document.getElementById('toast');
    toast.textContent = message;
    toast.classList.toggle('is-error', isError);
    toast.hidden = false;
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => { toast.hidden = true; }, 3500);
}

function showView(view) {
    if (accountChanged) view = 'loading';
    loadingView.hidden = view !== 'loading';
    authView.hidden = view !== 'auth';
    appView.hidden = view !== 'app';
}

function renderScreen(name) {
    state.activeScreen = name;
    document.querySelectorAll('.screen').forEach(screen => {
        screen.hidden = screen.id !== `${name}-view`;
    });
    document.querySelectorAll('.nav-item').forEach(button => {
        const active = button.dataset.screen === name;
        button.classList.toggle('is-active', active);
        if (active) button.setAttribute('aria-current', 'page');
        else button.removeAttribute('aria-current');
    });
}

function renderJournal() {
    const list = document.getElementById('journal-list');
    const empty = document.getElementById('journal-empty');
    list.replaceChildren();
    if (state.journalStatus !== 'ready') {
        empty.hidden = false;
        empty.textContent = state.journalStatus === 'error'
            ? `Could not load workout history: ${state.journalError}`
            : 'Loading workout history…';
        return;
    }

    const exerciseById = new Map(state.exercises.map(exercise => [exercise.id, exercise]));
    const byDate = new Map();
    state.workouts.forEach(workout => {
        const exercise = exerciseById.get(workout.exerciseId);
        if (!exercise) return;
        if (!byDate.has(workout.date)) byDate.set(workout.date, new Map());
        const exercises = byDate.get(workout.date);
        if (!exercises.has(exercise.id)) exercises.set(exercise.id, { exercise, sets: [] });
        exercises.get(exercise.id).sets.push(workout);
    });

    [...byDate.entries()].sort(([a], [b]) => b.localeCompare(a)).forEach(([date, exercises]) => {
        const heading = document.createElement('p');
        heading.className = 'record-day';
        heading.textContent = new Date(`${date}T00:00:00`).toLocaleDateString(undefined, {
            weekday: 'short',
            month: 'short',
            day: 'numeric',
            year: 'numeric'
        }).toUpperCase();
        list.append(heading);

        exercises.forEach(({ exercise, sets }) => {
            const card = document.createElement('article');
            card.className = 'record-card';
            const details = document.createElement('div');
            const title = document.createElement('strong');
            title.textContent = exercise.name;
            const setSummary = document.createElement('small');
            setSummary.textContent = `${sets.length} set${sets.length === 1 ? '' : 's'} · ${sets.reduce((sum, set) => sum + set.reps, 0)} reps`;
            details.append(title, setSummary);
            const volume = document.createElement('span');
            volume.className = 'record-volume';
            try {
                const { metric, total } = calculateVolume(exercise, sets);
                volume.textContent = metric === 'reps'
                    ? `${total} reps`
                    : `${total.toLocaleString()} kg·reps`;
            } catch {
                volume.textContent = 'VOLUME UNAVAILABLE';
                volume.classList.add('is-unavailable');
            }
            card.append(details, volume);
            list.append(card);
        });
    });
    empty.textContent = 'No saved workouts yet.';
    empty.hidden = byDate.size > 0;
}

function renderLibrary() {
    const query = document.getElementById('exercise-search').value.trim().toLocaleLowerCase();
    const list = document.getElementById('exercise-list');
    const empty = document.getElementById('exercise-empty');
    list.replaceChildren();

    const matches = state.exercises.filter(exercise =>
        `${exercise.name} ${exercise.muscle} ${exercise.equipmentType}`.toLocaleLowerCase().includes(query)
    );
    matches.forEach(exercise => {
        const card = document.createElement('article');
        card.className = 'exercise-card';
        const details = document.createElement('div');
        const title = document.createElement('strong');
        title.textContent = exercise.name;
        const description = document.createElement('small');
        description.textContent = `${exercise.muscle} · ${exercise.equipmentType}`;
        details.append(title, description);
        const metric = document.createElement('span');
        metric.className = 'record-volume';
        metric.textContent = exercise.requiresWeight ? 'KG·REPS' : 'REPS';
        card.append(details, metric);
        list.append(card);
    });
    empty.hidden = matches.length > 0;
}

function renderPlans() {
    const list = document.getElementById('plan-list');
    const empty = document.getElementById('plan-empty');
    list.replaceChildren();
    state.templates.forEach(template => {
        const card = document.createElement('article');
        card.className = 'plan-card';
        const sigil = document.createElement('span');
        sigil.setAttribute('aria-hidden', 'true');
        sigil.textContent = '◇';
        const details = document.createElement('div');
        const title = document.createElement('strong');
        title.textContent = template.name;
        const description = document.createElement('small');
        description.textContent = `${template.rows.length} training group${template.rows.length === 1 ? '' : 's'}`;
        details.append(title, description);
        card.append(sigil, details);
        list.append(card);
    });
    empty.hidden = state.templates.length > 0;
}

const achievementNames = {
    'first-workout': 'First workout',
    'first-goal-match': 'First goal matched',
    'ten-training-days': 'Ten training days',
    'twenty-five-training-days': 'Twenty-five training days',
    'ten-goal-matches': 'Ten goal matches'
};

function renderProgression() {
    const panel = document.getElementById('progression-panel');
    panel.replaceChildren();
    const title = document.createElement('p');
    title.className = 'eyebrow';
    title.textContent = 'PERSONAL PROGRESSION';
    panel.append(title);
    if (state.progressionStatus === 'loading' || state.progressionStatus === 'not-loaded') {
        panel.append(Object.assign(document.createElement('p'), {
            className: 'muted',
            textContent: 'Previewing your saved training history…'
        }));
        return;
    }
    if (state.progressionStatus === 'error') {
        const message = document.createElement('p');
        message.className = 'training-error';
        message.setAttribute('role', 'alert');
        message.textContent = `Could not load progression: ${state.progressionError}`;
        panel.append(message);
        const retry = document.createElement('button');
        retry.type = 'button';
        retry.className = 'training-button';
        retry.textContent = 'Retry preview';
        retry.addEventListener('click', loadProgression);
        panel.append(retry);
        return;
    }

    const summary = state.progression;
    const current = describeLevel(summary.activeXp);
    const levelCard = document.createElement('div');
    levelCard.className = 'level-card';
    const levelLabel = document.createElement('strong');
    levelLabel.textContent = `LV ${current.level}`;
    const rankLabel = document.createElement('span');
    rankLabel.textContent = `${current.rank.toUpperCase()} RANK`;
    const bar = document.createElement('div');
    bar.className = 'level-bar';
    bar.setAttribute('role', 'progressbar');
    bar.setAttribute('aria-label', `Progress to level ${current.level + 1}`);
    bar.setAttribute('aria-valuemin', '0');
    bar.setAttribute('aria-valuemax', String(current.xpForLevel));
    bar.setAttribute('aria-valuenow', String(current.xpIntoLevel));
    const fill = document.createElement('span');
    fill.style.width = `${(current.xpIntoLevel / current.xpForLevel) * 100}%`;
    bar.append(fill);
    const levelXp = document.createElement('small');
    levelXp.textContent = `${current.xpIntoLevel.toLocaleString()} / ${current.xpForLevel.toLocaleString()} XP`;
    levelCard.append(levelLabel, rankLabel, bar, levelXp);
    if (summary.projectedXp !== summary.activeXp) {
        const projected = describeLevel(summary.projectedXp);
        const after = document.createElement('small');
        after.className = 'level-after';
        after.textContent = `After review: LV ${projected.level} · ${projected.rank.toUpperCase()} RANK`;
        levelCard.append(after);
    }
    panel.append(levelCard);

    const stats = document.createElement('div');
    stats.className = 'progression-stats';
    [
        ['CURRENT XP', summary.activeXp],
        [summary.pendingLegacyDays.length ? 'AFTER REVIEW' : 'PROJECTED XP', summary.projectedXp],
        ['TRAINING DAYS', summary.trainingDays],
        ['GOALS MATCHED', summary.goalMatches]
    ].forEach(([label, value]) => {
        const stat = document.createElement('div');
        stat.className = 'progression-stat';
        const number = document.createElement('strong');
        number.textContent = Number(value).toLocaleString();
        const caption = document.createElement('small');
        caption.textContent = label;
        stat.append(number, caption);
        stats.append(stat);
    });
    panel.append(stats);

    if (summary.achievements.length) {
        const heading = document.createElement('p');
        heading.className = 'eyebrow progression-subheading';
        heading.textContent = 'ACHIEVEMENTS';
        panel.append(heading);
        const badges = document.createElement('div');
        badges.className = 'achievement-list';
        summary.achievements.forEach(achievement => {
            const badge = document.createElement('div');
            badge.className = 'achievement-item';
            const icon = document.createElement('span');
            icon.setAttribute('aria-hidden', 'true');
            icon.textContent = '◇';
            const text = document.createElement('span');
            text.textContent = `${achievementNames[achievement.key] || achievement.key} · ${achievement.earnedDate}`;
            badge.append(icon, text);
            badges.append(badge);
        });
        panel.append(badges);
    } else {
        const none = document.createElement('p');
        none.className = 'muted';
        none.textContent = 'No achievements unlocked yet.';
        panel.append(none);
    }

    if (summary.invalidWeightedSessions) {
        const warning = document.createElement('p');
        warning.className = 'training-error';
        warning.textContent = `${summary.invalidWeightedSessions} weighted training session${summary.invalidWeightedSessions === 1 ? '' : 's'} contain sets without a weight. These sessions are excluded from goal-match comparisons until corrected in the existing app.`;
        panel.append(warning);
    }

    if (summary.pendingLegacyDays.length) {
        const review = document.createElement('div');
        review.className = 'legacy-review';
        const copy = document.createElement('p');
        copy.textContent = `${summary.pendingLegacyDays.length} past training day${summary.pendingLegacyDays.length === 1 ? '' : 's'} need review. The projected XP and achievements include these days.`;
        review.append(copy);
        const days = document.createElement('ul');
        summary.pendingLegacyDays.forEach(day => {
            const item = document.createElement('li');
            item.textContent = `${day.date} · ${day.sets} set${day.sets === 1 ? '' : 's'} · ${day.exercises} exercise${day.exercises === 1 ? '' : 's'}`;
            days.append(item);
        });
        review.append(days);
        const finalize = document.createElement('button');
        finalize.type = 'button';
        finalize.className = 'training-button';
        finalize.textContent = 'Finalize past training days';
        finalize.addEventListener('click', () => finalizeLegacyDays(summary.pendingLegacyDays));
        review.append(finalize);
        panel.append(review);
    }

    if (summary.unfinalizedTodaySets && summary.todayLegacyDay) {
        const today = document.createElement('div');
        today.className = 'legacy-review';
        const copy = document.createElement('p');
        copy.textContent = `${summary.unfinalizedTodaySets} set${summary.unfinalizedTodaySets === 1 ? '' : 's'} from today’s existing-app workout are not included yet.`;
        const finalize = document.createElement('button');
        finalize.type = 'button';
        finalize.className = 'training-button';
        finalize.textContent = 'Finalize today’s workout';
        finalize.addEventListener('click', () => finalizeLegacyDays([summary.todayLegacyDay], true));
        today.append(copy, finalize);
        panel.append(today);
    }

    if (!summary.pendingLegacyDays.length && !summary.unfinalizedTodaySets) {
        const message = document.createElement('p');
        message.className = 'muted';
        message.textContent = 'Progression reflects finalized days and completed sessions. Nothing is awarded from a preview.';
        panel.append(message);
    }
}

async function loadProgression() {
    const request = ++state.progressionRequest;
    state.progressionStatus = 'loading';
    renderProgression();
    try {
        const preview = await Storage.getAscendProgressionPreview();
        if (request !== state.progressionRequest || accountChanged) return;
        state.progression = preview;
        state.progressionStatus = 'ready';
        state.progressionError = '';
    } catch (error) {
        if (request !== state.progressionRequest || accountChanged) return;
        state.progressionStatus = 'error';
        state.progressionError = error.message;
    }
    renderProgression();
    state.trainingView?.render();
}

async function finalizeLegacyDays(days, isToday = false) {
    const dateList = days.map(day => day.date).join(', ');
    const message = isToday
        ? `Finalize today’s existing-app workout for ${dateList}?`
        : `Reviewing ${days.length} past training days (${dateList}) will recalculate XP and achievements. Old-app changes may reduce XP or revoke achievements. Continue?`;
    if (!window.confirm(message)) return;
    try {
        state.progression = await Storage.finalizeAscendLegacyDays(days.map(({ date, fingerprint }) => ({
            date,
            fingerprint
        })));
        state.progressionStatus = 'ready';
        renderProgression();
        state.trainingView?.render();
        showToast(`${Number(state.progression.activeXp).toLocaleString()} XP saved.`);
    } catch (error) {
        showToast(`Could not finalize training history: ${error.message}`, true);
        await loadProgression();
    }
}

function renderData() {
    document.getElementById('account-email').textContent = SupabaseAuth.session?.user?.email || '';
    document.getElementById('profile-email').textContent = SupabaseAuth.session?.user?.email || '';
    renderJournal();
    renderLibrary();
    renderPlans();
    renderProgression();
    state.trainingView?.render();
}

async function loadSharedData() {
    await Storage.initialize({ migrateSequences: false });
    updateSharedDataSnapshot();
}

function updateSharedDataSnapshot() {
    state.exercises = Storage.getExercises();
    state.templates = Storage.getSessionTemplates();
    renderData();
}

async function loadJournal() {
    const request = ++state.journalRequest;
    state.journalStatus = 'loading';
    renderJournal();
    try {
        const workouts = await Storage.getAllWorkouts();
        if (request !== state.journalRequest || accountChanged) return;
        state.workouts = workouts;
        state.journalStatus = 'ready';
    } catch (error) {
        if (request !== state.journalRequest || accountChanged) return;
        state.journalStatus = 'error';
        state.journalError = error.message;
    }
    renderJournal();
}

document.getElementById('sign-in-form').addEventListener('submit', async event => {
    event.preventDefault();
    const submit = event.currentTarget.querySelector('button[type="submit"]');
    submit.disabled = true;
    authMessage.classList.remove('is-error');
    authMessage.textContent = 'Sending sign-in link…';
    try {
        await SupabaseAuth.requestMagicLink(document.getElementById('email').value);
        authMessage.textContent = 'Check your email for the sign-in link.';
    } catch (error) {
        authMessage.classList.add('is-error');
        authMessage.textContent = error.message;
    } finally {
        submit.disabled = false;
    }
});

document.getElementById('sign-out').addEventListener('click', async () => {
    try {
        await SupabaseAuth.signOut();
        state.controller = null;
        state.trainingView = null;
        state.exercises = [];
        state.templates = [];
        state.workouts = [];
        state.journalRequest++;
        state.journalStatus = 'not-loaded';
        state.progressionRequest++;
        state.progression = null;
        state.progressionStatus = 'not-loaded';
        showView('auth');
    } catch (error) {
        showToast(error.message, true);
    }
});

document.querySelectorAll('[data-screen]').forEach(button => {
    button.addEventListener('click', () => {
        renderScreen(button.dataset.screen);
        if (button.dataset.screen === 'journal') loadJournal();
        if (button.dataset.screen === 'system') loadProgression();
        window.scrollTo({ top: 0, behavior: 'smooth' });
    });
});

document.getElementById('exercise-search').addEventListener('input', renderLibrary);

document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState !== 'visible' || !SupabaseAuth.isAuthenticated()) return;
    try {
        await Storage.refreshFromRemote();
        updateSharedDataSnapshot();
        if (state.activeScreen === 'journal') await loadJournal();
        if (state.activeScreen === 'system') await loadProgression();
        document.getElementById('connection-state').textContent = 'SYNCED';
    } catch (error) {
        document.getElementById('connection-state').textContent = 'OFFLINE';
        showToast(`Could not refresh shared workout data: ${error.message}`, true);
    }
});

async function initialize() {
    if (!isSupabaseConfigured()) {
        showView('auth');
        authMessage.classList.add('is-error');
        authMessage.textContent = 'Supabase is not configured for this app.';
        document.querySelector('#sign-in-form button').disabled = true;
        return;
    }

    try {
        await SupabaseAuth.initialize();
        const initialUserId = SupabaseAuth.session?.user?.id ?? null;
        const client = await getSupabaseClient();
        client.auth.onAuthStateChange((_event, session) => {
            if ((session?.user?.id ?? null) === initialUserId || accountChanged) return;
            accountChanged = true;
            showView('loading');
            setTimeout(() => window.location.reload(), 0);
        });
        if (!SupabaseAuth.isAuthenticated()) {
            showView('auth');
            return;
        }
        await loadSharedData();
        try {
            const journal = await openPendingJournal();
            state.controller = createSessionController({
                storage: Storage,
                journal,
                userId: SupabaseAuth.getUserId(),
                deployId: DeployEnv.currentDeployId(),
                onChange: () => state.trainingView?.render()
            });
            state.trainingView = createTrainingView({
                root: document.getElementById('training-view'),
                controller: state.controller,
                getExercises: () => state.exercises,
                getTemplates: () => state.templates,
                notify: showToast,
                isReadyToStart: () => state.progressionStatus === 'ready'
                    && state.progression?.pendingLegacyDays.length === 0,
                onReviewHistory: () => {
                    renderScreen('system');
                    loadProgression();
                }
            });
            await state.controller.load();
        } catch (error) {
            const training = document.getElementById('training-view');
            training.replaceChildren();
            const message = document.createElement('p');
            message.className = 'training-error';
            message.setAttribute('role', 'alert');
            message.textContent = `Training is unavailable: ${error.message}`;
            training.append(message);
        }
        await loadProgression();
        showView('app');
        renderScreen(state.activeScreen);
    } catch (error) {
        showView('auth');
        authMessage.classList.add('is-error');
        authMessage.textContent = `Could not connect to your account: ${error.message}`;
    }
}

if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js', { scope: './' })
        .catch(error => console.error('Ascend service worker registration failed:', error));
}

initialize();
