/** @file @brief Mermaid source editing, direct manipulation, persistence and export. */
import {TYPES,NODE_TYPES,EDGE_TYPES,parse,newId,detectType,transitionTable,transitionCsv} from "../domain/model.ts";
import {snap,size,route,midpoint,ports,nearestPort,nextNodePosition} from "../domain/layout.ts";
import {EditorSession, emptyProject} from "../application/editor-session.ts";
import {MAX_SOURCE, MAX_COORD, readProject as project} from "../domain/project.ts";
import {createDiagramGeometry, sequenceRows} from "./diagram-geometry.ts";
import {drawGraph, svg} from "./diagram-svg.ts";
import {createDrawingPainter} from "./drawing-painter.ts";
import {bindPointerGestures, screenPoint, clamp, setRoute} from "./pointer-gestures.ts";
import {createPreview} from "./mermaid-preview.ts";
import type {DiagramType, Graph} from '../domain/model.ts';
import type {Point, Rectangle} from '../domain/layout.ts';
import type {View, Draft, Message, Inline, PortHit} from './interaction-types.ts';
import type {PlacedNode} from './diagram-geometry.ts';
import type {Selection} from './diagram-svg.ts';
import type {NoteTarget} from '../application/transition-notes.ts';
import type {EditorHost} from '../platform/types.ts';

import {initialContext, type ContextActions, type TableView, type WorkspaceCommands, type WorkspaceMenu, type WorkspaceMode, type WorkspaceView} from '../application/workspace-view.ts';

/** @brief SVG image and its unscaled drawing dimensions. */
interface Drawing {source: string; w: number; h: number}

const NODE_NAMES: Record<DiagramType, Record<string, string>> = NODE_TYPES;
const EDGE_NAMES: Record<DiagramType, Record<string, string>> = EDGE_TYPES;

/** @brief Convert an exception to user-facing text.
 * @param [in] error Caught exception.
 * @return Message.
 */
function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

/** @brief Controls whose native APIs are used by the drawing controller. */
interface Controls {
  closeHelp: HTMLButtonElement;
  duplicate: HTMLButtonElement;
  edgeMenu: HTMLButtonElement;
  exportMenu: HTMLButtonElement;
  fit: HTMLButtonElement;
  helpDialog: HTMLDialogElement;
  inlineText: HTMLTextAreaElement;
  messageTarget: HTMLSelectElement;
  minus: HTMLButtonElement;
  new: HTMLButtonElement;
  nodeWell: HTMLButtonElement;
  official: HTMLIFrameElement;
  open: HTMLButtonElement;
  plus: HTMLButtonElement;
  pngCopy: HTMLButtonElement;
  remove: HTMLButtonElement;
  reset: HTMLButtonElement;
  routeIcon: SVGPathElement;
  routeToggle: HTMLButtonElement;
  save: HTMLButtonElement;
  shapeMenu: HTMLButtonElement;
  shortcutHelp: HTMLButtonElement;
  sourceSave: HTMLButtonElement;
  svgSave: HTMLButtonElement;
  tableCsv: HTMLButtonElement;
  zoom: HTMLButtonElement;
}
/** @brief Connect drawing interactions to the shared React workspace and selected host.
 * @param [in] root Mounted workspace.
 * @param [in] canvas Dedicated SVG surface owned by the renderer.
 * @param [in] host Browser or VS Code adapter.
 * @param [in] publishView Notify React of source and toolbar state changes.
 * @return Commands and lifecycle cleanup.
 */
