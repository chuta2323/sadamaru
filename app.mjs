/** @file app.mjs @brief Mermaid source editing, direct manipulation, persistence and export. */
import {TYPES,NODE_TYPES,EDGE_TYPES,parse,serialize,example,newId,detectType,transitionTable,transitionCell,transitionCsv} from "./model.mjs?v=4.2.1";
import {snap,size,autoLayout,route,midpoint,ports,nearestPort,nextNodePosition,shareRoute,flowLines,moveRouteHandle} from "./layout.mjs?v=4.2.1";
import {createPreview} from "./mermaid-preview.mjs?v=4.2.1";
const NS="http://www.w3.org/2000/svg";
// Keep the persisted key across the rename; GitHub Pages paths share an origin.
const STORAGE_KEY="modelium.next.v1";
const MAX_HISTORY=50,MAX_SOURCE=100000,MAX_COORD=12000;
const MAX_TABLE_NOTE=4000,MAX_TABLE_NOTES=1000,MAX_TABLE_NOTE_BYTES=200000,TABLE_ROWS=25,TABLE_COLUMNS=12;
let tableRowPage=0,tableColumnPage=0,tableNoteTarget=null;
const $=id=>document.getElementById(id),canvas=$("canvas"),source=$("source"),surface=$("surface");
let state={source:example("flow"),positions:Object.create(null),labels:Object.create(null),routes:Object.create(null)},graph=null,selection=null,drag=null;
let undo=[],redo=[],timer=null,storageBlocked=false,copying=false,lastSaved=null,lastTap=null;
let view={x:0,y:0,scale:1},inline=null,mode="diagram",lastValidGraph=null,edgeOp="-->";
let lastFlowKind=null;
let canAutosave=!navigator.locks,releaseWriter=null;
const touches=new Map();
let pinch=null;
let rectangleCache=null,pathCache=null,dragFrame=0,dragPreview=null;
const official=createPreview($("official"),$("previewStatus"));
/** @brief Safely create an SVG element.
 * @param [in] tag Element name.
 * @param [in] attrs Attributes.
 * @param [in] value Text.
 * @return SVG element.
 */
function svg(tag,attrs={},value=""){
  const element=document.createElementNS(NS,tag);
  for(const [key,val] of Object.entries(attrs)){element.setAttribute(key,String(val));}
  element.textContent=value;return element;
}
/** @brief Set a status message without interpreting user markup.
 * @param [in] id Status element ID.
 * @param [in] value Message.
 * @param [in] error Error state.
 */
function status(id,value,error=false){$(id).textContent=value;$(id).classList.toggle("error",error);}
/** @brief Validate layout coordinates from an imported project.
 * @param [in] value Coordinate map.
 * @param [in] dimensions Include optional dimensions.
 * @return Safe coordinate map.
 */
function coordinates(value,dimensions=false){
  const out=Object.create(null);
  if(!value||typeof value!=="object"||Array.isArray(value))return out;
  for(const [id,p] of Object.entries(value).slice(0,1000)){
    if(/^[A-Za-z_][A-Za-z0-9_]*$/.test(id)&&p&&Number.isFinite(p.x)&&Number.isFinite(p.y)&&Math.abs(p.x)<=MAX_COORD&&Math.abs(p.y)<=MAX_COORD){out[id]={x:p.x,y:p.y};if(dimensions&&Number.isFinite(p.w)&&Number.isFinite(p.h)&&p.w>=40&&p.h>=40&&p.w<=4000&&p.h<=4000){out[id].w=p.w;out[id].h=p.h;}}
  }
  return out;
}
/** @brief Validate optional connector geometry.
 * @param [in] value Connector metadata.
 * @return Valid route map.
 */
function routeMap(value){
  const out=Object.create(null);
  if(!value||typeof value!=="object")return out;
  for(const [id,r] of Object.entries(value).slice(0,600)){
    if(!/^e\d+$/.test(id)||!r||typeof r!=="object")continue;
    const item={mode:r.mode==="straight"?"straight":"orthogonal"};
    for(const key of ["fromPort","toPort"]){if(typeof r[key]==="string"&&/^(nw|n|ne|e|se|s|sw|w|[vm][0-3])$/.test(r[key])){item[key]=r[key];}}
    if(Array.isArray(r.points)){item.points=r.points.slice(0,100).filter(p=>p&&Number.isFinite(p.x)&&Number.isFinite(p.y)&&Math.abs(p.x)<=MAX_COORD&&Math.abs(p.y)<=MAX_COORD).map(p=>({x:p.x,y:p.y}));}
    out[id]=item;
  }
  return out;
}
/** @brief Validate optional supplemental table annotations, rejecting malformed data without discarding it.
 * @param [in] value Saved annotations.
 * @return Validated annotations.
 */
function transitionNotes(value){
  if(value===undefined)return [];
  if(!Array.isArray(value)||value.length>MAX_TABLE_NOTES||JSON.stringify(value).length>MAX_TABLE_NOTE_BYTES)throw Error("状態遷移表の補足が多すぎます。");
  const keys=new Set(),notes=[];
  for(const n of value){
    if(!n||typeof n.from!=="string"||!/^[A-Za-z_][A-Za-z0-9_]*$/.test(n.from)||typeof n.event!=="string"||typeof n.stateName!=="string"||typeof n.text!=="string"||n.text.length>MAX_TABLE_NOTE||typeof n.detached!=="boolean")throw Error("状態遷移表の補足形式が不正です。");
    const key=JSON.stringify([n.from,n.event]);
    if(!n.detached&&keys.has(key))throw Error("状態遷移表の補足が重複しています。");
    if(!n.detached){keys.add(key);}
    notes.push({from:n.from,event:n.event,stateName:n.stateName,text:n.text,detached:n.detached});
  }
  return notes;
}
/** @brief Preserve annotations whose state or event was removed, without assigning them to a different cell.
 * @param [in] next Successfully parsed graph.
 */
function reconcileTransitionNotes(next){
  if(!state.transitionNotes?.length)return;
  const table=next.type==="state"?transitionTable(next):null;
  const rows=new Set(table?.rows.map(n=>n.id)??[]),events=new Set(table?.events??[]);
  for(const note of state.transitionNotes){
    if(note.detached)continue;
    if(!rows.has(note.from)||!events.has(note.event)){
      note.detached=true;
    }else{
      note.stateName=table.names.get(note.from);
    }
  }
}
/** @brief Validate an imported project without touching the old editor's data.
 * @param [in] value Imported object.
 * @return Next project.
 */
function project(value){
  if(!value||value.version!==3||typeof value.source!=="string"||value.source.length>MAX_SOURCE)throw Error("対応する図面JSON形式（version: 3）ではありません。");
  const result={source:value.source,positions:coordinates(value.positions,true),labels:coordinates(value.labels),routes:routeMap(value.routes)};
  const notes=transitionNotes(value.transitionNotes);
  if(notes.length){result.transitionNotes=notes;}
  return result;
}
/** @brief Serialize the working state for undo and persistence.
 * @return State snapshot.
 */
function snapshot(){return JSON.stringify({version:3,...state});}
/** @brief Retain changed snapshots only.
 * @param [in] before Previous project snapshot.
 */
function remember(before){
  if(before===snapshot())return;
  undo.push(before);if(undo.length>MAX_HISTORY){undo.shift();}redo=[];
}
/** @brief Persist only when the project changed.
 */
function persist(){
  if(storageBlocked||!canAutosave||!$("saveWarning").hidden)return;
  try{
    const value=snapshot();
    if(value===lastSaved)return;
    if(localStorage.getItem(STORAGE_KEY)!==lastSaved){
      $("saveWarning").hidden=false;
      return;
    }
    localStorage.setItem(STORAGE_KEY,value);lastSaved=value;
  }
  catch{status("status","自動保存できません。JSONで保存してください。",true);}
}
/** @brief Restore a history state and refresh the editor.
 * @param [in,out] from Source stack.
 * @param [in,out] to Destination stack.
 */
function restore(from,to){
  flush();if(!from.length)return;
  lastTap=null;
  to.push(snapshot());state=project(JSON.parse(from.pop()));lastValidGraph=null;source.value=state.source;selection=null;rebuild();
}
/** @brief Build diagram rectangles from persisted or generated positions.
 * @return Map of node geometry.
 */
function rectangles(){
  const key=JSON.stringify(state.positions);
  if(rectangleCache?.graph===graph&&rectangleCache.key===key)return rectangleCache.map;
  // The automatic layout depends only on the immutable parsed graph.
  const cached=rectangleCache?.graph===graph?rectangleCache:null;
  const layout=cached?.layout??autoLayout(graph),dimensions=cached?.dimensions??new Map(graph.nodes.map(n=>[n.id,size(n,graph.type)])),map=new Map();
  for(const n of graph.nodes){
    const p=Object.hasOwn(state.positions,n.id)?state.positions[n.id]:layout.get(n.id);
    const natural=dimensions.get(n.id),fixed=["start","end"].includes(n.kind);
    map.set(n.id,{...p,w:fixed?natural.w:Math.max(natural.w,p.w??0),h:fixed||graph.type==="sequence"?natural.h:Math.max(natural.h,p.h??0),node:n,y:graph.type==="sequence"?40:p.y});
  }
  rectangleCache={graph,key,layout,dimensions,map};
  return map;
}
/** @brief Draw a label using SVG text, not HTML.
 * @param [in] parent Parent SVG group.
 * @param [in] x Horizontal center.
 * @param [in] y Baseline.
 * @param [in] value Label.
 * @param [in] attrs Extra attributes.
 * @return SVG text element.
 */
