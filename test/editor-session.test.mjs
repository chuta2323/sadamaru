/** @file @brief Verify document transactions without a browser or a VS Code instance. */
import assert from 'node:assert/strict';
import test from 'node:test';
import {EditorSession} from '../src/application/editor-session.ts';
import {parse} from '../src/domain/model.ts';
import {remapRelations} from '../src/domain/relation-geometry.ts';
import {reconcileTransitionNotes} from '../src/application/transition-notes.ts';

function fixture(mode='browser') {
  const updates=[], history=[], errors=[];
  let graph;
  const session=new EditorSession({
    mode, update:value=>updates.push(value), history:direction=>history.push(direction),
  },{
    refresh(parsed,error) {
      if (error) graph=null;
      else {
        try {
          graph=parsed??parse(session.document.source);
          session.recordGraph(graph);
        } catch { graph=null; }
      }
      session.persist();
    },
    changed(){}, sourceError:message=>errors.push(message), editError:error=>errors.push(error),
  });
  const initial={version:3,source:'flowchart TD\n A -->|one| B\n A -->|two| B',positions:{},labels:{e0:{x:1,y:2},e1:{x:3,y:4}},routes:{e0:{mode:'straight'}},extra:{keep:true}};
  session.load(JSON.stringify(initial),false,()=>session.recordGraph(graph=parse(session.document.source)));
  return {session,updates,history,errors,initial,getGraph:()=>graph};
}

test('source transaction is one undo step and preserves parallel geometry through invalid source',()=>{
  const {session,initial,updates}=fixture();
  assert.equal(updates.length,0);
  session.changeSource('unsupported source');session.flush();
  assert.equal(session.document.source,'unsupported source');
  session.changeSource(initial.source.replace('one','renamed'));session.flush();
  assert.deepEqual({...session.document.labels},initial.labels);
  assert.deepEqual({...session.document.routes},initial.routes);
  const saved=session.snapshot();
  session.restore('undo',()=>{},()=>{});
  assert.equal(session.document.source,'unsupported source');
  session.restore('undo',()=>{},()=>{});
  assert.deepEqual(JSON.parse(session.snapshot()),initial);
  assert.equal(session.canUndo,false);
  session.restore('redo',()=>{},()=>{});
  session.restore('redo',()=>{},()=>{});
  assert.equal(session.snapshot(),saved);
  session.dispose();
});

test('hosted history stays native, pending source rejects authoritative replacement, and dispose cancels input',async()=>{
  const {session,updates,history,initial}=fixture('vscode');
  session.changeSource(initial.source+'\n C');
  assert.throws(()=>session.load(JSON.stringify(initial),false,()=>{}),/確定/);
  session.restore('undo',()=>{},()=>assert.fail('browser history must not run'));
  assert.equal(updates.length,1);
  assert.deepEqual(history,['undo']);
  session.persist();
  assert.equal(updates.length,1);
  session.changeSource('never commit');session.dispose();
  await new Promise(resolve=>setTimeout(resolve,250));
  assert.equal(updates.length,1);
});

test('rejected GUI transaction restores document and view without adding history',()=>{
  const {session,getGraph,initial,errors}=fixture();
  let rolledBack=false;
  assert.equal(session.edit(getGraph(),()=>[['A',{x:10,y:20}]],()=>{
    session.document.labels.e0={x:90,y:90};
    throw Error('invalid');
  },()=>{rolledBack=true;}),false);
  assert.equal(rolledBack,true);
  assert.equal(errors.length,1);
  assert.deepEqual(JSON.parse(session.snapshot()),initial);
  assert.equal(session.canUndo,false);
});

test('relation matching does not attach old geometry to ambiguous renamed parallels',()=>{
  const before=parse('flowchart TD\n A -->|one| B\n A -->|two| B');
  const after=parse('flowchart TD\n A -->|three| B\n A -->|four| B');
  const geometry={labels:{e0:{x:1,y:2},e1:{x:3,y:4}},routes:{e0:{mode:'straight'}}};
  const result=remapRelations(before,after,geometry);
  assert.deepEqual({...result.labels},{});
  assert.deepEqual({...result.routes},{});
  assert.equal(geometry.labels.e1.x,3);
});

test('reconciliation detaches missing events without mutating the saved annotation input',()=>{
  const original=[{from:'A',event:'go',stateName:'A',text:'note',detached:false}];
  const notes=reconcileTransitionNotes(original,parse('stateDiagram-v2\n A --> B : stop'));
  assert.equal(notes[0].detached,true);
  assert.equal(original[0].detached,false);
});

test('table note revision rejects stale edits without overwriting the newer document',()=>{
  const {session}=fixture();
  const revision=session.snapshot();
  session.changeSource('stateDiagram-v2\n A --> B : go');session.flush();
  const updated=session.snapshot();
  assert.throws(()=>session.saveNote({from:'A',event:'go',stateName:'A',index:-1},'note',revision),/更新/);
  assert.equal(session.snapshot(),updated);
  session.saveNote({from:'A',event:'go',stateName:'A',index:-1},'note',updated);
  assert.equal(session.document.transitionNotes[0].text,'note');
  session.restore('undo',()=>{},()=>{});
  assert.equal(session.snapshot(),updated);
});
