/** @file @brief Draw the shared SVG canvas and exports without editing project state. */
import {type DiagramType, type Graph} from '../domain/model.ts';
import {ports, midpoint, flowLines, type Point} from '../domain/layout.ts';
import type {Project} from '../domain/project.ts';
import {sequenceRows, type PlacedNode} from './diagram-geometry.ts';

const SVG_NS = 'http://www.w3.org/2000/svg';
type Attributes = Record<string, string | number | undefined>;
/** @brief Selected shape or connector in the editor. */
export interface Selection {kind: 'node' | 'edge'; id: string}

/** @brief Safely create an SVG element.
 * @param [in] tag Element name.
 * @param [in] attrs Attributes.
 * @param [in] value Text.
 * @return SVG element.
 */
export function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Attributes = {},value=""): SVGElementTagNameMap[K]{
  const element=document.createElementNS(SVG_NS,tag);
  for(const [key,val] of Object.entries(attrs)){element.setAttribute(key,String(val));}
  element.textContent=value;return element;
}
/** @brief Draw a label using SVG text, not HTML.
 * @param [in] parent Parent SVG group.
 * @param [in] x Horizontal center.
 * @param [in] y Baseline.
 * @param [in] value Label.
 * @param [in] attrs Extra attributes.
 * @return SVG text element.
 */
function write(parent: SVGElement,x: number,y: number,value: string,attrs: Attributes={}){
  const element=svg("text",{x,y,fill:"#252525","font-size":13,"font-family":"system-ui,sans-serif","text-anchor":"middle",...attrs});
  const lines=value.split("\n");
  if(lines.length===1){element.textContent=value;}
  else{
    lines.forEach((line,i)=>element.append(svg("tspan",{x,y:y+i*16},line)));
  }
  parent.append(element);return element;
}
/** @brief Build connector markers for a drawing or a palette icon.
 * @param [in] parent SVG root.
 * @param [in] prefix Unique marker ID prefix.
 * @param [in] ink Stroke and solid marker color.
 * @param [in] paper Hollow marker background.
 */
export function definitions(parent: SVGElement,prefix="",ink="#333",paper="white"){
  const defs=svg("defs");
  for(const [id,d,fill] of [["arrow","M1 1 L11 6 L1 11","none"],["solidArrow","M1 1 L11 6 L1 11 Z",ink],["triangle","M1 1 L11 6 L1 11 Z",paper],["diamond","M1 6 L6 1 L11 6 L6 11 Z",paper],["filled","M1 6 L6 1 L11 6 L6 11 Z",ink]]){
    const marker=svg("marker",{id:prefix+id,viewBox:"0 0 12 12",refX:11,refY:6,markerWidth:12,markerHeight:12,orient:"auto-start-reverse",markerUnits:"userSpaceOnUse"});
    marker.append(svg("path",{d,fill,stroke:ink,"stroke-width":1.2}));defs.append(marker);
  }
  parent.append(defs);
}
/** @brief Use the same connector appearance in the palette, canvas and export.
 * @param [in] op Mermaid relation operator.
 * @param [in] prefix Marker ID prefix.
 * @param [in] ink Line color.
 * @param [in] chosen Selected edge.
 * @return SVG line attributes.
 */
export function edgeAppearance(op: string,prefix="",ink="#333",chosen=false){
  const attrs: Attributes={fill:"none",stroke:ink,"stroke-width":chosen?2.5:op==="==>"?3:1.5,"stroke-linejoin":"round"};
  if(op.includes("..")||op==="-.->"||op==="-->>"||op==="--)"){
    attrs["stroke-dasharray"]="6 4";
  }
  const marker=(id: string)=>"url(#"+prefix+id+")";
  if(op.includes("<|")){attrs["marker-start"]=marker("triangle");}
  else if(op.includes("|>")){attrs["marker-end"]=marker("triangle");}
  else if(op.startsWith("o--")){attrs["marker-start"]=marker("diamond");}
  else if(op.startsWith("*--")){attrs["marker-start"]=marker("filled");}
  else if(op.endsWith(">>")){attrs["marker-end"]=marker("solidArrow");}
  else if(op.endsWith(">")||op.endsWith(")")){attrs["marker-end"]=marker("arrow");}
  return attrs;
}
/** @brief Render a graphical node, including an optional connection port.
 * @param [in] r Node rectangle.
 * @param [in] interactive Whether to show editing controls.
 * @param [in] type Diagram family.
 * @param [in] selection Current selection.
 * @return SVG group.
 */
