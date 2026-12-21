import { expect, test as base } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const sdkPath = join(dirname(createRequire(import.meta.url).resolve('@supabase/supabase-js')), 'umd', 'supabase.js');
const sdk = `${await readFile(sdkPath, 'utf8')}\nexport const createSdkClient = supabase.createClient;`;
const sdkModule = origin => `
    import { createSdkClient } from '${origin}/__test/supabase.js';
    export function createClient(_url, _key, options) {
        const storageKey = 'ascend-browser-test-auth';
        options.auth.storage.setItem(storageKey, JSON.stringify({
            access_token: 'fixture-access-token', refresh_token: 'fixture-refresh-token',
            expires_at: Math.floor(Date.now() / 1000) + 3600,
            user: { id: 'ascend-browser-user', email: 'ascend@example.test' }
        }));
        return createSdkClient(location.origin, 'fixture-key', { ...options, auth: { ...options.auth, storageKey } });
    }
`;

const exercises = [
    { id: 'press', name: 'Press', equipment_type: 'barbell', muscle: 'chest', requires_weight: true },
    { id: 'pull', name: 'Pull-ups', equipment_type: 'bodyweight', muscle: 'back', requires_weight: false },
    { id: 'dip', name: 'Dips', equipment_type: 'bodyweight', muscle: 'chest', requires_weight: false }
];
const previousSet = {
    id: 'previous-set', exercise_id: 'press', workout_date: '2026-12-01',
    reps: 8, weight: 40, sequence: 1, session_id: 'previous-session', source: 'ascend'
};
const progression = {
    activeXp: 0, projectedXp: 0, trainingVolume: 0, trainingDays: 0, goalMatches: 0,
    pendingLegacyDays: [], achievements: [], titles: []
};
const goals = ids => ids.map(exercise_id => ({ exercise_id, metric: 'baseline', goal_volume: null }));

export const test = base.extend({
    backend: async ({ context, baseURL }, use) => {
        let session = null;
        const workouts = [];
        const writes = [];
        const unexpected = [];
        const snapshot = () => ({ session, goals: goals(session.layout.flatMap(group => group.exerciseIds)), workouts });
        const rpc = {
            initialize_user_data: () => null,
            ascend_preview_progression: () => progression,
            ascend_preview_baselines: request => goals(request.p_exercise_ids),
            ascend_get_session: () => snapshot(),
            ascend_start_session: request => {
                session = {
                    id: request.p_session_id, workout_date: request.p_workout_date,
                    status: 'active', revision: 1, layout: request.p_layout
                };
                return snapshot();
            },
            ascend_update_session_layout: request => {
                session.layout = request.p_layout;
                session.revision++;
                return snapshot();
            },
            ascend_log_set: request => {
                session.revision++;
                const row = {
                    id: request.p_request_id, exercise_id: request.p_exercise_id,
                    workout_date: session.workout_date, session_id: session.id, source: 'ascend',
                    reps: request.p_reps, weight: request.p_weight, sequence: workouts.length + 1
                };
                workouts.push(row);
                return { workout: row, revision: session.revision };
            },
            ascend_undo_set: request => {
                expect(workouts.at(-1)?.id).toBe(request.p_workout_id);
                workouts.pop();
                session.revision++;
                return snapshot();
            },
            ascend_review_session: () => {
                session.status = 'review';
                session.revision++;
                return snapshot();
            },
            ascend_finish_session: () => {
                session.status = 'completed';
                session.revision++;
                return snapshot();
            }
        };
        await context.route('**/*', async route => {
            const request = route.request();
            const url = new URL(request.url());
            const path = url.pathname;
            if (url.origin === 'https://cdn.jsdelivr.net' && path.includes('/@supabase/supabase-js@')) {
                return route.fulfill({
                    contentType: 'text/javascript',
                    headers: { 'access-control-allow-origin': baseURL },
                    body: sdkModule(baseURL)
                });
            }
            if (url.origin !== baseURL) return route.abort();
            if (path === '/__test/supabase.js') return route.fulfill({ body: sdk, contentType: 'text/javascript' });
            if (!path.startsWith('/rest/v1/')) return route.continue();
            const endpoint = path.split('/').at(-1);
            if (request.method() === 'GET') {
                if (endpoint === 'exercises') return route.fulfill({ json: exercises });
                if (endpoint === 'ascend_xp_events') return route.fulfill({ json: [] });
                if (endpoint === 'workouts') {
                    const rows = session?.status === 'completed' ? [previousSet, ...workouts] : [previousSet];
                    const dates = url.searchParams.getAll('workout_date');
                    return route.fulfill({ json: rows.filter(row => dates.every(filter => filter.startsWith('gte.')
                        ? row.workout_date >= filter.slice(4) : row.workout_date <= filter.slice(4))) });
                }
                if (endpoint === 'ascend_sessions') {
                    const status = url.searchParams.get('status');
                    const matches = session && (session.status === 'completed' ? status === 'eq.completed' : status === 'in.(active,review)');
                    return route.fulfill({ json: matches ? [{ id: session.id }] : [] });
                }
            }
            if (request.method() === 'POST' && path.startsWith('/rest/v1/rpc/') && Object.hasOwn(rpc, endpoint)) {
                if (!['initialize_user_data', 'ascend_preview_progression', 'ascend_preview_baselines', 'ascend_get_session']
                    .includes(endpoint)) writes.push(endpoint);
                return route.fulfill({ json: rpc[endpoint](request.postDataJSON()) });
            }
            unexpected.push(`${request.method()} ${path}`);
            return route.fulfill({ status: 501, json: { message: `Unhandled fixture route: ${path}` } });
        });
        await use({ writes });
        expect(unexpected).toEqual([]);
    }
});

export { expect };
