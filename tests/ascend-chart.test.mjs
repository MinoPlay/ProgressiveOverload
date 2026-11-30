import test from 'node:test';
import assert from 'node:assert/strict';
import { createChartRenderer } from '../ascend/js/analytics.js';

class Node {
    constructor(tag) {
        this.tagName = tag;
        this.children = [];
        this.attributes = {};
        this.listeners = {};
        this.isConnected = true;
    }
    append(...nodes) { nodes.forEach(node => { node.parent = this; }); this.children.push(...nodes); }
    setAttribute(name, value) { this.attributes[name] = value; }
    addEventListener(name, callback) { this.listeners[name] = callback; }
    remove() { this.parent.children = this.parent.children.filter(node => node !== this); }
    replaceChildren() { this.children = []; }
    contains(node) { return this.children.includes(node); }
}

test('shared radar keeps both series, disposes instances, cancels stale draws and retries errors', async t => {
    const previous = { document: globalThis.document, window: globalThis.window, getComputedStyle: globalThis.getComputedStyle };
    const instances = [];
    let fail = false;
    class Chart {
        constructor(canvas, config) {
            if (fail) throw new Error('Chart unavailable');
            this.canvas = canvas;
            this.config = config;
            instances.push(this);
        }
        destroy() { this.destroyed = true; }
    }
    globalThis.document = { createElement: tag => new Node(tag) };
    globalThis.window = { Chart };
    globalThis.getComputedStyle = () => ({ getPropertyValue: () => '#ffffff' });
    t.after(() => Object.assign(globalThis, previous));
    const renderer = createChartRenderer({ root: new Node('main') });
    const host = new Node('div');
    const draw = () => renderer.draw(host, 'radar', ['Chest', 'Back'], [
        { label: 'Sessions', values: [2, 1] }, { label: 'Exercises', values: [3, 1] }
    ], { radar: true });
    await draw();
    assert.deepEqual(instances[0].config.data.datasets.map(series => series.data), [[2, 1], [3, 1]]);
    assert.match(instances[0].canvas.attributes['aria-label'], /Sessions, Exercises/);
    renderer.dispose();
    assert.equal(instances[0].destroyed, true);
    const pending = draw();
    renderer.dispose();
    await pending;
    assert.equal(instances.length, 1);
    host.replaceChildren();
    fail = true;
    await draw();
    assert.equal(host.children.some(node => node.attributes.role === 'alert' && node.textContent === 'Chart unavailable'), true);
    fail = false;
    await host.children.find(node => node.tagName === 'button').listeners.click();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(instances.length, 2);
    renderer.dispose();
    assert.equal(instances[1].destroyed, true);
});