export function nodeGraphic(r: PlacedNode, interactive: boolean, type: DiagramType, selection?: Selection | null){
  const {x,y,w,h,node:n}=r,chosen=interactive&&selection?.kind==="node"&&selection.id===n.id;
  const g=svg("g",interactive?{class:"node","data-node":n.id}:{});
  const style={fill:"white",stroke:chosen?"#f97316":"#333","stroke-width":chosen?2.5:1.5};
  if(n.kind==="decision"){
    g.append(svg("polygon",{points:[x+w/2,y,x+w,y+h/2,x+w/2,y+h,x,y+h/2].join(" "),...style}));
  }else if(n.kind==="io"){
    g.append(svg("polygon",{points:[x+20,y,x+w,y,x+w-20,y+h,x,y+h].join(" "),...style}));
  }else if(["start","end"].includes(n.kind)){
    g.append(svg("circle",{cx:x+w/2,cy:y+h/2,r:15,stroke:style.stroke,"stroke-width":style["stroke-width"],fill:n.kind==="start"?"#333":"white"}));
    if(n.kind==="end"){g.append(svg("circle",{cx:x+w/2,cy:y+h/2,r:10,fill:"#333"}));}
  }else{
    g.append(svg("rect",{x,y,width:w,height:h,rx:["terminal","state"].includes(n.kind)?Math.min(18,h/2):0,...style}));
    if(type==="class"){
      write(g,x+w/2,y+25,n.label,{"font-weight":"600"});
      const divider=y+36+(n.label.split("\n").length-1)*16;
      g.append(svg("line",{x1:x,y1:divider,x2:x+w,y2:divider,stroke:"#333"}));
      if(interactive){g.append(svg("rect",{x,y:divider,width:w,height:h-(divider-y),fill:"transparent","data-class-members":n.id}));}
      const members=svg("g",interactive?{"data-class-members":n.id}:{});
      n.members.forEach((m,i)=>write(members,x+10,divider+18+i*18,m,{"text-anchor":"start","font-size":12}));
      g.append(members);
    }else if(type==="sequence"&&n.kind==="actor"){
      g.append(svg("circle",{cx:x+w/2,cy:y+12,r:5,fill:"none",stroke:"#333"}),svg("path",{d:"M"+(x+w/2)+" "+(y+17)+"v12 m-10 -6 h20 m-10 6 l-8 9 m8 -9 l8 9",fill:"none",stroke:"#333"}));write(g,x+w/2,y+53,n.label);
    }else if(type!=="flow"){
      write(g,x+w/2,y+h/2+5-(n.label.split("\n").length-1)*8,n.label);
    }
  }
  if(type==="flow"){
    const lines=flowLines(n.label,n.kind,w);
    lines.forEach((line,i)=>write(g,x+w/2,y+h/2+5+(i-(lines.length-1)/2)*16,line));
  }
  if(interactive){
    if(chosen){g.setAttribute("data-active","true");}
    for(const [id,p] of Object.entries(ports(r))){
      g.append(svg("circle",{cx:p.x,cy:p.y,r:5,fill:"white",stroke:"#f97316","stroke-width":1.5,class:"port","data-port":n.id,"data-port-id":id}));
    }
    if(chosen&&!["start","end"].includes(n.kind)&&type!=="sequence"){
      for(const [corner,dx,dy] of ([["nw",0,0],["ne",1,0],["se",1,1],["sw",0,1]] as const)){
        const px=x+w*dx+(dx?12:-12),py=y+h*dy+(dy?12:-12);
        g.append(svg("rect",{x:px-4,y:py-4,width:8,height:8,fill:"white",stroke:"#f97316",class:"resize-handle","data-resize":corner}));
      }
    }
  }
  return g;
}
/** @brief Render diagram content and optionally interaction affordances.
 * @param [in] parent SVG root.
 * @param [in] interactive Include hit targets and selection.
 * @param [in] graph Current graph.
 * @param [in] project Current positions, route preferences and labels.
 * @param [in] map Node bounds.
 * @param [in] paths Routed connectors.
 * @param [in] selection Current selection.
 * @return Drawing content group.
 */
