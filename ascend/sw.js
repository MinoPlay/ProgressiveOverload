importScripts('../js/deploy-env.js');

const DEPLOY_ID = DeployEnv.currentDeployId();
const DEPLOY_KEY = DEPLOY_ID ? `preview-${DEPLOY_ID}` : 'main';
const CACHE_VERSION = 'v31';
const STATIC_CACHE = `ascend-${DEPLOY_KEY}-static-${CACHE_VERSION}`;
const STATIC_SHELL = [
    './index.html',
    './manifest.json',
    './css/app.css',
    './css/journal.css',
    './css/library.css',
    './css/analytics.css',
    './js/app.js',
    './js/volume.js',
    './js/progression.js',
    './js/session.js',
    './js/session-controller.js',
    './js/pending-journal.js',
    './js/planner.js',
    './js/workout.js',
    './js/ui.js',
    './js/exercise-filter.js',
    './js/exercise-picker.js',
    './js/history-layout.js',
    './js/journal.js',
    './js/library.js',
    './js/plans.js',
    './js/analytics.js',
    './js/analytics-model.js',
    './assets/sigil.svg',
    '../js/config.js',
    '../js/storage.js',
    '../js/supabase-api.js',
    '../js/supabase-auth.js',
    '../js/supabase-client.js',
    '../js/supabase-records.js',
    '../js/utils.js',
    '../js/exercise-options.js',
    '../js/chart-helpers.js'
];

self.addEventListener('install', event => {
    event.waitUntil(
        caches.open(STATIC_CACHE)
            .then(cache => cache.addAll(STATIC_SHELL))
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
