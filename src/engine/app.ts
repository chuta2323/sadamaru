/** @file @brief Mermaid source editing, direct manipulation, persistence and export. */
import {TYPES,NODE_TYPES,EDGE_TYPES,parse,serialize,example,newId,detectType,transitionTable,transitionCsv} from "../domain/model.ts";
import {snap,size,route,midpoint,ports,nearestPort,nextNodePosition,moveRouteHandle} from "../domain/layout.ts";
import {createElement} from "react";
import {createRoot} from "react-dom/client";
import {TransitionWorkspace} from "../components/TransitionWorkspace.tsx";
import {updateTransitionNote} from "../application/transition-notes.ts";
import {MAX_SOURCE, MAX_COORD, readProject as project, writeProject} from "../domain/project.ts";
import {createDiagramGeometry, sequenceRows} from "./diagram-geometry.ts";
import {drawGraph, svg, nodeGraphic, definitions, edgeAppearance} from "./diagram-svg.ts";
import {createPreview} from "./mermaid-preview.ts";
import type {DiagramType, DiagramEdge, Graph} from '../domain/model.ts';
import type {Project} from '../domain/project.ts';
import type {Point, Rectangle, RouteGeometry} from '../domain/layout.ts';
import type {PlacedNode} from './diagram-geometry.ts';
import type {Selection} from './diagram-svg.ts';
import type {NoteTarget} from '../application/transition-notes.ts';
import type {EditorHost} from '../platform/types.ts';

import type {WorkspaceCommands, WorkspaceMode, WorkspaceView} from '../application/workspace-view.ts';

/** @brief SVG viewport in drawing units. */
interface View extends Point {scale: number}
/** @brief Pending new node before a graph edit is committed. */
interface Draft {kind: 'draft'; from: string | null; nodeKind: string; op: string; rect: PlacedNode}
/** @brief Pending sequence message. */
interface Message {kind: 'message'; from: string; to: string; op: string}
/** @brief The three inline input paths supported by the editor. */
type Inline = (Draft | Message | Selection) & {members?: boolean};
/** @brief Drawing state shared by all pointer gestures. */
interface Gesture {pointer: number; start: Point; matrix: DOMMatrix; before: string; moved: boolean}
/** @brief Drag state, discriminated by the interaction that created it. */
type Drag = Gesture & (
  {kind: 'pan'; view: View; clientX: number; clientY: number} |
  {kind: 'connect'; id: string; port: string; end: Point} |
  {kind: 'reconnect'; id: string; side: 'from' | 'to'; anchor: Point; end: Point} |
  {kind: 'resize'; id: string; corner: string; origin: PlacedNode} |
  {kind: 'bend'; id: string; index: number; path: Point[]; segment: boolean; original?: RouteGeometry; fromPort: string; toPort: string} |
  {kind: 'node'; id: string; origin: Point; members: boolean; graphic?: SVGGElement; paintOrigin?: Point; incident?: {edge: DiagramEdge; lines: NodeListOf<SVGPolylineElement>; points: Point[]}[]} |
  {kind: 'label'; id: string; origin: Point; members: boolean; labelGraphic?: SVGGElement; labelPaintOrigin?: Point} |
  {kind: 'edge'; id: string}
);
/** @brief Last tap candidate for touch double-tap editing. */
type Tap = Point & Selection & {members: boolean; time: number};
/** @brief Two-finger zoom anchor. */
type Pinch = Point & {ids: number[]; scale: number; distance: number};
/** @brief Typed port attachment. */
interface PortHit {id: string; port: string}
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
let loadingProject = false, awaitingFile = hosted, acknowledged = "", sent = "";
const MAX_HISTORY=50;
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
let state: Project={source:example("flow"),positions:Object.create(null),labels:Object.create(null),routes:Object.create(null)};
let graph: Graph | null = null, selection: Selection | null = null, drag: Drag | null = null;
let undo: string[] = [], redo: string[] = [];
let timer: ReturnType<typeof setTimeout> | null = null, copying = false, lastTap: Tap | null = null;
let view: View = {x:0,y:0,scale:1};
let inline: Inline | null = null, mode: WorkspaceMode = "diagram", lastValidGraph: Graph | null = null, edgeOp = "-->";
let lastFlowKind: string | null = null;
const touches=new Map<number, Point>();
let pinch: Pinch | null = null;
const geometry = createDiagramGeometry();
let dragFrame=0,dragPreview: SVGPolylineElement | null = null;
const transitionRoot = createRoot($("tableWorkspace"));
const official=createPreview($("official"),$("previewStatus"),bindings.signal);
/** @brief Set a status message without interpreting user markup.
 * @param [in] id Status element ID.
 * @param [in] value Message.
 * @param [in] error Error state.
 */
function status(id: string,value: string,error=false){$(id).textContent=value;$(id).classList.toggle("error",error);}
/** @brief Preserve annotations whose state or event was removed, without assigning them to a different cell.
 * @param [in] next Successfully parsed graph.
 */
function reconcileTransitionNotes(next: Graph){
  if(!state.transitionNotes?.length)return;
  const table=next.type==="state"?transitionTable(next):null;
  const rows=new Set(table?.rows.map(n=>n.id)??[]),events=new Set(table?.events??[]);
  for(const note of state.transitionNotes){
    if(note.detached)continue;
    if(!rows.has(note.from)||!events.has(note.event)){
      note.detached=true;
    }else{
      note.stateName=table?.names.get(note.from) ?? note.stateName;
    }
  }
}
/** @brief Serialize the working state for undo and persistence.
 * @return State snapshot.
 */
function snapshot(){return writeProject(state);}

let sourceText = state.source;
/** @brief Publish the source draft and toolbar state to both host views. */
function notifyView() {
  publishView({
    mode,
    tableAvailable: graph?.type === 'state',
    source: sourceText,
    sourceDisabled: awaitingFile,
    canUndo: !awaitingFile && (hosted || undo.length > 0),
    canRedo: !awaitingFile && (hosted || redo.length > 0),
  });
}

/** @brief Replace the displayed source while keeping text edits batched.
 * @param [in] value Source draft from React.
 */
function changeSource(value: string) {
  sourceText = value;
  notifyView();
  if (timer !== null) clearTimeout(timer);
  timer = setTimeout(() => {timer = null; flush();}, 220);
}
/** @brief Retain changed snapshots only.
 * @param [in] before Previous project snapshot.
 */
function remember(before: string){
  if(hosted||before===snapshot())return;
  undo.push(before);if(undo.length>MAX_HISTORY){undo.shift();}redo=[];
}
/** @brief Persist only when the project changed.
 */
function persist(){
  if(!loadingProject&&!awaitingFile){
    const value=snapshot();
    if(!hosted||sent!==value){
      sent=value;
      host.update(value);
    }
  }
}
/** @brief Restore a history state and refresh the editor.
 * @param [in,out] from Source stack.
 * @param [in,out] to Destination stack.
 */