export function mountEditor(root: HTMLElement, canvas: SVGSVGElement, host: EditorHost,
  publishView: (view: WorkspaceView) => void): WorkspaceCommands {
const bindings = new AbortController();
const hosted = host.mode === "vscode";
const sourceOnly = host.format === "source";
/** @brief Resolve a control from the editor markup.
 * @param [in] id Control ID.
 * @return The corresponding mounted element.
 */
function $<K extends keyof Controls>(id: K): Controls[K];
function $(id: string): HTMLElement;
function $(id: string): HTMLElement | SVGElement {
  const element = root.querySelector<HTMLElement | SVGElement>('#' + id);
  if (!element) throw Error('Missing editor control: ' + id);
  return element;
}
const surface=$("surface");
const session = new EditorSession(host, {refresh:rebuild, changed:notifyView, sourceError:message=>status("codeStatus",message,true), editError:error=>status("status",errorText(error),true)});
let graph: Graph | null = null, selection: Selection | null = null;
let copying = false;
let view: View = {x:0,y:0,scale:1};
let inline: Inline | null = null, mode: WorkspaceMode = "diagram", edgeOp = "-->";
let lastFlowKind: string | null = null;
const geometry = createDiagramGeometry();
let menu: WorkspaceMenu | null = null, contextActions = initialContext, tableView: TableView | null = null;
const official=createPreview($("official"),$("previewStatus"),bindings.signal);
/** @brief Set a status message without interpreting user markup.
 * @param [in] id Status element ID.
 * @param [in] value Message.
 * @param [in] error Error state.
 */
function status(id: string,value: string,error=false){$(id).textContent=value;$(id).classList.toggle("error",error);}
/** @brief Publish the source draft and toolbar state to both host views. */
function notifyView() {
  const editable=!!graph&&!session.awaitingFile;
  const canExportDrawing=mode==="diagram"&&!!graph?.nodes.length;
  publishView({
    mode, tableAvailable: graph?.type === "state", source: session.source,
    sourceDisabled: session.awaitingFile, canUndo: session.canUndo, canRedo: session.canRedo,
    editable, type:graph?.type??detectType(session.document.source), canReset:editable&&!sourceOnly,
    canExportDrawing, canCopy:canExportDrawing&&!copying, menu, context:contextActions, edgeOp, table:tableView,
  });
}

/** @brief Restore history and clear transient selection. */
function restore(direction: "undo" | "redo"){
  session.restore(direction,()=>finishInline(true),()=>{pointer.clearTap();selection=null;});
}
/** @brief Retrieve the current diagram bounds through the shared geometry cache. */
function rectangles() {
  if (!graph) throw Error("図面を開いてください。");
  return geometry.rectangles(graph, session.document.positions);
}

/** @brief Draw from the current model using the same renderer for editing and export.
 * @param [in] parent SVG root.
 * @param [in] interactive Include selection and hit targets.
 * @return Drawing content group.
 */
function draw(parent: SVGSVGElement, interactive: boolean) {
  if (!graph) throw Error("図面を開いてください。");
  const map = rectangles();
  return drawGraph(parent, interactive, graph, session.document, map, geometry.diagramPaths(graph, map, session.document.routes), selection);
}

/** @brief Update the independent viewport and grid. */
function viewport(){
  if(mode!=="diagram")return;
  const w=Math.max(1,surface.clientWidth),h=Math.max(1,surface.clientHeight);
  canvas.setAttribute("viewBox",[view.x,view.y,w/view.scale,h/view.scale].join(" "));
  canvas.setAttribute("width",String(w));canvas.setAttribute("height",String(h));
  canvas.style.backgroundSize=(20*view.scale)+"px "+(20*view.scale)+"px";
  canvas.style.backgroundPosition=(-view.x*view.scale)+"px "+(-view.y*view.scale)+"px";
  $("zoom").textContent=Math.round(view.scale*100)+"%";
  positionDrawingControls();
}
const painter=createDrawingPainter(canvas,geometry,()=>({graph,document:session.document,selection,inline,drag:pointer.drag,mode}),viewport,positionDrawingControls,messagePath);
function render(){painter.render();}
/** @brief Zoom around a local viewport coordinate.
 * @param [in] scale Requested zoom.
 * @param [in] x Screen x.
 * @param [in] y Screen y.
 */
function zoomAt(scale: number,x=surface.clientWidth/2,y=surface.clientHeight/2){
  if(!graph||pointer.drag)return;
  const next=Math.max(.25,Math.min(4,scale));
  view.x+=x/view.scale-x/next;view.y+=y/view.scale-y/next;view.scale=next;viewport();
}
/** @brief Synchronize editing affordances and current selection.
 */
function controls(){
  const editable=!!graph&&!session.awaitingFile,type=graph?.type??detectType(session.document.source);
  if(type&&!Object.hasOwn(EDGE_NAMES[type],edgeOp)){edgeOp=Object.keys(EDGE_NAMES[type])[0];}
  canvas.toggleAttribute("hidden",!editable);
  if(!editable){closeMenus();}
  positionDrawingControls();
  notifyView();
}
/** @brief Refresh the editor without dropping unsupported Mermaid constructs.
 * @param [in] parsed Already validated graph, or null to parse the source.
 * @param [in] parseError Already detected parse error, if any.
 */
function rebuild(parsed: Graph | null = null,parseError: unknown = null){
  try{
    if(parseError)throw parseError;
    graph=parsed??parse(session.document.source);
    if(graph.type!=="flow"||!graph.nodes.length){lastFlowKind=null;}
    session.recordGraph(graph);
    if(selection&&!(selection.kind==="node"?graph.nodes:graph.edges).some(n=>n.id===selection?.id)){selection=null;}
    canvas.removeAttribute("hidden");render();
    status("codeStatus","双方向同期 · 基本構文");
  }catch(error){
    graph=null;selection=null;pointer.reset();pointer.clearTap();
    canvas.replaceChildren();
    status("codeStatus",errorText(error)+" コードは保持されます。",true);
  }
  if(mode==="table"&&graph?.type!=="state"){
    setMode(graph?"diagram":"mermaid");
  }
  controls();session.persist();
  if(mode==="mermaid"){official.render(session.document.source);}
  if(mode==="table"){renderTransitionTable();}
}
/** @brief Apply a GUI operation, leaving view selection outside the document transaction. */
function edit(change: (graph: Graph) => void){
  session.flush();
  if(!graph||session.awaitingFile)return false;
  const previousSelection=selection;
  return session.edit(graph,rectangles,change,()=>{selection=previousSelection;});
}
/** @brief Connect two nodes in the current diagram.
 * @param [in] from Source ID.
 * @param [in] to Destination ID.
 * @param [in] fromPort Source port.
 * @param [in] toPort Target port.
 */
function connect(from: string,to: string,fromPort?: string,toPort?: string){
  if(!from||!to||!graph)return;
  if(graph.type==="state"&&(from==="__end"||to==="__start")){status("status","開始へ入る線・終了から出る線は追加できません。",true);return;}
  edit(g=>{const id="e"+g.edges.length;g.edges.push({id,from,to,op:edgeOp,label:g.type==="sequence"?"message":""});if(g.type!=="sequence"){session.document.routes[id]={mode:"orthogonal",fromPort,toPort};}selection={kind:"edge",id};});
  controls();
}
/** @brief Retarget a relation while keeping its label and line type.
 * @param [in] id Relation ID.
 * @param [in] side Endpoint being moved.
 * @param [in] hit New node and port.
 */
function reconnect(id: string,side: "from" | "to",hit: PortHit){
  if (!graph) return;
  const edge=graph.edges.find(e=>e.id===id);
  if(!edge||!hit)return;
  const key=side==="from"?"fromPort":"toPort";
  if(edge[side]===hit.id&&(graph.type==="sequence"||session.document.routes[id]?.[key]===hit.port)){
    render();return;
  }
  const from=side==="from"?hit.id:edge.from,to=side==="to"?hit.id:edge.to;
  if(graph.type==="state"&&(from==="__end"||to==="__start")){
    render();return;
  }
  edit(g=>{
    const relation=g.edges.find(e=>e.id===id);
    if (!relation) return;
    relation.from=from;relation.to=to;
    if(g.type!=="sequence"){
      setRoute(session.document,id,{[key]:hit.port,points:[]});
    }
    selection={kind:"edge",id};
  });
}
/** @brief Select a diagram element and refresh its affordances.
 * @param [in] kind Selection kind.
 * @param [in] id Selected element.
 */
function select(kind: Selection["kind"],id: string){selection={kind,id};render();controls();}
/** @brief Remove a selected node or edge without leaving dangling relations.
 */
function remove(){
  if(!selection)return;
  const selected=selection;
  edit(g=>{
    if(selected.kind==="node"){
      g.nodes=g.nodes.filter(n=>n.id!==selected.id);g.edges=g.edges.filter(e=>e.from!==selected.id&&e.to!==selected.id);delete session.document.positions[selected.id];
    }else{g.edges=g.edges.filter(e=>e.id!==selected.id);}
    const offsets=Object.create(null),geometry=Object.create(null);g.edges.forEach((e,i)=>{if(Object.hasOwn(session.document.labels,e.id)){offsets["e"+i]=session.document.labels[e.id];}if(Object.hasOwn(session.document.routes,e.id)){geometry["e"+i]=session.document.routes[e.id];}e.id="e"+i;});session.document.labels=offsets;session.document.routes=geometry;selection=null;
  });
}
/** @brief Export the editable diagram without grid or handles.
 * @return SVG source and dimensions.
 */
function exportDrawing(){
  session.flush();if(mode!=="diagram"||!graph||!graph.nodes.length)throw Error("編集図面がありません。");
  const root=svg("svg",{width:1,height:1});
  root.style.position="absolute";root.style.left="-20000px";document.body.append(root);
  try{
    const content=draw(root,false),box=content.getBBox(),x=box.x-30,y=box.y-30,w=Math.ceil(box.width+60),h=Math.ceil(box.height+60);
    root.setAttribute("viewBox",[x,y,w,h].join(" "));root.setAttribute("width",String(w));root.setAttribute("height",String(h));
    const background=svg("rect",{x,y,width:w,height:h,fill:"white"});root.insertBefore(background,content);root.removeAttribute("style");
    return {source:new XMLSerializer().serializeToString(root),w,h};
  }finally{root.remove();}
}
/** @brief Rasterize a clean SVG to a bounded PNG.
 * @param [in] drawing SVG export.
 * @return PNG promise.
 */
async function png(drawing: Drawing): Promise<Blob>{
  const url=URL.createObjectURL(new Blob([drawing.source],{type:"image/svg+xml;charset=utf-8"}));
  try{
    const image=new Image();await new Promise<void>((resolve,reject)=>{image.onload=()=>resolve();image.onerror=reject;image.src=url;});
    const scale=Math.min(2,8192/drawing.w,8192/drawing.h,Math.sqrt(16000000/(drawing.w*drawing.h))),out=document.createElement("canvas");
    out.width=Math.max(1,Math.floor(drawing.w*scale));out.height=Math.max(1,Math.floor(drawing.h*scale));
    const ctx=out.getContext("2d");if(!ctx)throw Error("画像生成に失敗しました。");
    ctx.drawImage(image,0,0,out.width,out.height);
    return await new Promise((resolve,reject)=>out.toBlob(blob=>blob?resolve(blob):reject(Error("PNG生成失敗")),"image/png"));
  }finally{URL.revokeObjectURL(url);}
}
/** @brief Confirm replacement when switching diagram family. */
function changeType(type: DiagramType){
  if(pointer.drag)return;
  finishInline(true);session.flush();
  if(!Object.hasOwn(TYPES,type)||detectType(session.document.source)===type)return;
  if(!confirm("図種を変更して新規作成しますか？"))return;
  newDrawing(type);
}
/** @brief Start a new drawing of the selected type.
 * @param [in] type Diagram type.
 */
function newDrawing(type: DiagramType){
  lastFlowKind=null;
  session.replace(emptyProject(TYPES[type][1]+"\n"));view={x:0,y:0,scale:1};selection=null;rebuild();
}
/** @brief Add a supported shape at a world coordinate or the viewport center.
 * @param [in] kind Node type.
 * @param [in] location Optional world coordinate.
 */
function addNode(kind: string,location?: Point){
  edit(g=>{
    const id=newId(g,kind),node={id,kind,label:NODE_NAMES[g.type][kind],members:[]};
    if(["start","end"].includes(kind)){
      const other=g.nodes.find(n=>n.kind==="state");
      if(other){
        g.edges.push({id:"e"+g.edges.length,from:kind==="start"?id:other.id,to:kind==="start"?other.id:id,op:"-->",label:""});
      }
    }
    const dims=size(node,g.type),map=rectangles();
    let x=snap((location?.x??view.x+surface.clientWidth/(2*view.scale))-dims.w/2),y=snap((location?.y??view.y+surface.clientHeight/(2*view.scale))-dims.h/2);
    if(g.type==="sequence"){
      x=snap(Math.max(x,...[...map.values()].map(r=>r.x+r.w+60)));y=40;
    }else if(!location){
      while([...map.values()].some(r=>x<r.x+r.w+10&&x+dims.w+10>r.x&&y<r.y+r.h+10&&y+dims.h+10>r.y)){x+=20;y+=20;}
    }
    g.nodes.push(node);session.document.positions[id]={x:clamp(x),y:clamp(y)};selection={kind:"node",id};
  });
}
/** @brief Return shapes representable by the current Mermaid transition structure.
 * @param [in] from Draft connection source.
 * @param [in] id Existing node ID.
 * @return Available kinds.
 */
function draftKinds(from = inline?.kind==="draft"?inline.from:null,id: string | null = null){
  if (!graph) return [];
  if(graph.type!=="state")return Object.keys(NODE_NAMES[graph.type]);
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
/** @brief Calculate the draft geometry without changing the saved diagram.
 * @param [in] draft Pending node.
 * @param [in] label Display text.
 * @return Node rectangle.
 */
function draftRectangle(draft: Omit<Draft,"rect">,label: string): PlacedNode{
  if (!graph) throw Error("図面を開いてください。");
  const node={id:"",kind:draft.nodeKind,label,members:[]},dims=size(node,graph.type),map=rectangles();
  const existing=["start","end"].includes(draft.nodeKind)?map.get("__"+draft.nodeKind):null;
  if(existing)return existing;
  const origin=map.get(draft.from ?? "")??null,center={x:view.x+surface.clientWidth/(2*view.scale),y:view.y+surface.clientHeight/(2*view.scale)};
  const direction=draft.nodeKind==="start"?({TD:"BT",TB:"BT",BT:"TD",LR:"RL",RL:"LR"}[graph.direction]??"BT"):graph.direction;
  const position=graph.type==="sequence"?{x:snap(Math.max(60,...[...map.values()].map(r=>r.x+r.w+60))),y:40}:nextNodePosition(dims,[...map.values()],origin,center,direction,MAX_COORD);
  if(Math.abs(position.x)>MAX_COORD||Math.abs(position.y)>MAX_COORD)throw Error("配置できる空き領域がありません。");
  return {...position,...dims,node};
}
/** @brief Reveal the new shape without moving existing diagram objects.
 * @param [in] r Node rectangle.
 */
function reveal(r: Rectangle){
  const w=surface.clientWidth/view.scale,h=surface.clientHeight/view.scale;
  view.x=r.x+(r.w-w)/2;
  view.y=r.y+(r.h-h)/2;
  viewport();
}
/** @brief Start inline input of an uncommitted node linked to a selected source.
 * @param [in] from Source node ID or null for an independent node.
 * @param [in] kind Optional initial shape.
 */
function startDraft(from: string | null = null,kind: string | null = null){
  if(mode!=="diagram"||!graph||pointer.drag||inline)return;
  const origin=graph.nodes.find(n=>n.id===from);
  if(from&&!origin)return;
  if(origin?.kind==="end"){status("status","終了状態からは接続できません。",true);return;}
  const kinds=draftKinds(from);
  const preferred=kind??origin?.kind??(graph.type==="flow"&&graph.nodes.length?lastFlowKind??graph.nodes.at(-1)?.kind:null);
  const nodeKind=preferred && kinds.includes(preferred) ? preferred : kinds[0];
  if (!nodeKind) return;
  const pending = {kind:"draft" as const, from, nodeKind, op: edgeOp};
  let draft: Draft;
  try{
    draft = {...pending, rect: draftRectangle(pending,NODE_NAMES[graph.type][nodeKind])};
  }catch(error){
    status("status",errorText(error),true);return;
  }
  inline=draft;
  if(graph.type==="flow"){lastFlowKind=nodeKind;}
  const input=$("inlineText");
  input.value="";input.placeholder=NODE_NAMES[graph.type][nodeKind];input.hidden=false;
  controls();render();reveal(draft.rect);input.focus({preventScroll:true});
  status("status","Enter: 次へ · Shift+Enter: 分岐 · Alt+Enter: 改行 · Tab: 図形変更 · Ctrl+Enter: 確定 · Esc: 終了");
}
/** @brief Cycle a pending node or a selected existing node, retaining its label.
 * @param [in] reverse Cycle backward.
 */
function cycleDraft(reverse: boolean){
  if(!graph||mode!=="diagram"||pointer.drag||pointer.pinch||inline?.kind==="edge")return;
  const draft=inline?.kind==="draft"?inline:null;
  const node=selection?.kind==="node"?graph.nodes.find(n=>n.id===selection?.id):null;
  const kinds=draftKinds(draft?.from??null,draft?null:node?.id);
  const current=draft?.nodeKind??node?.kind;
  if(!current||!kinds.includes(current))return;
  if(kinds.length<2){
    if(draft?.from&&Object.keys(EDGE_NAMES[graph.type]).length>1){
      cycleEdge(reverse);return;
    }
    status("status","現在の接続関係で切り替え可能な図形はありません。");return;
  }
  const next=kinds[(kinds.indexOf(current)+(reverse?kinds.length-1:1))%kinds.length];
  if(draft){
    changeDraftKind(next);
  }else if(node){
    changeNodeKind(node.id,next);
  }
}
/** @brief Change an existing node's kind, retaining its ID, label, position and connections.
 * @param [in] id Node identifier.
 * @param [in] next New node kind.
 */
function changeNodeKind(id: string,next: string){
  if (!graph) return;
  const old=rectangles().get(id);
  if(!old||!draftKinds(null,id).includes(next)||old.node.kind===next)return;
  const ok=edit(g=>{
    const node=g.nodes.find(n=>n.id===id);
    if (!node) return;
    if(g.type==="state"){
      const newNodeId=next==="state"?newId(g,next):"__"+next;
      node.id=newNodeId;node.kind=next;node.label=NODE_NAMES.state[next];
      const dims=size(node,g.type);
      session.document.positions[newNodeId]={x:snap(old.x+(old.w-dims.w)/2),y:snap(old.y+(old.h-dims.h)/2)};
      delete session.document.positions[id];
      for(const edge of g.edges){
        const geometry=session.document.routes[edge.id];
        for(const [side,key] of ([["from","fromPort"],["to","toPort"]] as const)){
          if(edge[side]!==id)continue;
          edge[side]=newNodeId;
          if(geometry){
            delete geometry[key];geometry.points=[];
          }
        }
      }
      selection={kind:"node",id:newNodeId};
      return;
    }
    node.kind=next;
    const natural=size(node,g.type),position=session.document.positions[id];
    const r={...old,node,w:Math.max(natural.w,position.w??0),h:Math.max(natural.h,position.h??0)};
    if(g.type==="sequence")return;
    // Preserve the relative attachment location when outlines use different port names.
    const before=ports(old);
    for(const edge of g.edges){
      const geometry=session.document.routes[edge.id];
      if(!geometry)continue;
      for(const [endpoint,key] of ([[edge.from,"fromPort"],[edge.to,"toPort"]] as const)){
        const port = geometry[key];
        if(endpoint!==id||!port||!before[port])continue;
        const pt=before[port];
        geometry[key]=nearestPort(r,{x:r.x+(pt.x-old.x)*r.w/old.w,y:r.y+(pt.y-old.y)*r.h/old.h});
      }
    }
  });
  if(ok){
    if(graph.type==="flow"){lastFlowKind=next;}
    if(graph.type==="state"&&inline?.kind==="node"&&selection){
      inline.id=selection.id;$("inlineText").value=NODE_NAMES.state[next];
    }
    status("status","図形: "+NODE_NAMES[graph.type][next]);
  }
}
/** @brief Switch the pending shape via keyboard or palette without committing its text.
 * @param [in] next Node kind.
 */
function changeDraftKind(next: string){
  if(!graph||inline?.kind!=="draft"||!draftKinds().includes(next))return;
  try{
    const candidate={...inline,nodeKind:next};
    candidate.rect=draftRectangle(candidate,NODE_NAMES[graph.type][next]);
    inline=candidate;
    if(graph.type==="flow"){lastFlowKind=next;}
    $("inlineText").placeholder=NODE_NAMES[graph.type][next];render();reveal(candidate.rect);
    status("status","図形: "+NODE_NAMES[graph.type][next]+" · Tab: 図形変更 · Enter: 次へ");
  }catch(error){
    status("status",errorText(error),true);
  }
}
/** @brief Commit one drafted node and connector as one undoable model operation.
 * @param [in] draft Pending node.
 * @param [in] label Node label.
 * @retval true Added successfully.
 * @retval false Rejected without modifying the diagram.
 */
function commitDraft(draft: Draft,label: string){
  return edit(g=>{
    const pseudo=["start","end"].includes(draft.nodeKind),r=draftRectangle(draft,pseudo?NODE_NAMES.state[draft.nodeKind]:label),origin=rectangles().get(draft.from ?? "");
    const existing=pseudo?g.nodes.find(n=>n.kind===draft.nodeKind):null,id=existing?.id??newId(g,draft.nodeKind),node={...r.node,id};
    if(!existing){
      g.nodes.push(node);session.document.positions[id]={x:r.x,y:r.y};
    }
    if(origin&&draft.from&&g.type!=="sequence"){
      const edgeId="e"+g.edges.length;
      const from=draft.nodeKind==="start"?id:draft.from,to=draft.nodeKind==="start"?draft.from:id;
      if(!pseudo||!g.edges.some(e=>e.from===from&&e.to===to)){
        g.edges.push({id:edgeId,from,to,op:draft.op,label:""});
      }
      // Automatically created connectors choose their ports as the drawing changes.
      // Explicit port attachments made by dragging remain fixed.
    }
    selection={kind:"node",id};
  });
}
/** @brief Calculate the next sequence message position.
 * @param [in] draft Pending message.
 * @param [in] map Node rectangles.
 * @return Message polyline.
 */
function messagePath(draft: Message,map=rectangles()){
  const a=map.get(draft.from ?? ""),b=map.get(draft.to);
  return a&&b&&graph?route(a,b,true,graph.edges.length,{sequenceY:sequenceRows(graph,map).at(-1)}):null;
}
/** @brief Start an unsaved message between existing lifelines.
 * @param [in] from Sender ID.
 * @param [in] to Preferred recipient ID.
 */
function startMessage(from: string,to: string | null = null){
  const current = graph;
  if (!current) return;
  const nodes=[...rectangles()].sort((a,b)=>a[1].x-b[1].x).map(([id])=>id);
  if(!nodes.includes(from)||inline)return;
  const recipient=to && nodes.includes(to)?to:nodes.find(id=>id!==from)??from;
  inline={kind:"message",from,to:recipient,op:edgeOp};
  const input=$("inlineText"),target=$("messageTarget");
  target.replaceChildren(...nodes.map(id=>{
    const option=document.createElement("option");option.value=id;
    option.textContent=(current.nodes.find(n=>n.id===from)?.label ?? from)+" → "+(current.nodes.find(n=>n.id===id)?.label ?? id);return option;
  }));
  target.value=recipient;target.hidden=false;input.value="";input.placeholder="メッセージ";input.hidden=false;
  render();revealMessage();input.focus({preventScroll:true});controls();
  status("status","Enter: 次のメッセージ · Alt+Enter: 改行 · Tab: 宛先変更 · 線種は接続線パレット · Ctrl+Enter: 確定");
}
/** @brief Center the viewport on the pending message. */
function revealMessage(){
  if (inline?.kind !== "message") return;
  const points=messagePath(inline);
  if(points){
    const p=midpoint(points);reveal({x:p.x,y:p.y,w:0,h:0});
  }
}
/** @brief Switch message destination without committing the draft.
 * @param [in] id New destination ID.
 */
function changeMessageTarget(id: string){
  if(inline?.kind!=="message"||!graph?.nodes.some(n=>n.id===id))return;
  inline.to=id;$("messageTarget").value=id;render();revealMessage();
}
$("messageTarget").addEventListener("change", ()=>{changeMessageTarget($("messageTarget").value);$("inlineText").focus({preventScroll:true});}, {signal: bindings.signal});
$("messageTarget").addEventListener("keydown",event=>{
  if(event.key==="Escape"){event.preventDefault();finishInline(false);}
}, {signal: bindings.signal});
/** @brief Determine an unambiguous incoming source for a sibling addition.
 * @param [in] id Node ID.
 * @return Source ID or null; throws for ambiguous incoming edges.
 */
function branchSource(id: string){
  const parents=[...new Set(graph?.edges.filter(e=>e.to===id&&e.from!==id).map(e=>e.from))];
  if(parents.length>1)throw Error("接続元が複数あります。分岐元を選択してEnterを押してください。");
  return parents[0]??null;
}
/** @brief Continue from the current node, or create a sibling from its source.
 * @param [in] branch Add a sibling instead of a successor.
 */
function continueDrawing(branch=false){
  if(mode!=="diagram"||!graph||pointer.drag||inline?.members)return;
  if(graph.type==="sequence"&&branch){
    if(finishInline(true,true)){startDraft(null);}
    return;
  }
  if(graph.type==="sequence"&&!branch){
    if(inline?.kind==="message"){
      const previous=inline;
      if(!$("inlineText").value.trim()){finishInline(false);return;}
      if(finishInline(true,true)){startMessage(previous.to,previous.from);}
      return;
    }
    if(inline?.kind==="edge"){
      const id = inline.id;
      const previous=graph.edges.find(e=>e.id===id);
      if(finishInline(true,true)&&previous){startMessage(previous.to,previous.from);}
      return;
    }
    if(inline?.kind!=="draft"&&selection){
      const previous=selection.kind==="edge"?graph.edges.find(e=>e.id===selection?.id):null;
      const from=previous?.to??(selection.kind==="node"?selection.id:null);
      if(from&&graph.nodes.length>=2&&finishInline(true,true)){startMessage(from,previous?.from);return;}
    }
  }
  if(inline?.kind==="message"){finishInline(false);return;}
  if(inline?.kind==="edge"){finishInline(true);return;}
  const pending=inline?.kind==="draft"?inline:null;
  const selected=selection?.kind==="node"?selection.id:null;
  if(!pending&&!selected&&graph.nodes.length&&selection?.kind==="edge")return;
  let from;
  try{
    if(branch){from=pending?pending.from:selected?branchSource(selected):null;}
  }catch(error){
    status("status",errorText(error),true);return;
  }
  if(pending&&!["start","end"].includes(pending.nodeKind)&&!$("inlineText").value.trim()){
    if(branch){
      finishInline(false);startDraft(from,pending.nodeKind);
    }else{
      finishInline(false);
    }
    return;
  }
  if(!finishInline(true,true))return;
  if(pending?.nodeKind==="end")return;
  if(pending?.nodeKind==="start"&&pending.from)return;
  if(!branch){from=selection?.kind==="node"?selection.id:null;}
  const committed=selection?.kind==="node"?graph.nodes.find(n=>n.id===selection?.id):null;
  const kind=pending?.nodeKind==="start"?"state":pending?.nodeKind??committed?.kind;
  if(graph.type==="sequence"&&graph.nodes.length>=2&&from){startMessage(from);return;}
  startDraft(graph.type==="sequence"?null:from,kind);
}
/** @brief Position inline editing and Node Well, and update the unified toolbar actions. */
function positionDrawingControls(){
  const input=$("inlineText"),well=$("nodeWell");
  if(mode!=="diagram"||!graph||session.awaitingFile){
    setContext(initialContext);return;
  }
  const draft=inline?.kind==="draft"?inline:null;
  const map=selection?.kind==="node"||inline?rectangles():null;
  const rect=draft?.rect??(selection?.kind==="node"?map?.get(selection.id):null);
  const sw=surface.clientWidth,sh=surface.clientHeight;
  if(inline){input.rows=Math.min(inline.members?12:6,Math.max(inline.members?3:1,input.value.split("\n").length));}
  if(inline?.kind==="draft"||inline?.kind==="node"){
    const r=inline.kind==="draft" ? inline.rect : map?.get(inline.id);
    if(r){
      const w=Math.min(sw,Math.max(120,r.w*view.scale-12));
      const headerHeight=36+(r.node.label.split("\n").length-1)*16;
      const y=inline.members?r.y+(headerHeight+r.h)/2:r.node.kind==="class"?r.y+20:r.y+r.h/2;
      input.style.width=w+"px";
      input.style.left=Math.max(0,Math.min(sw-w,(r.x+r.w/2-view.x)*view.scale-w/2))+"px";
      input.style.top=Math.max(0,Math.min(sh-input.offsetHeight,(y-view.y)*view.scale-input.offsetHeight/2))+"px";
    }
  }
  if(map&&(inline?.kind==="edge"||inline?.kind==="message")){
    const points=inline.kind==="message"?messagePath(inline,map):geometry.diagramPaths(graph,map,session.document.routes).get(inline.id);
    if(points){
      const p=midpoint(points),w=Math.min(sw,Math.max(160,Math.min(360,sw-16)));
      input.style.width=w+"px";
      input.style.left=Math.max(0,Math.min(sw-w,(p.x-view.x)*view.scale-w/2))+"px";
      input.style.top=Math.max(0,Math.min(sh-input.offsetHeight,(p.y-view.y)*view.scale-input.offsetHeight/2))+"px";
      const target=$("messageTarget");
      if(inline.kind==="message"){
        target.style.left=input.style.left;target.style.width=input.style.width;
        target.style.top=Math.max(0,Math.min(sh-target.offsetHeight,parseFloat(input.style.top)+input.offsetHeight+8))+"px";
      }
    }
  }
  const empty=!graph.nodes.length&&!draft;
  const x=rect?(rect.x+rect.w-view.x)*view.scale:sw/2;
  const y=rect?(rect.y+rect.h/2-view.y)*view.scale:sh/2;
  const wellVisible=!(!!pointer.drag||!!pointer.pinch||(!rect&&!empty)||rect?.node.kind==="end"||(["edge","message"].includes(inline?.kind ?? "")||Boolean(inline?.members))||x<0||x>sw||y<0||y>sh);
  if(wellVisible){
    const w=well.offsetWidth,h=well.offsetHeight;
    well.style.left=Math.max(0,Math.min(sw-w,rect?x+8:x-w/2))+"px";
    well.style.top=Math.max(0,Math.min(sh-h,y-h/2))+"px";
  }
  const selected=!!selection&&!pointer.drag&&!pointer.pinch&&!inline,edge=selection?.kind==="edge";
  setContext({
    well:wellVisible,
    duplicate:selected&&!edge&&!(["start","end"].includes(rect?.node.kind??"")),
    remove:selected,route:selected&&edge&&graph.type!=="sequence",
    straight:!!(edge&&selection&&session.document.routes[selection.id]?.mode==="straight"),
  });
}

/** @brief Publish discrete visibility changes, not per-frame position updates. */
function setContext(next: ContextActions){
  if(Object.keys(next).every(key=>next[key as keyof ContextActions]===contextActions[key as keyof ContextActions]))return;
  contextActions=next;
  notifyView();
}

/** @brief Choose a shape from the palette without losing active draft input. */
function pickShape(kind: string){
  closeMenus();
  if(inline?.kind==="draft"){changeDraftKind(kind);return;}
  if(["start","end"].includes(kind)){addNode(kind);}
  else{startDraft(null,kind);}
}
/** @brief Synchronize the active relation type and its palette indication.
 * @param [in] op Supported Mermaid relation operator.
 */
function chooseEdgeOp(op: string){
  edgeOp=op;
  notifyView();
}
/** @brief Cycle a selected relation or a pending relation without changing its geometry.
 * @param [in] reverse Cycle backward.
 */
function cycleEdge(reverse: boolean){
  if(!graph||mode!=="diagram"||pointer.drag||pointer.pinch)return;
  pointer.clearTap();
  const entries=Object.keys(EDGE_NAMES[graph.type]);
  if(entries.length<2)return;
  const draft=inline?.kind==="draft"||inline?.kind==="message"?inline:null;
  const edge=draft?null:graph.edges.find(e=>e.id===(inline?.kind==="edge"?inline.id:selection?.kind==="edge"?selection.id:null));
  if(!draft&&!edge)return;
  const current=draft?.op??edge?.op;
  if (!current) return;
  const index=entries.indexOf(current),next=entries[(index+(reverse?entries.length-1:1))%entries.length];
  if(draft){
    draft.op=next;chooseEdgeOp(next);render();
  }else{
    if(!edge||!edit(g=>{const relation=g.edges.find(e=>e.id===edge.id); if (relation) {relation.op=next;}}))return;
    chooseEdgeOp(next);
  }
  status("status","接続線: "+EDGE_NAMES[graph.type][next]+" · Tab: 種類変更");
}
/** @brief Choose a relation operator and update the pending connector when present. */
function pickEdge(op: string){
  chooseEdgeOp(op);
  if(inline?.kind==="draft"||inline?.kind==="message"){inline.op=op;render();}
  closeMenus();
}
/** @brief Duplicate a selected node without duplicating its relations. */
function duplicate(){
  if(selection?.kind!=="node"||!graph)return;
  const original=graph.nodes.find(n=>n.id===selection?.id),r=rectangles().get(selection.id);
  if(!original||!r||["start","end"].includes(original.kind))return;
  edit(g=>{
    const id=newId(g,original.kind);g.nodes.push({...structuredClone(original),id});
    session.document.positions[id]={x:snap(r.x+(g.type==="sequence"?r.w+60:40)),y:g.type==="sequence"?40:snap(r.y+40),w:r.w,h:r.h};selection={kind:"node",id};
  });
}
canvas.addEventListener("dragover",e=>{if(graph&&e.dataTransfer?.types.includes("application/x-sadamaru-shape")){e.preventDefault();e.dataTransfer.dropEffect="copy";}}, {signal: bindings.signal});
canvas.addEventListener("drop",e=>{if(!graph||!e.dataTransfer)return;const kind=e.dataTransfer.getData("application/x-sadamaru-shape");if(Object.hasOwn(NODE_NAMES[graph.type],kind)){e.preventDefault();addNode(kind,screenPoint(canvas,e));}}, {signal: bindings.signal});
function resetLayout(){session.flush();if(!graph)return;const before=session.snapshot();session.document.positions=Object.create(null);session.document.labels=Object.create(null);session.document.routes=Object.create(null);view={x:0,y:0,scale:1};session.remember(before);render();controls();session.persist();}
/** @brief Edit text directly on the drawing.
 * @param [in] kind Selection kind.
 * @param [in] id Selected ID.
 * @param [in] members Edit the class member compartment rather than the name.
 */
function startInline(kind: Selection["kind"],id: string,members=false){
  if(!graph||inline||mode!=="diagram")return;
  const item=(kind==="node"?graph.nodes:graph.edges).find(n=>n.id===id);
  if(!item||("kind" in item && ["start","end"].includes(item.kind)))return;
  members=members&&kind==="node"&&graph.type==="class";
  select(kind,id);
  if(kind==="node"){
    const rect=rectangles().get(id);
    if(!rect)return;
    reveal(rect);
  }else{
    const points=geometry.diagramPaths(graph,rectangles(),session.document.routes).get(id);
    if(!points?.length)return;
    const p=midpoint(points);
    reveal({x:p.x,y:p.y,w:0,h:0});
  }
  const input=$("inlineText");
  input.hidden=false;input.placeholder=members?"属性・操作":kind==="edge"?"メッセージ・ラベル":"";
  input.value=members&&"members" in item?item.members.join("\n"):item.label;
  input.toggleAttribute("data-members",members);
  input.maxLength=members?MAX_SOURCE:1000;
  input.enterKeyHint=members?"enter":"next";
  inline={kind,id,members};positionDrawingControls();input.focus({preventScroll:true});input.select();
}
/** @brief Read the draft after an editor action may have replaced it. */
function currentInline(): Inline | null {
  return inline;
}
/** @brief Commit or cancel the native inline editor.
 * @param [in] commit Keep the change.
 * @param [in] retry Retain rejected input for correction during keyboard continuation.
 * @retval true Input completed or canceled.
 * @retval false Invalid input was not committed.
 */
function finishInline(commit: boolean,retry=false){
  if(!inline)return true;
  const target=inline,input=$("inlineText"),value=input.value;
  inline=null;input.hidden=true;input.placeholder="";input.removeAttribute("data-members");input.maxLength=1000;input.enterKeyHint="next";$("messageTarget").hidden=true;
  let success=true;
  if(commit){
    if(target.kind==="message"){
      if(value.trim()){
        success=edit(g=>{const id="e"+g.edges.length;g.edges.push({id,from:target.from,to:target.to,op:target.op,label:value.trim()});selection={kind:"edge",id};});
      }
    }else if(target.kind==="draft"){
      if(["start","end"].includes(target.nodeKind)?retry:!!value.trim()){
        success=commitDraft(target,value.trim());
      }
    }else{
      success=edit(g=>{
        const item=(target.kind==="node"?g.nodes:g.edges).find(n=>n.id===target.id);
        if(item&&!("kind" in item && ["start","end"].includes(item.kind))){
          if(target.members&&"members" in item){item.members=value.split(/\r?\n/).filter(line=>line.trim());}
          else{item.label=value;}
        }
      });
    }
  }
  if(!success&&retry){
    if(target.kind==="message"){
      startMessage(target.from,target.to);
      const pending = currentInline();
      if (pending?.kind === "message") {pending.op=target.op;}input.value=value;render();
    }else if(target.kind==="draft"){
      inline=target;input.hidden=false;input.placeholder=graph ? NODE_NAMES[graph.type][target.nodeKind] : "";input.value=value;render();input.focus({preventScroll:true});
    }else{
      startInline(target.kind,target.id,target.members);input.value=value;positionDrawingControls();
    }
  }else{
    controls();render();
  }
  return success;
}
$("inlineText").addEventListener("blur",event=>{if(inline?.kind==="message"&&event.relatedTarget===$("messageTarget"))return;finishInline(true);}, {signal: bindings.signal});
$("inlineText").addEventListener("input",()=>positionDrawingControls(), {signal: bindings.signal});
$("inlineText").addEventListener("keydown",event=>{
  if(event.isComposing||event.keyCode===229)return;
  if(event.repeat){if(event.key==="Enter"){event.preventDefault();}return;}
  if(event.key==="Escape"){
    event.preventDefault();finishInline(false);return;
  }
  if(event.key==="F2"||event.key==="Enter"&&(event.ctrlKey||event.metaKey)){
    event.preventDefault();finishInline(true,true);return;
  }
  if(inline?.members&&!event.altKey)return;
  if(event.key==="Tab"&&inline?.kind==="message"&&!event.ctrlKey&&!event.metaKey&&!event.altKey){
    event.preventDefault();const target=$("messageTarget"),n=target.options.length;
    changeMessageTarget(target.options[(target.selectedIndex+(event.shiftKey?n-1:1))%n].value);return;
  }
  if(event.key==="Tab"&&inline?.kind==="edge"&&!event.ctrlKey&&!event.metaKey&&!event.altKey){
    event.preventDefault();cycleEdge(event.shiftKey);return;
  }
  if(event.key==="Tab"&&["draft","node"].includes(inline?.kind ?? "")&&!event.ctrlKey&&!event.metaKey&&!event.altKey){
    event.preventDefault();cycleDraft(event.shiftKey);return;
  }
  if(event.key==="Enter"&&event.altKey&&!event.ctrlKey&&!event.metaKey){
    event.preventDefault();
    const input=$("inlineText");
    if(input.value.length-(input.selectionEnd-input.selectionStart)<input.maxLength){
      input.setRangeText("\n",input.selectionStart,input.selectionEnd,"end");positionDrawingControls();
    }
    return;
  }
  if(inline?.members)return;
  if(event.key==="Enter"){
    event.preventDefault();continueDrawing(event.shiftKey);
  }
}, {signal: bindings.signal});
function toggleRoute(){
  if(sourceOnly){status("status","接続経路の設定はJSONに保存してください。",true);return;}
  if(selection?.kind!=="edge"||!graph||graph.type==="sequence"||mode!=="diagram"||pointer.drag||inline)return;
  const before=session.snapshot(),next=session.document.routes[selection.id]?.mode==="straight"?"orthogonal":"straight";
  setRoute(session.document,selection.id,{mode:next,points:[]});
  session.remember(before);render();controls();session.persist();canvas.focus({preventScroll:true});
}
/** @brief Switch editing surfaces without replacing or translating the document.
 * @param [in] next Target mode.
 */
function setMode(next: typeof mode){
  if(pointer.drag)return;
  finishInline(true);session.flush();
  if(next==="table"&&graph?.type!=="state")return;
  mode=next;
  const diagram=mode==="diagram";
  closeMenus();
  controls();
  if(diagram){
    render();viewport();
  }else if(mode==="mermaid"){
    official.render(session.document.source);
  }else{
    renderTransitionTable();
  }
}
function resetZoom(){if(!pointer.drag){view={x:0,y:0,scale:1};viewport();}}
canvas.addEventListener("wheel",e=>{
  if(!graph)return;
  e.preventDefault();finishInline(true);
  const box=surface.getBoundingClientRect();zoomAt(view.scale*Math.exp(-e.deltaY*.0015),e.clientX-box.left,e.clientY-box.top);
},{signal: bindings.signal, passive:false});
const pointer=bindPointerGestures(canvas,surface,session,geometry,sourceOnly,bindings.signal,{
  graph:()=>graph,view:()=>view,setView:next=>{view=next;},setSelection:next=>{selection=next;},
  rectangles,finishInline,rebuild,render,controls,viewport,positionDrawingControls,startInline,connect,reconnect,
  status:(message,error)=>status("status",message,error),
},painter);
/** @brief Create a blank diagram after confirming replacement. */
function newDocument() {
  session.flush();
  if (confirm("新しい図面を作成しますか？")) {
    newDrawing(detectType(session.document.source) ?? "flow");
  }
}

/** @brief Read and validate a file before replacing the current diagram.
 * @param [in] file Selected JSON or Mermaid source.
 */
async function openDocument(file: File) {
  if (!host.readFile) return;
  try {
    const value = await host.readFile(file);
    const next = file.name.toLowerCase().endsWith(".json") ? project(JSON.parse(value)) : project({version: 3, source: value});
    session.flush();
    if (!confirm("現在の図面を置き換えますか？")) return;
    session.replace(next);
    selection = null;
    rebuild();
    if (!graph) setMode("mermaid");
  } catch (error) {
    status("status", errorText(error), true);
  }
}

/** @brief Apply pending edits before requesting the host's standard save. */
function saveDocument() {
  finishInline(true);
  session.flush();
  host.save?.();
}

/** @brief Download the complete diagram including positions and transition notes. */
function exportJson() {
  finishInline(true);
  session.flush();
  host.exportFile("sadamaru.json", "application/json", JSON.stringify(JSON.parse(session.snapshot()), null, 2));
}

function exportCsv(){
  session.flush();if(graph?.type!=="state")return;
  host.exportFile("state-transitions.csv","text/csv;charset=utf-8",transitionCsv(transitionTable(graph),activeTransitionNotes()));
}
function exportSource(){session.flush();host.exportFile("sadamaru.mmd","text/plain;charset=utf-8",session.document.source);}
function exportSvg(){try{host.exportFile("sadamaru.svg","image/svg+xml",exportDrawing().source);}catch(error){status("status",errorText(error),true);}}
async function copyPng(){
  if(copying||mode!=="diagram")return;copying=true;controls();
  try{
    if(!navigator.clipboard?.write||typeof ClipboardItem!=="function")throw Error("PNGコピー非対応のブラウザです。");
    const blob=png(exportDrawing());blob.catch(()=>{});await navigator.clipboard.write([new ClipboardItem({"image/png":blob})]);status("status","PNGをコピーしました。");
  }catch(error){status("status","PNGコピー失敗: "+(errorText(error)??"許可を確認してください。"),true);}
  finally{copying=false;controls();}
}
document.addEventListener("keydown",e=>{
  if (!(e.target instanceof Node) || (e.target !== document.body && !root.contains(e.target))) return;
  if(e.isComposing||e.keyCode===229||pointer.drag&&e.key!=="Escape")return;
  if(hosted&&(e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="s"&&!(e.target as Element | null)?.closest<SVGElement>("dialog")){
    e.preventDefault();saveDocument();return;
  }
  if((e.target as Element | null)?.closest<SVGElement>("input,textarea,select,dialog"))return;
  if(e.key==="Escape"&&closeMenus()){e.preventDefault();return;}
  if(mode==="diagram"&&graph&&(selection||graph.nodes.length===0)&&e.key==="Tab"&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&!e.repeat&&(e.target===canvas||e.target===document.body)){
    e.preventDefault();
    if(selection?.kind==="edge"){
      cycleEdge(e.shiftKey);
    }else{
      if(!selection&&!inline){startDraft();}
      cycleDraft(e.shiftKey);
    }
    return;
  }
  if(mode==="diagram"&&e.key==="Enter"&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&!e.repeat&&!(e.target as Element | null)?.closest<SVGElement>("button")){
    e.preventDefault();continueDrawing(e.shiftKey);return;
  }
  if(mode!=="diagram"&&["Delete","F2","Escape"].includes(e.key))return;
  if(mode!=="diagram"&&(e.ctrlKey||e.metaKey)&&(e.key.toLowerCase()==="d"||e.shiftKey&&e.key.toLowerCase()==="c"))return;
  if(e.key==="Delete"){e.preventDefault();remove();}
  if(e.key==="F2"&&selection){e.preventDefault();startInline(selection.kind,selection.id,e.shiftKey);}
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="d"){e.preventDefault();duplicate();}
  if((e.ctrlKey||e.metaKey)&&e.shiftKey&&e.key.toLowerCase()==="c"){e.preventDefault();$("pngCopy").click();}
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="z"){e.preventDefault();restore(e.shiftKey?"redo":"undo");}
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="s"){e.preventDefault();if (hosted) {saveDocument();} else {exportJson();}}
  if(e.key==="Escape"){pointer.cancel();selection=null;render();controls();}
},{signal:bindings.signal});
/** @brief Index active annotations by their stable state/event identity.
 * @return Active note texts.
 */
