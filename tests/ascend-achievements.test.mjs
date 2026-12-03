import test from 'node:test';
import assert from 'node:assert/strict';
import { getAchievementRows, createAchievementsView } from '../ascend/js/achievements.js';

class Node {
    constructor(tag) {
        this.tagName = tag;
        this.children = [];
        this.listeners = {};
        this.attributes = {};
        this.style = {};
        this.classList = { add: name => { this.className = `${this.className || ''} ${name}`; } };
        this.ownText = '';
    }
    set textContent(value) { this.ownText = value; this.children = []; }
    get textContent() { return this.ownText + this.children.map(node => node.textContent).join(' '); }
    setAttribute(name, value) { this.attributes[name] = value; }
    addEventListener(name, callback) { this.listeners[name] = callback; }
    append(...nodes) { nodes.forEach(node => { node.parent = this; }); this.children.push(...nodes); }
    replaceChildren(...nodes) { this.children = []; this.ownText = ''; this.append(...nodes); }
    remove() { this.parent.children = this.parent.children.filter(node => node !== this); }
    showModal() { this.open = true; }
    focus() { globalThis.document.activeElement = this; }
    close() { this.open = false; this.listeners.close?.(); }
    async click() { if (!this.disabled) await this.listeners.click?.(); }
}

function find(root, predicate) {
    return [root, ...root.children.flatMap(child => find(child, predicate))].filter(predicate);
}

const catalog = [
    { key: 'first-workout', name: 'Strong start', category: 'training', target: 1, xp: 100, essence: 1, description: 'Complete your first training day.' },
    { key: 'ten-training-days', name: 'Returning hunter', category: 'training', target: 10, xp: 250, essence: 3, description: 'Train on ten days.' }
];
const summary = {
    rulesVersion: 'v2', catalog, achievementProgress: [
        { key: 'first-workout', progress: 1, target: 1, earnedDate: '2026-01-01' },
        { key: 'ten-training-days', progress: 3, target: 10, earnedDate: null }
    ],
    earnedAchievements: [], achievementXp: 0, essenceBalance: 0, essenceHistory: [],
    unlockedTitles: [], equippedTitle: null
};

test('projected unlocks never become earned achievement rows', () => {
    const rows = getAchievementRows(summary);
    assert.equal(rows[0].earnedDate, null);
    assert.equal(rows[0].projected, true);
    assert.equal(rows[1].progress, 3);
    const earned = getAchievementRows({ ...summary, earnedAchievements: [{ key: 'first-workout', earnedDate: '2026-01-01' }] });
    assert.equal(earned[0].earnedDate, '2026-01-01');
    assert.equal(earned[0].projected, false);
    assert.throws(() => getAchievementRows({}), /update|contract/i);
});

test('achievements overview, locked filter and details distinguish earned and projected rewards', async t => {
    const previousDocument = globalThis.document;
    globalThis.document = { body: new Node('body'), createElement: tag => new Node(tag) };
    t.after(() => { globalThis.document = previousDocument; });
    const root = new Node('main');
    const view = createAchievementsView({ root, getSummary: () => summary, getStatus: () => 'ready',
        getError: () => '', onRetry: () => {}, onAcceptRules: () => {}, onEquipTitle: () => {} });
    view.render();
    assert.match(root.textContent, /Achievements/);
    assert.match(root.textContent, /0 \/ 2/);
    assert.match(root.textContent, /Awaiting history review/);
    await find(root, node => node.tagName === 'button' && node.ownText === 'Locked')[0].click();
    const card = find(root, node => node.tagName === 'button' && node.textContent.includes('Returning hunter'))[0];
    await card.click();
    assert.match(document.body.textContent, /3 \/ 10/);
    assert.match(document.body.textContent, /250 XP/);
    assert.match(document.body.textContent, /Locked/);
});

test('rules acceptance uses the reviewed fingerprint and exposes server failures without awarding rewards', async t => {
    const previousDocument = globalThis.document;
    globalThis.document = { body: new Node('body'), createElement: tag => new Node(tag) };
    t.after(() => { globalThis.document = previousDocument; });
    const root = new Node('main');
    let received;
    const currentXp = 28950;
    const projectedXp = 29601;
    const view = createAchievementsView({ root,
        getSummary: () => ({ ...summary, rulesReview: {
            fingerprint: 'review-123', currentXp, projectedXp,
            achievements: [{ key: 'first-workout', xp: 100, essence: 1 }],
            essenceBalance: 1, unlockedTitles: []
        } }),
        getStatus: () => 'ready', getError: () => '', onRetry: () => {}, onEquipTitle: () => {},
        onAcceptRules: async fingerprint => { received = fingerprint; throw new Error('History changed; refresh the preview.'); }
    });
    view.render();
    assert.ok(root.textContent.includes(`${currentXp.toLocaleString()} → ${projectedXp.toLocaleString()} XP`));
    assert.match(root.textContent, /LV 98 S → LV 100 National/);
    await find(root, node => node.tagName === 'button' && node.ownText === 'Accept reviewed rewards')[0].click();
    assert.equal(received, 'review-123');
    assert.match(root.textContent, /History changed; refresh the preview/);
    assert.match(root.textContent, /0 \/ 2/);
});

test('loading and failed requests never display zero-reward success states', async t => {
    const previousDocument = globalThis.document;
    globalThis.document = { body: new Node('body'), createElement: tag => new Node(tag) };
    t.after(() => { globalThis.document = previousDocument; });
    const root = new Node('main');
    let status = 'loading';
    const view = createAchievementsView({ root, getSummary: () => null, getStatus: () => status,
        getError: () => 'Offline', onRetry: () => { status = 'loading'; view.render(); },
        onAcceptRules: () => {}, onEquipTitle: () => {} });
    view.render();
    assert.match(root.textContent, /Loading achievements/);
    assert.doesNotMatch(root.textContent, /Essence crystals/);
    status = 'error';
    view.render();
    assert.match(root.textContent, /Could not load achievements: Offline/);
    await find(root, node => node.tagName === 'button' && node.ownText === 'Retry')[0].click();
    assert.match(root.textContent, /Loading achievements/);
});

test('eligible titles equip and clear using category IDs and details restore focus after rerender', async t => {
    const previousDocument = globalThis.document;
    globalThis.document = { body: new Node('body'), createElement: tag => new Node(tag) };
    t.after(() => { globalThis.document = previousDocument; });
    const root = new Node('main');
    let data = { ...summary, earnedAchievements: [{ key: 'first-workout', earnedDate: '2026-01-01' }],
        unlockedTitles: ['training'], equippedTitle: null };
    const changes = [];
    const view = createAchievementsView({ root, getSummary: () => data, getStatus: () => 'ready',
        getError: () => '', onRetry: () => {}, onAcceptRules: () => {},
        onEquipTitle: async title => { changes.push(title); data = { ...data, equippedTitle: title }; }
    });
    view.render();
    await find(root, node => node.tagName === 'button' && node.textContent.includes('Strong start'))[0].click();
    await find(document.body, node => node.tagName === 'button' && node.ownText === 'Equip Iron resolve')[0].click();
    assert.match(root.textContent, /Title · Iron resolve/);
    await find(document.body, node => node.tagName === 'button' && node.ownText === 'Clear title')[0].click();
    assert.deepEqual(changes, ['training', null]);
    await find(document.body, node => node.tagName === 'button' && node.attributes['aria-label'] === 'Close dialog')[0].click();
    assert.equal(document.activeElement.tagName, 'button');
    assert.match(document.activeElement.textContent, /Strong start/);
});