function write(parent,x,y,value,attrs={}){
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
function definitions(parent,prefix="",ink="#333",paper="white"){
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
function edgeAppearance(op,prefix="",ink="#333",chosen=false){
  const attrs={fill:"none",stroke:ink,"stroke-width":chosen?2.5:op==="==>"?3:1.5,"stroke-linejoin":"round"};
  if(op.includes("..")||op==="-.->"||op==="-->>"||op==="--)"){
    attrs["stroke-dasharray"]="6 4";
  }
  const marker=id=>"url(#"+prefix+id+")";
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
 * @return SVG group.
 */
function nodeGraphic(r,interactive){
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
    if(graph.type==="class"){
      write(g,x+w/2,y+25,n.label,{"font-weight":"600"});
      const divider=y+36+(n.label.split("\n").length-1)*16;
      g.append(svg("line",{x1:x,y1:divider,x2:x+w,y2:divider,stroke:"#333"}));
      if(interactive){g.append(svg("rect",{x,y:divider,width:w,height:h-(divider-y),fill:"transparent","data-class-members":n.id}));}
      const members=svg("g",interactive?{"data-class-members":n.id}:{});
      n.members.forEach((m,i)=>write(members,x+10,divider+18+i*18,m,{"text-anchor":"start","font-size":12}));
      g.append(members);
    }else if(graph.type==="sequence"&&n.kind==="actor"){
      g.append(svg("circle",{cx:x+w/2,cy:y+12,r:5,fill:"none",stroke:"#333"}),svg("path",{d:"M"+(x+w/2)+" "+(y+17)+"v12 m-10 -6 h20 m-10 6 l-8 9 m8 -9 l8 9",fill:"none",stroke:"#333"}));write(g,x+w/2,y+53,n.label);
    }else if(graph.type!=="flow"){
      write(g,x+w/2,y+h/2+5-(n.label.split("\n").length-1)*8,n.label);
    }
  }
  if(graph.type==="flow"){
    const lines=flowLines(n.label,n.kind,w);
    lines.forEach((line,i)=>write(g,x+w/2,y+h/2+5+(i-(lines.length-1)/2)*16,line));
  }
  if(interactive){
    if(chosen){g.setAttribute("data-active","true");}
    for(const [id,p] of Object.entries(ports(r))){
      g.append(svg("circle",{cx:p.x,cy:p.y,r:5,fill:"white",stroke:"#f97316","stroke-width":1.5,class:"port","data-port":n.id,"data-port-id":id}));
    }
    if(chosen&&!["start","end"].includes(n.kind)&&graph.type!=="sequence"){
      for(const [corner,dx,dy] of [["nw",0,0],["ne",1,0],["se",1,1],["sw",0,1]]){
        const px=x+w*dx+(dx?12:-12),py=y+h*dy+(dy?12:-12);
        g.append(svg("rect",{x:px-4,y:py-4,width:8,height:8,fill:"white",stroke:"#f97316",class:"resize-handle","data-resize":corner}));
      }
    }
  }
  return g;
}
/** @brief Allocate sequence message rows with room for explicit line breaks.
 * @param [in] map Node rectangles.
 * @return Message baselines, including the next draft row.
 */
function sequenceRows(map){
  const rows=[];
  let y=Math.max(150,...[...map.values()].map(r=>r.y+r.h+50));
  for(const e of graph.edges){
    y+=(e.label.split("\n").length-1)*16;
    rows.push(y);
    y+=60;
  }
  rows.push(y);
  return rows;
}
/** @brief Compute shared connector geometry in stable model order.
 * @param [in] map Node rectangle map.
 * @return Map of edge IDs to polylines.
 */
function diagramPaths(map){
  const key=JSON.stringify(state.routes);
  if(pathCache?.map===map&&pathCache.key===key)return pathCache.paths;
  const paths=new Map(),obstacles=[...map.values()],sequence=graph.type==="sequence";
  const counts=new Map(),incoming=new Map(),outgoing=new Map();
  const rows=sequence?sequenceRows(map):null;
  if(graph.type==="flow"){
    for(const e of graph.edges){
      counts.set(e.from,(counts.get(e.from)??0)+1);
    }
  }
  for(const [i,e] of graph.edges.entries()){
    const a=map.get(e.from),b=map.get(e.to);
    if(!a||!b)continue;
    const geometry=state.routes[e.id]??{};
    let points=route(a,b,sequence,i,sequence?{...geometry,sequenceY:rows[i]}:geometry,obstacles,paths.values());
    if(graph.type==="flow"&&points.length>2&&!e.label&&a!==b&&geometry.mode!=="straight"&&!geometry.points?.length){
      const split=(counts.get(e.from)??0)>=3;
      const candidates=[...new Set([...(incoming.get(e.to)??[]),...(split?outgoing.get(e.from)??[]:[])])].sort((a,b)=>a-b);
      for(const index of candidates){
        const previous=graph.edges[index];
        const trunk=paths.get(previous.id),saved=state.routes[previous.id]??{};
        if(!trunk||previous.label||previous.op!==e.op||previous.from===previous.to||saved.mode==="straight"||saved.points?.length)continue;
        const merge=previous.to===e.to&&previous.from!==e.from,branch=split&&previous.from===e.from&&previous.to!==e.to;
        if(!merge&&!branch)continue;
        const independent=[...paths].filter(([id])=>id!==previous.id).map(([,path])=>path);
        const joined=merge?shareRoute(a,b,geometry,obstacles,trunk,independent,points):
          shareRoute(b,a,{fromPort:geometry.toPort,toPort:geometry.fromPort},obstacles,[...trunk].reverse(),independent,[...points].reverse())?.reverse();
        if(joined){
          points=joined;break;
        }
      }
    }
    paths.set(e.id,points);
    if(graph.type==="flow"&&!e.label&&e.from!==e.to&&geometry.mode!=="straight"&&!geometry.points?.length){
      if(!incoming.has(e.to)){incoming.set(e.to,[]);}
      if(!outgoing.has(e.from)){outgoing.set(e.from,[]);}
      incoming.get(e.to).push(i);outgoing.get(e.from).push(i);
    }
  }
  pathCache={map,key,paths};
  return paths;
}
/** @brief Render diagram content and optionally interaction affordances.
 * @param [in] parent SVG root.
 * @param [in] interactive Include hit targets and selection.
 * @return Drawing content group.
 */
function draw(parent,interactive){
  const defs=interactive?parent.querySelector(":scope > defs"):null;
  if(defs){
    while(parent.lastChild!==defs){parent.lastChild.remove();}
  }else{
    parent.replaceChildren();definitions(parent);
  }
  const content=svg("g"),map=rectangles(),sequence=graph.type==="sequence";
  if(sequence){
    const bottom=Math.max(220,sequenceRows(map).at(-1)+40);
    for(const r of map.values()){content.append(svg("line",{x1:r.x+r.w/2,x2:r.x+r.w/2,y1:r.y+r.h,y2:bottom,stroke:"#777","stroke-dasharray":"6 4"}));}
  }
  const labels=[],handles=[],endpoints=[],paths=diagramPaths(map);
  graph.edges.forEach(e=>{
    const a=map.get(e.from),b=map.get(e.to);if(!a||!b)return;
    const geometry=state.routes[e.id]??{},points=paths.get(e.id),coords=points.map(p=>p.x+","+p.y).join(" "),chosen=interactive&&selection?.kind==="edge"&&selection.id===e.id;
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
      for(const [side,p] of [["from",points[0]],["to",points.at(-1)]]){
        endpoints.push(svg("circle",{cx:p.x,cy:p.y,r:7,fill:"white",stroke:"#f97316","stroke-width":2,class:"endpoint-handle","data-reconnect":e.id,"data-side":side}));
      }
    }
    if(e.label){
      const p=midpoint(points),offset=Object.hasOwn(state.labels,e.id)?state.labels[e.id]:{x:0,y:0};
      const label=svg("g",interactive?{"data-edge":e.id,"data-label":e.id,class:"edge-label"}:{});
      const text=write(label,p.x+offset.x,p.y-9+offset.y-(e.label.split("\n").length-1)*16,e.label,{stroke:"white","stroke-width":4,"paint-order":"stroke"});
      labels.push(interactive?label:text);
    }
  });
  for(const r of map.values()){content.append(nodeGraphic(r,interactive));}
  // Labels take precedence over bend handles, while endpoint handles remain independently accessible.
  content.append(...handles,...labels,...endpoints);parent.append(content);
  if(interactive){
    // Batch SVG measurements before DOM writes to avoid repeated layout flushes.
    const measured=labels.map(label=>label.firstElementChild.getBBox()),occupied=[];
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
      const overlaps=(px,py)=>occupied.some(b=>px>b.x-margin&&px<b.x+b.width+margin&&py>b.y-margin&&py<b.y+b.height+margin);
      if(!overlaps(x,y))continue;
      const candidates=[];
      for(const b of occupied){
        candidates.push({x:b.x-margin-2,y},{x:b.x+b.width+margin+2,y},{x,y:b.y-margin-2},{x,y:b.y+b.height+margin+2});
      }
      candidates.sort((a,b)=>Math.hypot(a.x-x,a.y-y)-Math.hypot(b.x-x,b.y-y));
      const free=candidates.find(p=>!overlaps(p.x,p.y));
      if(free){
        handle.setAttribute("cx",free.x);handle.setAttribute("cy",free.y);
        content.insertBefore(svg("line",{x1:x,y1:y,x2:free.x,y2:free.y,stroke:"#f97316","stroke-dasharray":"2 2","pointer-events":"none"}),handle);
        occupied.push({x:free.x-7,y:free.y-7,width:14,height:14});
      }
    }
  }
  return content;
}
/** @brief Update the independent viewport and grid. */
function viewport(){
  if(mode!=="diagram")return;
  const w=Math.max(1,surface.clientWidth),h=Math.max(1,surface.clientHeight);
  canvas.setAttribute("viewBox",[view.x,view.y,w/view.scale,h/view.scale].join(" "));
  canvas.setAttribute("width",w);canvas.setAttribute("height",h);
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
    const map=rectangles(),paths=diagramPaths(map);
    drag.graphic=canvas.querySelector('[data-node="'+CSS.escape(drag.id)+'"]');
    drag.paintOrigin=map.get(drag.id);
    drag.incident=[];
    for(const edge of graph.edges){
      if(edge.from!==drag.id&&edge.to!==drag.id)continue;
      const lines=canvas.querySelectorAll('.edge[data-edge="'+edge.id+'"] polyline');
      drag.incident.push({edge,lines,points:paths.get(edge.id)});
    }
  }
  if(drag?.kind==="label"){
    drag.labelGraphic=canvas.querySelector('[data-label="'+drag.id+'"]');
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
    const map=rectangles(),origin=map.get(inline.from);
    if(origin){
      const points=route(inline.nodeKind==="start"?r:origin,inline.nodeKind==="start"?origin:r,graph.type==="sequence",graph.edges.length,{},[...map.values()],diagramPaths(map).values()).map(p=>p.x+","+p.y).join(" ");
      ghost.append(svg("polyline",{points,...edgeAppearance(inline.op,"","#f97316")}));
    }
    ghost.append(nodeGraphic({...r,node:{...r.node,label:""}},false));canvas.append(ghost);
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
    }else if(drag.kind==="node"&&drag.graphic){
      const p=state.positions[drag.id],dx=p.x-drag.paintOrigin.x,dy=p.y-drag.paintOrigin.y;
      drag.graphic.setAttribute("transform","translate("+dx+" "+dy+")");
      // Preview attached endpoints. Resolve obstacles and final label positions on release.
      for(const {edge,lines,points} of drag.incident){
        const coords=points.map((point,i)=>{
          const move=(i===0&&edge.from===drag.id)||(i===points.length-1&&edge.to===drag.id);
          return move?(point.x+dx)+","+(point.y+dy):point.x+","+point.y;
        }).join(" ");
        for(const line of lines){line.setAttribute("points",coords);}
      }
    }else if(drag.kind==="label"&&drag.labelGraphic){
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
function zoomAt(scale,x=surface.clientWidth/2,y=surface.clientHeight/2){
  if(!graph||drag)return;
  const next=Math.max(.25,Math.min(4,scale));
  view.x+=x/view.scale-x/next;view.y+=y/view.scale-y/next;view.scale=next;viewport();
}
/** @brief Synchronize editing affordances and current selection.
 */
function controls(){
  const editable=!!graph,type=graph?.type??detectType(state.source);
  $("tableMode").hidden=graph?.type!=="state";$("tableCsv").hidden=graph?.type!=="state";
  for(const button of $("diagramTypes").querySelectorAll("button")){
    button.setAttribute("aria-pressed",String(button.dataset.type===type));
  }
  if(type){palette(type);edgePalette(type);}
  for(const panel of ["shapePanel","edgePanel"]){
    for(const button of $(panel).querySelectorAll("button")){button.disabled=!editable;}
  }
  $("shapeMenu").disabled=!editable;$("edgeMenu").disabled=!editable;$("fit").disabled=!editable;
  $("reset").disabled=!editable;
  $("duplicate").disabled=!editable||selection?.kind!=="node"||["start","end"].includes(graph?.nodes.find(n=>n.id===selection?.id)?.kind);
  $("remove").disabled=!editable||!selection;
  $("svgSave").disabled=mode!=="diagram"||!graph||!graph.nodes.length;$("pngCopy").disabled=mode!=="diagram"||!graph||!graph.nodes.length||copying;
  $("undo").disabled=!undo.length;$("redo").disabled=!redo.length;
  canvas.toggleAttribute("hidden",!editable);
  if(!editable){$("nodeWell").hidden=true;}
  $("invalidDrawing").hidden=editable;
  const item=selection&&graph?(selection.kind==="node"?graph.nodes:graph.edges).find(n=>n.id===selection.id):null;
  $("properties").disabled=!item;
  if((!editable||!item||mode!=="diagram")&&$("inspector").open){$("inspector").close();}
  if(!editable){closeMenus();}

  if(item&&!$("inspector").open){
    $("label").value=item.label;$("label").disabled=["start","end"].includes(item.kind);
    $("membersBox").hidden=!(graph.type==="class"&&selection.kind==="node");
    $("members").value=(item.members??[]).join("\n");
    $("routeBox").hidden=selection.kind!=="edge"||graph.type==="sequence";$("edgeRoute").value=state.routes[item.id]?.mode??"orthogonal";
  }
  positionDrawingControls();
}
/** @brief Refresh the editor without dropping unsupported Mermaid constructs.
 * @param [in] parsed Already validated graph, or null to parse the source.
 * @param [in] parseError Already detected parse error, if any.
 */
function rebuild(parsed=null,parseError=null){
  try{
    if(parseError)throw parseError;
    graph=parsed??parse(state.source);
    if(graph.type!=="flow"||!graph.nodes.length){lastFlowKind=null;}
    lastValidGraph=graph;
    if(selection&&!(selection.kind==="node"?graph.nodes:graph.edges).some(n=>n.id===selection.id)){selection=null;}
    canvas.removeAttribute("hidden");render();
    status("codeStatus","双方向同期 · 基本構文");
  }catch(error){
    graph=null;selection=null;drag=null;lastTap=null;
    canvas.replaceChildren();
    status("codeStatus",error.message+" コードは保持されます。",true);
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
function remapRelations(old,next){
  const key=e=>JSON.stringify([e.from,e.to,e.op,e.label]),buckets=new Map();
  for(const edge of old.edges){
    const id=key(edge);
    if(!buckets.has(id)){buckets.set(id,{edges:[],index:0});}
    buckets.get(id).edges.push(edge);
  }
  const matches=new Map(),remaining=new Set(old.edges);
  for(const edge of next.edges){
    const bucket=buckets.get(key(edge)),match=bucket?.edges[bucket.index++];
    if(match){matches.set(edge,match);remaining.delete(match);}
  }
  // A renamed parallel edge is identifiable only when one candidate remains on each side.
  const groups=new Map();
  for(const [side,edges] of [["before",remaining],["after",next.edges.filter(e=>!matches.has(e))]]){
    for(const edge of edges){
      const id=JSON.stringify([edge.from,edge.to,edge.op]);
      if(!groups.has(id)){groups.set(id,{before:[],after:[]});}
      groups.get(id)[side].push(edge);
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
  if(source.value===state.source)return;
  const before=snapshot(),oldType=detectType(state.source),newType=detectType(source.value);
  if(source.value.length>MAX_SOURCE){status("codeStatus","コードは10万文字までです。",true);source.value=state.source;return;}
  state.source=source.value;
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
function edit(change){
  flush();if(!graph)return false;
  const before=snapshot(),next=structuredClone(graph),previousSelection=selection;
  try{
    for(const [id,r] of rectangles()){if(!Object.hasOwn(state.positions,id)){state.positions[id]={x:r.x,y:r.y};}}
    change(next);
    const code=serialize(next);const parsed=parse(code);
    if(parsed.nodes.length!==next.nodes.length||parsed.edges.length!==next.edges.length){throw Error("Mermaidに変換できない図形・接続があります。");}
    state.source=code;source.value=code;reconcileTransitionNotes(parsed);remember(before);rebuild(parsed);return true;
  }catch(error){
    state=project(JSON.parse(before));selection=previousSelection;source.value=state.source;rebuild();status("status",error.message,true);return false;
  }
}
/** @brief Connect two nodes in the current diagram.
 * @param [in] from Source ID.
 * @param [in] to Destination ID.
 * @param [in] fromPort Source port.
 * @param [in] toPort Target port.
 */
function connect(from,to,fromPort,toPort){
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
function reconnect(id,side,hit){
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
function point(event,matrix=canvas.getScreenCTM().inverse()){
  const p=canvas.createSVGPoint();p.x=event.clientX;p.y=event.clientY;return p.matrixTransform(matrix);
}
/** @brief Clamp document coordinates for safe rendering and import.
 * @param [in] value Coordinate.
 * @return Bounded coordinate.
 */
function clamp(value){return Math.max(-MAX_COORD,Math.min(MAX_COORD,value));}
/** @brief Start inline editing of a label using the inspector.
 * @param [in] kind Selection kind.
 * @param [in] id Selected element.
 */
function select(kind,id){selection={kind,id};render();controls();}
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
/** @brief Download generated text without transmitting data.
 * @param [in] name Filename.
 * @param [in] mime Media type.
 * @param [in] value File content.
 */
function download(name,mime,value){
  const url=URL.createObjectURL(new Blob([value],{type:mime})),a=document.createElement("a");a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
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
    root.setAttribute("viewBox",[x,y,w,h].join(" "));root.setAttribute("width",w);root.setAttribute("height",h);
    const background=svg("rect",{x,y,width:w,height:h,fill:"white"});root.insertBefore(background,content);root.removeAttribute("style");
    return {source:new XMLSerializer().serializeToString(root),w,h};
  }finally{root.remove();}
}
/** @brief Rasterize a clean SVG to a bounded PNG.
 * @param [in] drawing SVG export.
 * @return PNG promise.
 */
async function png(drawing){
  const url=URL.createObjectURL(new Blob([drawing.source],{type:"image/svg+xml;charset=utf-8"}));
  try{
    const image=new Image();await new Promise((resolve,reject)=>{image.onload=resolve;image.onerror=reject;image.src=url;});
    const scale=Math.min(2,8192/drawing.w,8192/drawing.h,Math.sqrt(16000000/(drawing.w*drawing.h))),out=document.createElement("canvas");
    out.width=Math.max(1,Math.floor(drawing.w*scale));out.height=Math.max(1,Math.floor(drawing.h*scale));
    const ctx=out.getContext("2d");if(!ctx)throw Error("画像生成に失敗しました。");
    ctx.drawImage(image,0,0,out.width,out.height);
    return await new Promise((resolve,reject)=>out.toBlob(blob=>blob?resolve(blob):reject(Error("PNG生成失敗")),"image/png"));
  }finally{URL.revokeObjectURL(url);}
}
source.addEventListener("input",()=>{if(timer!==null){clearTimeout(timer);}timer=setTimeout(()=>{timer=null;flush();},220);});
$("diagramTypes").addEventListener("click",event=>{
  const button=event.target.closest("button[data-type]");
  if(!button||drag)return;
  finishInline(true);flush();
  const type=button.dataset.type;
  if(detectType(state.source)===type)return;
  if(!confirm("図種を変更して新規作成しますか？"))return;
  newDrawing(type);
});
/** @brief Start a new drawing of the selected type.
 * @param [in] type Diagram type.
 */
function newDrawing(type){
  lastFlowKind=null;
  const before=snapshot();state={source:TYPES[type][1]+"\n",positions:Object.create(null),labels:Object.create(null),routes:Object.create(null)};view={x:0,y:0,scale:1};lastValidGraph=null;source.value=state.source;selection=null;storageBlocked=false;remember(before);rebuild();
}
$("new").onclick=()=>{flush();if(confirm("新しい図面を作成しますか？")){newDrawing(detectType(state.source)??"flow");}};
$("undo").onclick=()=>restore(undo,redo);$("redo").onclick=()=>restore(redo,undo);
/** @brief Add a supported shape at a world coordinate or the viewport center.
 * @param [in] kind Node type.
 * @param [in] location Optional world coordinate.
 */
function addNode(kind,location){
  edit(g=>{
    const id=newId(g,kind),node={id,kind,label:NODE_TYPES[g.type][kind],members:[]};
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
function draftKinds(from=inline?.kind==="draft"?inline.from:null,id=null){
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
/** @brief Calculate the draft geometry without changing the saved diagram.
 * @param [in] draft Pending node.
 * @param [in] label Display text.
 * @return Node rectangle.
 */
function draftRectangle(draft,label){
  const node={id:"",kind:draft.nodeKind,label,members:[]},dims=size(node,graph.type),map=rectangles();
  const existing=["start","end"].includes(draft.nodeKind)?map.get("__"+draft.nodeKind):null;
  if(existing)return existing;
  const origin=map.get(draft.from)??null,center={x:view.x+surface.clientWidth/(2*view.scale),y:view.y+surface.clientHeight/(2*view.scale)};
  const direction=draft.nodeKind==="start"?({TD:"BT",TB:"BT",BT:"TD",LR:"RL",RL:"LR"}[graph.direction]??"BT"):graph.direction;
  const position=graph.type==="sequence"?{x:snap(Math.max(60,...[...map.values()].map(r=>r.x+r.w+60))),y:40}:nextNodePosition(dims,[...map.values()],origin,center,direction,MAX_COORD);
  if(Math.abs(position.x)>MAX_COORD||Math.abs(position.y)>MAX_COORD)throw Error("配置できる空き領域がありません。");
  return {...position,...dims,node};
}
/** @brief Reveal the new shape without moving existing diagram objects.
 * @param [in] r Node rectangle.
 */
function reveal(r){
  const w=surface.clientWidth/view.scale,h=surface.clientHeight/view.scale;
  view.x=r.x+(r.w-w)/2;
  view.y=r.y+(r.h-h)/2;
  viewport();
}
/** @brief Start inline input of an uncommitted node linked to a selected source.
 * @param [in] from Source node ID or null for an independent node.
 * @param [in] kind Optional initial shape.
 */
function startDraft(from=null,kind=null){
  if(mode!=="diagram"||!graph||drag||inline)return;
  const origin=graph.nodes.find(n=>n.id===from);
  if(from&&!origin)return;
  if(origin?.kind==="end"){status("status","終了状態からは接続できません。",true);return;}
  const kinds=draftKinds(from);
  const preferred=kind??origin?.kind??(graph.type==="flow"&&graph.nodes.length?lastFlowKind??graph.nodes.at(-1).kind:null);
  const nodeKind=kinds.includes(preferred)?preferred:kinds[0],draft={kind:"draft",from,nodeKind,op:edgeOp};
  try{
    draft.rect=draftRectangle(draft,NODE_TYPES[graph.type][nodeKind]);
  }catch(error){
    status("status",error.message,true);return;
  }
  inline=draft;
  if(graph.type==="flow"){lastFlowKind=nodeKind;}
  const input=$("inlineText");
  input.value="";input.placeholder=NODE_TYPES[graph.type][nodeKind];input.hidden=false;
  controls();render();reveal(draft.rect);input.focus({preventScroll:true});
  status("status","Enter: 次へ · Shift+Enter: 分岐 · Alt+Enter: 改行 · Tab: 図形変更 · Ctrl+Enter: 確定 · Esc: 終了");
}
/** @brief Cycle a pending node or a selected existing node, retaining its label.
 * @param [in] reverse Cycle backward.
 */
function cycleDraft(reverse){
  if(!graph||mode!=="diagram"||drag||pinch||inline?.kind==="edge")return;
  const draft=inline?.kind==="draft"?inline:null;
  const node=selection?.kind==="node"?graph.nodes.find(n=>n.id===selection.id):null;
  const kinds=draftKinds(draft?.from??null,draft?null:node?.id);
  const current=draft?.nodeKind??node?.kind;
  if(!kinds.includes(current))return;
  if(kinds.length<2){
    if(draft?.from&&Object.keys(EDGE_TYPES[graph.type]).length>1){
      cycleEdge(reverse);return;
    }
    status("status","現在の接続関係で切り替え可能な図形はありません。");return;
  }
  const next=kinds[(kinds.indexOf(current)+(reverse?kinds.length-1:1))%kinds.length];
  if(draft){
    changeDraftKind(next);
  }else{
    changeNodeKind(node.id,next);
  }
}
/** @brief Change an existing node's kind, retaining its ID, label, position and connections.
 * @param [in] id Node identifier.
 * @param [in] next New node kind.
 */
function changeNodeKind(id,next){
  const old=rectangles().get(id);
  if(!old||!draftKinds(null,id).includes(next)||old.node.kind===next)return;
  const ok=edit(g=>{
    const node=g.nodes.find(n=>n.id===id);
    if(g.type==="state"){
      const newNodeId=next==="state"?newId(g,next):"__"+next;
      node.id=newNodeId;node.kind=next;node.label=NODE_TYPES.state[next];
      const dims=size(node,g.type);
      state.positions[newNodeId]={x:snap(old.x+(old.w-dims.w)/2),y:snap(old.y+(old.h-dims.h)/2)};
      delete state.positions[id];
      for(const edge of g.edges){
        const geometry=state.routes[edge.id];
        for(const [side,key] of [["from","fromPort"],["to","toPort"]]){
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
      for(const [endpoint,key] of [[edge.from,"fromPort"],[edge.to,"toPort"]]){
        if(endpoint!==id||!before[geometry[key]])continue;
        const pt=before[geometry[key]];
        geometry[key]=nearestPort(r,{x:r.x+(pt.x-old.x)*r.w/old.w,y:r.y+(pt.y-old.y)*r.h/old.h});
      }
    }
  });
  if(ok){
    if(graph.type==="flow"){lastFlowKind=next;}
    if(graph.type==="state"&&inline?.kind==="node"){
      inline.id=selection.id;$("inlineText").value=NODE_TYPES.state[next];
    }
    status("status","図形: "+NODE_TYPES[graph.type][next]);
  }
}
/** @brief Switch the pending shape via keyboard or palette without committing its text.
 * @param [in] next Node kind.
 */
function changeDraftKind(next){
  if(inline?.kind!=="draft"||!draftKinds().includes(next))return;
  try{
    const candidate={...inline,nodeKind:next};
    candidate.rect=draftRectangle(candidate,NODE_TYPES[graph.type][next]);
    inline=candidate;
    if(graph.type==="flow"){lastFlowKind=next;}
    $("inlineText").placeholder=NODE_TYPES[graph.type][next];render();reveal(candidate.rect);
    status("status","図形: "+NODE_TYPES[graph.type][next]+" · Tab: 図形変更 · Enter: 次へ");
  }catch(error){
    status("status",error.message,true);
  }
}
/** @brief Commit one drafted node and connector as one undoable model operation.
 * @param [in] draft Pending node.
 * @param [in] label Node label.
 * @retval true Added successfully.
 * @retval false Rejected without modifying the diagram.
 */
function commitDraft(draft,label){
  return edit(g=>{
    const pseudo=["start","end"].includes(draft.nodeKind),r=draftRectangle(draft,pseudo?NODE_TYPES.state[draft.nodeKind]:label),origin=rectangles().get(draft.from);
    const existing=pseudo?g.nodes.find(n=>n.kind===draft.nodeKind):null,id=existing?.id??newId(g,draft.nodeKind),node={...r.node,id};
    if(!existing){
      g.nodes.push(node);state.positions[id]={x:r.x,y:r.y};
    }
    if(origin&&g.type!=="sequence"){
      const edgeId="e"+g.edges.length;
      const from=draft.nodeKind==="start"?id:draft.from,to=draft.nodeKind==="start"?draft.from:id;
      if(!pseudo||!g.edges.some(e=>e.from===from&&e.to===to)){
        g.edges.push({id:edgeId,from,to,op:draft.op,label:g.type==="sequence"?"message":""});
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
function messagePath(draft,map=rectangles()){
  const a=map.get(draft.from),b=map.get(draft.to);
  return a&&b?route(a,b,true,graph.edges.length,{sequenceY:sequenceRows(map).at(-1)}):null;
}
/** @brief Start an unsaved message between existing lifelines.
 * @param [in] from Sender ID.
 * @param [in] to Preferred recipient ID.
 */
function startMessage(from,to=null){
  const nodes=[...rectangles()].sort((a,b)=>a[1].x-b[1].x).map(([id])=>id);
  if(!nodes.includes(from)||inline)return;
  const recipient=nodes.includes(to)?to:nodes.find(id=>id!==from)??from;
  inline={kind:"message",from,to:recipient,op:edgeOp};
  const input=$("inlineText"),target=$("messageTarget");
  target.replaceChildren(...nodes.map(id=>{
    const option=document.createElement("option");option.value=id;
    option.textContent=graph.nodes.find(n=>n.id===from).label+" → "+graph.nodes.find(n=>n.id===id).label;return option;
  }));
  target.value=recipient;target.hidden=false;input.value="";input.placeholder="メッセージ";input.hidden=false;
  render();revealMessage();input.focus({preventScroll:true});controls();
  status("status","Enter: 次のメッセージ · Alt+Enter: 改行 · Tab: 宛先変更 · 線種は接続線パレット · Ctrl+Enter: 確定");
}
/** @brief Center the viewport on the pending message. */
function revealMessage(){
  const points=messagePath(inline);
  if(points){
    const p=midpoint(points);reveal({x:p.x,y:p.y,w:0,h:0});
  }
}
/** @brief Switch message destination without committing the draft.
 * @param [in] id New destination ID.
 */
function changeMessageTarget(id){
  if(inline?.kind!=="message"||!graph.nodes.some(n=>n.id===id))return;
  inline.to=id;$("messageTarget").value=id;render();revealMessage();
}
$("messageTarget").onchange=()=>{changeMessageTarget($("messageTarget").value);$("inlineText").focus({preventScroll:true});};
$("messageTarget").addEventListener("keydown",event=>{
  if(event.key==="Escape"){event.preventDefault();finishInline(false);}
});
/** @brief Determine an unambiguous incoming source for a sibling addition.
 * @param [in] id Node ID.
 * @return Source ID or null; throws for ambiguous incoming edges.
 */
function branchSource(id){
  const parents=[...new Set(graph.edges.filter(e=>e.to===id&&e.from!==id).map(e=>e.from))];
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
      const previous=graph.edges.find(e=>e.id===inline.id);
      if(finishInline(true,true)&&previous){startMessage(previous.to,previous.from);}
      return;
    }
    if(inline?.kind!=="draft"&&selection){
      const previous=selection.kind==="edge"?graph.edges.find(e=>e.id===selection.id):null;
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
    status("status",error.message,true);return;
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
  const committed=selection?.kind==="node"?graph.nodes.find(n=>n.id===selection.id):null;
  const kind=pending?.nodeKind==="start"?"state":pending?.nodeKind??committed?.kind;
  if(graph.type==="sequence"&&graph.nodes.length>=2&&from){startMessage(from);return;}
  startDraft(graph.type==="sequence"?null:from,kind);
}
/** @brief Position inline editing, Node Well and contextual actions without resizing the canvas. */
function positionDrawingControls(){
  const input=$("inlineText"),well=$("nodeWell"),panel=$("contextPanel");
  if(mode!=="diagram"||!graph){well.hidden=true;panel.hidden=true;return;}
  const draft=inline?.kind==="draft"?inline:null;
  const map=selection?.kind==="node"||inline?rectangles():null;
  const rect=draft?.rect??(selection?.kind==="node"?map.get(selection.id):null);
  const sw=surface.clientWidth,sh=surface.clientHeight;
  if(inline){input.rows=Math.min(inline.members?12:6,Math.max(inline.members?3:1,input.value.split("\n").length));}
  if(inline?.kind==="draft"||inline?.kind==="node"){
    const r=draft?.rect??map.get(inline.id);
    if(r){
      const w=Math.min(sw,Math.max(120,r.w*view.scale-12));
      const headerHeight=36+(r.node.label.split("\n").length-1)*16;
      const y=inline.members?r.y+(headerHeight+r.h)/2:r.node.kind==="class"?r.y+20:r.y+r.h/2;
      input.style.width=w+"px";
      input.style.left=Math.max(0,Math.min(sw-w,(r.x+r.w/2-view.x)*view.scale-w/2))+"px";
      input.style.top=Math.max(0,Math.min(sh-input.offsetHeight,(y-view.y)*view.scale-input.offsetHeight/2))+"px";
    }
  }
  if(inline?.kind==="edge"||inline?.kind==="message"){
    const points=inline.kind==="message"?messagePath(inline,map):diagramPaths(map).get(inline.id);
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
  well.hidden=!!drag||!!pinch||(!rect&&!empty)||rect?.node.kind==="end"||(["edge","message"].includes(inline?.kind)||inline?.members)||x<0||x>sw||y<0||y>sh;
  if(!well.hidden){
    const w=well.offsetWidth,h=well.offsetHeight;
    well.style.left=Math.max(0,Math.min(sw-w,rect?x+8:x-w/2))+"px";
    well.style.top=Math.max(0,Math.min(sh-h,y-h/2))+"px";
  }
  panel.hidden=!!drag||!!pinch||!!inline||!selection;
  if(!panel.hidden){
    positionContextPanel(panel,rect,sw,sh);
  }
}
/** @brief Place selection actions near their target without changing the canvas size.
 * @param [in] panel Context action panel.
 * @param [in] rect Selected node rectangle, if any.
 * @param [in] sw Surface width in CSS pixels.
 * @param [in] sh Surface height in CSS pixels.
 */
function positionContextPanel(panel,rect,sw,sh){
  const margin=8,w=panel.offsetWidth,h=panel.offsetHeight;
  const surfaceBounds=surface.getBoundingClientRect(),actions=$("drawingActions").getBoundingClientRect();
  let target;
  if(rect){
    target={left:(rect.x-view.x)*view.scale,top:(rect.y-view.y)*view.scale,width:rect.w*view.scale,height:rect.h*view.scale};
  }else{
    const label=canvas.querySelector('[data-label="'+CSS.escape(selection.id)+'"] text');
    if(label){
      const b=label.getBoundingClientRect();
      target={left:b.left-surfaceBounds.left,top:b.top-surfaceBounds.top,width:b.width,height:b.height};
    }else{
      const points=diagramPaths(rectangles()).get(selection.id);
      if(!points){panel.hidden=true;return;}
      const p=midpoint(points);
      target={left:(p.x-view.x)*view.scale,top:(p.y-view.y)*view.scale,width:0,height:0};
    }
  }
  const right=target.left+target.width,bottom=target.top+target.height;
  const x=target.left+(target.width-w)/2,y=target.top+(target.height-h)/2;
  const candidates=[
    [x,bottom+margin],[x,target.top-h-margin],
    [right+margin+44,y],[target.left-w-margin,y],
    [sw-w-margin,sh-h-margin],[sw-w-margin,margin],[margin,margin]
  ];
  // Keep every node and the selected connector's editing handles accessible.
  const obstacles=[target,{left:actions.left-surfaceBounds.left,top:actions.top-surfaceBounds.top,width:actions.width,height:actions.height}];
  for(const r of rectangles().values()){
    obstacles.push({left:(r.x-view.x)*view.scale-12,top:(r.y-view.y)*view.scale-12,width:r.w*view.scale+24,height:r.h*view.scale+24});
  }
  for(const handle of canvas.querySelectorAll(".endpoint-handle,.bend-handle,.resize-handle,.label-move-handle")){
    const b=handle.getBoundingClientRect();
    obstacles.push({left:b.left-surfaceBounds.left-4,top:b.top-surfaceBounds.top-4,width:b.width+8,height:b.height+8,weight:100});
  }
  const well=$("nodeWell");
  if(!well.hidden){
    const b=well.getBoundingClientRect();
    obstacles.push({left:b.left-surfaceBounds.left,top:b.top-surfaceBounds.top,width:b.width,height:b.height});
  }
  let best=null,bestScore=Infinity;
  for(const [cx,cy] of candidates){
    const left=Math.max(margin,Math.min(sw-w-margin,cx)),top=Math.max(margin,Math.min(sh-h-margin,cy));
    let score=0;
    for(const b of obstacles){
      score+=(b.weight??1)*Math.max(0,Math.min(left+w,b.left+b.width)-Math.max(left,b.left))*Math.max(0,Math.min(top+h,b.top+b.height)-Math.max(top,b.top));
    }
    if(score<bestScore){best={left,top};bestScore=score;}
    if(score===0)break;
  }
  panel.style.left=best.left+"px";panel.style.top=best.top+"px";
}
$("nodeWell").addEventListener("pointerdown",event=>event.preventDefault());
$("nodeWell").onclick=()=>continueDrawing();
/** @brief Show the shape palette for the current diagram type.
 * @param [in] type Diagram type.
 */
function palette(type){
  const panel=$("palette");if(panel.dataset.type===type)return;
  panel.dataset.type=type;
  panel.replaceChildren(...Object.entries(NODE_TYPES[type]).map(([kind,name])=>{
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
    });
    button.onclick=()=>{
      closeMenus();
      if(inline?.kind==="draft"){
        changeDraftKind(kind);return;
      }
      if(["start","end"].includes(kind)){
        addNode(kind);
      }else{
        startDraft(null,kind);
      }
    };
    button.addEventListener("dragstart",event=>{event.dataTransfer.setData("application/x-sadamaru-shape",kind);event.dataTransfer.effectAllowed="copy";});
    button.addEventListener("dragend",closeMenus);
    return button;
  }));
}
/** @brief Synchronize the active relation type and its palette indication.
 * @param [in] op Supported Mermaid relation operator.
 */
function chooseEdgeOp(op){
  edgeOp=op;
  for(const button of $("edgePalette").querySelectorAll("button")){
    button.setAttribute("aria-pressed",String(button.dataset.op===op));
  }
}
/** @brief Cycle a selected relation or a pending relation without changing its geometry.
 * @param [in] reverse Cycle backward.
 */
function cycleEdge(reverse){
  if(!graph||mode!=="diagram"||drag||pinch)return;
  lastTap=null;
  const entries=Object.keys(EDGE_TYPES[graph.type]);
  if(entries.length<2)return;
  const draft=inline?.kind==="draft"||inline?.kind==="message"?inline:null;
  const edge=draft?null:graph.edges.find(e=>e.id===(inline?.kind==="edge"?inline.id:selection?.kind==="edge"?selection.id:null));
  if(!draft&&!edge)return;
  const current=draft?.op??edge.op;
  const index=entries.indexOf(current),next=entries[(index+(reverse?entries.length-1:1))%entries.length];
  if(draft){
    draft.op=next;chooseEdgeOp(next);render();
  }else{
    if(!edit(g=>{g.edges.find(e=>e.id===edge.id).op=next;}))return;
    chooseEdgeOp(next);
  }
  status("status","接続線: "+EDGE_TYPES[graph.type][next]+" · Tab: 種類変更");
}
/** @brief Build a graphical palette for the Mermaid relation types of the active diagram.
 * @param [in] type Diagram type.
 */
function edgePalette(type){
  const panel=$("edgePalette");
  if(panel.dataset.type===type)return;
  panel.dataset.type=type;
  const entries=Object.entries(EDGE_TYPES[type]);
  if(!Object.hasOwn(EDGE_TYPES[type],edgeOp)){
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
    });
    button.onclick=()=>{
      chooseEdgeOp(op);
      if(inline?.kind==="draft"||inline?.kind==="message"){
        inline.op=op;render();
      }
      closeMenus();
    };
    return button;
  }));
}
/** @brief Duplicate a selected node without duplicating its relations. */
function duplicate(){
  if(selection?.kind!=="node"||!graph)return;
  const original=graph.nodes.find(n=>n.id===selection.id),r=rectangles().get(selection.id);
  if(!original||["start","end"].includes(original.kind))return;
  edit(g=>{
    const id=newId(g,original.kind);g.nodes.push({...structuredClone(original),id});
    state.positions[id]={x:snap(r.x+(g.type==="sequence"?r.w+60:40)),y:g.type==="sequence"?40:snap(r.y+40),w:r.w,h:r.h};selection={kind:"node",id};
  });
}
$("duplicate").onclick=duplicate;
canvas.addEventListener("dragover",e=>{if(graph&&e.dataTransfer.types.includes("application/x-sadamaru-shape")){e.preventDefault();e.dataTransfer.dropEffect="copy";}});
canvas.addEventListener("drop",e=>{if(!graph)return;const kind=e.dataTransfer.getData("application/x-sadamaru-shape");if(Object.hasOwn(NODE_TYPES[graph.type],kind)){e.preventDefault();addNode(kind,point(e));}});
$("remove").onclick=remove;
$("reset").onclick=()=>{flush();if(!graph)return;const before=snapshot();state.positions=Object.create(null);state.labels=Object.create(null);state.routes=Object.create(null);view={x:0,y:0,scale:1};remember(before);render();controls();persist();};
$("apply").onclick=()=>{
  if(!selection)return;
  const selected=selection,value=$("label").value,members=$("members").value;
  const ok=edit(g=>{
    const item=(selected.kind==="node"?g.nodes:g.edges).find(n=>n.id===selected.id);
    if(!item)return;
    if(!["start","end"].includes(item.kind)){item.label=value;}
    if(g.type==="class"&&selected.kind==="node"){item.members=members.split(/\r?\n/).filter(Boolean);}
  });
  if(ok){$("inspector").close();}
};
/** @brief Edit text directly on the drawing.
 * @param [in] kind Selection kind.
 * @param [in] id Selected ID.
 * @param [in] members Edit the class member compartment rather than the name.
 */
function startInline(kind,id,members=false){
  if(!graph||inline||mode!=="diagram")return;
  const item=(kind==="node"?graph.nodes:graph.edges).find(n=>n.id===id);
  if(!item||["start","end"].includes(item.kind))return;
  members=members&&kind==="node"&&graph.type==="class";
  select(kind,id);
  if(kind==="node"){
    reveal(rectangles().get(id));
  }else{
    const p=midpoint(diagramPaths(rectangles()).get(id));
    reveal({x:p.x,y:p.y,w:0,h:0});
  }
  const el=[...canvas.querySelectorAll(kind==="node"?"[data-node]":"[data-label]")].find(el=>kind==="node"?el.dataset.node===id:el.dataset.label===id);
  if(!el&&kind==="edge"){
    const input=$("inlineText");
    inline={kind,id};input.hidden=false;input.placeholder="メッセージ・ラベル";input.value=item.label;
    positionDrawingControls();input.focus({preventScroll:true});return;
  }
  if(!el){openProperties();return;}
  const b=(el.querySelector("text")??el).getBoundingClientRect(),s=surface.getBoundingClientRect(),input=$("inlineText");
  input.hidden=false;input.placeholder=members?"属性・操作":"";
  input.value=members?item.members.join("\n"):item.label;
  input.toggleAttribute("data-members",members);
  input.maxLength=members?MAX_SOURCE:1000;
  input.enterKeyHint=members?"enter":"next";
  input.style.width=Math.min(surface.clientWidth,Math.max(120,b.width+40))+"px";
  input.style.left=Math.max(0,Math.min(surface.clientWidth-input.offsetWidth,b.left-s.left+(b.width-input.offsetWidth)/2))+"px";
  input.style.top=Math.max(0,b.top-s.top-7)+"px";inline={kind,id,members};input.focus({preventScroll:true});input.select();positionDrawingControls();
}
/** @brief Commit or cancel the native inline editor.
 * @param [in] commit Keep the change.
 * @param [in] retry Retain rejected input for correction during keyboard continuation.
 * @retval true Input completed or canceled.
 * @retval false Invalid input was not committed.
 */
function finishInline(commit,retry=false){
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
        if(item&&!["start","end"].includes(item.kind)){
          if(target.members){item.members=value.split(/\r?\n/).filter(line=>line.trim());}
          else{item.label=value;}
        }
      });
    }
  }
  if(!success&&retry){
    if(target.kind==="message"){
      startMessage(target.from,target.to);inline.op=target.op;input.value=value;render();
    }else if(target.kind==="draft"){
      inline=target;input.hidden=false;input.placeholder=NODE_TYPES[graph.type][target.nodeKind];input.value=value;render();input.focus({preventScroll:true});
    }else{
      startInline(target.kind,target.id,target.members);input.value=value;positionDrawingControls();
    }
  }else{
    controls();render();
  }
  return success;
}
$("inlineText").addEventListener("blur",event=>{if(inline?.kind==="message"&&event.relatedTarget===$("messageTarget"))return;finishInline(true);});
$("inlineText").addEventListener("input",()=>positionDrawingControls());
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
  if(event.key==="Tab"&&["draft","node"].includes(inline?.kind)&&!event.ctrlKey&&!event.metaKey&&!event.altKey){
    event.preventDefault();cycleDraft(event.shiftKey);return;
  }
  if(event.key==="Enter"&&event.altKey&&!event.ctrlKey&&!event.metaKey){
    event.preventDefault();
    const input=event.currentTarget;
    if(input.value.length-(input.selectionEnd-input.selectionStart)<input.maxLength){
      input.setRangeText("\n",input.selectionStart,input.selectionEnd,"end");positionDrawingControls();
    }
    return;
  }
  if(inline?.members)return;
  if(event.key==="Enter"){
    event.preventDefault();continueDrawing(event.shiftKey);
  }
});
/** @brief Find a connection target near a node.
 * @param [in] p World position.
 * @return Target or null.
 */
function hitPort(p){
  for(const [id,r] of [...rectangles()].reverse()){
    const port=nearestPort(r,p),q=ports(r)[port];
    if(Math.hypot(p.x-q.x,p.y-q.y)<=12/view.scale||(p.x>=r.x&&p.x<=r.x+r.w&&p.y>=r.y&&p.y<=r.y+r.h))return {id,port};
  }
  if(graph.type==="sequence"){
    const map=rectangles(),bottom=Math.max(220,sequenceRows(map).at(-1)+40);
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
function setRoute(id,change){state.routes[id]={mode:"orthogonal",...state.routes[id],...change};}
$("edgeRoute").onchange=()=>{
  if(selection?.kind!=="edge"||!graph)return;
  const before=snapshot();setRoute(selection.id,{mode:$("edgeRoute").value,points:[]});remember(before);render();persist();
};
/** @brief Switch editing surfaces without replacing or translating the document.
 * @param [in] next Target mode.
 */
function setMode(next){
  if(drag)return;
  finishInline(true);flush();
  if(next==="table"&&graph?.type!=="state")return;
  mode=next;
  const diagram=mode==="diagram";
  $("workspace").hidden=!diagram;$("mermaidWorkspace").hidden=mode!=="mermaid";$("tableWorkspace").hidden=mode!=="table";$("drawingTools").hidden=!diagram;
  for(const [id,value] of [["diagramMode","diagram"],["mermaidMode","mermaid"],["tableMode","table"]]){
    $(id).setAttribute("aria-pressed",String(mode===value));$(id).setAttribute("aria-selected",String(mode===value));
  }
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
$("tableMode").onclick=()=>setMode("table");
$("diagramMode").onclick=()=>setMode("diagram");
$("mermaidMode").onclick=()=>setMode("mermaid");
$("minus").onclick=()=>zoomAt(view.scale/1.25);
$("plus").onclick=()=>zoomAt(view.scale*1.25);
$("zoom").onclick=()=>{if(!drag){view={x:0,y:0,scale:1};viewport();}};
$("fit").onclick=fitDrawing;
canvas.addEventListener("wheel",e=>{
  if(!graph)return;
  e.preventDefault();finishInline(true);
  const box=surface.getBoundingClientRect();zoomAt(view.scale*Math.exp(-e.deltaY*.0015),e.clientX-box.left,e.clientY-box.top);
},{passive:false});
/** @brief Begin a touch zoom gesture, rolling back any incomplete geometry drag.
 * @param [in] event Second touch.
 * @retval true Pointer belongs to a multi-touch gesture.
 * @retval false Continue with ordinary single-pointer editing.
 */
function beginPinch(event){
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
  const x=(a.x+b.x)/2-box.left,y=(a.y+b.y)/2-box.top;
  pinch={ids,scale:view.scale,distance:Math.max(1,Math.hypot(a.x-b.x,a.y-b.y)),x:view.x+x/view.scale,y:view.y+y/view.scale};
  render();return true;
}
/** @brief Update a two-finger zoom around the original world-space midpoint.
 * @param [in] event Moved pointer.
 * @retval true Gesture consumed the pointer event.
 * @retval false Normal drag handling should continue.
 */
function movePinch(event){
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
function endPinch(event){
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
  finishInline(true);flush();if(!graph)return;
  canvas.focus({preventScroll:true});
  const matrix=canvas.getScreenCTM().inverse(),p=point(e,matrix);
  const port=target.closest("[data-port]"),node=target.closest("[data-node]")?.dataset.node,edge=target.closest("[data-edge]")?.dataset.edge,label=target.closest("[data-label]")?.dataset.label;
  const resize=target.closest("[data-resize]")?.dataset.resize,bend=target.closest("[data-bend]"),insert=target.closest("[data-insert-bend]");
  const endpoint=target.closest("[data-reconnect]");
  const before=snapshot(),common={pointer:e.pointerId,start:p,matrix,before,moved:false};
  if(bend&&e.altKey){
    lastTap=null;
    const id=bend.dataset.bend,points=[...(state.routes[id]?.points??[])],corner=diagramPaths(rectangles()).get(id)?.[Number(bend.dataset.index)];
    const index=points.findIndex(p=>p.x===corner?.x&&p.y===corner?.y);
    if(index>=0){
      points.splice(index,1);setRoute(id,{points});remember(before);render();persist();
    }
    return;
  }
  if(endpoint){
    const id=endpoint.dataset.reconnect,side=endpoint.dataset.side,points=diagramPaths(rectangles()).get(id);
    if(!points)return;
    drag={...common,kind:"reconnect",id,side,anchor:side==="from"?points.at(-1):points[0],end:p};
  }else if(port){
    drag={...common,kind:"connect",id:port.dataset.port,port:port.dataset.portId,end:p};
  }else if(resize&&node){
    const origin=rectangles().get(node);if(!origin)return;
    drag={...common,kind:"resize",id:node,corner:resize,origin};
  }else if(bend||insert){
    const id=bend?.dataset.bend??insert.dataset.insertBend,relation=graph.edges.find(x=>x.id===id),map=rectangles();
    if(!relation)return;
    const path=diagramPaths(map).get(id),index=Number((bend??insert).dataset.index),original=state.routes[id];
    if(!path?.[index])return;
    drag={...common,kind:"bend",id,index,path,segment:!!insert,original,
      fromPort:nearestPort(map.get(relation.from),path[0]),toPort:nearestPort(map.get(relation.to),path.at(-1))};
  }else if(node||edge){
    const id=node??edge,kind=node?"node":"edge";selection={kind,id};
    if(node||label){
      const origin=node?rectangles().get(node):state.labels[id]??{x:0,y:0};
      if(!origin)return;
      drag={...common,kind:node?"node":"label",id,origin:{x:origin.x,y:origin.y},members:!!target.closest("[data-class-members]")};
    }else{
      // Track the click across SVG redraws; the second click may hit a newly visible bend handle.
      drag={...common,kind:"edge",id};
    }
  }else{
    selection=null;drag={...common,kind:"pan",view:{...view},clientX:e.clientX,clientY:e.clientY};
  }
  canvas.setPointerCapture(e.pointerId);render();controls();
});
canvas.addEventListener("pointermove",e=>{
  if(movePinch(e)||!graph||!drag||drag.pointer!==e.pointerId)return;
  const p=point(e,drag.matrix),dx=p.x-drag.start.x,dy=p.y-drag.start.y;
  if(!drag.moved&&Math.hypot(dx,dy)*view.scale<4)return;
  drag.moved=true;
  if(drag.kind==="edge")return;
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
});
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
    if(d.kind!=="edge"){remember(d.before);persist();}
    controls();
  }else if(["node","edge","label","bend","reconnect"].includes(d.kind)){
    const now=performance.now(),kind=d.kind==="node"?"node":"edge",members=kind==="node"&&!!d.members;
    const same=lastTap?.id===d.id&&lastTap.kind===kind&&lastTap.members===members&&now-lastTap.time<420;
    const nearby=same&&Math.hypot(lastTap.x-e.clientX,lastTap.y-e.clientY)<=12;
    if(nearby){
      lastTap=null;startInline(kind,d.id,members);
    }else{
      lastTap={id:d.id,kind,members,time:now,x:e.clientX,y:e.clientY};
    }
  }else{
    lastTap=null;
  }
  positionDrawingControls();
});
for(const type of ["pointercancel","lostpointercapture"]){canvas.addEventListener(type,e=>{
  if(endPinch(e)||drag?.pointer!==e.pointerId)return;
  const d=drag;drag=null;lastTap=null;
  if(dragFrame){cancelAnimationFrame(dragFrame);dragFrame=0;}
  if(d.kind==="pan"){view=d.view;render();}
  else if(d.before){state=project(JSON.parse(d.before));rebuild();}
});}
canvas.addEventListener("dblclick",e=>{
  const n=e.target.closest("[data-node]")?.dataset.node,k=e.target.closest("[data-edge]")?.dataset.edge;
  if(n||k){startInline(n?"node":"edge",n??k,!!e.target.closest("[data-class-members]"));}
});
$("open").onclick=()=>$("file").click();
$("label").addEventListener("keydown",e=>{if(e.key==="Enter"&&(e.ctrlKey||e.metaKey)&&!e.isComposing&&e.keyCode!==229){e.preventDefault();$("apply").click();}});
$("file").onchange=async e=>{
  const file=e.target.files[0];e.target.value="";if(!file)return;
  try{
    if(file.size>2000000)throw Error("ファイルが大きすぎます。");
    const value=await file.text(),next=file.name.toLowerCase().endsWith(".json")?project(JSON.parse(value)):project({version:3,source:value});
    flush();if(!confirm("現在の図面を置き換えますか？"))return;
    const before=snapshot();state=next;lastValidGraph=null;source.value=next.source;selection=null;storageBlocked=false;remember(before);rebuild();if(!graph){setMode("mermaid");}
  }catch(error){status("status",error.message,true);}
};
$("save").onclick=()=>{flush();download("sadamaru.json","application/json",JSON.stringify(JSON.parse(snapshot()),null,2));};
$("tableCsv").onclick=()=>{
  flush();if(graph?.type!=="state")return;
  download("state-transitions.csv","text/csv;charset=utf-8",transitionCsv(transitionTable(graph),activeTransitionNotes()));
};
$("sourceSave").onclick=()=>{flush();download("sadamaru.mmd","text/plain;charset=utf-8",state.source);};
$("svgSave").onclick=()=>{try{download("sadamaru.svg","image/svg+xml",exportDrawing().source);}catch(error){status("status",error.message,true);}};
$("pngCopy").onclick=async()=>{
  if(copying||mode!=="diagram")return;copying=true;controls();
  try{
    if(!navigator.clipboard?.write||typeof ClipboardItem!=="function")throw Error("PNGコピー非対応のブラウザです。");
    const blob=png(exportDrawing());blob.catch(()=>{});await navigator.clipboard.write([new ClipboardItem({"image/png":blob})]);status("status","PNGをコピーしました。");
  }catch(error){status("status","PNGコピー失敗: "+(error.message??"許可を確認してください。"),true);}
  finally{copying=false;controls();}
};
document.addEventListener("keydown",e=>{
  if(e.isComposing||e.keyCode===229||e.target.closest("input,textarea,select,dialog")||drag&&e.key!=="Escape")return;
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
  if(mode==="diagram"&&e.key==="Enter"&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&!e.repeat&&!e.target.closest("button")){
    e.preventDefault();continueDrawing(e.shiftKey);return;
  }
  if(mode!=="diagram"&&["Delete","F2","Escape"].includes(e.key))return;
  if(mode!=="diagram"&&(e.ctrlKey||e.metaKey)&&(e.key.toLowerCase()==="d"||e.shiftKey&&e.key.toLowerCase()==="c"))return;
  if(e.key==="Delete"){e.preventDefault();remove();}
  if(e.key==="F2"&&selection){e.preventDefault();startInline(selection.kind,selection.id,e.shiftKey);}
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="d"){e.preventDefault();duplicate();}
  if((e.ctrlKey||e.metaKey)&&e.shiftKey&&e.key.toLowerCase()==="c"){e.preventDefault();$("pngCopy").click();}
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="z"){e.preventDefault();restore(e.shiftKey?redo:undo,e.shiftKey?undo:redo);}
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="s"){e.preventDefault();$("save").click();}
  if(e.key==="Escape"){lastTap=null;if(drag){const d=drag;drag=null;if(d.kind==="pan"){view=d.view;}else if(d.before){state=project(JSON.parse(d.before));rebuild();}if(canvas.hasPointerCapture(d.pointer)){canvas.releasePointerCapture(d.pointer);}}selection=null;render();controls();}
});
/** @brief Index active annotations by their stable state/event identity.
 * @return Active note texts.
 */
function activeTransitionNotes(){
  return new Map((state.transitionNotes??[]).filter(n=>!n.detached).map(n=>[JSON.stringify([n.from,n.event]),n.text]));
}
/** @brief Open a cell annotation or a detached note for editing.
 * @param [in] from State ID.
 * @param [in] event Event text.
 * @param [in] stateName Display name.
 * @param [in] index Existing annotation index, or -1.
 */
function openTableNote(from,event,stateName,index=-1){
  tableNoteTarget={from,event,stateName,index};
  $("tableNoteHeading").textContent=stateName+" / "+(event||"（イベントなし）");
  $("tableNoteText").value=index>=0?state.transitionNotes[index].text:"";
  $("tableNoteError").textContent="";
  $("tableNoteDialog").showModal();$("tableNoteText").focus();
}
/** @brief Render bounded pages of the derived matrix and retain disconnected annotations visibly. */
function renderTransitionTable(){
  if(graph?.type!=="state")return;
  const table=transitionTable(graph),notes=state.transitionNotes??[],active=activeTransitionNotes();
  const rowPages=Math.max(1,Math.ceil(table.rows.length/TABLE_ROWS)),columnPages=Math.max(1,Math.ceil(table.events.length/TABLE_COLUMNS));
  tableRowPage=Math.min(tableRowPage,rowPages-1);tableColumnPage=Math.min(tableColumnPage,columnPages-1);
  const rows=table.rows.slice(tableRowPage*TABLE_ROWS,(tableRowPage+1)*TABLE_ROWS),events=table.events.slice(tableColumnPage*TABLE_COLUMNS,(tableColumnPage+1)*TABLE_COLUMNS);
  const element=$("transitionMatrix"),head=document.createElement("thead"),body=document.createElement("tbody"),header=document.createElement("tr");
  const corner=document.createElement("th");corner.scope="col";corner.textContent="現在の状態 / イベント";header.append(corner);
  for(const event of events){
    const th=document.createElement("th");th.scope="col";th.textContent=event||"（イベントなし）";header.append(th);
  }
  head.append(header);
  for(const row of rows){
    const tr=document.createElement("tr"),th=document.createElement("th");th.scope="row";th.textContent=table.names.get(row.id);tr.append(th);
    for(const event of events){
      const key=JSON.stringify([row.id,event]),td=document.createElement("td"),button=document.createElement("button"),value=document.createElement("span");
      button.type="button";button.className="transition-cell";button.dataset.state=row.id;button.dataset.event=event;
      button.setAttribute("aria-label",table.names.get(row.id)+" / "+(event||"イベントなし")+" の補足を編集");
      value.className="transition-value";value.textContent=transitionCell(table,row.id,event);button.append(value);
      const note=active.get(key),supplement=document.createElement("span");
      supplement.className="transition-note";supplement.textContent=note||"＋ 補足";button.append(supplement);
      button.onclick=()=>openTableNote(row.id,event,table.names.get(row.id),notes.findIndex(n=>!n.detached&&n.from===row.id&&n.event===event));
      td.append(button);tr.append(td);
    }
    body.append(tr);
  }
  element.replaceChildren(head,body);
  $("tableEmpty").hidden=table.events.length>0;
  $("tableRowIndicator").textContent=(tableRowPage+1)+" / "+rowPages;
  $("tableColumnIndicator").textContent=(tableColumnPage+1)+" / "+columnPages;
  $("tablePrevRows").disabled=tableRowPage===0;$("tableNextRows").disabled=tableRowPage+1>=rowPages;
  $("tablePrevColumns").disabled=tableColumnPage===0;$("tableNextColumns").disabled=tableColumnPage+1>=columnPages;
  $("tableRowsPager").hidden=rowPages<=1;$("tableColumnsPager").hidden=columnPages<=1;
  const detached=$("detachedNotes"),list=$("detachedNoteList");list.replaceChildren();
  for(const [index,note] of notes.entries()){
    if(!note.detached)continue;
    const button=document.createElement("button");
    button.type="button";button.className="detached-note";button.textContent=note.stateName+" ("+note.from+") / "+(note.event||"イベントなし")+"\n"+note.text;
    button.onclick=()=>openTableNote(note.from,note.event,note.stateName,index);list.append(button);
  }
  detached.hidden=!list.childElementCount;
}
for(const [id,delta,axis] of [["tablePrevRows",-1,"row"],["tableNextRows",1,"row"],["tablePrevColumns",-1,"column"],["tableNextColumns",1,"column"]]){
  $(id).onclick=()=>{
    if(axis==="row"){tableRowPage+=delta;}else{tableColumnPage+=delta;}
    renderTransitionTable();$("transitionScroll").scrollTop=0;$("transitionScroll").scrollLeft=0;
  };
}
$("tableNoteCancel").onclick=()=>$("tableNoteDialog").close();
$("tableNoteSave").onclick=()=>{
  if(!tableNoteTarget)return;
  const {from,event,stateName,index}=tableNoteTarget,text=$("tableNoteText").value.trim(),before=snapshot(),notes=structuredClone(state.transitionNotes??[]);
  if(index>=0){
    if(text){notes[index].text=text;}else{notes.splice(index,1);}
  }else if(text){
    notes.push({from,event,stateName,text,detached:false});
  }
  try{
    const valid=transitionNotes(notes);
    if(valid.length){state.transitionNotes=valid;}else{delete state.transitionNotes;}
    remember(before);persist();$("tableNoteDialog").close();controls();renderTransitionTable();
  }catch(error){
    $("tableNoteError").textContent=error.message;
  }
};
/** @brief Fit the visible drawing without changing saved coordinates. */
function fitDrawing(){
  if(!graph||drag||!graph.nodes.length)return;
  finishInline(true);
  const box=canvas.querySelector(":scope > g")?.getBBox();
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
  });
  $(trigger).onclick=()=>{
    const open=$(panel).hidden;
    closeMenus();
    $(panel).hidden=!open;$(trigger).setAttribute("aria-expanded",String(open));
  };
}
document.addEventListener("pointerdown",event=>{
  if(!event.target.closest("#shapeMenu,#edgeMenu,#exportMenu,#shapePanel,#edgePanel,#exportPanel")){closeMenus();}
});
$("exportPanel").addEventListener("click",event=>{
  if(event.target.closest("button")){closeMenus();}
});
/** @brief Open the selected element's detailed settings without permanently occupying canvas space. */
function openProperties(){
  if(!selection||!graph||mode!=="diagram")return;
  if(!finishInline(true,true))return;
  closeMenus();controls();$("inspector").showModal();
}
$("properties").onclick=openProperties;
$("closeInspector").onclick=()=>$("inspector").close();
$("shortcutHelp").onclick=()=>{closeMenus();$("helpDialog").showModal();};
$("closeHelp").onclick=()=>$("helpDialog").close();
/** @brief Reserve the autosave slot until this editor leaves the page. */
function acquireWriter(){
  if(!navigator.locks)return;
  navigator.locks.request(STORAGE_KEY,{ifAvailable:true},async lock=>{
    if(!lock){
      $("saveWarning").hidden=false;
      return;
    }
    canAutosave=true;
    persist();
    await new Promise(resolve=>{releaseWriter=resolve;});
  }).catch(()=>{$("saveWarning").hidden=false;});
}
window.addEventListener("storage",event=>{
  if(event.storageArea===localStorage&&(event.key===STORAGE_KEY||event.key===null)&&localStorage.getItem(STORAGE_KEY)!==lastSaved){
    $("saveWarning").hidden=false;
  }
});
try{lastSaved=localStorage.getItem(STORAGE_KEY);if(lastSaved){state=project(JSON.parse(lastSaved));}}
catch{storageBlocked=true;status("status","以前の自動保存を保護しています。JSON保存してください。",true);}
source.value=state.source;rebuild();acquireWriter();
if(!graph){setMode("mermaid");}
window.addEventListener("resize",()=>{if(graph){viewport();}});
/** @brief Keep the editor within the visual viewport when a mobile keyboard opens. */
function resizeVisibleViewport(){
  const visual=window.visualViewport;
  if(visual&&visual.scale===1){
    document.documentElement.style.setProperty("--visible-height",Math.floor(visual.height)+"px");
  }
}
window.visualViewport?.addEventListener("resize",resizeVisibleViewport);
resizeVisibleViewport();
new ResizeObserver(()=>{
  if(!graph||mode!=="diagram")return;
  const r=inline?.kind==="draft"?inline.rect:inline?.kind==="node"?rectangles().get(inline.id):null;
  if(r){reveal(r);}else if(inline?.kind==="message"){revealMessage();}else{viewport();}
}).observe(surface);
window.addEventListener("pagehide",()=>{
  finishInline(true);flush();
  if(releaseWriter){
    canAutosave=false;releaseWriter();releaseWriter=null;
  }
});
window.addEventListener("pageshow",event=>{if(event.persisted){acquireWriter();}});

/** @brief Register offline support and retire the old editor's worker without changing saved drawings. */
async function registerOfflineSupport(){
  if(!("serviceWorker" in navigator)||!window.isSecureContext)return;
  try{
    const registration=await navigator.serviceWorker.register("./sw.js",{scope:"./",updateViaCache:"none"});
    const legacyScope=new URL("legacy/",registration.scope).href;
    for(const old of await navigator.serviceWorker.getRegistrations()){
      if(old.scope===legacyScope){
        await old.unregister();
      }
    }
  }catch(error){
    console.warn("Offline support:",error);
  }
}
registerOfflineSupport();
