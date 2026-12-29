// Ascend companion shell, authentication and shared-data views.

import { SupabaseAuth } from '../../js/supabase-auth.js';
import { Storage } from '../../js/storage.js';
import { isSupabaseConfigured } from '../../js/config.js';
import { describeLevel } from './progression.js';
import { renderHeaderProgression } from './header-progression.js';
import { createSessionController } from './session-controller.js';
import { openPendingJournal } from './pending-journal.js';
import { createTrainingView } from './workout.js';
import { createJournalView } from './journal.js';
import { createLibraryView } from './library.js';
import { createAnalyticsView } from './analytics.js';
import { createAchievementsView } from './achievements.js';
import { createInsightsView } from './insights.js';
import { button, element } from './ui.js';
import { getWeekStart } from '../../js/utils.js';

const state = {
    activeScreen: (localStorage.getItem('ascend:screen') || 'training').replace(/^system$/, 'insights'),
    exercises: [],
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
    trainingView: null,
    journalView: null,
    libraryView: null,
    analyticsView: null,
    achievementsView: null,
    insightsView: null,
    journalMode: 'records',
    journalLoadPromise: null,
    weekWorkouts: [],
    weekXp: 0,
    weekStatus: 'not-loaded',
    weekError: '',
    weekRequest: 0,
    lastSession: null,
    lastSessionStatus: 'not-loaded',
    lastSessionError: '',
    lastSessionRequest: 0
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
    if (!['training', 'journal', 'library', 'achievements', 'insights'].includes(name)) name = 'training';
    state.activeScreen = name;
    if (name !== 'journal') state.analyticsView?.dispose();
    localStorage.setItem('ascend:screen', name);
    document.querySelectorAll('.screen').forEach(screen => {
        screen.hidden = screen.id !== `${name}-view`;
    });
    document.querySelectorAll('.nav-item').forEach(button => {
        const active = button.dataset.screen === name;
        button.classList.toggle('is-active', active);
        if (active) button.setAttribute('aria-current', 'page');
        else button.removeAttribute('aria-current');
    });
    if (name === 'training') state.trainingView?.render();
    else state.trainingView?.dispose();
    if (name === 'insights') state.insightsView?.render();
}

function renderJournal() {
    const records = document.getElementById('journal-records');
    const analytics = document.getElementById('journal-analytics');
    records.hidden = state.journalMode !== 'records';
    analytics.hidden = state.journalMode === 'records';
    document.querySelectorAll('[data-journal-mode]').forEach(control => {
        control.setAttribute('aria-pressed', String(control.dataset.journalMode === state.journalMode));
    });
    if (state.journalMode === 'records') {
        state.analyticsView?.dispose();
        state.journalView?.render({ onRetry: () => loadJournal(true) });
    }
    else if (state.activeScreen !== 'journal') state.analyticsView?.dispose();
    else if (state.journalStatus === 'ready') state.analyticsView?.render(state.journalMode);
    else {
        analytics.replaceChildren(element('p', state.journalStatus === 'error' ? 'training-error' : 'muted',
            state.journalStatus === 'error' ? `Could not load history: ${state.journalError}` : 'Loading training history…'));
        if (state.journalStatus === 'error') {
            analytics.append(button('Retry', 'training-button', () => loadJournal(true)));
        }
    }
    if (state.activeScreen === 'insights') state.insightsView?.render();
}

function renderLibrary() {
    state.libraryView?.render();
}

function renderProgression() {
    renderHeaderProgression(document.getElementById('header-progression'), state.progressionStatus, state.progression);
    state.achievementsView?.render();
}

function renderProgressionPanel(panel) {
    panel.replaceChildren();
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
    if (summary.projectedXp !== summary.activeXp) {
        const projected = describeLevel(summary.projectedXp);
        const after = document.createElement('small');
        after.className = 'progression-after';
        after.textContent = `After review: LV ${projected.level} · ${projected.rank.toUpperCase()} RANK`;
        panel.append(after);
    }

    const stats = document.createElement('div');
    stats.className = 'progression-stats';
    [
        ['CURRENT XP', summary.activeXp],
        ['TRAINING VOLUME', summary.trainingVolume],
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
}

async function saveProgressionChange(save, message) {
    const request = ++state.progressionRequest;
    const summary = await save();
    if (request !== state.progressionRequest || accountChanged || !SupabaseAuth.isAuthenticated()) return;
    state.progression = summary;
    state.progressionStatus = 'ready';
    state.progressionError = '';
    renderProgression();
    state.trainingView?.render();
    showToast(message);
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
        state.trainingView?.invalidateBaselinePreview();
        renderProgression();
        state.trainingView?.render();
        showToast(`${Number(state.progression.activeXp).toLocaleString()} XP saved.`);
    } catch (error) {
        showToast(`Could not finalize training history: ${error.message}`, true);
        await loadProgression();
    }
}