function restore(from: string[],to: string[]){
  flush();
  if(hosted){
    finishInline(true);
    host.history?.(from===undo?"undo":"redo");
    return;
  }
  if(!from.length)return;
  lastTap=null;
  to.push(snapshot());state=project(JSON.parse(from.pop()!));lastValidGraph=null;sourceText=state.source;selection=null;rebuild();
}
/** @brief Retrieve the current diagram bounds through the shared geometry cache. */
function rectangles() {
  if (!graph) throw Error("図面を開いてください。");
  return geometry.rectangles(graph, state.positions);
}

/** @brief Draw from the current model using the same renderer for editing and export.
 * @param [in] parent SVG root.
 * @param [in] interactive Include selection and hit targets.
 * @return Drawing content group.
 */
function draw(parent: SVGSVGElement, interactive: boolean) {
  if (!graph) throw Error("図面を開いてください。");
  const map = rectangles();
  return drawGraph(parent, interactive, graph, state, map, geometry.diagramPaths(graph, map, state.routes), selection);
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
/** @brief Redraw the diagram without changing its viewport. */
function render(){
  if(dragFrame){cancelAnimationFrame(dragFrame);dragFrame=0;}
  dragPreview=null;
  if(!graph||mode!=="diagram"){positionDrawingControls();return;}
  draw(canvas,true);
  if(drag?.kind==="node"&&graph.type!=="sequence"){
    const map=rectangles(),paths=geometry.diagramPaths(graph,map,state.routes);
    drag.graphic=canvas.querySelector<SVGGElement>('[data-node="'+CSS.escape(drag.id)+'"]') ?? undefined;
    drag.paintOrigin=map.get(drag.id);
    drag.incident=[];
    for(const edge of graph.edges){
      if(edge.from!==drag.id&&edge.to!==drag.id)continue;
      const lines=canvas.querySelectorAll<SVGPolylineElement>('.edge[data-edge="'+edge.id+'"] polyline');
      const points = paths.get(edge.id);
      if (points) {
        drag.incident.push({edge, lines, points});
      }
    }
  }
  if(drag?.kind==="label"){
    drag.labelGraphic=canvas.querySelector<SVGGElement>('[data-label="'+drag.id+'"]') ?? undefined;
    drag.labelPaintOrigin=state.labels[drag.id]??{x:0,y:0};
  }
  if(inline?.kind==="message"){
    const points=messagePath(inline);
    if(points){
      canvas.append(svg("polyline",{points:points.map(p=>p.x+","+p.y).join(" "),...edgeAppearance(inline.op,"","#f97316"),opacity:.65,"pointer-events":"none","data-message-draft":"true"}));
    }
  }
  if(inline?.kind==="draft"){
    const r=inline.rect,ghost=svg("g",{"data-draft":"true",opacity:.65,"pointer-events":"none"});
    const map=rectangles(),origin=map.get(inline.from ?? "");
    if(origin){
      const points=route(inline.nodeKind==="start"?r:origin,inline.nodeKind==="start"?origin:r,graph.type==="sequence",graph.edges.length,{},[...map.values()],geometry.diagramPaths(graph,map,state.routes).values()).map(p=>p.x+","+p.y).join(" ");
      ghost.append(svg("polyline",{points,...edgeAppearance(inline.op,"","#f97316")}));
    }
    ghost.append(nodeGraphic({...r,node:{...r.node,label:""}},false,graph.type,selection));canvas.append(ghost);
  }
  viewport();
  if((drag?.kind==="connect"||drag?.kind==="reconnect")&&drag.end){
    const r=rectangles().get(drag.id),p=drag.kind==="reconnect"?drag.anchor:r&&ports(r)[drag.port];
    if(p){
      dragPreview=svg("polyline",{points:p.x+","+p.y+" "+drag.end.x+","+drag.end.y,fill:"none",stroke:"#f97316","stroke-width":1.6,"stroke-dasharray":"5 3","pointer-events":"none"});
      canvas.append(dragPreview);
    }
  }
}
/** @brief Coalesce pointer-driven updates into one paint per animation frame. */
function scheduleDragPaint(){
  if(dragFrame)return;
  dragFrame=requestAnimationFrame(()=>{
    dragFrame=0;
    if(!drag)return;
    if(drag.kind==="pan"){
      viewport();
    }else if(dragPreview&&(drag.kind==="connect"||drag.kind==="reconnect")){
      const r=rectangles().get(drag.id),p=drag.kind==="reconnect"?drag.anchor:r&&ports(r)[drag.port];
      if(p){dragPreview.setAttribute("points",p.x+","+p.y+" "+drag.end.x+","+drag.end.y);}
    }else if(drag.kind==="node"&&drag.graphic&&drag.paintOrigin&&drag.incident){
      const p=state.positions[drag.id],dx=p.x-drag.paintOrigin.x,dy=p.y-drag.paintOrigin.y;
      drag.graphic.setAttribute("transform","translate("+dx+" "+dy+")");
      // Preview attached endpoints. Resolve obstacles and final label positions on release.
      const {id} = drag;
      for(const {edge,lines,points} of drag.incident){
        const coords=points.map((point,i)=>{
          const move=(i===0&&edge.from===id)||(i===points.length-1&&edge.to===id);
          return move?(point.x+dx)+","+(point.y+dy):point.x+","+point.y;
        }).join(" ");
        for(const line of lines){line.setAttribute("points",coords);}
      }
    }else if(drag.kind==="label"&&drag.labelGraphic&&drag.labelPaintOrigin){
      const p=state.labels[drag.id],origin=drag.labelPaintOrigin;
      drag.labelGraphic.setAttribute("transform","translate("+(p.x-origin.x)+" "+(p.y-origin.y)+")");
    }else{
      render();
    }
  });
}
/** @brief Zoom around a local viewport coordinate.
 * @param [in] scale Requested zoom.
 * @param [in] x Screen x.
 * @param [in] y Screen y.
 */
function zoomAt(scale: number,x=surface.clientWidth/2,y=surface.clientHeight/2){
  if(!graph||drag)return;
  const next=Math.max(.25,Math.min(4,scale));
  view.x+=x/view.scale-x/next;view.y+=y/view.scale-y/next;view.scale=next;viewport();
}
/** @brief Synchronize editing affordances and current selection.
 */
function controls(){
  const editable=!!graph&&!awaitingFile,type=graph?.type??detectType(state.source);
  $("tableCsv").hidden=graph?.type!=="state";
  for(const button of $("diagramTypes").querySelectorAll("button")){
    button.setAttribute("aria-pressed",String(button.dataset.type===type));
  }
  if(type){palette(type);edgePalette(type);}
  for(const panel of ["shapePanel","edgePanel"]){
    for(const button of $(panel).querySelectorAll("button")){button.disabled=!editable;}
  }
  $("shapeMenu").disabled=!editable;$("edgeMenu").disabled=!editable;$("fit").disabled=!editable;
  $("reset").disabled=!editable||sourceOnly;
  $("duplicate").disabled=!editable||selection?.kind!=="node"||["start","end"].includes(graph?.nodes.find(n=>n.id===selection?.id)?.kind ?? "");
  $("remove").disabled=!editable||!selection;
  $("svgSave").disabled=mode!=="diagram"||!graph||!graph.nodes.length;$("pngCopy").disabled=mode!=="diagram"||!graph||!graph.nodes.length||copying;
  notifyView();
  canvas.toggleAttribute("hidden",!editable);
  if(!editable){$("nodeWell").hidden=true;}
  $("invalidDrawing").hidden=editable;
  if(!editable){closeMenus();}
  positionDrawingControls();
}
/** @brief Refresh the editor without dropping unsupported Mermaid constructs.
 * @param [in] parsed Already validated graph, or null to parse the source.
 * @param [in] parseError Already detected parse error, if any.
 */
function rebuild(parsed: Graph | null = null,parseError: unknown = null){
  try{
    if(parseError)throw parseError;
    graph=parsed??parse(state.source);
    if(graph.type!=="flow"||!graph.nodes.length){lastFlowKind=null;}
    lastValidGraph=graph;
    if(selection&&!(selection.kind==="node"?graph.nodes:graph.edges).some(n=>n.id===selection?.id)){selection=null;}
    canvas.removeAttribute("hidden");render();
    status("codeStatus","双方向同期 · 基本構文");
  }catch(error){
    graph=null;selection=null;drag=null;lastTap=null;
    canvas.replaceChildren();
    status("codeStatus",errorText(error)+" コードは保持されます。",true);
  }
  if(mode==="table"&&graph?.type!=="state"){
    setMode(graph?"diagram":"mermaid");
  }
  controls();persist();
  if(mode==="mermaid"){official.render(state.source);}
  if(mode==="table"){renderTransitionTable();}
}
/** @brief Transfer geometry to unchanged relations in source order, including duplicates.
 * @param [in] old Previous parsed graph.
 * @param [in] next New parsed graph.
 */
function remapRelations(old: Graph,next: Graph){
  const key=(e: DiagramEdge)=>JSON.stringify([e.from,e.to,e.op,e.label]),buckets=new Map<string, {edges: DiagramEdge[]; index: number}>();
  for(const edge of old.edges){
    const id=key(edge);
    if(!buckets.has(id)){buckets.set(id,{edges:[],index:0});}
    buckets.get(id)!.edges.push(edge);
  }
  const matches=new Map<DiagramEdge, DiagramEdge>(),remaining=new Set(old.edges);
  for(const edge of next.edges){
    const bucket=buckets.get(key(edge)),match=bucket?.edges[bucket.index++];
    if(match){matches.set(edge,match);remaining.delete(match);}
  }
  // A renamed parallel edge is identifiable only when one candidate remains on each side.
  const groups=new Map<string,{before: DiagramEdge[]; after: DiagramEdge[]}>();
  for(const [side,edges] of [["before",remaining],["after",next.edges.filter(e=>!matches.has(e))]] as const){
    for(const edge of edges){
      const id=JSON.stringify([edge.from,edge.to,edge.op]);
      if(!groups.has(id)){groups.set(id,{before:[],after:[]});}
      groups.get(id)![side].push(edge);
    }
  }
  for(const {before,after} of groups.values()){
    if(before.length===1&&after.length===1){matches.set(after[0],before[0]);}
  }
  const labels=Object.create(null),routes=Object.create(null);
  for(const [edge,match] of matches){
    if(Object.hasOwn(state.labels,match.id)){labels[edge.id]=state.labels[match.id];}
    if(Object.hasOwn(state.routes,match.id)){routes[edge.id]=state.routes[match.id];}
  }
  state.labels=labels;state.routes=routes;
}
/** @brief Commit pending text editing before another operation.
 */
function flush(){
  if(timer!==null){clearTimeout(timer);timer=null;}
  if(awaitingFile||sourceText===state.source)return;
  const before=snapshot(),oldType=detectType(state.source),newType=detectType(sourceText);
  if(sourceText.length>MAX_SOURCE){status("codeStatus","コードは10万文字までです。",true);sourceText=state.source;notifyView();return;}
  state.source=sourceText;
  if(oldType&&newType&&oldType!==newType){state.positions=Object.create(null);state.labels=Object.create(null);state.routes=Object.create(null);}
  // Edge IDs are positional in Mermaid; retain offsets only for unchanged relations.
  let next=null,parseError=null;
  try{
    next=parse(state.source);
  }catch(error){
    parseError=error;
  }
  if(next){
    reconcileTransitionNotes(next);
    const old=lastValidGraph;
    if(old&&old.type===next.type){
      remapRelations(old,next);
    }else{
      state.labels=Object.create(null);state.routes=Object.create(null);
    }
  }
  remember(before);rebuild(next,parseError);
}
/** @brief Apply a GUI operation transactionally and serialize its supported model.
 * @param [in] change Model mutation.
 * @retval true Mutation committed.
 * @retval false Mutation rejected without changing the project.
 */
function edit(change: (graph: Graph) => void){
  flush();if(!graph||awaitingFile)return false;
  const before=snapshot(),next=structuredClone(graph),previousSelection=selection;
  try{
    for(const [id,r] of rectangles()){if(!Object.hasOwn(state.positions,id)){state.positions[id]={x:r.x,y:r.y};}}
    change(next);
    const code=serialize(next);const parsed=parse(code);
    if(parsed.nodes.length!==next.nodes.length||parsed.edges.length!==next.edges.length){throw Error("Mermaidに変換できない図形・接続があります。");}
    state.source=code;sourceText=code;reconcileTransitionNotes(parsed);remember(before);rebuild(parsed);return true;
  }catch(error){
    state=project(JSON.parse(before));selection=previousSelection;sourceText=state.source;rebuild();status("status",errorText(error),true);return false;
  }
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
  edit(g=>{const id="e"+g.edges.length;g.edges.push({id,from,to,op:edgeOp,label:g.type==="sequence"?"message":""});if(g.type!=="sequence"){state.routes[id]={mode:"orthogonal",fromPort,toPort};}selection={kind:"edge",id};});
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
  if(edge[side]===hit.id&&(graph.type==="sequence"||state.routes[id]?.[key]===hit.port)){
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
      setRoute(id,{[key]:hit.port,points:[]});
    }
    selection={kind:"edge",id};
  });
}
/** @brief Convert a screen pointer to SVG coordinates.
 * @param [in] event Pointer event.
 * @param [in] matrix Screen-to-document transform.
 * @return SVG point.
 */
