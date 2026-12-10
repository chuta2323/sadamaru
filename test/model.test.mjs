/** @file model.test.mjs @brief Basic Mermaid round-trip and loss prevention. */
import test from "node:test";
import assert from "node:assert/strict";
import {TYPES,parse,serialize,example,newId,detectType,parseCommand} from "../model.mjs";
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

test("command prefixes and validation",()=>{
  for(const [input,kind,label] of [["取得","process","取得"],[" ? 判定 ","decision","判定"],["@開始","terminal","開始"],[">結果","io","結果"]]){
    assert.deepEqual(parseCommand(input),{kind,label});
  }
  for(const input of ["","?","@",">","[]","a --> b",'"invalid"']){
    assert.throws(()=>parseCommand(input));
  }
});
