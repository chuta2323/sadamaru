/** @file @brief Smoke-test the reused parser and layout under the new module boundary. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {parse, serialize, example, transitionTable} from '../src/domain/model.ts';
import {autoLayout, route, recordSegments} from '../src/domain/layout.ts';
import {createDiagramGeometry} from '../src/engine/diagram-geometry.ts';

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

test('incremental routing matches recomputation for bends, diagonals, loops and obstacles', () => {
  const a = {x:0,y:0,w:120,h:40}, b = {...a,y:160}, c = {...a,x:180,y:80};
  const obstacles = [a,b,c,{...a,y:80}];
  const paths = [], previous = [];
  for (const [from,to,geometry] of [[a,c,{mode:'straight'}], [a,b,{}], [b,a,{points:[{x:160,y:120}]}], [c,c,{}], [a,b,{}]]) {
    const path = route(from,to,false,paths.length,geometry,obstacles,paths);
    assert.deepEqual(route(from,to,false,paths.length,geometry,obstacles,undefined,previous),path);
    recordSegments(previous,path);
    paths.push(path);
  }
});

/** @brief A fully positioned diagram may later need automatic layout after a reset or partial import. */
test('restoring saved positions does not prevent later automatic layout', () => {
  const graph = parse('flowchart TD\n A --> B');
  const geometry = createDiagramGeometry();
  const saved = {A: {x: 220, y: 400}, B: {x: 100, y: 60}};
  const automatic = autoLayout(graph);
  const restored = geometry.rectangles(graph, saved);
  assert.equal(restored.get('A').x, saved.A.x);
  assert.equal(restored.get('B').y, saved.B.y);
  const partial = geometry.rectangles(graph, {A: saved.A});
  assert.equal(partial.get('A').x, saved.A.x);
  assert.equal(partial.get('B').y, automatic.get('B').y);
  const reset = geometry.rectangles(graph, {});
  assert.deepEqual(reset, createDiagramGeometry().rectangles(graph, {}));
  assert.deepEqual(geometry.rectangles(graph, saved), restored);
});