function point(event: Pick<MouseEvent,"clientX" | "clientY">,matrix=canvas.getScreenCTM()!.inverse()){
  const p=canvas.createSVGPoint();p.x=event.clientX;p.y=event.clientY;return p.matrixTransform(matrix);
}
/** @brief Clamp document coordinates for safe rendering and import.
 * @param [in] value Coordinate.
 * @return Bounded coordinate.
 */
function clamp(value: number){return Math.max(-MAX_COORD,Math.min(MAX_COORD,value));}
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
      g.nodes=g.nodes.filter(n=>n.id!==selected.id);g.edges=g.edges.filter(e=>e.from!==selected.id&&e.to!==selected.id);delete state.positions[selected.id];
    }else{g.edges=g.edges.filter(e=>e.id!==selected.id);}
    const offsets=Object.create(null),geometry=Object.create(null);g.edges.forEach((e,i)=>{if(Object.hasOwn(state.labels,e.id)){offsets["e"+i]=state.labels[e.id];}if(Object.hasOwn(state.routes,e.id)){geometry["e"+i]=state.routes[e.id];}e.id="e"+i;});state.labels=offsets;state.routes=geometry;selection=null;
  });
}
/** @brief Export the editable diagram without grid or handles.
 * @return SVG source and dimensions.
 */
