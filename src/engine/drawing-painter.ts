/** @file @brief Paint the diagram and coalesce pointer previews without React redraws. */
import {ports, route} from '../domain/layout.ts';
import type {Graph} from '../domain/model.ts';
import type {Project} from '../domain/project.ts';
import type {WorkspaceMode} from '../application/workspace-view.ts';
import {createDiagramGeometry, type PlacedNode} from './diagram-geometry.ts';
import {drawGraph, svg, nodeGraphic, edgeAppearance, type Selection} from './diagram-svg.ts';
import type {Drag, Inline, Message} from './interaction-types.ts';

interface Scene {
  graph: Graph | null;
  document: Project;
  selection: Selection | null;
  inline: Inline | null;
  drag: Drag | null;
  mode: WorkspaceMode;
}

/** @brief Isolate SVG drawing and scheduled paint lifecycle from document commands. */
export function createDrawingPainter(canvas: SVGSVGElement, geometry: ReturnType<typeof createDiagramGeometry>,
    scene: () => Scene, viewport: () => void, positionControls: () => void,
    messagePath: (draft: Message, map: Map<string, PlacedNode>) => {x:number;y:number}[] | null) {
let dragFrame=0, dragPreview: SVGPolylineElement | null=null;
function cancel(){
  if(dragFrame){cancelAnimationFrame(dragFrame);dragFrame=0;}
}
/** @brief Redraw the diagram without changing its viewport. */
function render(){
  cancel();
  dragPreview=null;
  const {graph,document,selection,inline,drag,mode}=scene();
  if(!graph||mode!=="diagram"){positionControls();return;}
  const mapForGraph=()=>geometry.rectangles(graph,document.positions);
  const map=mapForGraph(),paths=geometry.diagramPaths(graph,map,document.routes);
  drawGraph(canvas,true,graph,document,map,paths,selection);
  if(drag?.kind==="node"&&graph.type!=="sequence"){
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
    drag.labelPaintOrigin=document.labels[drag.id]??{x:0,y:0};
  }
  if(inline?.kind==="message"){
    const points=messagePath(inline,mapForGraph());
    if(points){
      canvas.append(svg("polyline",{points:points.map(p=>p.x+","+p.y).join(" "),...edgeAppearance(inline.op,"","#f97316"),opacity:.65,"pointer-events":"none","data-message-draft":"true"}));
    }
  }
  if(inline?.kind==="draft"){
    const r=inline.rect,ghost=svg("g",{"data-draft":"true",opacity:.65,"pointer-events":"none"});
    const origin=map.get(inline.from ?? "");
    if(origin){
      const points=route(inline.nodeKind==="start"?r:origin,inline.nodeKind==="start"?origin:r,graph.type==="sequence",graph.edges.length,{},[...map.values()],paths.values()).map(p=>p.x+","+p.y).join(" ");
      ghost.append(svg("polyline",{points,...edgeAppearance(inline.op,"","#f97316")}));
    }
    ghost.append(nodeGraphic({...r,node:{...r.node,label:""}},false,graph.type,selection));canvas.append(ghost);
  }
  viewport();
  if((drag?.kind==="connect"||drag?.kind==="reconnect")&&drag.end){
    const r=map.get(drag.id),p=drag.kind==="reconnect"?drag.anchor:r&&ports(r)[drag.port];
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
    const {drag,graph,document}=scene();
    if(!drag||!graph)return;
    const mapForGraph=()=>geometry.rectangles(graph,document.positions);
    if(drag.kind==="pan"){
      viewport();
    }else if(dragPreview&&(drag.kind==="connect"||drag.kind==="reconnect")){
      const r=mapForGraph().get(drag.id),p=drag.kind==="reconnect"?drag.anchor:r&&ports(r)[drag.port];
      if(p){dragPreview.setAttribute("points",p.x+","+p.y+" "+drag.end.x+","+drag.end.y);}
    }else if(drag.kind==="node"&&drag.graphic&&drag.paintOrigin&&drag.incident){
      const p=document.positions[drag.id],dx=p.x-drag.paintOrigin.x,dy=p.y-drag.paintOrigin.y;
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
      const p=document.labels[drag.id],origin=drag.labelPaintOrigin;
      drag.labelGraphic.setAttribute("transform","translate("+(p.x-origin.x)+" "+(p.y-origin.y)+")");
    }else{
      render();
    }
  });
}
return {render,schedule: scheduleDragPaint,cancel};
}
