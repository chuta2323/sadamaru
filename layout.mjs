/** @file layout.mjs @brief Diagram-specific automatic layout and connector geometry. */
const GRID_SIZE=20;
/** @brief Snap a coordinate to the drawing grid.
 * @param [in] value Coordinate.
 * @return Snapped coordinate.
 */
export function snap(value){return Math.round(value/GRID_SIZE)*GRID_SIZE;}
/** @brief Calculate a node's drawing dimensions.
 * @param [in] node Node.
 * @param [in] type Diagram family.
 * @return Dimensions.
 */
export function size(node,type){
  if(node.kind==="start"||node.kind==="end")return {w:40,h:40};
  if(type==="class")return {w:Math.max(180,snap(Math.max(node.label.length,...node.members.map(m=>m.length))*8+40)),h:Math.max(80,snap(55+node.members.length*18))};
  return {w:Math.min(400,Math.max(140,snap(node.label.length*14+40))),h:node.kind==="decision"?100:60};
}
/** @brief Compute deterministic initial positions, respecting direction and sequence order.
 * @param [in] graph Graph model.
 * @return Map from node ID to coordinates.
 */
export function autoLayout(graph){
  const result=new Map();
  if(graph.type==="sequence"){
    let x=60;
    for(const n of graph.nodes){result.set(n.id,{x,y:40});x+=size(n,graph.type).w+80;}
    return result;
  }
  const indegree=new Map(graph.nodes.map(n=>[n.id,0])),out=new Map(graph.nodes.map(n=>[n.id,[]]));
  for(const e of graph.edges){
    if(e.from===e.to||!out.has(e.from)||!indegree.has(e.to))continue;
    out.get(e.from).push(e.to);indegree.set(e.to,indegree.get(e.to)+1);
  }
  const levels=new Map(),queue=graph.nodes.filter(n=>indegree.get(n.id)===0).map(n=>n.id);
  for(const id of queue){levels.set(id,0);}
  for(let i=0;i<queue.length;i++){
    const id=queue[i];
    for(const to of out.get(id)){
      levels.set(to,Math.max(levels.get(to)??0,(levels.get(id)??0)+1));
      indegree.set(to,indegree.get(to)-1);
      if(indegree.get(to)===0){queue.push(to);}
    }
  }
  // Cycles are assigned stable levels without repeated graph traversal.
  for(const n of graph.nodes){if(!levels.has(n.id)){levels.set(n.id,0);}}
  const rows=new Map();
  for(const n of graph.nodes){const level=levels.get(n.id);if(!rows.has(level)){rows.set(level,[]);}rows.get(level).push(n);}
  const horizontal=["LR","RL"].includes(graph.direction),reverse=["BT","RL"].includes(graph.direction);
  const ordered=[...rows.entries()].sort((a,b)=>reverse?b[0]-a[0]:a[0]-b[0]);
  let major=60;
  for(const [,nodes] of ordered){
    let minor=60,extent=0;
    for(const n of nodes){
      const {w,h}=size(n,graph.type);
      result.set(n.id,horizontal?{x:major,y:minor}:{x:minor,y:major});
      minor+=horizontal?h+60:w+60;extent=Math.max(extent,horizontal?w:h);
    }
    major+=extent+80;
  }
  return result;
}

/** @brief Find a grid-aligned, unoccupied position for a new node.
 * @param [in] dims New node dimensions.
 * @param [in] obstacles Existing node rectangles.
 * @param [in] origin Selected source rectangle, or null.
 * @param [in] center Visible viewport center for an unconnected node.
 * @param [in] direction Mermaid flowchart direction.
 * @param [in] limit Absolute coordinate limit.
 * @return Position of the new node.
 */
export function nextNodePosition(dims,obstacles,origin,center,direction,limit){
  const GAP=60,CLEARANCE=20;
  const horizontal=["LR","RL"].includes(direction),reverse=["RL","BT"].includes(direction);
  const sign=reverse?-1:1;
  let x=snap((origin?origin.x+origin.w/2:center.x)-dims.w/2);
  let y=snap((origin?origin.y+origin.h/2:center.y)-dims.h/2);
  if(origin){
    if(horizontal){
      x=snap(reverse?origin.x-dims.w-GAP:origin.x+origin.w+GAP);
    }else{
      y=snap(reverse?origin.y-dims.h-GAP:origin.y+origin.h+GAP);
    }
  }
  x=Math.max(-limit,Math.min(limit,x));y=Math.max(-limit,Math.min(limit,y));
  const free=(px,py)=>Math.abs(px)<=limit&&Math.abs(py)<=limit&&!obstacles.some(r=>px<r.x+r.w+CLEARANCE&&px+dims.w+CLEARANCE>r.x&&py<r.y+r.h+CLEARANCE&&py+dims.h+CLEARANCE>r.y);
  if(origin){
    const step=snap((horizontal?dims.h:dims.w)+GAP);
    for(let offset=0;offset<=2*limit;offset+=step){
      for(const side of offset?[1,-1]:[1]){
        const px=x+(horizontal?0:side*offset),py=y+(horizontal?side*offset:0);
        if(free(px,py))return {x:px,y:py};
      }
    }
  }else{
    while(Math.abs(x)<=limit&&Math.abs(y)<=limit){
      if(free(x,y))return {x,y};
      if(horizontal){x+=GRID_SIZE*sign;}else{y+=GRID_SIZE*sign;}
    }
  }
  throw Error("配置できる空き領域がありません。");
}
/** @brief Return vertex and midpoint ports on the actual outline.
 * @param [in] r Node rectangle.
 * @return Map of stable port names and positions.
 */