function renderData() {
    document.getElementById('profile-email').textContent = SupabaseAuth.session?.user?.email || '';
    renderJournal();
    renderLibrary();
    renderProgression();
    state.trainingView?.render();
}

async function loadSharedData() {
    await Storage.initialize({ migrateSequences: false });
    updateSharedDataSnapshot();
}

function updateSharedDataSnapshot() {
    state.exercises = Storage.getExercises();
    renderData();
}

async function loadJournal(force = false) {
    if (state.journalLoadPromise) return state.journalLoadPromise;
    if (!force && state.journalStatus === 'ready') {
        renderJournal();
        return state.workouts;
    }
    state.journalLoadPromise = fetchJournal();
    let workouts;
    try {
        workouts = await state.journalLoadPromise;
    } finally {
        state.journalLoadPromise = null;
    }
    if (!accountChanged && state.journalStatus === 'not-loaded') return loadJournal();
    return workouts;
}

async function fetchJournal() {
    const request = ++state.journalRequest;
    state.journalStatus = 'loading';
    renderJournal();
    state.trainingView?.render();
    try {
        const workouts = await Storage.getAllWorkouts();
        if (request !== state.journalRequest || accountChanged) return;
        state.workouts = workouts;
        state.journalStatus = 'ready';
        state.journalError = '';
        state.trainingView?.invalidateBaselinePreview();
    } catch (error) {
        if (request !== state.journalRequest || accountChanged) return;
        state.journalStatus = 'error';
        state.journalError = error.message;
    }
    renderJournal();
    state.trainingView?.render();
    return state.workouts;
}

async function loadTrainingWeek() {
    const request = ++state.weekRequest;
    const now = new Date();
    const weekStart = getWeekStart(now);
    state.weekStatus = 'loading';
    state.trainingView?.render();
    try {
        const [workouts, xp] = await Promise.all([
            Storage.getWorkoutsInRange(weekStart, now),
            Storage.getAscendTrainingXp(weekStart, now)
        ]);
        if (request !== state.weekRequest || accountChanged) return;
        state.weekWorkouts = workouts;
        state.weekXp = xp;
        state.weekStatus = 'ready';
        state.weekError = '';
    } catch (error) {
        if (request !== state.weekRequest || accountChanged) return;
        state.weekStatus = 'error';
        state.weekError = error.message;
        showToast(`Could not load weekly training: ${error.message}`, true);
    }
    state.trainingView?.render();
}

async function loadLastSession() {
    const request = ++state.lastSessionRequest;
    state.lastSessionStatus = 'loading';
    state.trainingView?.render();
    try {
        const snapshot = await Storage.getLatestCompletedAscendSession();
        if (request !== state.lastSessionRequest || accountChanged) return;
        state.lastSession = snapshot;
        state.lastSessionStatus = 'ready';
        state.lastSessionError = '';
    } catch (error) {
        if (request !== state.lastSessionRequest || accountChanged) return;
        state.lastSessionStatus = 'error';
        state.lastSessionError = error.message;
    }
    state.trainingView?.render();
}

async function loadLayout(groups, warnings = []) {
    if (!state.trainingView) throw new Error('Training is unavailable. Reload before loading a plan.');
    const loaded = await state.trainingView.loadLayout(groups, warnings);
    if (loaded) {
        renderScreen('training');
        showToast(warnings.length ? 'Workout loaded. Check the pairing warnings in Train.' : 'Workout loaded in Train.');
    }
    return loaded;
}

async function sharedDataChanged() {
    state.trainingView?.invalidateBaselinePreview();
    updateSharedDataSnapshot();
    state.journalStatus = 'not-loaded';
    await loadTrainingWeek();
    await loadLastSession();
    if (['training', 'journal', 'insights'].includes(state.activeScreen)) await loadJournal();
    await loadProgression();
}