function activeTransitionNotes(){
  return new Map((session.document.transitionNotes??[]).filter(n=>!n.detached).map(n=>[JSON.stringify([n.from,n.event]),n.text]));
}
/** @brief Commit one validated table note using the working project's existing history.
 * @param [in] target Cell or detached annotation.
 * @param [in] text User-entered note.
 * @param [in] revision Project snapshot when editing began.
 */
function saveTableNote(target: NoteTarget, text: string, revision: string) {
  session.saveNote(target,text,revision);
  controls();
  renderTransitionTable();
}

/** @brief Display the current diagram's transition matrix in the shared React view. */
function renderTransitionTable() {
  if (graph?.type !== "state") return;
  tableView = {
    table:transitionTable(graph),notes:session.document.transitionNotes??[],
    revision:session.snapshot(),readOnly:sourceOnly,
  };
  notifyView();
}
/** @brief Fit the visible drawing without changing saved coordinates. */
function fitDrawing(){
  if(!graph||pointer.drag||!graph.nodes.length)return;
  finishInline(true);
  const box=canvas.querySelector<SVGGElement>(":scope > g")?.getBBox();
  if(!box||!box.width||!box.height)return;
  const w=surface.clientWidth,h=surface.clientHeight;
  const scale=Math.max(.25,Math.min(4,(w-48)/box.width,(h-48)/box.height));
  view={scale,x:box.x+(box.width-w/scale)/2,y:box.y+(box.height-h/scale)/2};
  viewport();
}
/** @brief Close transient menus; React owns panel visibility and ARIA. */
function closeMenus(){
  if(menu===null)return false;
  menu=null;notifyView();return true;
}
function toggleMenu(next: WorkspaceMenu){
  menu=menu===next?null:next;notifyView();
}
function preserveInline(trigger: WorkspaceMenu, option?: string){
  if(option!==undefined){
    return trigger==="shapeMenu"?inline?.kind==="draft"&&draftKinds().includes(option):
      inline?.kind==="draft"||inline?.kind==="message";
  }
  return (inline?.kind==="draft"&&trigger!=="exportMenu")||(inline?.kind==="message"&&trigger==="edgeMenu");
}
root.addEventListener("pointerdown",event=>{
  if(!(event.target as Element | null)?.closest<HTMLElement>("#shapeMenu,#edgeMenu,#exportMenu,#shapePanel,#edgePanel,#exportPanel")){closeMenus();}
}, {signal: bindings.signal});
$("exportPanel").addEventListener("click",event=>{
  if((event.target as Element | null)?.closest<HTMLElement>("button")){closeMenus();}
}, {signal: bindings.signal});
$("shortcutHelp").addEventListener("click", ()=>{closeMenus();$("helpDialog").showModal();}, {signal: bindings.signal});
$("closeHelp").addEventListener("click", ()=>$("helpDialog").close(), {signal: bindings.signal});
/** @brief Apply an authoritative project without echoing it back to the host. */
function loadProject(text: string){
  session.load(text,!!(inline||pointer.drag?.moved),()=>{
    selection=null;
    pointer.reset();
    rebuild();
    if(!graph){setMode("mermaid");}
  });
}
if(sourceOnly){
  status("status","Mermaidファイルには配置・経路・補足を保存できません。必要な場合はJSONを書き出してください。");
}
host.start({
  load:loadProject,
  status:(message,error=false)=>status("status",message,error),
  conflict:()=>{$("saveWarning").hidden=false;}
});
const recoveryOriginal = host.recoveryOriginal?.();
if (recoveryOriginal !== undefined) {
  const button = $("saveRecoveryOriginal");
  button.hidden = false;
  button.addEventListener("click", () => {
    host.exportFile("sadamaru-recovery.json", "application/json", recoveryOriginal);
  }, {signal: bindings.signal});
}
rebuild();

