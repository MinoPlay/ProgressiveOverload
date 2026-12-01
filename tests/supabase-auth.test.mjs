// Authentication destinations and account-change lifecycle without live email requests.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../js/supabase-auth.js', import.meta.url), 'utf8')
    .replace("import { getSupabaseClient } from './supabase-client.js';", '')
    .replace('export const SupabaseAuth', 'const SupabaseAuth');

function openAuth(url) {
    const listeners = [];
    const scheduled = [];
    const requests = [];
    let reloads = 0;
    const location = new URL(url);
    location.reload = () => { reloads += 1; };
    const client = {
        auth: {
            onAuthStateChange(callback) {
                listeners.push(callback);
                return { data: { subscription: { unsubscribe() {} } } };
            },
            async signInWithOtp(request) {
                requests.push(request);
                return { error: null };
            }
        }
    };
    const auth = runInNewContext(`${source}\nSupabaseAuth;`, {
        getSupabaseClient: async () => client,
        window: { location },
        setTimeout(callback) { scheduled.push(callback); }
    });
    return {
        auth, requests, scheduled,
        emit(session, event = 'SIGNED_IN') { listeners.forEach(callback => callback(event, session)); },
        get reloads() { return reloads; }
    };
}

test('magic links return to the requesting app and deploy without query strings or fragments', async () => {
    for (const url of [
        'http://localhost:3001/index.html',
        'http://localhost:3001/ascend/index.html',
        'https://minoplay.github.io/ProgressiveOverload/',
        'https://minoplay.github.io/ProgressiveOverload/ascend/index.html',
        'https://minoplay.github.io/ProgressiveOverload/preview/example/ascend/index.html'
    ]) {
        const page = openAuth(`${url}?unrelated=value#old-fragment`);
        await page.auth.requestMagicLink(' person@example.com ');
        assert.equal(page.requests[0].email, 'person@example.com');
        assert.equal(page.requests[0].options.emailRedirectTo, url);
    }
});

test('account transitions hide stale views immediately and reload outside the auth callback once', async () => {
    const user = id => ({ user: { id } });
    for (const [initial, next] of [[null, user('a')], [user('a'), null], [user('a'), user('b')]]) {
        const page = openAuth('http://localhost:3001/index.html');
        page.auth.session = initial;
        let hidden = 0;
        await page.auth.reloadOnUserChange(() => { hidden += 1; });

        page.emit(initial, 'INITIAL_SESSION');
        page.emit(initial && { user: { ...initial.user }, access_token: 'refreshed' }, 'TOKEN_REFRESHED');
        assert.equal(hidden, 0);
        assert.equal(page.scheduled.length, 0);
        page.emit(next);
        page.emit(next);
        assert.equal(hidden, 1);
        assert.equal(page.reloads, 0);
        assert.equal(page.scheduled.length, 1);
        page.scheduled[0]();
        assert.equal(page.reloads, 1);
    }
});
