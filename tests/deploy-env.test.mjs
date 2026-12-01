import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

import '../js/deploy-env.js';

const { DeployEnv } = globalThis;

class FakeStorage {
    constructor(map = new Map()) { this.map = map; }
    getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
    setItem(k, v) { this.map.set(k, String(v)); }
    removeItem(k) { this.map.delete(k); }
    key(i) { return [...this.map.keys()][i] ?? null; }
    clear() { this.map.clear(); }
    get length() { return this.map.size; }
}

test('getDeployId resolves main vs preview from pathname', () => {
    assert.equal(DeployEnv.getDeployId('/ProgressiveOverload/'), '');
    assert.equal(DeployEnv.getDeployId('/ProgressiveOverload/index.html'), '');
    assert.equal(DeployEnv.getDeployId('/'), '');
    assert.equal(DeployEnv.getDeployId('/ProgressiveOverload/preview/feature-x/'), 'feature-x');
    assert.equal(DeployEnv.getDeployId('/ProgressiveOverload/preview/feature-x/sw.js'), 'feature-x');
});

test('getAppId distinguishes the companion route in main and preview deployments', () => {
    assert.equal(DeployEnv.getAppId('/ProgressiveOverload/'), 'legacy');
    assert.equal(DeployEnv.getAppId('/ProgressiveOverload/ascend/'), 'ascend');
    assert.equal(DeployEnv.getAppId('/ProgressiveOverload/preview/feature-x/ascend/'), 'ascend');
});

test('slugifyBranch and nsPrefix', () => {
    assert.equal(DeployEnv.slugifyBranch('MKUC/skill-and-data'), 'mkuc-skill-and-data');
    assert.equal(DeployEnv.nsPrefix(''), '');
    assert.equal(DeployEnv.nsPrefix('x'), 'preview-x:');
});

test('cache names keep legacy names on main and are isolated per preview', () => {
    assert.equal(DeployEnv.getCacheName('static', 'v73r', ''), 'po-static-v73r');
    assert.equal(DeployEnv.getCacheName('cdn', 'v73r', 'x'), 'po-x-cdn-v73r');
    assert.equal(DeployEnv.isOwnCache('po-static-v73q', ''), true);
    assert.equal(DeployEnv.isOwnCache('some-legacy-cache', ''), true);
    assert.equal(DeployEnv.isOwnCache('po-x-static-v73q', ''), false);
    assert.equal(DeployEnv.isOwnCache('po-static-static-v1', ''), false);
    assert.equal(DeployEnv.isOwnCache('po-x-cdn-v73q', 'x'), true);
    assert.equal(DeployEnv.isOwnCache('po-x-y-static-v1', 'x'), false);
    assert.equal(DeployEnv.isOwnCache('po-static-v73q', 'x'), false);
    assert.equal(DeployEnv.isOwnCache('ascend-static-v1', ''), false);
    assert.equal(DeployEnv.isOwnCache('ascend-feature-x-static-v1', 'feature-x'), false);
});

test('storage namespace isolates preview keys and is a no-op on main', () => {
    const proto = FakeStorage.prototype;
    const store = new FakeStorage();
    store.setItem('theme', 'dark');

    assert.equal(typeof DeployEnv.installStorageNamespace(proto, '')(), 'undefined');
    assert.equal(store.getItem('theme'), 'dark');

    const restore = DeployEnv.installStorageNamespace(proto, 'x');
    try {
        assert.equal(store.getItem('theme'), null);
        assert.equal(store.length, 0);
        store.setItem('a', '1');
        assert.equal(store.getItem('a'), '1');
        assert.equal(store.length, 1);
        assert.equal(store.key(0), 'a');
        store.clear();
        assert.equal(store.length, 0);
    } finally {
        restore();
    }
    assert.equal(store.getItem('theme'), 'dark');
    assert.equal(store.getItem('preview-x:a'), null);
});

test('storage event keys are un-prefixed for own namespace and null otherwise', () => {
    class FakeEvent {
        constructor(key) { this._key = key; }
        get key() { return this._key; }
    }
    const restore = DeployEnv.installStorageEventNamespace(FakeEvent.prototype, 'x');
    try {
        assert.equal(new FakeEvent('preview-x:theme').key, 'theme');
        assert.equal(new FakeEvent('theme').key, null);
        assert.equal(new FakeEvent('preview-y:theme').key, null);
    } finally {
        restore();
    }
    assert.equal(new FakeEvent('theme').key, 'theme');
});

test('auth storage shares the production session without sharing preview preferences', () => {
    const source = readFileSync(new URL('../js/deploy-env.js', import.meta.url), 'utf8');
    const sharedMap = new Map([
        ['sb-project-auth-token', 'production-session'],
        ['preview-x:sb-project-auth-token', 'old-preview-session']
    ]);
    const open = pathname => runInNewContext(`
        ${FakeStorage.toString()}
        globalThis.Storage = FakeStorage;
        globalThis.localStorage = new FakeStorage(sharedMap);
        ${source}
        ({ auth: DeployEnv.getAuthStorage(), storage: localStorage });
    `, { sharedMap, location: { pathname } });
    const main = open('/ProgressiveOverload/index.html');
    const ascend = open('/ProgressiveOverload/ascend/index.html');
    const preview = open('/ProgressiveOverload/preview/x/ascend/index.html');
    const otherPreview = open('/ProgressiveOverload/preview/y/index.html');

    for (const page of [main, ascend, preview, otherPreview]) {
        assert.equal(page.auth.getItem('sb-project-auth-token'), 'production-session');
    }
    preview.auth.setItem('sb-project-auth-token', 'refreshed-session');
    assert.equal(main.auth.getItem('sb-project-auth-token'), 'refreshed-session');
    assert.equal(otherPreview.auth.getItem('sb-project-auth-token'), 'refreshed-session');
    preview.storage.setItem('theme', 'dark');
    assert.equal(otherPreview.storage.getItem('theme'), null);
    assert.equal(main.storage.getItem('theme'), null);
    preview.storage.clear();
    assert.equal(ascend.auth.getItem('sb-project-auth-token'), 'refreshed-session');
    otherPreview.auth.removeItem('sb-project-auth-token');
    assert.equal(main.auth.getItem('sb-project-auth-token'), null);
    sharedMap.set('preview-x:sb-project-auth-token', 'preview-only-session');
    assert.equal(preview.auth.getItem('sb-project-auth-token'), null);
});

test('companion worker activation preserves similarly named preview caches', async () => {
    const worker = readFileSync(new URL('../ascend/sw.js', import.meta.url), 'utf8');
    for (const [deployId, owned, other] of [
        ['', 'ascend-main-static-vold', 'ascend-preview-main-static-vold'],
        ['x', 'ascend-preview-x-static-vold', 'ascend-preview-x-y-static-vold']
    ]) {
        const listeners = {};
        const deleted = [];
        const self = {
            addEventListener(type, handler) { listeners[type] = handler; },
            clients: { async claim() {} }
        };
        runInNewContext(worker, {
            self,
            importScripts() {},
            DeployEnv: { currentDeployId: () => deployId },
            caches: {
                async keys() { return [owned, other]; },
                async delete(key) { deleted.push(key); }
            }
        });
        let activated;
        listeners.activate({ waitUntil(promise) { activated = promise; } });
        await activated;
        assert.deepEqual(deleted, [owned]);
    }
});