export function ports(r){
  const {x,y,w,h}=r,cx=x+w/2,cy=y+h/2,k=r.node?.kind;
  const polygon=k==="decision"?[[cx,y],[x+w,cy],[cx,y+h],[x,cy]]:k==="io"?[[x+20,y],[x+w,y],[x+w-20,y+h],[x,y+h]]:null;
  const p={};
  if(polygon){
    for(let i=0;i<4;i++){
      const a=polygon[i],b=polygon[(i+1)%4];
      p["v"+i]={x:a[0],y:a[1]};
      p["m"+i]={x:(a[0]+b[0])/2,y:(a[1]+b[1])/2};
    }
    return p;
  }
  for(const [id,dx,dy] of [["nw",-1,-1],["n",0,-1],["ne",1,-1],["e",1,0],["se",1,1],["s",0,1],["sw",-1,1],["w",-1,0]]){
    let px=cx+dx*w/2,py=cy+dy*h/2;
    if(k==="start"||k==="end"){
      const d=Math.hypot(dx,dy);px=cx+15*dx/d;py=cy+15*dy/d;
    }else if((k==="terminal"||k==="state")&&dx&&dy){
      const inset=Math.min(18,h/2)*(1-Math.SQRT1_2);px-=dx*inset;py-=dy*inset;
    }
    p[id]={x:px,y:py};
  }
  return p;
}
/** @brief Find the nearest outline port to a position.
 * @param [in] r Node rectangle.
 * @param [in] target Target point.
 * @return Port name.
 */
export function nearestPort(r,target){
  return Object.entries(ports(r)).reduce((best,[id,p])=>Math.hypot(p.x-target.x,p.y-target.y)<best.d?{id,d:Math.hypot(p.x-target.x,p.y-target.y)}:best,{id:"",d:Infinity}).id;
}
/** @brief Extend a fixed endpoint outside its outline along the dominant outward axis.
 * @param [in] r Node rectangle.
 * @param [in] p Port location.
 * @return Escape point.
 */
function escapePort(r,p){
  const dx=(p.x-r.x-r.w/2)/r.w,dy=(p.y-r.y-r.h/2)/r.h;
  return Math.abs(dx)>=Math.abs(dy)?{x:dx>=0?r.x+r.w+20:r.x-20,y:p.y}:{x:p.x,y:dy>=0?r.y+r.h+20:r.y-20};
}

/** @brief Generate a polyline between two node rectangles or lifelines.
 * @param [in] a Source rectangle.
 * @param [in] b Target rectangle.
 * @param [in] sequence Whether this is a sequence diagram.
 * @param [in] index Message order.
 * @param [in] geometry Optional fixed endpoints, route and bends.
 * @return Array of points.
 */
export function route(a,b,sequence,index,geometry={}){
  const ax=a.x+a.w/2,ay=a.y+a.h/2,bx=b.x+b.w/2,by=b.y+b.h/2;
  if(sequence){
    const y=150+index*60;
    return ax===bx?[{x:ax,y},{x:ax+48,y},{x:ax+48,y:y+24},{x:ax,y:y+24}]:[{x:ax,y},{x:bx,y}];
  }
  if(geometry.fromPort||geometry.toPort||geometry.mode==="straight"||geometry.points?.length){
    const ap=ports(a),bp=ports(b),start=ap[geometry.fromPort]??ap[nearestPort(a,{x:bx,y:by})],end=bp[geometry.toPort]??bp[nearestPort(b,{x:ax,y:ay})];
    if(geometry.points?.length)return [start,...geometry.points,end];
    if(geometry.mode==="straight"&&a!==b)return [start,end];
    const first=escapePort(a,start),last=escapePort(b,end);
    if(a===b){
      const top=Math.min(a.y-40,first.y-20,last.y-20);
      return [start,first,{x:first.x,y:top},{x:last.x,y:top},last,end];
    }
    const middleX=(first.x+last.x)/2;
    return [start,first,{x:middleX,y:first.y},{x:middleX,y:last.y},last,end].filter((p,i,all)=>!i||p.x!==all[i-1].x||p.y!==all[i-1].y);
  }
  if(a===b)return [{x:a.x+a.w,y:ay},{x:a.x+a.w+40,y:ay},{x:a.x+a.w+40,y:a.y-30},{x:ax,y:a.y-30},{x:ax,y:a.y}];
  if(Math.abs(bx-ax)>Math.abs(by-ay)){
    const start={x:bx>=ax?a.x+a.w:a.x,y:ay},end={x:bx>=ax?b.x:b.x+b.w,y:by};
    return [start,{x:(start.x+end.x)/2,y:ay},{x:(start.x+end.x)/2,y:by},end];
  }
  const start={x:ax,y:by>=ay?a.y+a.h:a.y},end={x:bx,y:by>=ay?b.y:b.y+b.h};
  return [start,{x:ax,y:(start.y+end.y)/2},{x:bx,y:(start.y+end.y)/2},end];
}
/** @brief Locate the midpoint along a connector.
 * @param [in] points Polyline.
 * @return Midpoint.
 */
export function midpoint(points){
  const lengths=points.slice(1).map((p,i)=>Math.hypot(p.x-points[i].x,p.y-points[i].y));
  let d=lengths.reduce((sum,n)=>sum+n,0)/2;
  for(let i=0;i<lengths.length;i++){
    if(lengths[i]&&d<=lengths[i]){const a=points[i],b=points[i+1],t=d/lengths[i];return {x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t};}
    d-=lengths[i];
  }
  return points[0];
}
