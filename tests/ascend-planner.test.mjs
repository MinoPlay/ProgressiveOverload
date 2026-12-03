import test from 'node:test';
import assert from 'node:assert/strict';

import { linkGroups, unlinkGroup } from '../ascend/js/planner.js';

test('two adjacent singles can be linked and then separated without losing exercises', () => {
    const groups = [
        { id: 'one', type: 'single', exerciseIds: ['press'] },
        { id: 'two', type: 'single', exerciseIds: ['pull'] }
    ];
    const linked = linkGroups(groups, 0);
    assert.deepEqual(linked, [{ id: 'one', type: 'superset', exerciseIds: ['press', 'pull'] }]);
    assert.deepEqual(unlinkGroup(linked, 0, 'new-group'), [
        { id: 'one', type: 'single', exerciseIds: ['press'] },
        { id: 'new-group', type: 'single', exerciseIds: ['pull'] }
    ]);
    assert.equal(groups.length, 2);
});

test('linking the same exercise to itself is rejected', () => {
    assert.throws(() => linkGroups([
        { id: 'one', type: 'single', exerciseIds: ['press'] },
        { id: 'two', type: 'single', exerciseIds: ['press'] }
    ], 0), /different/i);
});
