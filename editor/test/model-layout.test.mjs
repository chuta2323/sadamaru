/** @file @brief Smoke-test the reused parser and layout under the new module boundary. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {parse, serialize, example, transitionTable} from '../src/domain/model.mjs';
import {autoLayout} from '../src/domain/layout.mjs';

for (const type of ['flow', 'class', 'state', 'sequence']) {
  test(type + ' round trips and produces a layout', () => {
    const graph = parse(example(type));
    const roundTrip = parse(serialize(graph));
    assert.equal(roundTrip.type, type);
    assert.deepEqual(roundTrip.nodes, graph.nodes);
    assert.deepEqual(roundTrip.edges, graph.edges);
    if (type !== 'sequence') assert.equal(autoLayout(roundTrip).size, graph.nodes.length);
    if (type === 'state') assert.ok(transitionTable(roundTrip).rows.length);
  });
}
