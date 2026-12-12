/** @file model.test.mjs @brief Basic Mermaid round-trip and loss prevention. */
import test from "node:test";
import assert from "node:assert/strict";
import {TYPES,parse,serialize,example,newId,detectType} from "../model.mjs";
for(const type of Object.keys(TYPES)){
  test(type+" round trip",()=>{
    const graph=parse(example(type)),next=parse(serialize(graph));
    assert.deepEqual(next.nodes,graph.nodes);
    assert.deepEqual(next.edges,graph.edges);
  });
}
test("unknown constructs are not discarded",()=>{
  for(const source of ["flowchart TD\nsubgraph A\nB --> C\nend","sequenceDiagram\nloop x\nA->>B: msg\nend","classDiagram\nclass A {\n+foo()","stateDiagram-v2\nstate A {","usecase-beta\nsystemBoundary \"A\"\nend"]){assert.throws(()=>parse(source));}
});
test("unique ID",()=>{assert.equal(newId(parse("flowchart TD\nN1[A]"),"process"),"N2");});
test("frontmatter is detectable but not GUI-editable",()=>{const s="---\nconfig:\n  layout: elk\n---\nflowchart TD\nA --> B";assert.equal(detectType(s),"flow");assert.throws(()=>parse(s));});

test("reserved object keys and chained edges are not accepted by graphical parser",()=>{assert.throws(()=>parse("flowchart TD\n__proto__[A]"));assert.throws(()=>parse("flowchart TD\nA --> B --> C"));});
test("empty sequence messages remain source-only",()=>{assert.throws(()=>parse("sequenceDiagram\nA->>B:"));});


test("isolated state pseudonodes survive Mermaid round trip",()=>{
  const graph=parse("stateDiagram-v2\n %% sadamaru: start\n %% sadamaru: end");
  assert.equal(graph.nodes.length,2);
  assert.deepEqual(parse(serialize(graph)),graph);
});