function exportDrawing(){
  flush();if(mode!=="diagram"||!graph||!graph.nodes.length)throw Error("編集図面がありません。");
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
$("diagramTypes").addEventListener("click",event=>{
  const button=(event.target as Element | null)?.closest<HTMLElement>("button[data-type]");
  if(!button||drag)return;
  finishInline(true);flush();
  const type=button.dataset.type as DiagramType | undefined;
  if (!type || !Object.hasOwn(TYPES,type)) return;
  if(detectType(state.source)===type)return;
  if(!confirm("図種を変更して新規作成しますか？"))return;
  newDrawing(type);
}, {signal: bindings.signal});
/** @brief Start a new drawing of the selected type.
 * @param [in] type Diagram type.
 */
function newDrawing(type: DiagramType){
  lastFlowKind=null;
  const before=snapshot();state={source:TYPES[type][1]+"\n",positions:Object.create(null),labels:Object.create(null),routes:Object.create(null)};view={x:0,y:0,scale:1};lastValidGraph=null;sourceText=state.source;selection=null;remember(before);rebuild();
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
    g.nodes.push(node);state.positions[id]={x:clamp(x),y:clamp(y)};selection={kind:"node",id};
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
  if(mode!=="diagram"||!graph||drag||inline)return;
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
  if(!graph||mode!=="diagram"||drag||pinch||inline?.kind==="edge")return;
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
      state.positions[newNodeId]={x:snap(old.x+(old.w-dims.w)/2),y:snap(old.y+(old.h-dims.h)/2)};
      delete state.positions[id];
      for(const edge of g.edges){
        const geometry=state.routes[edge.id];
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
    const natural=size(node,g.type),position=state.positions[id];
    const r={...old,node,w:Math.max(natural.w,position.w??0),h:Math.max(natural.h,position.h??0)};
    if(g.type==="sequence")return;
    // Preserve the relative attachment location when outlines use different port names.
    const before=ports(old);
    for(const edge of g.edges){
      const geometry=state.routes[edge.id];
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
      g.nodes.push(node);state.positions[id]={x:r.x,y:r.y};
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
  if(mode!=="diagram"||!graph||drag||inline?.members)return;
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
  const input=$("inlineText"),well=$("nodeWell"),duplicate=$("duplicate"),removeButton=$("remove"),toggle=$("routeToggle");
  if(mode!=="diagram"||!graph){
    well.hidden=true;duplicate.hidden=true;removeButton.hidden=true;toggle.hidden=true;return;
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
    const points=inline.kind==="message"?messagePath(inline,map):geometry.diagramPaths(graph,map,state.routes).get(inline.id);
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
  well.hidden=!!drag||!!pinch||(!rect&&!empty)||rect?.node.kind==="end"||(["edge","message"].includes(inline?.kind ?? "")||Boolean(inline?.members))||x<0||x>sw||y<0||y>sh;
  if(!well.hidden){
    const w=well.offsetWidth,h=well.offsetHeight;
    well.style.left=Math.max(0,Math.min(sw-w,rect?x+8:x-w/2))+"px";
    well.style.top=Math.max(0,Math.min(sh-h,y-h/2))+"px";
  }
  const selected=!!selection&&!drag&&!pinch&&!inline,edge=selection?.kind==="edge";
  duplicate.hidden=!selected||edge||["start","end"].includes(rect?.node.kind ?? "");
  removeButton.hidden=!selected;
  toggle.hidden=!selected||!edge||graph.type==="sequence";
  if(!toggle.hidden&&selection){
    const straight=state.routes[selection.id]?.mode==="straight";
    const action=straight?"接続経路を直交に切替":"接続経路を直線に切替";
    toggle.title=action;toggle.setAttribute("aria-label",action);toggle.setAttribute("aria-pressed",String(straight));
    $("routeIcon").setAttribute("d",straight?"M3 19 21 5":"M3 19h9V5h9");
  }
}
$("nodeWell").addEventListener("pointerdown",event=>event.preventDefault(), {signal: bindings.signal});
$("nodeWell").addEventListener("click", ()=>continueDrawing(), {signal: bindings.signal});
/** @brief Show the shape palette for the current diagram type.
 * @param [in] type Diagram type.
 */
function palette(type: DiagramType){
  const panel=$("palette");if(panel.dataset.type===type)return;
  panel.dataset.type=type;
  panel.replaceChildren(...Object.entries(NODE_NAMES[type]).map(([kind,name])=>{
    const button=document.createElement("button");button.type="button";button.draggable=true;button.dataset.kind=kind;button.title=name;button.setAttribute("aria-label",name);
    const icon=svg("svg",{viewBox:"0 0 64 42","aria-hidden":"true"}),attrs={fill:"none",stroke:"currentColor","stroke-width":1.8};
    if(kind==="decision"){icon.append(svg("path",{d:"M32 3 60 21 32 39 4 21Z",...attrs}));}
    else if(kind==="io"){icon.append(svg("path",{d:"M12 7H60L52 35H4Z",...attrs}));}
    else if(kind==="start"||kind==="end"){icon.append(svg("circle",{cx:32,cy:21,r:11,...attrs,fill:kind==="start"?"currentColor":"none"}));if(kind==="end"){icon.append(svg("circle",{cx:32,cy:21,r:7,fill:"currentColor"}));}}
    else if(kind==="actor"){icon.append(svg("circle",{cx:32,cy:10,r:5,...attrs}),svg("path",{d:"M32 15v12 M20 21h24 M32 27l-10 12 M32 27l10 12",...attrs}));}
    else{icon.append(svg("rect",{x:4,y:6,width:56,height:30,rx:["terminal","state"].includes(kind)?12:0,...attrs}));if(kind==="class"){icon.append(svg("path",{d:"M4 17H60M4 26H60",...attrs}));}}
    const caption=document.createElement("span");caption.textContent=name;button.append(icon,caption);
    button.addEventListener("pointerdown",event=>{
      if(inline?.kind==="draft"&&draftKinds().includes(kind)){event.preventDefault();}
    }, {signal: bindings.signal});
    button.addEventListener("click", ()=>{
      closeMenus();
      if(inline?.kind==="draft"){
        changeDraftKind(kind);return;
      }
      if(["start","end"].includes(kind)){
        addNode(kind);
      }else{
        startDraft(null,kind);
      }
    }, {signal: bindings.signal});
    button.addEventListener("dragstart",event=>{if (event.dataTransfer) {event.dataTransfer.setData("application/x-sadamaru-shape",kind);event.dataTransfer.effectAllowed="copy";}}, {signal: bindings.signal});
    button.addEventListener("dragend",closeMenus, {signal: bindings.signal});
    return button;
  }));
}
/** @brief Synchronize the active relation type and its palette indication.
 * @param [in] op Supported Mermaid relation operator.
 */
function chooseEdgeOp(op: string){
  edgeOp=op;
  for(const button of $("edgePalette").querySelectorAll("button")){
    button.setAttribute("aria-pressed",String(button.dataset.op===op));
  }
}
/** @brief Cycle a selected relation or a pending relation without changing its geometry.
 * @param [in] reverse Cycle backward.
 */
function cycleEdge(reverse: boolean){
  if(!graph||mode!=="diagram"||drag||pinch)return;
  lastTap=null;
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
/** @brief Build a graphical palette for the Mermaid relation types of the active diagram.
 * @param [in] type Diagram type.
 */
function edgePalette(type: DiagramType){
  const panel=$("edgePalette");
  if(panel.dataset.type===type)return;
  panel.dataset.type=type;
  const entries=Object.entries(EDGE_NAMES[type]);
  if(!Object.hasOwn(EDGE_NAMES[type],edgeOp)){
    edgeOp=entries[0][0];
  }
  panel.replaceChildren(...entries.map(([op,name],index)=>{
    const button=document.createElement("button");
    button.type="button";button.dataset.op=op;button.title=name+" ("+op+")";button.setAttribute("aria-label",name);button.setAttribute("aria-pressed",String(op===edgeOp));
    const icon=svg("svg",{viewBox:"0 0 64 26","aria-hidden":"true"}),prefix="edge-palette-"+index+"-";
    definitions(icon,prefix,"currentColor","var(--bg)");
    icon.append(svg("line",{x1:7,y1:13,x2:57,y2:13,...edgeAppearance(op,prefix,"currentColor")}));
    const caption=document.createElement("span");caption.textContent=name;
    button.append(icon,caption);
    button.addEventListener("pointerdown",event=>{
      if(inline?.kind==="draft"||inline?.kind==="message"){event.preventDefault();}
    }, {signal: bindings.signal});
    button.addEventListener("click", ()=>{
      chooseEdgeOp(op);
      if(inline?.kind==="draft"||inline?.kind==="message"){
        inline.op=op;render();
      }
      closeMenus();
    }, {signal: bindings.signal});
    return button;
  }));
}
/** @brief Duplicate a selected node without duplicating its relations. */
function duplicate(){
  if(selection?.kind!=="node"||!graph)return;
  const original=graph.nodes.find(n=>n.id===selection?.id),r=rectangles().get(selection.id);
  if(!original||!r||["start","end"].includes(original.kind))return;
  edit(g=>{
    const id=newId(g,original.kind);g.nodes.push({...structuredClone(original),id});
    state.positions[id]={x:snap(r.x+(g.type==="sequence"?r.w+60:40)),y:g.type==="sequence"?40:snap(r.y+40),w:r.w,h:r.h};selection={kind:"node",id};
  });
}
$("duplicate").addEventListener("click", duplicate, {signal: bindings.signal});
canvas.addEventListener("dragover",e=>{if(graph&&e.dataTransfer?.types.includes("application/x-sadamaru-shape")){e.preventDefault();e.dataTransfer.dropEffect="copy";}}, {signal: bindings.signal});
canvas.addEventListener("drop",e=>{if(!graph||!e.dataTransfer)return;const kind=e.dataTransfer.getData("application/x-sadamaru-shape");if(Object.hasOwn(NODE_NAMES[graph.type],kind)){e.preventDefault();addNode(kind,point(e));}}, {signal: bindings.signal});
$("remove").addEventListener("click", remove, {signal: bindings.signal});
$("reset").addEventListener("click", ()=>{flush();if(!graph)return;const before=snapshot();state.positions=Object.create(null);state.labels=Object.create(null);state.routes=Object.create(null);view={x:0,y:0,scale:1};remember(before);render();controls();persist();}, {signal: bindings.signal});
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
    const points=geometry.diagramPaths(graph,rectangles(),state.routes).get(id);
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
/** @brief Find a connection target near a node.
 * @param [in] p World position.
 * @return Target or null.
 */
function hitPort(p: Point): PortHit | null{
  for(const [id,r] of [...rectangles()].reverse()){
    const port=nearestPort(r,p),q=ports(r)[port];
    if(Math.hypot(p.x-q.x,p.y-q.y)<=12/view.scale||(p.x>=r.x&&p.x<=r.x+r.w&&p.y>=r.y&&p.y<=r.y+r.h))return {id,port};
  }
  if(graph?.type==="sequence"){
    const map=rectangles(),bottom=Math.max(220,(sequenceRows(graph,map).at(-1) ?? 0)+40);
    for(const [id,r] of map){
      if(Math.abs(p.x-r.x-r.w/2)<=12/view.scale&&p.y>=r.y&&p.y<=bottom)return {id,port:"s"};
    }
  }
  return null;
}
/** @brief Update a connector's geometry.
 * @param [in] id Edge ID.
 * @param [in] change Route fields.
 */
function setRoute(id: string,change: Partial<RouteGeometry>){state.routes[id]={mode:"orthogonal",...state.routes[id],...change};}
$("routeToggle").addEventListener("click", ()=>{
  if(sourceOnly){status("status","接続経路の設定はJSONに保存してください。",true);return;}
  if(selection?.kind!=="edge"||!graph||graph.type==="sequence"||mode!=="diagram"||drag||inline)return;
  const before=snapshot(),next=state.routes[selection.id]?.mode==="straight"?"orthogonal":"straight";
  setRoute(selection.id,{mode:next,points:[]});
  remember(before);render();controls();persist();canvas.focus({preventScroll:true});
}, {signal: bindings.signal});
/** @brief Switch editing surfaces without replacing or translating the document.
 * @param [in] next Target mode.
 */
function setMode(next: typeof mode){
  if(drag)return;
  finishInline(true);flush();
  if(next==="table"&&graph?.type!=="state")return;
  mode=next;
  const diagram=mode==="diagram";
  $("workspace").hidden=!diagram;$("mermaidWorkspace").hidden=mode!=="mermaid";$("tableWorkspace").hidden=mode!=="table";$("drawingTools").hidden=!diagram;
  closeMenus();
  $("svgSave").hidden=!diagram;$("pngCopy").hidden=!diagram;
  controls();
  if(diagram){
    render();viewport();
  }else if(mode==="mermaid"){
    official.render(state.source);
  }else{
    renderTransitionTable();
  }
}
$("minus").addEventListener("click", ()=>zoomAt(view.scale/1.25), {signal: bindings.signal});
$("plus").addEventListener("click", ()=>zoomAt(view.scale*1.25), {signal: bindings.signal});
$("zoom").addEventListener("click", ()=>{if(!drag){view={x:0,y:0,scale:1};viewport();}}, {signal: bindings.signal});
$("fit").addEventListener("click", fitDrawing, {signal: bindings.signal});
canvas.addEventListener("wheel",e=>{
  if(!graph)return;
  e.preventDefault();finishInline(true);
  const box=surface.getBoundingClientRect();zoomAt(view.scale*Math.exp(-e.deltaY*.0015),e.clientX-box.left,e.clientY-box.top);
},{signal: bindings.signal, passive:false});
/** @brief Begin a touch zoom gesture, rolling back any incomplete geometry drag.
 * @param [in] event Second touch.
 * @retval true Pointer belongs to a multi-touch gesture.
 * @retval false Continue with ordinary single-pointer editing.
 */
function beginPinch(event: PointerEvent){
  if(event.pointerType!=="touch")return false;
  touches.set(event.pointerId,{x:event.clientX,y:event.clientY});
  if(touches.size<2||!graph)return false;
  canvas.setPointerCapture(event.pointerId);
  if(pinch)return true;
  if(drag){
    const pending=drag;drag=null;lastTap=null;
    if(pending.kind!=="pan"&&pending.moved){
      state=project(JSON.parse(pending.before));rebuild();
    }
  }
  finishInline(true);
  const ids=[...touches.keys()].slice(0,2),[a,b]=ids.map(id=>touches.get(id)),box=surface.getBoundingClientRect();
  if (!a || !b) return false;
  const x=(a.x+b.x)/2-box.left,y=(a.y+b.y)/2-box.top;
  pinch={ids,scale:view.scale,distance:Math.max(1,Math.hypot(a.x-b.x,a.y-b.y)),x:view.x+x/view.scale,y:view.y+y/view.scale};
  render();return true;
}
/** @brief Update a two-finger zoom around the original world-space midpoint.
 * @param [in] event Moved pointer.
 * @retval true Gesture consumed the pointer event.
 * @retval false Normal drag handling should continue.
 */
function movePinch(event: PointerEvent){
  if(!touches.has(event.pointerId))return false;
  touches.set(event.pointerId,{x:event.clientX,y:event.clientY});
  if(!pinch)return false;
  const [a,b]=pinch.ids.map(id=>touches.get(id));
  if(!a||!b)return true;
  const box=surface.getBoundingClientRect(),scale=Math.max(.25,Math.min(4,pinch.scale*Math.hypot(a.x-b.x,a.y-b.y)/pinch.distance));
  view={scale,x:pinch.x-((a.x+b.x)/2-box.left)/scale,y:pinch.y-((a.y+b.y)/2-box.top)/scale};
  viewport();return true;
}
/** @brief Remove a touch pointer and end zoom without creating an undo entry.
 * @param [in] event Ended or canceled pointer.
 * @retval true Pointer ended an active pinch.
 * @retval false No pinch consumed the event.
 */
function endPinch(event: PointerEvent){
  touches.delete(event.pointerId);
  if(!pinch)return false;
  if(pinch.ids.includes(event.pointerId)){
    pinch=null;positionDrawingControls();
  }
  return true;
}
canvas.addEventListener("pointerdown",e=>{
  if(e.button!==0||beginPinch(e)||drag)return;
  const target=e.target;
  if (!(target instanceof SVGElement || target instanceof HTMLElement)) return;
  finishInline(true);flush();if(!graph)return;
  canvas.focus({preventScroll:true});
  const matrix=canvas.getScreenCTM()!.inverse(),p=point(e,matrix);
  const port=target.closest<SVGElement>("[data-port]"),node=target.closest<SVGElement>("[data-node]")?.dataset.node,edge=target.closest<SVGElement>("[data-edge]")?.dataset.edge,label=target.closest<SVGElement>("[data-label]")?.dataset.label;
  const resize=target.closest<SVGElement>("[data-resize]")?.dataset.resize,bend=target.closest<SVGElement>("[data-bend]"),insert=target.closest<SVGElement>("[data-insert-bend]");
  const endpoint=target.closest<SVGElement>("[data-reconnect]");
  const before=snapshot(),common={pointer:e.pointerId,start:p,matrix,before,moved:false};
  if(sourceOnly&&(resize||bend||insert)){
    status("status","手動の配置・経路はJSONで保存できます。",true);
    return;
  }
  if(bend&&e.altKey){
    lastTap=null;
    const id=bend.dataset.bend;
    if (!id) return;
    const points=[...(state.routes[id]?.points??[])],corner=geometry.diagramPaths(graph,rectangles(),state.routes).get(id)?.[Number(bend.dataset.index)];
    const index=points.findIndex(p=>p.x===corner?.x&&p.y===corner?.y);
    if(index>=0){
      points.splice(index,1);setRoute(id,{points});remember(before);render();persist();
    }
    return;
  }
  if(endpoint){
    const id=endpoint.dataset.reconnect,side=endpoint.dataset.side;
    if (!id || (side!=="from" && side!=="to")) return;
    const points=geometry.diagramPaths(graph,rectangles(),state.routes).get(id);
    if(!points)return;
    drag={...common,kind:"reconnect",id,side,anchor:side==="from"?points.at(-1)!:points[0],end:p};
  }else if(port?.dataset.port && port.dataset.portId){
    drag={...common,kind:"connect",id:port.dataset.port,port:port.dataset.portId,end:p};
  }else if(resize&&node){
    const origin=rectangles().get(node);if(!origin)return;
    drag={...common,kind:"resize",id:node,corner:resize,origin};
  }else if(bend||insert){
    const id=bend?.dataset.bend??insert?.dataset.insertBend;
    if (!id) return;
    const relation=graph.edges.find(x=>x.id===id),map=rectangles();
    if(!relation)return;
    const path=geometry.diagramPaths(graph,map,state.routes).get(id),index=Number((bend??insert)?.dataset.index),original=state.routes[id];
    if(!path?.[index])return;
    drag={...common,kind:"bend",id,index,path,segment:!!insert,original,
      fromPort:nearestPort(map.get(relation.from)!,path[0]),toPort:nearestPort(map.get(relation.to)!,path.at(-1)!)};
  }else if(node||edge){
    const id=(node??edge)!,kind=node?"node":"edge";selection={kind,id};
    if(node||label){
      const origin=node?rectangles().get(node):state.labels[id]??{x:0,y:0};
      if(!origin)return;
      drag={...common,kind:node?"node":"label",id,origin:{x:origin.x,y:origin.y},members:!!target.closest<SVGElement>("[data-class-members]")};
    }else{
      // Track the click across SVG redraws; the second click may hit a newly visible bend handle.
      drag={...common,kind:"edge",id};
    }
  }else{
    selection=null;drag={...common,kind:"pan",view:{...view},clientX:e.clientX,clientY:e.clientY};
  }
  canvas.setPointerCapture(e.pointerId);render();controls();
}, {signal: bindings.signal});
canvas.addEventListener("pointermove",e=>{
  if(movePinch(e)||!graph||!drag||drag.pointer!==e.pointerId)return;
  const p=point(e,drag.matrix),dx=p.x-drag.start.x,dy=p.y-drag.start.y;
  if(!drag.moved&&Math.hypot(dx,dy)*view.scale<4)return;
  drag.moved=true;
  if(drag.kind==="edge")return;
  if(sourceOnly&&["node","resize","label","bend"].includes(drag.kind)){
    status("status","手動の配置・経路はJSONで保存できます。",true);
    return;
  }
  if(drag.kind==="pan"){
    view.x=drag.view.x-(e.clientX-drag.clientX)/view.scale;view.y=drag.view.y-(e.clientY-drag.clientY)/view.scale;scheduleDragPaint();return;
  }
  if(drag.kind==="connect"||drag.kind==="reconnect"){
    const hit=hitPort(p),r=hit&&rectangles().get(hit.id);
    drag.end=r?(graph.type==="sequence"&&drag.kind==="reconnect"?{x:r.x+r.w/2,y:drag.start.y}:ports(r)[hit.port]):p;
    scheduleDragPaint();return;
  }
  if(drag.kind==="node"){
    const x=clamp(snap(drag.origin.x+dx)),y=graph.type==="sequence"?40:clamp(snap(drag.origin.y+dy));
    const previous=state.positions[drag.id]??drag.origin;
    if(previous.x===x&&previous.y===y)return;
    state.positions[drag.id]={...state.positions[drag.id],x,y};
  }else if(drag.kind==="resize"){
    const r=drag.origin,min=size(r.node,graph.type),left=drag.corner.includes("w"),top=drag.corner.includes("n");
    const w=Math.min(4000,Math.max(min.w,snap(r.w+(left?-dx:dx)))),h=Math.min(4000,Math.max(min.h,snap(r.h+(top?-dy:dy))));
    const x=clamp(left?r.x+r.w-w:r.x),y=clamp(top?r.y+r.h-h:r.y),previous=state.positions[drag.id]??r;
    if(previous.x===x&&previous.y===y&&previous.w===w&&previous.h===h)return;
    state.positions[drag.id]={x,y,w,h};
  }else if(drag.kind==="bend"){
    const orthogonal=drag.original?.mode!=="straight";
    const path=moveRouteHandle(drag.path,drag.index,drag.segment,dx,dy,orthogonal);
    if(path===drag.path||JSON.stringify(path)===JSON.stringify(drag.path)){
      if(drag.original){
        state.routes[drag.id]=drag.original;
      }else{
        delete state.routes[drag.id];
      }
    }else{
      const points=path.slice(1,-1);
      if(points.length>100||points.some(p=>Math.abs(p.x)>MAX_COORD||Math.abs(p.y)>MAX_COORD))return;
      setRoute(drag.id,{fromPort:drag.fromPort,toPort:drag.toPort,points});
    }
  }else{
    state.labels[drag.id]={x:clamp(drag.origin.x+dx),y:clamp(drag.origin.y+dy)};
  }
  scheduleDragPaint();
}, {signal: bindings.signal});
canvas.addEventListener("pointerup",e=>{
  if(endPinch(e)||!drag||drag.pointer!==e.pointerId)return;
  // Apply the last queued visual update before releasing the pointer.
  if(dragFrame){cancelAnimationFrame(dragFrame);dragFrame=0;}
  const d=drag;drag=null;
  if(d.kind==="connect"){
    lastTap=null;
    const hit=graph&&hitPort(point(e));if(d.moved&&hit){connect(d.id,hit.id,d.port,hit.port);}else{render();}
  }else if(d.kind==="reconnect"&&d.moved){
    lastTap=null;
    const hit=graph&&hitPort(point(e));
    if(hit){reconnect(d.id,d.side,hit);}else{render();}
  }else if(d.kind==="pan"){lastTap=null;viewport();controls();}
  else if(d.moved){
    lastTap=null;render();
    if(d.kind!=="edge"&&(!sourceOnly||!["node","resize","label","bend"].includes(d.kind))){remember(d.before);persist();}
    controls();
  }else if(["node","edge","label","bend","reconnect"].includes(d.kind)){
    const now=performance.now(),kind=d.kind==="node"?"node":"edge",members=d.kind==="node"&&d.members;
    const same=lastTap?.id===d.id&&lastTap.kind===kind&&lastTap.members===members&&now-lastTap.time<420;
    const nearby=same&&lastTap&&Math.hypot(lastTap.x-e.clientX,lastTap.y-e.clientY)<=12;
    if(nearby){
      lastTap=null;startInline(kind,d.id,members);
    }else{
      lastTap={id:d.id,kind,members,time:now,x:e.clientX,y:e.clientY};
    }
  }else{
    lastTap=null;
  }
  positionDrawingControls();
}, {signal: bindings.signal});
for(const type of ["pointercancel","lostpointercapture"] as const){canvas.addEventListener(type,e=>{
  if(endPinch(e)||drag?.pointer!==e.pointerId)return;
  const d=drag;drag=null;lastTap=null;
  if(dragFrame){cancelAnimationFrame(dragFrame);dragFrame=0;}
  if(d.kind==="pan"){view=d.view;render();}
  else if(d.before){state=project(JSON.parse(d.before));rebuild();}
}, {signal: bindings.signal});}
canvas.addEventListener("dblclick",e=>{
  const n=(e.target as Element | null)?.closest<SVGElement>("[data-node]")?.dataset.node,k=(e.target as Element | null)?.closest<SVGElement>("[data-edge]")?.dataset.edge;
  if(n||k){startInline(n?"node":"edge",(n??k)!,!!(e.target as Element | null)?.closest<SVGElement>("[data-class-members]"));}
}, {signal: bindings.signal});
/** @brief Create a blank diagram after confirming replacement. */
function newDocument() {
  flush();
  if (confirm("新しい図面を作成しますか？")) {
    newDrawing(detectType(state.source) ?? "flow");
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
    flush();
    if (!confirm("現在の図面を置き換えますか？")) return;
    const before = snapshot();
    state = next;
    lastValidGraph = null;
    sourceText = next.source;
    selection = null;
    remember(before);
    rebuild();
    if (!graph) setMode("mermaid");
  } catch (error) {
    status("status", errorText(error), true);
  }
}

/** @brief Apply pending edits before requesting the host's standard save. */
function saveDocument() {
  finishInline(true);
  flush();
  host.save?.();
}

/** @brief Download the complete diagram including positions and transition notes. */
function exportJson() {
  finishInline(true);
  flush();
  host.exportFile("sadamaru.json", "application/json", JSON.stringify(JSON.parse(snapshot()), null, 2));
}

$("tableCsv").addEventListener("click", ()=>{
  flush();if(graph?.type!=="state")return;
  host.exportFile("state-transitions.csv","text/csv;charset=utf-8",transitionCsv(transitionTable(graph),activeTransitionNotes()));
}, {signal: bindings.signal});
$("sourceSave").addEventListener("click", ()=>{flush();host.exportFile("sadamaru.mmd","text/plain;charset=utf-8",state.source);}, {signal: bindings.signal});
$("svgSave").addEventListener("click", ()=>{try{host.exportFile("sadamaru.svg","image/svg+xml",exportDrawing().source);}catch(error){status("status",errorText(error),true);}}, {signal: bindings.signal});
$("pngCopy").addEventListener("click", async()=>{
  if(copying||mode!=="diagram")return;copying=true;controls();
  try{
    if(!navigator.clipboard?.write||typeof ClipboardItem!=="function")throw Error("PNGコピー非対応のブラウザです。");
    const blob=png(exportDrawing());blob.catch(()=>{});await navigator.clipboard.write([new ClipboardItem({"image/png":blob})]);status("status","PNGをコピーしました。");
  }catch(error){status("status","PNGコピー失敗: "+(errorText(error)??"許可を確認してください。"),true);}
  finally{copying=false;controls();}
}, {signal: bindings.signal});
document.addEventListener("keydown",e=>{
  if (!(e.target instanceof Node) || (e.target !== document.body && !root.contains(e.target))) return;
  if(e.isComposing||e.keyCode===229||drag&&e.key!=="Escape")return;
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
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="z"){e.preventDefault();restore(e.shiftKey?redo:undo,e.shiftKey?undo:redo);}
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="s"){e.preventDefault();if (hosted) {saveDocument();} else {exportJson();}}
  if(e.key==="Escape"){lastTap=null;if(drag){const d=drag;drag=null;if(d.kind==="pan"){view=d.view;}else if(d.before){state=project(JSON.parse(d.before));rebuild();}if(canvas.hasPointerCapture(d.pointer)){canvas.releasePointerCapture(d.pointer);}}selection=null;render();controls();}
},{signal:bindings.signal});
/** @brief Index active annotations by their stable state/event identity.
 * @return Active note texts.
 */
function activeTransitionNotes(){
  return new Map((state.transitionNotes??[]).filter(n=>!n.detached).map(n=>[JSON.stringify([n.from,n.event]),n.text]));
}
/** @brief Commit one validated table note using the working project's existing history.
 * @param [in] target Cell or detached annotation.
 * @param [in] text User-entered note.
 * @param [in] revision Project snapshot when editing began.
 */
function saveTableNote(target: NoteTarget, text: string, revision: string) {
  const before = snapshot();
  if (revision !== before) throw Error("図面が更新されました。補足を開き直してください。");
  const notes = updateTransitionNote(state.transitionNotes ?? [], target, text);
  if (notes.length) {
    state.transitionNotes = notes;
  } else {
    delete state.transitionNotes;
  }
  remember(before);
  persist();
  controls();
  renderTransitionTable();
}

/** @brief Display the current diagram's transition matrix in the shared React view. */
function renderTransitionTable() {
  if (graph?.type !== "state") return;
  transitionRoot.render(createElement(TransitionWorkspace, {
    table: transitionTable(graph),
    notes: state.transitionNotes ?? [],
    revision: snapshot(),
    readOnly: sourceOnly,
    save: saveTableNote,
  }));
}
/** @brief Fit the visible drawing without changing saved coordinates. */
function fitDrawing(){
  if(!graph||drag||!graph.nodes.length)return;
  finishInline(true);
  const box=canvas.querySelector<SVGGElement>(":scope > g")?.getBBox();
  if(!box||!box.width||!box.height)return;
  const w=surface.clientWidth,h=surface.clientHeight;
  const scale=Math.max(.25,Math.min(4,(w-48)/box.width,(h-48)/box.height));
  view={scale,x:box.x+(box.width-w/scale)/2,y:box.y+(box.height-h/scale)/2};
  viewport();
}
const MENU_PAIRS=[["shapeMenu","shapePanel"],["edgeMenu","edgePanel"],["exportMenu","exportPanel"]];
/** @brief Close transient menus and report whether a menu was open.
 * @retval true At least one menu was closed.
 * @retval false No menu was open.
 */
function closeMenus(){
  let changed=false;
  for(const [trigger,panel] of MENU_PAIRS){
    if(!$(panel).hidden){changed=true;}
    $(panel).hidden=true;$(trigger).setAttribute("aria-expanded","false");
  }
  return changed;
}
for(const [trigger,panel] of MENU_PAIRS){
  $(trigger).addEventListener("pointerdown",event=>{
    if((inline?.kind==="draft"&&trigger!=="exportMenu")||(inline?.kind==="message"&&trigger==="edgeMenu")){
      event.preventDefault();
    }
  }, {signal: bindings.signal});
  $(trigger).addEventListener("click", ()=>{
    const open=$(panel).hidden;
    closeMenus();
    $(panel).hidden=!open;$(trigger).setAttribute("aria-expanded",String(open));
  }, {signal: bindings.signal});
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
  const next=project(JSON.parse(text));
  if(hosted&&acknowledged&&(sourceText!==state.source||inline||drag?.moved)){
    throw Error("まだ確定していない入力があります。");
  }
  loadingProject=true;
  try{
    awaitingFile=false;
    acknowledged=text;
    state=next;
    sent=snapshot();
    lastValidGraph=null;
    sourceText=state.source;
    selection=null;
    if(drag&&canvas.hasPointerCapture(drag.pointer)){
      const {pointer}=drag;drag=null;canvas.releasePointerCapture(pointer);
    }else{drag=null;}
    rebuild();
    if(!graph){setMode("mermaid");}
  }finally{loadingProject=false;}
}
if(sourceOnly){
  status("status","Mermaidファイルには配置・経路・補足を保存できません。必要な場合はJSONを書き出してください。");
}
sourceText=state.source;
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
  if(!hosted){finishInline(true);flush();}
},{signal:bindings.signal,capture:true});
return {
  selectMode: setMode,
  changeSource,
  newDocument,
  openDocument,
  saveDocument,
  exportJson,
  undo: () => restore(undo, redo),
  redo: () => restore(redo, undo),
  dispose() {
    bindings.abort();observer.disconnect();host.dispose();
    transitionRoot.unmount();
    if (timer !== null) clearTimeout(timer);
    cancelAnimationFrame(dragFrame);
    document.documentElement.style.removeProperty("--visible-height");
  },
};
}
