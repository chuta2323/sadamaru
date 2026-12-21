/** @file @brief Test commit/cancel and continuation decisions without DOM events. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {parse} from '../src/domain/model.ts';
import {commitInput,continueInput} from '../src/application/direct-input.ts';

test('direct input cancels empty drafts, and class member edits preserve intentional lines',()=>{
  const graph=parse('classDiagram\n class A\n A : +old()');
  let edits=0;
  const actions={edit(fn){edits++;fn(graph);return true;},commitDraft(){assert.fail('unexpected node commit');},select(){}};
  commitInput({kind:'draft',nodeKind:'class',op:'-->',from:null},'',true,true,actions);
  commitInput({kind:'node',id:'A'},'canceled',false,false,actions);
  assert.equal(edits,0);
  commitInput({kind:'node',id:'A',members:true},'+start()\n\n-stop()',true,false,actions);
  assert.equal(edits,1);
  assert.deepEqual(graph.nodes[0].members,['+start()','-stop()']);
});

test('sequence continuation reverses sender and recipient after committing the message once',()=>{
  const graph=parse('sequenceDiagram\n participant A\n participant B');
  const calls=[];
  continueInput(graph,{kind:'message',from:'A',to:'B',op:'->>'},null,'message',false,{
    finishInline(...args){calls.push(['finish',...args]);return true;},
    startMessage(...args){calls.push(['message',...args]);},
    startDraft(){assert.fail('unexpected draft');},current(){return {graph,selection:null};},error:assert.fail,
  });
  assert.deepEqual(calls,[['finish',true,true],['message','B','A']]);
});

test('ambiguous sibling source is rejected before committing input',()=>{
  const graph=parse('flowchart TD\n A --> C\n B --> C');
  let error;
  continueInput(graph,null,{kind:'node',id:'C'},'',true,{
    finishInline(){assert.fail('unexpected commit');},startMessage(){assert.fail('unexpected message');},
    startDraft(){assert.fail('unexpected draft');},current(){return {graph,selection:null};},error:value=>{error=value;},
  });
  assert.match(error.message,/接続元が複数/);
});
