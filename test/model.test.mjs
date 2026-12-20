/** @file model.test.mjs @brief Basic Mermaid round-trip and loss prevention. */
import test from "node:test";
import assert from "node:assert/strict";
import {TYPES,parse,serialize,example,newId,detectType,transitionEvent,transitionTable,transitionCell,transitionCsv} from "../editor/src/domain/model.mjs";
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

test("large supported diagrams round-trip without losing duplicate relations",()=>{
  const source="classDiagram\n"+Array.from({length:120},(_,i)=>" class N"+i).join("\n")+"\n"+Array.from({length:400},(_,i)=>" N"+(i%120)+" --> N"+((i+1)%120)+" : same").join("\n");
  const graph=parse(source);
  assert.equal(graph.nodes.length,120);
  assert.equal(graph.edges.length,400);
  assert.deepEqual(parse(serialize(graph)),graph);
});

test("multiline labels round trip for every diagram family",()=>{
  for(const type of Object.keys(TYPES)){
    const graph=parse(example(type)),node=graph.nodes.find(n=>!["start","end"].includes(n.kind));
    node.label="Alpha\nBeta\n\nGamma";graph.edges[0].label="One\nTwo";
    const code=serialize(graph),next=parse(code);
    assert.match(code,/Alpha<br\/>Beta<br\/><br\/>Gamma/);
    assert.deepEqual(next.nodes,graph.nodes);assert.deepEqual(next.edges,graph.edges);
  }
});
test("only explicit line break tags are accepted in source labels",()=>{
  assert.equal(parse('flowchart TD\n A["A<br>B<BR />C"]').nodes[0].label,"A\nB\nC");
  assert.throws(()=>parse('flowchart TD\n A["A<img src=x>"]'));
  const graph=parse(example("flow"));graph.nodes[0].label="A<br/>B";
  assert.throws(()=>serialize(graph));
});

test("state table preserves parallel transitions, guards, actions and undefined cells",()=>{
  const graph=parse('stateDiagram-v2\n [*] --> A\n A --> B : start [ready] / init()\n A --> C : start [fault] / report()\n B --> A : stop\n C --> C : reset\n C --> [*]');
  const table=transitionTable(graph);
  assert.deepEqual(table.events,["","start","stop","reset"]);
  assert.equal(table.rows[0].id,"__start");
  assert.ok(!table.rows.some(r=>r.kind==="end"));
  assert.equal(transitionCell(table,"A","start"),"B\nstart [ready] / init()\n\nC\nstart [fault] / report()");
  assert.equal(transitionCell(table,"A","stop"),"—");
  assert.equal(transitionCell(table,"C","reset"),"C");
  assert.equal(transitionCell(table,"C",""),"終了");
  assert.equal(transitionEvent("a/b"),"a/b");
  assert.equal(transitionEvent("[ready]"),"");
});
test("state table CSV includes notes and escapes spreadsheet formulas",()=>{
  const graph=parse('stateDiagram-v2\n state "=1+1" as A\n A --> B : start');
  const table=transitionTable(graph),notes=new Map([[JSON.stringify(["A","start"]),'detail, "quoted"\nnext']]);
  const csv=transitionCsv(table,notes);
  assert.ok(csv.startsWith("\uFEFF"));
  assert.match(csv,/"'=1\+1"/);
  assert.match(csv,/補足: detail, ""quoted""\nnext/);
});
