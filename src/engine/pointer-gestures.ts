/** @file @brief Pointer capture, gesture previews, cancellation and one-step history. */
import {snap,size,ports,nearestPort,moveRouteHandle, type Point, type RouteGeometry} from '../domain/layout.ts';
import {MAX_COORD, type Project} from '../domain/project.ts';
import type {Graph} from '../domain/model.ts';
import type {EditorSession} from '../application/editor-session.ts';
import {sequenceRows, createDiagramGeometry, type PlacedNode} from './diagram-geometry.ts';
import type {Drag, View, Tap, Pinch, PortHit} from './interaction-types.ts';
import type {Selection} from './diagram-svg.ts';

interface GestureView {
  graph(): Graph | null;
  view(): View;
  setView(view: View): void;
  setSelection(selection: Selection | null): void;
  rectangles(): Map<string, PlacedNode>;
  finishInline(commit: boolean): boolean;
  rebuild(): void;
  render(): void;
  controls(): void;
  viewport(): void;
  positionDrawingControls(): void;
  startInline(kind: Selection["kind"],id:string,members?:boolean): void;
  connect(from:string,to:string,fromPort?:string,toPort?:string): void;
  reconnect(id:string,side:"from"|"to",hit:PortHit): void;
  status(message:string,error?:boolean): void;
}

/** @brief Convert a screen pointer to SVG coordinates.
 * @param [in] event Pointer event.
 * @param [in] matrix Screen-to-document transform.
 * @return SVG point.
 */
export function screenPoint(canvas: SVGSVGElement,event: Pick<MouseEvent,"clientX" | "clientY">,matrix=canvas.getScreenCTM()!.inverse()){
  const p=canvas.createSVGPoint();p.x=event.clientX;p.y=event.clientY;return p.matrixTransform(matrix);
}
/** @brief Clamp document coordinates for safe rendering and import.
 * @param [in] value Coordinate.
 * @return Bounded coordinate.
 */
export function clamp(value: number){return Math.max(-MAX_COORD,Math.min(MAX_COORD,value));}
/** @brief Find a connection target near a node.
 * @param [in] p World position.
 * @return Target or null.
 */
function hitPort(p: Point, graph: Graph | null, map: Map<string,PlacedNode>, scale:number): PortHit | null{
  for(const [id,r] of [...map].reverse()){
    const port=nearestPort(r,p),q=ports(r)[port];
    if(Math.hypot(p.x-q.x,p.y-q.y)<=12/scale||(p.x>=r.x&&p.x<=r.x+r.w&&p.y>=r.y&&p.y<=r.y+r.h))return {id,port};
  }
  if(graph?.type==="sequence"){
    const bottom=Math.max(220,(sequenceRows(graph,map).at(-1) ?? 0)+40);
    for(const [id,r] of map){
      if(Math.abs(p.x-r.x-r.w/2)<=12/scale&&p.y>=r.y&&p.y<=bottom)return {id,port:"s"};
    }
  }
  return null;
}
/** @brief Update one route while retaining existing geometry fields. */
export function setRoute(project: Project,id:string,change:Partial<RouteGeometry>){
  project.routes[id]={mode:"orthogonal",...project.routes[id],...change};
}