function initializeDataViews() {
    state.achievementsView = createAchievementsView({
        root: document.getElementById('achievements-content'),
        getSummary: () => state.progression,
        getStatus: () => state.progressionStatus,
        getError: () => state.progressionError,
        onRetry: loadProgression,
        onAcceptRules: fingerprint => saveProgressionChange(
            () => Storage.acceptAscendProgressionRules(fingerprint), 'Historical reward catch-up saved.'),
        onEquipTitle: title => saveProgressionChange(
            () => Storage.equipAscendTitle(title), title ? 'Title equipped.' : 'Title cleared.')
    });
    state.libraryView = createLibraryView({
        root: document.getElementById('library-view'),
        storage: Storage,
        getExercises: () => state.exercises,
        getSession: () => state.controller?.snapshot,
        onChanged: sharedDataChanged,
        notify: showToast
    });
    state.journalView = createJournalView({
        root: document.getElementById('journal-records'),
        getExercises: () => state.exercises,
        getWorkouts: () => state.workouts,
        getStatus: () => state.journalStatus,
        getError: () => state.journalError,
        onRetry: () => loadJournal(true),
        onLoadLayout: loadLayout,
        notify: showToast
    });
    state.analyticsView = createAnalyticsView({
        root: document.getElementById('journal-analytics'),
        getExercises: () => state.exercises,
        getWorkouts: () => state.workouts,
        preferenceKey: `ascend:analytics:${SupabaseAuth.getUserId()}`,
        notify: showToast
    });
    state.insightsView = createInsightsView({
        root: document.getElementById('insights-content'),
        getExercises: () => state.exercises,
        getWorkouts: () => state.workouts,
        getStatus: () => state.journalStatus,
        getError: () => state.journalError,
        onRetry: () => loadJournal(true)
    });
}

function initializeAppControls() {
    const trainScale = document.getElementById('ascend-train-scale');
    const savedScale = localStorage.getItem('ascend:train-scale');
    trainScale.value = Array.from(trainScale.options).some(option => option.value === savedScale) ? savedScale : '100';
    const applyTrainScale = () => {
        document.documentElement.style.setProperty('--train-scale', String(Number(trainScale.value) / 100));
    };
    applyTrainScale();
    trainScale.addEventListener('change', () => {
        localStorage.setItem('ascend:train-scale', trainScale.value);
        applyTrainScale();
    });
    const theme = document.getElementById('ascend-theme');
    theme.value = localStorage.getItem('ascend:theme') || 'dark';
    document.documentElement.dataset.ascendTheme = theme.value;
    theme.addEventListener('change', () => {
        localStorage.setItem('ascend:theme', theme.value);
        document.documentElement.dataset.ascendTheme = theme.value;
        if (state.activeScreen === 'journal') renderJournal();
        if (state.activeScreen === 'training') state.trainingView?.render();
    });
    let installPrompt = null;
    const install = document.getElementById('ascend-install');
    window.addEventListener('beforeinstallprompt', event => {
        event.preventDefault();
        installPrompt = event;
        install.hidden = false;
    });
    install.addEventListener('click', async () => {
        if (!installPrompt) return;
        try {
            await installPrompt.prompt();
            await installPrompt.userChoice;
            installPrompt = null;
            install.hidden = true;
        } catch (error) {
            showToast(`Could not install: ${error.message}`, true);
        }
    });
    window.addEventListener('appinstalled', () => { install.hidden = true; });
    document.getElementById('ascend-refresh').addEventListener('click', async event => {
        if (state.controller?.busy) {
            showToast('Wait for the current operation before refreshing.', true);
            return;
        }
        const control = event.currentTarget;
        control.disabled = true;
        try {
            await state.controller?.draftWrite;
            const deployId = DeployEnv.currentDeployId();
            const ownCache = new RegExp(`^ascend-${deployId ? `preview-${deployId}` : 'main'}-(static|cdn)-v[^-]*$`);
            if ('caches' in window) {
                await Promise.all((await caches.keys()).filter(key => ownCache.test(key)).map(key => caches.delete(key)));
            }
            if ('serviceWorker' in navigator) {
                const ownScope = new URL('../', import.meta.url).href;
                await Promise.all((await navigator.serviceWorker.getRegistrations())
                    .filter(registration => registration.scope === ownScope)
                    .map(registration => registration.unregister()));
            }
            window.location.reload();
        } catch (error) {
            control.disabled = false;
            showToast(`Could not refresh app: ${error.message}`, true);
        }
    });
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
        state.trainingView?.dispose();
        state.achievementsView?.dispose();
        state.controller = null;
        state.trainingView = null;
        document.querySelectorAll('dialog[open]').forEach(dialog => dialog.close());
        state.exercises = [];
        state.workouts = [];
        state.journalRequest++;
        state.journalStatus = 'not-loaded';
        state.progressionRequest++;
        state.weekRequest++;
        state.lastSessionRequest++;
        state.lastSession = null;
        state.lastSessionStatus = 'not-loaded';
        state.progression = null;
        state.progressionStatus = 'not-loaded';
        showView('auth');
    } catch (error) {
        showToast(error.message, true);
    }
});