export function drawGraph(parent: SVGSVGElement, interactive: boolean, graph: Graph, project: Project,
  map: Map<string, PlacedNode>, paths: Map<string, Point[]>, selection: Selection | null){
  const defs=interactive?parent.querySelector(":scope > defs"):null;
  if(defs){
    while(parent.lastChild && parent.lastChild!==defs){parent.lastChild.remove();}
  }else{
    parent.replaceChildren();definitions(parent);
  }
  const content=svg("g"),sequence=graph.type==="sequence";
  if(sequence){
    const bottom=Math.max(220,(sequenceRows(graph,map).at(-1) ?? 0)+40);
    for(const r of map.values()){content.append(svg("line",{x1:r.x+r.w/2,x2:r.x+r.w/2,y1:r.y+r.h,y2:bottom,stroke:"#777","stroke-dasharray":"6 4"}));}
  }
  const labels: (SVGGElement | SVGTextElement)[] = [], handles: SVGElement[] = [], endpoints: SVGCircleElement[] = [];
  graph.edges.forEach(e=>{
    const a=map.get(e.from),b=map.get(e.to);if(!a||!b)return;
    const geometry=project.routes[e.id]??{},points=paths.get(e.id);
    if (!points?.length) return;
    const coords=points.map(p=>p.x+","+p.y).join(" "),chosen=interactive&&selection?.kind==="edge"&&selection.id===e.id;
    const attrs={points:coords,...edgeAppearance(e.op,"",chosen?"#f97316":"#333",chosen)};
    const g=svg("g",interactive?{class:"edge","data-edge":e.id}:{});
    if(interactive){g.append(svg("polyline",{points:coords,fill:"none",stroke:"transparent","stroke-width":16}));}
    g.append(svg("polyline",attrs));content.append(g);
    if(chosen&&!sequence){
      points.slice(1,-1).forEach((p,i)=>{
        const previous=points[i],next=points[i+2];
        if(geometry.mode!=="straight"&&((previous.x===p.x&&p.x===next.x)||(previous.y===p.y&&p.y===next.y)))return;
        handles.push(svg("rect",{x:p.x-4,y:p.y-4,width:8,height:8,fill:"white",stroke:"#f97316",class:"bend-handle","data-bend":e.id,"data-index":i+1}));
      });
      for(let j=1;j<points.length;j++){
        if(Math.hypot(points[j].x-points[j-1].x,points[j].y-points[j-1].y)<24)continue;
        const p={x:(points[j].x+points[j-1].x)/2,y:(points[j].y+points[j-1].y)/2};
        handles.push(svg("circle",{cx:p.x,cy:p.y,r:4,fill:"white",stroke:"#f97316",class:"bend-handle","data-insert-bend":e.id,"data-index":j-1}));
      }
    }
    if(chosen){
      for(const [side,p] of ([["from",points[0]],["to",points.at(-1)!]] as const)){
        endpoints.push(svg("circle",{cx:p.x,cy:p.y,r:7,fill:"white",stroke:"#f97316","stroke-width":2,class:"endpoint-handle","data-reconnect":e.id,"data-side":side}));
      }
    }
    if(e.label){
      const p=midpoint(points),offset=Object.hasOwn(project.labels,e.id)?project.labels[e.id]:{x:0,y:0};
      const label=svg("g",interactive?{"data-edge":e.id,"data-label":e.id,class:"edge-label"}:{});
      const text=write(label,p.x+offset.x,p.y-9+offset.y-(e.label.split("\n").length-1)*16,e.label,{stroke:"white","stroke-width":4,"paint-order":"stroke"});
      labels.push(interactive?label:text);
    }
  });
  for(const r of map.values()){content.append(nodeGraphic(r,interactive,graph.type,selection));}
  // Labels take precedence over bend handles, while endpoint handles remain independently accessible.
  content.append(...handles,...labels,...endpoints);parent.append(content);
  if(interactive){
    // Batch SVG measurements before DOM writes to avoid repeated layout flushes.
    const measured=labels.map(label=>(label.firstElementChild as SVGTextElement).getBBox()),occupied: {x: number; y: number; width: number; height: number}[]=[];
    for(const [index,label] of labels.entries()){
      const bounds=measured[index];
      const selected=selection?.kind==="edge"&&selection.id===label.dataset.edge;
      occupied.push({x:bounds.x-(selected?26:3),y:Math.min(bounds.y-2,selected?bounds.y+bounds.height/2-10:bounds.y-2),width:bounds.width+(selected?29:6),height:Math.max(bounds.height+4,selected?20:0)});
      label.prepend(svg("rect",{x:bounds.x-3,y:bounds.y-2,width:bounds.width+6,height:bounds.height+4,fill:"transparent",class:"label-hit"}));
      if(selection?.kind==="edge"&&selection.id===label.dataset.edge){
        const x=bounds.x-16,y=bounds.y+bounds.height/2;
        const grip=svg("g",{"data-label-move":label.dataset.edge,class:"label-move-handle"});
        grip.append(svg("title",{},"ラベルを移動"),svg("rect",{x:x-10,y:y-10,width:20,height:20,rx:4,fill:"white",stroke:"#f97316","stroke-width":1.5}),svg("path",{d:"M"+(x-7)+" "+y+"h14 M"+x+" "+(y-7)+"v14 M"+(x-4)+" "+(y-3)+"l-3 3 3 3 M"+(x+4)+" "+(y-3)+"l3 3 -3 3 M"+(x-3)+" "+(y-4)+"l3 -3 3 3 M"+(x-3)+" "+(y+4)+"l3 3 3 -3",fill:"none",stroke:"#f97316","stroke-width":1.2,"stroke-linecap":"round","stroke-linejoin":"round","pointer-events":"none"}));
        label.append(grip);
      }
    }
    // Keep endpoint controls usable even when a short edge's label overlaps its endpoint.
    for(const handle of endpoints){
      const x=Number(handle.getAttribute("cx")),y=Number(handle.getAttribute("cy")),margin=9;
      const overlaps=(px: number,py: number)=>occupied.some(b=>px>b.x-margin&&px<b.x+b.width+margin&&py>b.y-margin&&py<b.y+b.height+margin);
      if(!overlaps(x,y))continue;
      const candidates=[];
      for(const b of occupied){
        candidates.push({x:b.x-margin-2,y},{x:b.x+b.width+margin+2,y},{x,y:b.y-margin-2},{x,y:b.y+b.height+margin+2});
      }
      candidates.sort((a,b)=>Math.hypot(a.x-x,a.y-y)-Math.hypot(b.x-x,b.y-y));
      const free=candidates.find(p=>!overlaps(p.x,p.y));
      if(free){
        handle.setAttribute("cx",String(free.x));handle.setAttribute("cy",String(free.y));
        content.insertBefore(svg("line",{x1:x,y1:y,x2:free.x,y2:free.y,stroke:"#f97316","stroke-dasharray":"2 2","pointer-events":"none"}),handle);
        occupied.push({x:free.x-7,y:free.y-7,width:14,height:14});
      }
    }
  }
  return content;
}
