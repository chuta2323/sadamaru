/** @file layout.test.mjs @brief Regression tests for direct manipulation geometry. */
import test from "node:test";
import assert from "node:assert/strict";
import {size,flowLines,ports,nearestPort,route,snap,nextNodePosition,moveRouteHandle} from "../editor/src/domain/layout.mjs";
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
  const points=route(a,b,false,0,{fromPort:"e",toPort:"v0",points:[{x:320,y:200}]});
  assert.ok(points.some(p=>p.x===320&&p.y===200));
  assert.ok(points.slice(1).every((p,i)=>p.x===points[i].x||p.y===points[i].y));
});
test("sequence messages retain ordered horizontal positions",()=>{
  assert.equal(route(a,b,true,2,{points:[{x:0,y:0}]})[0].y,270);
  assert.equal(snap(53),60);
});

test("connected node placement respects direction and branches",()=>{
  const source={x:100,y:100,w:140,h:60},dims={w:140,h:60},center={x:170,y:130};
  assert.deepEqual(nextNodePosition(dims,[source],source,center,"TD",12000),{x:100,y:200});
  assert.deepEqual(nextNodePosition(dims,[source],source,center,"LR",12000),{x:280,y:100});
  assert.deepEqual(nextNodePosition(dims,[source],source,center,"RL",12000),{x:-80,y:100});
  assert.deepEqual(nextNodePosition(dims,[source],source,center,"BT",12000),{x:100,y:0});
  assert.deepEqual(nextNodePosition(dims,[source,{x:100,y:200,w:140,h:60}],source,center,"TD",12000),{x:280,y:200});
  assert.deepEqual(nextNodePosition(dims,[],null,center,"TD",12000),{x:100,y:100});
  assert.throws(()=>nextNodePosition(dims,[{x:0,y:0,w:140,h:60}],null,{x:70,y:30},"TD",20));
});

test("short aligned gaps use a single segment",()=>{
  const c={...a,y:a.y+a.h+10};
  assert.deepEqual(route(a,c,false,0),[ports(a).s,ports(c).n]);
});

test("segment handles shift the displayed leg without moving its endpoints",()=>{
  const original=[{x:0,y:0},{x:0,y:120}];
  assert.deepEqual(moveRouteHandle(original,0,true,60,40),[
    {x:0,y:0},{x:0,y:20},{x:60,y:20},{x:60,y:100},{x:0,y:100},{x:0,y:120}
  ]);
  assert.equal(moveRouteHandle(original,0,true,0,60),original);
  const bent=[{x:0,y:0},{x:0,y:80},{x:160,y:80},{x:160,y:160}];
  assert.deepEqual(moveRouteHandle(bent,1,true,20,40),[
    {x:0,y:0},{x:0,y:120},{x:160,y:120},{x:160,y:160}
  ]);
});
test("corner handles move the actual bend and keep other legs fixed",()=>{
  const path=[{x:0,y:0},{x:0,y:80},{x:160,y:80},{x:160,y:160},{x:240,y:160}];
  assert.deepEqual(moveRouteHandle(path,2,false,40,20),[
    {x:0,y:0},{x:0,y:100},{x:200,y:100},{x:200,y:160},{x:240,y:160}
  ]);
  const first=moveRouteHandle(path,1,false,40,20);
  assert.deepEqual(first,[{x:0,y:0},{x:0,y:20},{x:40,y:20},{x:40,y:100},{x:160,y:100},{x:160,y:160},{x:240,y:160}]);
});

test("explicit breaks preserve blank lines and increase natural dimensions",()=>{
  assert.deepEqual(flowLines("A\n\nB","process"),["A","","B"]);
  for(const [type,kind] of [["flow","process"],["class","class"],["state","state"],["sequence","participant"],["sequence","actor"]]){
    const one=size({kind,label:"A",members:["run()"]},type);
    const many=size({kind,label:"A\nB\nC\nD",members:["run()"]},type);
    assert.ok(many.h>one.h,type);
    assert.equal(many.w,one.w,type);
  }
});