/** @brief Track the visual viewport while mobile software keyboards are visible. */
function resizeVisibleViewport(){
  const visual=window.visualViewport;
  if(visual&&visual.scale===1){
    document.documentElement.style.setProperty("--visible-height",Math.floor(visual.height)+"px");
  }
}
window.addEventListener("resize",()=>{if(graph){viewport();}},{signal:bindings.signal});
window.visualViewport?.addEventListener("resize",resizeVisibleViewport,{signal:bindings.signal});
resizeVisibleViewport();
const observer=new ResizeObserver(()=>{
  if(!graph||mode!=="diagram")return;
  const r=inline?.kind==="draft"?inline.rect:inline?.kind==="node"?rectangles().get(inline.id):null;
  if(r){reveal(r);}else if(inline?.kind==="message"){revealMessage();}else{viewport();}
});
observer.observe(surface);
window.addEventListener("pagehide",()=>{
  if(!hosted){finishInline(true);session.flush();}
},{signal:bindings.signal,capture:true});
return {
  selectMode: setMode,
  changeSource: value => session.changeSource(value),
  newDocument,
  openDocument,
  saveDocument,
  exportJson, exportSource, exportCsv, exportSvg, copyPng,
  changeType, zoomBy:factor=>zoomAt(view.scale*factor), resetZoom, fitDrawing, resetLayout,
  duplicate, remove, toggleRoute, continueDrawing, pickShape, pickEdge, toggleMenu, closeMenus, preserveInline,
  saveNote: saveTableNote, layout:()=>{if(graph&&mode==="diagram"){viewport();}},
  undo: () => restore("undo"),
  redo: () => restore("redo"),
  dispose() {
    bindings.abort();observer.disconnect();host.dispose();
    session.dispose();
    pointer.dispose();
    document.documentElement.style.removeProperty("--visible-height");
  },
};
}
