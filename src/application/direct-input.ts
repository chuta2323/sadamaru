/** @file @brief Rules for direct text input, shape continuation and sequence messages. */
import {NODE_TYPES, type Graph} from '../domain/model.ts';

export interface PendingNode {kind:"draft";from:string|null;nodeKind:string;op:string}
export interface PendingMessage {kind:"message";from:string;to:string;op:string}
export interface InputSelection {kind:"node"|"edge";id:string}
export type InputTarget = (PendingNode|PendingMessage|InputSelection)&{members?:boolean};

interface InputActions {
  edit(change:(graph:Graph)=>void):boolean;
  commitDraft(draft:PendingNode,label:string):boolean;
  select(selection:InputSelection):void;
}

interface Continuation {
  finishInline(commit:boolean,retry?:boolean):boolean;
  startDraft(from?:string|null,kind?:string|null):void;
  startMessage(from:string,to?:string|null):void;
  current():{graph:Graph|null; selection:InputSelection|null};
  error(error:unknown):void;
}

/** @brief Apply text as a single validated graph edit, or discard a canceled draft. */
export function commitInput(target:InputTarget,value:string,commit:boolean,retry:boolean,actions:InputActions){
  let success=true;
  if(commit){
    if(target.kind==="message"){
      if(value.trim()){
        success=actions.edit(g=>{const id="e"+g.edges.length;g.edges.push({id,from:target.from,to:target.to,op:target.op,label:value.trim()});actions.select({kind:"edge",id});});
      }
    }else if(target.kind==="draft"){
      if(["start","end"].includes(target.nodeKind)?retry:!!value.trim()){
        success=actions.commitDraft(target,value.trim());
      }
    }else{
      success=actions.edit(g=>{
        const item=(target.kind==="node"?g.nodes:g.edges).find(n=>n.id===target.id);
        if(item&&!("kind" in item && ["start","end"].includes(item.kind))){
          if(target.members&&"members" in item){item.members=value.split(/\r?\n/).filter(line=>line.trim());}
          else{item.label=value;}
        }
      });
    }
  }
  return success;
}

/** @brief Return shapes representable by the current Mermaid transition structure.
 * @param [in] from Draft connection source.
 * @param [in] id Existing node ID.
 * @return Available kinds.
 */
export function availableKinds(graph: Graph | null, from: string | null, id: string | null = null){
  if (!graph) return [];
  if(graph.type!=="state")return Object.keys(NODE_TYPES[graph.type]);
  const kinds=["state"],node=graph.nodes.find(n=>n.id===id),origin=graph.nodes.find(n=>n.id===from);
  for(const kind of ["start","end"]){
    if(node&&graph.nodes.some(n=>n.kind===kind&&n.id!==id))continue;
    const incoming=graph.edges.filter(e=>e.to===id),outgoing=graph.edges.filter(e=>e.from===id);
    const valid=node?(kind==="start"?!incoming.length:!outgoing.length):!origin||origin.kind==="state";
    if(valid||node?.kind===kind){
      kinds.push(kind);
    }
  }
  return kinds;
}
/** @brief Determine an unambiguous incoming source for a sibling addition.
 * @param [in] id Node ID.
 * @return Source ID or null; throws for ambiguous incoming edges.
 */
function branchSource(graph:Graph,id: string){
  const parents=[...new Set(graph.edges.filter(e=>e.to===id&&e.from!==id).map(e=>e.from))];
  if(parents.length>1)throw Error("接続元が複数あります。分岐元を選択してEnterを押してください。");
  return parents[0]??null;
}
/** @brief Continue from the current node, or create a sibling from its source.
 * @param [in] branch Add a sibling instead of a successor.
 */
export function continueInput(graph:Graph, inline:InputTarget|null, selection:InputSelection|null, value:string, branch:boolean, actions:Continuation){
  if(inline?.members)return;
  if(graph.type==="sequence"&&branch){
    if(actions.finishInline(true,true)){actions.startDraft(null);}
    return;
  }
  if(graph.type==="sequence"&&!branch){
    if(inline?.kind==="message"){
      const previous=inline;
      if(!value.trim()){actions.finishInline(false);return;}
      if(actions.finishInline(true,true)){actions.startMessage(previous.to,previous.from);}
      return;
    }
    if(inline?.kind==="edge"){
      const id = inline.id;
      const previous=graph.edges.find(e=>e.id===id);
      if(actions.finishInline(true,true)&&previous){actions.startMessage(previous.to,previous.from);}
      return;
    }
    if(inline?.kind!=="draft"&&selection){
      const previous=selection.kind==="edge"?graph.edges.find(e=>e.id===selection?.id):null;
      const from=previous?.to??(selection.kind==="node"?selection.id:null);
      if(from&&graph.nodes.length>=2&&actions.finishInline(true,true)){actions.startMessage(from,previous?.from);return;}
    }
  }
  if(inline?.kind==="message"){actions.finishInline(false);return;}
  if(inline?.kind==="edge"){actions.finishInline(true);return;}
  const pending=inline?.kind==="draft"?inline:null;
  const selected=selection?.kind==="node"?selection.id:null;
  if(!pending&&!selected&&graph.nodes.length&&selection?.kind==="edge")return;
  let from;
  try{
    if(branch){from=pending?pending.from:selected?branchSource(graph,selected):null;}
  }catch(error){
    actions.error(error);return;
  }
  if(pending&&!["start","end"].includes(pending.nodeKind)&&!value.trim()){
    if(branch){
      actions.finishInline(false);actions.startDraft(from,pending.nodeKind);
    }else{
      actions.finishInline(false);
    }
    return;
  }
  if(!actions.finishInline(true,true))return;
  const current=actions.current();
  if(!current.graph)return;
  graph=current.graph;selection=current.selection;
  if(pending?.nodeKind==="end")return;
  if(pending?.nodeKind==="start"&&pending.from)return;
  if(!branch){from=selection?.kind==="node"?selection.id:null;}
  const committed=selection?.kind==="node"?graph.nodes.find(n=>n.id===selection?.id):null;
  const kind=pending?.nodeKind==="start"?"state":pending?.nodeKind??committed?.kind;
  if(graph.type==="sequence"&&graph.nodes.length>=2&&from){actions.startMessage(from);return;}
  actions.startDraft(graph.type==="sequence"?null:from,kind);
}
