importScripts('../js/deploy-env.js');

const DEPLOY_ID = DeployEnv.currentDeployId();
const DEPLOY_KEY = DEPLOY_ID ? `preview-${DEPLOY_ID}` : 'main';
const CACHE_VERSION = 'v95';
const STATIC_CACHE = `ascend-${DEPLOY_KEY}-static-${CACHE_VERSION}`;
const STATIC_SHELL = [
    './index.html',
    './manifest.json',
    './css/app.css',
    './css/journal.css',
    './css/library.css',
    './css/analytics.css',
    './css/achievements.css',
    './css/insights.css',
    './js/app.js',
    './js/volume.js',
    './js/progression.js',
    './js/header-progression.js',
    './js/achievement-catalog.js',
    './js/achievements.js',
    './js/session.js',
    './js/session-controller.js',
    './js/pending-journal.js',
    './js/planner.js',
    './js/workout.js',
    './js/ui.js',
    './js/exercise-filter.js',
    './js/exercise-picker.js',
    './js/exercise-icons.js',
    './js/exercise-thumb.js',
    './js/history-layout.js',
    './js/journal.js',
    './js/library.js',
    './js/analytics.js',
    './js/analytics-model.js',
    './js/insights.js',
    './js/insights-model.js',
    './assets/sigil.svg',
    './assets/exercises/barbell.png',
    './assets/exercises/dumbbell.png',
    './assets/exercises/kettlebell.png',
    './assets/exercises/machines.png',
    './assets/exercises/bodyweight.png',
    './assets/exercises/bodyweight-plus.png',
    './assets/exercises/bands.png',
    './assets/exercises/chest.png',
    './assets/exercises/back.png',
    './assets/exercises/shoulders.png',
    './assets/exercises/legs.png',
    './assets/exercises/biceps.png',
    './assets/exercises/triceps.png',
    './assets/exercises/forearms.png',
    './assets/exercises/core.png',
    './assets/exercises/neck.png',
    './assets/controls/train.png',
    './assets/controls/journal.png',
    './assets/controls/library.png',
    './assets/controls/system.png',
    './assets/controls/achievements.png',
    './assets/achievements/crests.svg',
    './assets/controls/arrow-up.png',
    './assets/controls/arrow-down.png',
    './assets/controls/arrow-left.png',
    './assets/controls/arrow-right.png',
    './assets/controls/add-exercise.png',
    './assets/controls/start-session.png',
    './assets/controls/swap.png',
    './assets/controls/link.png',
    './assets/controls/superset.png',
    './assets/controls/remove.png',
    './assets/controls/save.png',
    './assets/controls/cancel.png',
    './assets/controls/confirm.png',
    './assets/controls/clear.png',
    '../js/config.js',
    '../js/storage.js',
    '../js/supabase-api.js',
    '../js/supabase-auth.js',
    '../js/supabase-client.js',
    '../js/supabase-records.js',
    '../js/utils.js',
    '../js/exercise-options.js',
    '../js/chart-helpers.js',
    '../js/workout-duration.js'
];

self.addEventListener('install', event => {
    event.waitUntil(
        caches.open(STATIC_CACHE)
            .then(cache => cache.addAll(STATIC_SHELL.map(url => new Request(url, { cache: 'reload' }))))
            .then(() => self.skipWaiting())
    );
});

self.addEventListener('activate', event => {
    const ownCache = new RegExp(`^ascend-${DEPLOY_KEY}-(static|cdn)-v[^-]*$`);
    event.waitUntil(
        caches.keys()
            .then(keys => Promise.all(
                keys
                    .filter(key => ownCache.test(key) && key !== STATIC_CACHE)
                    .map(key => caches.delete(key))
            ))
            .then(() => self.clients.claim())
    );
});

self.addEventListener('fetch', event => {
    const { request } = event;
    const url = new URL(request.url);
    if (url.origin !== self.location.origin) return;

    event.respondWith((async () => {
        const cache = await caches.open(STATIC_CACHE);
        const cached = await cache.match(request);
        if (cached) return cached;

        try {
            const response = await fetch(request);
            if (response.ok) {
                await cache.put(request, response.clone());
            }
            return response;
        } catch {
            if (request.mode === 'navigate') {
                const shell = await cache.match(new URL('./index.html', self.registration.scope));
                if (shell) return shell;
            }
            return new Response('Ascend is offline.', { status: 503, statusText: 'Service Unavailable' });
        }
    })());
});
