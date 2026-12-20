/** @file @brief Smoke-test the reused parser and layout under the new module boundary. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {parse, serialize, example, transitionTable} from '../src/domain/model.mjs';
import {autoLayout, route, recordSegments} from '../src/domain/layout.mjs';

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