document.querySelectorAll('[data-screen]').forEach(button => {
    button.addEventListener('click', () => {
        const alreadyTraining = state.activeScreen === 'training';
        renderScreen(button.dataset.screen);
        if (button.dataset.screen === 'training' && alreadyTraining) state.trainingView?.editSession();
        if (['training', 'journal', 'insights'].includes(button.dataset.screen)) loadJournal();
        if (button.dataset.screen === 'library') renderLibrary();
        if (button.dataset.screen === 'achievements') loadProgression();
        window.scrollTo({ top: 0, behavior: 'smooth' });
    });
});

document.querySelectorAll('[data-journal-mode]').forEach(control => {
    control.addEventListener('click', () => {
        state.journalMode = control.dataset.journalMode;
        loadJournal();
    });
});

for (const eventName of ['exercisesUpdated', 'workoutsUpdated']) {
    window.addEventListener(eventName, () => {
        if (!SupabaseAuth.isAuthenticated() || accountChanged) return;
        sharedDataChanged().catch(error => showToast(`Could not update shared views: ${error.message}`, true));
    });
}

document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState !== 'visible' || !SupabaseAuth.isAuthenticated()) return;
    try {
        state.trainingView?.invalidateBaselinePreview();
        await Storage.refreshFromRemote();
        updateSharedDataSnapshot();
        await loadTrainingWeek();
        await loadLastSession();
        if (['training', 'journal', 'insights'].includes(state.activeScreen)) await loadJournal();
        await loadProgression();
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
        await SupabaseAuth.reloadOnUserChange(() => {
            accountChanged = true;
            state.trainingView?.dispose();
            showView('loading');
        });
        if (!SupabaseAuth.isAuthenticated()) {
            showView('auth');
            return;
        }
        await loadSharedData();
        initializeDataViews();
        try {
            const journal = await openPendingJournal();
            state.controller = createSessionController({
                storage: Storage,
                journal,
                userId: SupabaseAuth.getUserId(),
                deployId: DeployEnv.currentDeployId(),
                onChange: () => {
                    state.trainingView?.render();
                    const snapshot = state.controller?.snapshot;
                    const version = snapshot ? `${snapshot.session.id}:${snapshot.session.revision}:${snapshot.session.status}` : '';
                    if (version && version !== sessionVersion) {
                        sessionVersion = version;
                        state.journalRequest++;
                        state.journalStatus = 'not-loaded';
                        if (['training', 'journal', 'insights'].includes(state.activeScreen)) loadJournal();
                        loadTrainingWeek().catch(error => showToast(`Could not load weekly training: ${error.message}`, true));
                        if (snapshot.session.status === 'completed') {
                            state.lastSessionRequest++;
                            state.lastSession = snapshot;
                            state.lastSessionStatus = 'ready';
                            state.lastSessionError = '';
                            loadProgression();
                        }
                    }
                }
            });
            state.trainingView = createTrainingView({
                root: document.getElementById('training-view'),
                controller: state.controller,
                getExercises: () => state.exercises,
                notify: showToast,
                isReadyToStart: () => state.progressionStatus === 'ready'
                    && state.progression?.pendingLegacyDays.length === 0,
                getHistoryWorkouts: () => state.workouts,
                getHistoryStatus: () => state.journalStatus,
                getHistoryError: () => state.journalError,
                onRetryHistory: () => loadJournal(true),
                getBaselinePreview: request => Storage.getAscendBaselinePreview(request),
                getWeekWorkouts: () => state.weekWorkouts,
                getWeekXp: () => state.weekXp,
                getWeekStatus: () => state.weekStatus,
                getWeekError: () => state.weekError,
                onRetryWeek: loadTrainingWeek,
                getLastSession: () => state.lastSession,
                getLastSessionStatus: () => state.lastSessionStatus,
                getLastSessionError: () => state.lastSessionError,
                onRetryLastSession: loadLastSession,
                renderProgression: renderProgressionPanel,
                isVisible: () => state.activeScreen === 'training' && !appView.hidden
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
        await loadTrainingWeek();
        await loadLastSession();
        showView('app');
        renderScreen(state.activeScreen);
        if (['training', 'journal', 'insights'].includes(state.activeScreen)) loadJournal();
        if (state.activeScreen === 'library') renderLibrary();
    } catch (error) {
        showView('auth');
        authMessage.classList.add('is-error');
        authMessage.textContent = `Could not connect to your account: ${error.message}`;
    }
}

let sessionVersion = '';
initializeAppControls();

if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js', { scope: './' })
        .catch(error => console.error('Ascend service worker registration failed:', error));
}

initialize();
