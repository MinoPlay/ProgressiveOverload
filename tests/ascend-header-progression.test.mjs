import test from 'node:test';
import assert from 'node:assert/strict';
import { renderHeaderProgression } from '../ascend/js/header-progression.js';

class Node {
    constructor(tag) {
        this.tagName = tag;
        this.children = [];
        this.attributes = {};
        this.style = {};
        this.ownText = '';
    }
    set textContent(value) { this.ownText = value; this.children = []; }
    get textContent() { return [this.ownText, ...this.children.map(node => node.textContent)].filter(Boolean).join(' '); }
    setAttribute(name, value) { this.attributes[name] = value; }
    append(...nodes) { this.children.push(...nodes); }
    replaceChildren(...nodes) { this.children = []; this.ownText = ''; this.append(...nodes); }
}

globalThis.document = { createElement: tag => new Node(tag) };

function find(root, predicate) {
    return [root, ...root.children.flatMap(child => find(child, predicate))].filter(predicate);
}

test('header shows level, rank and next-level XP from confirmed XP only', () => {
    const container = new Node('div');
    renderHeaderProgression(container, 'ready', { activeXp: 0, projectedXp: 5000 });
    assert.match(container.textContent, /LV 1 E RANK 0 \/ 250 XP/);
    const [bar] = find(container, node => node.attributes.role === 'progressbar');
    assert.equal(bar.attributes['aria-valuenow'], '0');
    assert.equal(bar.attributes['aria-valuemax'], '250');
    assert.equal(bar.attributes['aria-label'], 'Progress to level 2');
});

test('header shows loading and unavailable states without a progress bar', () => {
    const container = new Node('div');
    renderHeaderProgression(container, 'loading', null);
    assert.equal(container.textContent, 'Loading progression…');
    renderHeaderProgression(container, 'error', { activeXp: 999 });
    assert.equal(container.textContent, 'Progression unavailable');
    assert.equal(find(container, node => node.attributes.role === 'progressbar').length, 0);
});