/** @brief Connect pointer events to diagram commands and own all transient gesture state. */
export function bindPointerGestures(canvas:SVGSVGElement,surface:HTMLElement,session:EditorSession,
    geometry:ReturnType<typeof createDiagramGeometry>,sourceOnly:boolean,signal:AbortSignal,
    ui:GestureView,painter:{schedule():void;cancel():void}){
let drag:Drag|null=null,lastTap:Tap|null=null,pinch:Pinch|null=null;
const touches=new Map<number,Point>();
/** @brief Begin a touch zoom gesture, rolling back any incomplete geometry drag.
 * @param [in] event Second touch.
 * @retval true Pointer belongs to a multi-touch gesture.
 * @retval false Continue with ordinary single-pointer editing.
 */
function beginPinch(event: PointerEvent){
  const graph=ui.graph(),view=ui.view();
  if(event.pointerType!=="touch")return false;
  touches.set(event.pointerId,{x:event.clientX,y:event.clientY});
  if(touches.size<2||!graph)return false;
  canvas.setPointerCapture(event.pointerId);
  if(pinch)return true;
  if(drag){
    const pending=drag;drag=null;lastTap=null;
    if(pending.kind!=="pan"&&pending.moved){
      session.rollback(pending.before);ui.rebuild();
    }
  }
  ui.finishInline(true);
  const ids=[...touches.keys()].slice(0,2),[a,b]=ids.map(id=>touches.get(id)),box=surface.getBoundingClientRect();
  if (!a || !b) return false;
  const x=(a.x+b.x)/2-box.left,y=(a.y+b.y)/2-box.top;
  pinch={ids,scale:view.scale,distance:Math.max(1,Math.hypot(a.x-b.x,a.y-b.y)),x:view.x+x/view.scale,y:view.y+y/view.scale};
  ui.render();return true;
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
  ui.setView({scale,x:pinch.x-((a.x+b.x)/2-box.left)/scale,y:pinch.y-((a.y+b.y)/2-box.top)/scale});
  ui.viewport();return true;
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
    pinch=null;ui.positionDrawingControls();
  }
  return true;
}
canvas.addEventListener("pointerdown",e=>{
  if(e.button!==0||beginPinch(e)||drag)return;
  const target=e.target;
  if (!(target instanceof SVGElement || target instanceof HTMLElement)) return;
  ui.finishInline(true);session.flush();const graph=ui.graph();if(!graph)return;
  const view=ui.view();
  canvas.focus({preventScroll:true});
  const matrix=canvas.getScreenCTM()!.inverse(),p=screenPoint(canvas,e,matrix);
  const port=target.closest<SVGElement>("[data-port]"),node=target.closest<SVGElement>("[data-node]")?.dataset.node,edge=target.closest<SVGElement>("[data-edge]")?.dataset.edge,label=target.closest<SVGElement>("[data-label]")?.dataset.label;
  const resize=target.closest<SVGElement>("[data-resize]")?.dataset.resize,bend=target.closest<SVGElement>("[data-bend]"),insert=target.closest<SVGElement>("[data-insert-bend]");
  const endpoint=target.closest<SVGElement>("[data-reconnect]");
  const before=session.snapshot(),common={pointer:e.pointerId,start:p,matrix,before,moved:false};
  if(sourceOnly&&(resize||bend||insert)){
    ui.status("手動の配置・経路はJSONで保存できます。",true);
    return;
  }
  if(bend&&e.altKey){
    lastTap=null;
    const id=bend.dataset.bend;
    if (!id) return;
    const points=[...(session.document.routes[id]?.points??[])],corner=geometry.diagramPaths(graph,ui.rectangles(),session.document.routes).get(id)?.[Number(bend.dataset.index)];
    const index=points.findIndex(p=>p.x===corner?.x&&p.y===corner?.y);
    if(index>=0){
      points.splice(index,1);setRoute(session.document,id,{points});session.remember(before);ui.render();session.persist();
    }
    return;
  }
  if(endpoint){
    const id=endpoint.dataset.reconnect,side=endpoint.dataset.side;
    if (!id || (side!=="from" && side!=="to")) return;
    const points=geometry.diagramPaths(graph,ui.rectangles(),session.document.routes).get(id);
    if(!points)return;
    drag={...common,kind:"reconnect",id,side,anchor:side==="from"?points.at(-1)!:points[0],end:p};
  }else if(port?.dataset.port && port.dataset.portId){
    drag={...common,kind:"connect",id:port.dataset.port,port:port.dataset.portId,end:p};
  }else if(resize&&node){
    const origin=ui.rectangles().get(node);if(!origin)return;
    drag={...common,kind:"resize",id:node,corner:resize,origin};
  }else if(bend||insert){
    const id=bend?.dataset.bend??insert?.dataset.insertBend;
    if (!id) return;
    const relation=graph.edges.find(x=>x.id===id),map=ui.rectangles();
    if(!relation)return;
    const path=geometry.diagramPaths(graph,map,session.document.routes).get(id),index=Number((bend??insert)?.dataset.index),original=session.document.routes[id];
    if(!path?.[index])return;
    drag={...common,kind:"bend",id,index,path,segment:!!insert,original,
      fromPort:nearestPort(map.get(relation.from)!,path[0]),toPort:nearestPort(map.get(relation.to)!,path.at(-1)!)};
  }else if(node||edge){
    const id=(node??edge)!,kind=node?"node":"edge";ui.setSelection({kind,id});
    if(node||label){
      const origin=node?ui.rectangles().get(node):session.document.labels[id]??{x:0,y:0};
      if(!origin)return;
      drag={...common,kind:node?"node":"label",id,origin:{x:origin.x,y:origin.y},members:!!target.closest<SVGElement>("[data-class-members]")};
    }else{
      // Track the click across SVG redraws; the second click may hit a newly visible bend handle.
      drag={...common,kind:"edge",id};
    }
  }else{
    ui.setSelection(null);drag={...common,kind:"pan",view:{...view},clientX:e.clientX,clientY:e.clientY};
  }
  canvas.setPointerCapture(e.pointerId);ui.render();ui.controls();
}, {signal});
canvas.addEventListener("pointermove",e=>{
  const graph=ui.graph(),view=ui.view();
  if(movePinch(e)||!graph||!drag||drag.pointer!==e.pointerId)return;
  const p=screenPoint(canvas,e,drag.matrix),dx=p.x-drag.start.x,dy=p.y-drag.start.y;
  if(!drag.moved&&Math.hypot(dx,dy)*view.scale<4)return;
  drag.moved=true;
  if(drag.kind==="edge")return;
  if(sourceOnly&&["node","resize","label","bend"].includes(drag.kind)){
    ui.status("手動の配置・経路はJSONで保存できます。",true);
    return;
  }
  if(drag.kind==="pan"){
    view.x=drag.view.x-(e.clientX-drag.clientX)/view.scale;view.y=drag.view.y-(e.clientY-drag.clientY)/view.scale;painter.schedule();return;
  }
  if(drag.kind==="connect"||drag.kind==="reconnect"){
    const hit=hitPort(p,ui.graph(),ui.rectangles(),ui.view().scale),r=hit&&ui.rectangles().get(hit.id);
    drag.end=r?(graph.type==="sequence"&&drag.kind==="reconnect"?{x:r.x+r.w/2,y:drag.start.y}:ports(r)[hit.port]):p;
    painter.schedule();return;
  }
  if(drag.kind==="node"){
    const x=clamp(snap(drag.origin.x+dx)),y=graph.type==="sequence"?40:clamp(snap(drag.origin.y+dy));
    const previous=session.document.positions[drag.id]??drag.origin;
    if(previous.x===x&&previous.y===y)return;
    session.document.positions[drag.id]={...session.document.positions[drag.id],x,y};
  }else if(drag.kind==="resize"){
    const r=drag.origin,min=size(r.node,graph.type),left=drag.corner.includes("w"),top=drag.corner.includes("n");
    const w=Math.min(4000,Math.max(min.w,snap(r.w+(left?-dx:dx)))),h=Math.min(4000,Math.max(min.h,snap(r.h+(top?-dy:dy))));
    const x=clamp(left?r.x+r.w-w:r.x),y=clamp(top?r.y+r.h-h:r.y),previous=session.document.positions[drag.id]??r;
    if(previous.x===x&&previous.y===y&&previous.w===w&&previous.h===h)return;
    session.document.positions[drag.id]={x,y,w,h};
  }else if(drag.kind==="bend"){
    const orthogonal=drag.original?.mode!=="straight";
    const path=moveRouteHandle(drag.path,drag.index,drag.segment,dx,dy,orthogonal);
    if(path===drag.path||JSON.stringify(path)===JSON.stringify(drag.path)){
      if(drag.original){
        session.document.routes[drag.id]=drag.original;
      }else{
        delete session.document.routes[drag.id];
      }
    }else{
      const points=path.slice(1,-1);
      if(points.length>100||points.some(p=>Math.abs(p.x)>MAX_COORD||Math.abs(p.y)>MAX_COORD))return;
      setRoute(session.document,drag.id,{fromPort:drag.fromPort,toPort:drag.toPort,points});
    }
  }else{
    session.document.labels[drag.id]={x:clamp(drag.origin.x+dx),y:clamp(drag.origin.y+dy)};
  }
  painter.schedule();
}, {signal});
canvas.addEventListener("pointerup",e=>{
  const graph=ui.graph();
  if(endPinch(e)||!drag||drag.pointer!==e.pointerId)return;
  // Apply the last queued visual update before releasing the pointer.
  painter.cancel();
  const d=drag;drag=null;
  if(d.kind==="connect"){
    lastTap=null;
    const hit=graph&&hitPort(screenPoint(canvas,e),graph,ui.rectangles(),ui.view().scale);if(d.moved&&hit){ui.connect(d.id,hit.id,d.port,hit.port);}else{ui.render();}
  }else if(d.kind==="reconnect"&&d.moved){
    lastTap=null;
    const hit=graph&&hitPort(screenPoint(canvas,e),graph,ui.rectangles(),ui.view().scale);
    if(hit){ui.reconnect(d.id,d.side,hit);}else{ui.render();}
  }else if(d.kind==="pan"){lastTap=null;ui.viewport();ui.controls();}
  else if(d.moved){
    lastTap=null;ui.render();
    if(d.kind!=="edge"&&(!sourceOnly||!["node","resize","label","bend"].includes(d.kind))){session.remember(d.before);session.persist();}
    ui.controls();
  }else if(["node","edge","label","bend","reconnect"].includes(d.kind)){
    // Compare input arrival times so rendering and delayed handlers cannot extend the tap interval.
    const now=e.timeStamp,kind=d.kind==="node"?"node":"edge",members=d.kind==="node"&&d.members;
    const same=lastTap?.id===d.id&&lastTap.kind===kind&&lastTap.members===members&&now>=lastTap.time&&now-lastTap.time<420;
    const nearby=same&&lastTap&&Math.hypot(lastTap.x-e.clientX,lastTap.y-e.clientY)<=12;
    if(nearby){
      lastTap=null;ui.startInline(kind,d.id,members);
    }else{
      lastTap={id:d.id,kind,members,time:now,x:e.clientX,y:e.clientY};
    }
  }else{
    lastTap=null;
  }
  ui.positionDrawingControls();
}, {signal});
for(const type of ["pointercancel","lostpointercapture"] as const){canvas.addEventListener(type,e=>{
  if(endPinch(e)||drag?.pointer!==e.pointerId)return;
  const d=drag;drag=null;lastTap=null;
  painter.cancel();
  if(d.kind==="pan"){ui.setView(d.view);ui.render();}
  else if(d.before){session.rollback(d.before);ui.rebuild();}
}, {signal});}
canvas.addEventListener("dblclick",e=>{
  const n=(e.target as Element | null)?.closest<SVGElement>("[data-node]")?.dataset.node,k=(e.target as Element | null)?.closest<SVGElement>("[data-edge]")?.dataset.edge;
  if(n||k){ui.startInline(n?"node":"edge",(n??k)!,!!(e.target as Element | null)?.closest<SVGElement>("[data-class-members]"));}
}, {signal});
return {
  get drag(){return drag;},
  get pinch(){return pinch;},
  clearTap(){lastTap=null;},
  /** @brief Reset after an authoritative replacement without reapplying drag state. */
  reset(){
    const pointer=drag?.pointer;drag=null;
    if(pointer!==undefined&&canvas.hasPointerCapture(pointer))canvas.releasePointerCapture(pointer);
  },
  /** @brief Release capture and all transient gesture state on editor disposal. */
  dispose(){
    const pointers=new Set(touches.keys());
    if(drag)pointers.add(drag.pointer);
    drag=null;pinch=null;lastTap=null;touches.clear();
    for(const id of pointers){if(canvas.hasPointerCapture(id))canvas.releasePointerCapture(id);}
    painter.cancel();
  },
  /** @brief Cancel an active gesture, preserving its pre-gesture snapshot. */
  cancel(){
    lastTap=null;
    if(!drag)return;
    const d=drag;drag=null;
    painter.cancel();
    if(d.kind==="pan"){ui.setView(d.view);}
    else if(d.before){session.rollback(d.before);ui.rebuild();}
    if(canvas.hasPointerCapture(d.pointer))canvas.releasePointerCapture(d.pointer);
  },
};
}
