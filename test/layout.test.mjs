/** @file layout.test.mjs @brief Regression tests for direct manipulation geometry. */
import test from "node:test";
import assert from "node:assert/strict";
import {ports,nearestPort,route,snap,nextNodePosition} from "../layout.mjs";
const a={x:100,y:100,w:140,h:60,node:{kind:"process"}};
const b={x:400,y:300,w:140,h:60,node:{kind:"decision"}};
test("rectangle and diamond expose eight outline ports",()=>{
  assert.equal(Object.keys(ports(a)).length,8);
  assert.equal(Object.keys(ports(b)).length,8);
  assert.deepEqual(ports(a).e,{x:240,y:130});
  assert.deepEqual(ports(b).v0,{x:470,y:300});
  assert.equal(nearestPort(b,{x:470,y:299}),"v0");
});
test("fixed endpoints follow the node outline",()=>{
  const p=route(a,b,false,0,{fromPort:"e",toPort:"v0"});
  assert.deepEqual(p[0],ports(a).e);
  assert.deepEqual(p.at(-1),ports(b).v0);
});
test("straight and manually bent routes preserve endpoints",()=>{
  assert.equal(route(a,b,false,0,{mode:"straight"}).length,2);
  assert.deepEqual(route(a,b,false,0,{fromPort:"e",toPort:"v0",points:[{x:320,y:200}]})[1],{x:320,y:200});
});
test("sequence messages retain ordered horizontal positions",()=>{
  assert.equal(route(a,b,true,2,{points:[{x:0,y:0}]})[0].y,270);
  assert.equal(snap(53),60);
});

test("connected node placement respects direction and branches",()=>{
  const source={x:100,y:100,w:140,h:60},dims={w:140,h:60},center={x:170,y:130};
  assert.deepEqual(nextNodePosition(dims,[source],source,center,"TD",12000),{x:100,y:220});
  assert.deepEqual(nextNodePosition(dims,[source],source,center,"LR",12000),{x:300,y:100});
  assert.deepEqual(nextNodePosition(dims,[source],source,center,"RL",12000),{x:-100,y:100});
  assert.deepEqual(nextNodePosition(dims,[source],source,center,"BT",12000),{x:100,y:-20});
  assert.deepEqual(nextNodePosition(dims,[source,{x:100,y:220,w:140,h:60}],source,center,"TD",12000),{x:300,y:220});
  assert.deepEqual(nextNodePosition(dims,[],null,center,"TD",12000),{x:100,y:100});
  assert.throws(()=>nextNodePosition(dims,[{x:0,y:0,w:140,h:60}],null,{x:70,y:30},"TD",20));
});
