/** @file @brief Diagram-specific automatic layout and connector geometry. */
import type {DiagramNode, DiagramType, Graph} from './model.ts';

/** @brief Position in diagram coordinates. */
export interface Point {x: number; y: number}
/** @brief Drawing dimensions. */
interface Dimensions {w: number; h: number}
/** @brief Bounds with the optional shape used to calculate ports. */
export interface Rectangle extends Point, Dimensions {node?: Pick<DiagramNode, 'kind'>}
/** @brief Explicit connector geometry and optional message position. */
export interface RouteGeometry {
  fromPort?: string;
  toPort?: string;
  points?: Point[];
  mode?: 'straight' | 'orthogonal';
  sequenceY?: number;
}
/** @brief Bounded segment and its orientation, used to score crossings. */
export interface Segment {left: number; right: number; top: number; bottom: number; vertical: boolean; horizontal: boolean}
/** @brief Endpoint and escape-point pair for a route candidate. */
interface EndpointPair {start: Point; end: Point; first: Point; last: Point}
/** @brief Cached obstacle and previous-edge costs for a candidate segment. */
interface SegmentCost {hits: number; conflict: {parallel: number; crossings: number} | null}
const GRID_SIZE=20;
const NODE_GAP=40,PORT_CLEARANCE=12,EDGE_SPACING=10;
const MAX_LANES=6;
/** @brief Estimate the width of a single-line label at the canvas font size.
 * @param [in] value Label text.
 * @return Conservative width in drawing units.
 */
function labelWidth(value: string){
  return Math.max(...value.split("\n").map(line=>Array.from(line).reduce((width,c)=>width+characterWidth(c),0)));
}
/** @brief Estimate the width of one Unicode code point.
 * @param [in] c Character.
 * @return Width in drawing units.
 */
function characterWidth(c: string){return (c.codePointAt(0) ?? 0)<128?("MW@%".includes(c)?13:9):14;}
/** @brief Wrap a flow label to fit the actual shape width without changing its text.
 * @param [in] label Source label, including explicit line breaks.
 * @param [in] kind Flow shape.
 * @param [in] width Drawing width.
 * @return Visual lines.
 */
export function flowLines(label: string, kind: string, width=160){
  const available=Math.max(14,kind==="decision"?width*.60:width-(kind==="io"?48:24));
  const lines=[];
  let line="",widthUsed=0;
  for(const character of label){
    if(character==="\n"){lines.push(line);line="";widthUsed=0;continue;}
    const next=characterWidth(character);
    if(line&&widthUsed+next>available){
      lines.push(line);line="";widthUsed=0;
    }
    line+=character;widthUsed+=next;
  }
  lines.push(line);
  return lines;
}
/** @brief Quantize a natural dimension so default node centers align on the grid.
 * @param [in] value Required size.
 * @return Size in double-grid units, within the supported size limit.
 */
function compactSize(value: number){return Math.min(4000,Math.ceil(value/(2*GRID_SIZE))*2*GRID_SIZE);}
/** @brief Snap a coordinate to the drawing grid.
 * @param [in] value Coordinate.
 * @return Snapped coordinate.
 */
export function snap(value: number){return Math.round(value/GRID_SIZE)*GRID_SIZE;}
/** @brief Calculate a node's drawing dimensions.
 * @param [in] node Node.
 * @param [in] type Diagram family.
 * @return Dimensions.
 */
export function size(node: DiagramNode, type: DiagramType){
  if(node.kind==="start"||node.kind==="end")return {w:40,h:40};
  const extraLines=node.label.split("\n").length-1;
  if(type==="class")return {w:compactSize(Math.max(160,labelWidth(node.label)+24,...node.members.map(m=>labelWidth(m)+24))),h:compactSize(Math.max(80,42+extraLines*16+node.members.length*18))};
  if(type==="flow"){
    const count=flowLines(node.label,node.kind).length;
    return {w:160,h:node.kind==="decision"?compactSize(Math.max(80,count*48)):compactSize(Math.max(40,count*16+16))};
  }
  return {w:compactSize(Math.max(120,labelWidth(node.label)+24)),h:(type==="sequence"?60:40)+extraLines*16};
}
/** @brief Compute deterministic initial positions, respecting direction and sequence order.
 * @param [in] graph Graph model.
 * @return Map from node ID to coordinates.
 */
export function autoLayout(graph: Graph){
  const result=new Map<string, Point>();
  if(graph.type==="sequence"){
    let x=60;
    for(const n of graph.nodes){result.set(n.id,{x,y:40});x+=size(n,graph.type).w+60;}
    return result;
  }
  const indegree=new Map(graph.nodes.map(n=>[n.id,0])),out=new Map<string, string[]>(graph.nodes.map(n=>[n.id,[]]));
  for(const e of graph.edges){
    if(e.from===e.to||!out.has(e.from)||!indegree.has(e.to))continue;
    out.get(e.from)!.push(e.to);indegree.set(e.to,(indegree.get(e.to) ?? 0)+1);
  }
  const levels=new Map<string, number>(),queue=graph.nodes.filter(n=>indegree.get(n.id)===0).map(n=>n.id);
  for(const id of queue){levels.set(id,0);}
  for(let i=0;i<queue.length;i++){
    const id=queue[i];
    for(const to of out.get(id) ?? []){
      levels.set(to,Math.max(levels.get(to)??0,(levels.get(id)??0)+1));
      indegree.set(to,(indegree.get(to) ?? 0)-1);
      if(indegree.get(to)===0){queue.push(to);}
    }
  }
  // Cycles are assigned stable levels without repeated graph traversal.
  for(const n of graph.nodes){if(!levels.has(n.id)){levels.set(n.id,0);}}
  const rows=new Map<number, DiagramNode[]>();
  for(const n of graph.nodes){const level=levels.get(n.id) ?? 0;if(!rows.has(level)){rows.set(level,[]);}rows.get(level)!.push(n);}
  const horizontal=["LR","RL"].includes(graph.direction),reverse=["BT","RL"].includes(graph.direction);
  const ordered=[...rows.entries()].sort((a,b)=>reverse?b[0]-a[0]:a[0]-b[0]);
  const layers=ordered.map(([,nodes])=>{
    const items=nodes.map(n=>({n,...size(n,graph.type)}));
    return {items,span:items.reduce((sum,r)=>sum+(horizontal?r.h:r.w),0)+NODE_GAP*Math.max(0,items.length-1),extent:Math.max(...items.map(r=>horizontal?r.w:r.h))};
  });
  const maxSpan=Math.max(0,...layers.map(layer=>layer.span));
  let major=60;
  for(const {items,span,extent} of layers){
    let minor=60+snap((maxSpan-span)/2);
    for(const {n,w,h} of items){
      const aligned=major+snap((extent-(horizontal?w:h))/2);
      result.set(n.id,horizontal?{x:aligned,y:minor}:{x:minor,y:aligned});
      minor+=(horizontal?h:w)+NODE_GAP;
    }
    major+=extent+NODE_GAP;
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
export function nextNodePosition(dims: Dimensions, obstacles: Rectangle[], origin: Rectangle | null, center: Point, direction: string, limit: number){
  const GAP=NODE_GAP,CLEARANCE=20;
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
  const free=(px: number,py: number)=>Math.abs(px)<=limit&&Math.abs(py)<=limit&&!obstacles.some(r=>px<r.x+r.w+CLEARANCE&&px+dims.w+CLEARANCE>r.x&&py<r.y+r.h+CLEARANCE&&py+dims.h+CLEARANCE>r.y);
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
export function ports(r: Rectangle){
  const {x,y,w,h}=r,cx=x+w/2,cy=y+h/2,k=r.node?.kind;
  const polygon=k==="decision"?[[cx,y],[x+w,cy],[cx,y+h],[x,cy]]:k==="io"?[[x+20,y],[x+w,y],[x+w-20,y+h],[x,y+h]]:null;
  const p: Record<string, Point> = {};
  if(polygon){
    for(let i=0;i<4;i++){
      const a=polygon[i],b=polygon[(i+1)%4];
      p["v"+i]={x:a[0],y:a[1]};
      p["m"+i]={x:(a[0]+b[0])/2,y:(a[1]+b[1])/2};
    }
    return p;
  }
  for(const [id,dx,dy] of ([["nw",-1,-1],["n",0,-1],["ne",1,-1],["e",1,0],["se",1,1],["s",0,1],["sw",-1,1],["w",-1,0]] as const)){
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
export function nearestPort(r: Rectangle, target: Point){
  return Object.entries(ports(r)).reduce((best,[id,p])=>Math.hypot(p.x-target.x,p.y-target.y)<best.d?{id,d:Math.hypot(p.x-target.x,p.y-target.y)}:best,{id:"",d:Infinity}).id;
}
/** @brief Extend a fixed endpoint outside its outline along the dominant outward axis.
 * @param [in] r Node rectangle.
 * @param [in] p Port location.
 * @return Escape point.
 */
function escapePort(r: Rectangle,p: Point){
  const dx=(p.x-r.x-r.w/2)/r.w,dy=(p.y-r.y-r.h/2)/r.h;
  return Math.abs(dx)>=Math.abs(dy)?{x:dx>=0?r.x+r.w+PORT_CLEARANCE:r.x-PORT_CLEARANCE,y:p.y}:{x:p.x,y:dy>=0?r.y+r.h+PORT_CLEARANCE:r.y-PORT_CLEARANCE};
}

/** @brief Return the four side ports, on the real outline of every supported shape.
 * @param [in] r Node rectangle.
 * @return Port positions in north, east, south, west order.
 */
function sidePorts(r: Rectangle){
  const p=ports(r);
  const ids=r.node?.kind==="decision"?["v0","v1","v2","v3"]:r.node?.kind==="io"?["m0","m1","m2","m3"]:["n","e","s","w"];
  return ids.map(id=>p[id]);
}
/** @brief Remove redundant points without collapsing a reversal.
 * @param [in] points Polyline.
 * @return Simplified polyline.
 */
function simplify(points: Point[]){
  const result: Point[]=[];
  for(const p of points){
    const b=result.at(-1),a=result.at(-2);
    if(b&&b.x===p.x&&b.y===p.y)continue;
    if(a&&b&&((a.x===b.x&&b.x===p.x&&(b.y-a.y)*(p.y-b.y)>=0)||(a.y===b.y&&b.y===p.y&&(b.x-a.x)*(p.x-b.x)>=0))){
      result.pop();
    }
    result.push(p);
  }
  return result;
}
/** @brief Move a rendered segment or corner without changing unrelated segments or endpoints.
 * @param [in] path Original rendered polyline.
 * @param [in] index Segment start index or corner index.
 * @param [in] segment True for a segment handle, false for a corner handle.
 * @param [in] dx Horizontal displacement in diagram units.
 * @param [in] dy Vertical displacement in diagram units.
 * @param [in] orthogonal Whether to maintain horizontal and vertical legs.
 * @return Updated complete polyline.
 */
export function moveRouteHandle(path: Point[], index: number, segment: boolean, dx: number, dy: number, orthogonal=true){
  dx=snap(dx);dy=snap(dy);
  if(!dx&&!dy)return path;
  const last=path.length-1;
  if(segment?index<0||index>=last:index<=0||index>=last)return path;
  if(!orthogonal){
    const p=path[index],q=path[index+1],origin=segment?{x:(p.x+q.x)/2,y:(p.y+q.y)/2}:p;
    const moved={x:origin.x+dx,y:origin.y+dy};
    const result=path.slice();
    result.splice(segment?index+1:index,segment?0:1,moved);
    return result;
  }
  const same=(a: Point,b: Point)=>a.x===b.x&&a.y===b.y;
  const axis=(a: Point,b: Point)=>a.x===b.x?"x":"y";
  const shift=(p: Point,key: keyof Point,value: number)=>({...p,[key]:p[key]+value});
  const lo=segment?index:index-1,hi=index+1;
  const a=path[lo],b=path[hi];
  let moved;
  if(segment){
    const key=axis(a,b),delta=key==="x"?dx:dy;
    if(!delta)return path;
    moved=[shift(a,key,delta),shift(b,key,delta)];
  }else{
    const p=path[index],incoming=axis(a,p),outgoing=axis(p,b);
    if(incoming===outgoing)return path;
    moved=[shift(a,incoming,incoming==="x"?dx:dy),{x:p.x+dx,y:p.y+dy},shift(b,outgoing,outgoing==="x"?dx:dy)];
  }
  const prefix=path.slice(0,lo),suffix=path.slice(hi+1);
  // Keep a short original-direction leg at a fixed endpoint before the shifted leg.
  if(lo===0&&!same(a,moved[0])){
    const neighbor=path[1],key=axis(a,neighbor)==="x"?"y":"x";
    const step=Math.sign(neighbor[key]-a[key])*Math.min(20,Math.abs(neighbor[key]-a[key])/3);
    const stub=shift(a,key,step);
    prefix.push(a,stub);
    moved[0]={...moved[0],[key]:stub[key]};
  }else if(prefix.length&&prefix.at(-1)!.x!==moved[0].x&&prefix.at(-1)!.y!==moved[0].y){
    prefix.push(a);
  }
  if(hi===last&&!same(b,moved.at(-1)!)){
    const neighbor=path[last-1],key=axis(b,neighbor)==="x"?"y":"x";
    const step=Math.sign(neighbor[key]-b[key])*Math.min(20,Math.abs(neighbor[key]-b[key])/3);
    const stub=shift(b,key,step);
    suffix.unshift(stub,b);
    moved[moved.length-1]={...moved.at(-1)!,[key]:stub[key]};
  }else if(suffix.length&&suffix[0].x!==moved.at(-1)!.x&&suffix[0].y!==moved.at(-1)!.y){
    suffix.unshift(b);
  }
  return simplify([...prefix,...moved,...suffix]);
}
/** @brief Convert a polyline into axis-aligned segment bounds.
 * @param [in] points Polyline.
 * @return Segment bounds with orientation.
 */
function segments(points: Point[]): Segment[]{
  return points.slice(1).map((b,i)=>{
    const a=points[i];
    return {left:Math.min(a.x,b.x),right:Math.max(a.x,b.x),top:Math.min(a.y,b.y),bottom:Math.max(a.y,b.y),vertical:a.x===b.x,horizontal:a.y===b.y};
  }).filter(s=>s.left!==s.right||s.top!==s.bottom);
}
/** @brief Test whether a segment penetrates the interior of a padded rectangle.
 * @param [in] s Segment bounds.
 * @param [in] r Rectangle.
 * @param [in] pad Extra clearance.
 * @retval true Segment penetrates the rectangle.
 * @retval false No penetration.
 */
function penetrates(s: Segment,r: Rectangle,pad=0){
  return s.right>r.x-pad&&s.left<r.x+r.w+pad&&s.bottom>r.y-pad&&s.top<r.y+r.h+pad;
}
/** @brief Score crossings and close parallel runs against earlier connectors.
 * @param [in] s Candidate segment.
 * @param [in] previous Earlier orthogonal segments.
 * @return Counts of parallel conflicts and crossings.
 */
function conflicts(s: Segment, previous: Segment[]){
  let parallel=0,crossings=0;
  for(const p of previous){
    if(s.vertical&&p.vertical){
      if(Math.abs(s.left-p.left)<EDGE_SPACING&&Math.min(s.bottom,p.bottom)-Math.max(s.top,p.top)>EDGE_SPACING){
        parallel++;
      }
    }else if(s.horizontal&&p.horizontal){
      if(Math.abs(s.top-p.top)<EDGE_SPACING&&Math.min(s.right,p.right)-Math.max(s.left,p.left)>EDGE_SPACING){
        parallel++;
      }
    }else if(s.vertical&&p.horizontal){
      if(s.left>p.left&&s.left<p.right&&p.top>s.top&&p.top<s.bottom){
        crossings++;
      }
    }else if(s.horizontal&&p.vertical){
      if(p.left>s.left&&p.left<s.right&&s.top>p.top&&s.top<p.bottom){
        crossings++;
      }
    }
  }
  return {parallel,crossings};
}
/** @brief Compare route costs lexicographically.
 * @param [in] a Candidate costs.
 * @param [in] b Current best costs.
 * @retval true Candidate is preferred.
 * @retval false Candidate is not preferred.
 */
function cheaper(a: number[], b: number[] | null | undefined){
  if(!b)return true;
  for(let i=0;i<a.length;i++){
    if(a[i]!==b[i])return a[i]<b[i];
  }
  return false;
}
/** @brief Find nearby detour lanes; always keep both outer boundary lanes.
 * @param [in] rects Obstacles and endpoints.
 * @param [in] axis Coordinate axis.
 * @param [in] a First escape point.
 * @param [in] b Last escape point.
 * @return Bounded, deterministic candidate coordinates.
 */
function lanes(rects: Rectangle[],axis: keyof Point,a: Point,b: Point){
  const dim=axis==="x"?"w":"h",center=(a[axis]+b[axis])/2;
  const values=rects.flatMap(r=>[r[axis]-PORT_CLEARANCE,r[axis]+r[dim]+PORT_CLEARANCE]);
  const outer=[Math.min(...values),Math.max(...values)];
  const nearby=[...new Set(values)].sort((x,y)=>Math.abs(x-center)-Math.abs(y-center)||x-y).slice(0,MAX_LANES);
  return [...new Set([...nearby,...outer])];
}
/** @brief Record only segments that affect later automatic routes.
 * @param [in,out] previous Orthogonal segments in drawing order.
 * @param [in] points Final path after any shared trunk adjustment.
 */
export function recordSegments(previous: Segment[], points: Point[]){
  for(const line of segments(points)){
    if(line.vertical||line.horizontal){
      previous.push(line);
    }
  }
}
/** @brief Generate a polyline between two node rectangles or lifelines.
 * @param [in] a Source rectangle.
 * @param [in] b Target rectangle.
 * @param [in] sequence Whether this is a sequence diagram.
 * @param [in] index Message order.
 * @param [in] geometry Optional fixed endpoints, route and bends.
 * @param [in] obstacles Other node rectangles.
 * @param [in] priorPaths Previously routed connectors in model order.
 * @param [in] previous Precomputed segments when drawing a whole diagram.
 * @return Array of points.
 * @note Automatic routing is a bounded heuristic. Explicit bends and straight lines take precedence.
 */
export function route(a: Rectangle, b: Rectangle, sequence: boolean, index: number, geometry: RouteGeometry = {}, obstacles: Rectangle[] = [], priorPaths: Iterable<Point[]> = [], previous?: Segment[] | null): Point[]{
  const ax=a.x+a.w/2,ay=a.y+a.h/2,bx=b.x+b.w/2,by=b.y+b.h/2;
  if(sequence){
    const y=geometry.sequenceY??150+index*60;
    return ax===bx?[{x:ax,y},{x:ax+48,y},{x:ax+48,y:y+24},{x:ax,y:y+24}]:[{x:ax,y},{x:bx,y}];
  }
  const ap=ports(a),bp=ports(b);
  const fixedStart=ap[geometry.fromPort ?? ""],fixedEnd=bp[geometry.toPort ?? ""];
  if(geometry.points?.length||(geometry.mode==="straight"&&a!==b)){
    const start=fixedStart??ap[nearestPort(a,{x:bx,y:by})],end=fixedEnd??bp[nearestPort(b,{x:ax,y:ay})];
    if(!geometry.points?.length)return [start,end];
    const anchors=[start,...geometry.points,end];
    if(geometry.mode==="straight")return anchors;
    const result=[start];
    for(let i=1;i<anchors.length;i++){
      const a=anchors[i-1],b=anchors[i];
      if(a.x!==b.x&&a.y!==b.y){
        result.push({x:b.x,y:a.y});
      }
      result.push(b);
    }
    return simplify(result);
  }
  const all=Array.from(new Set([a,b,...obstacles])),others=all.filter(r=>r!==a&&r!==b);
  if(!previous){
    previous=[];
    for(const path of priorPaths){
      recordSegments(previous,path);
    }
  }
  const starts=fixedStart?[fixedStart]:sidePorts(a),ends=fixedEnd?[fixedEnd]:sidePorts(b);
  const pairs=starts.flatMap(start=>ends.map(end=>({start,end,first:escapePort(a,start),last:escapePort(b,end)})));
  pairs.sort((p,q)=>Math.abs(p.start.x-p.end.x)+Math.abs(p.start.y-p.end.y)-Math.abs(q.start.x-q.end.x)-Math.abs(q.start.y-q.end.y));
  const best: {points?: Point[]; cost?: number[]} = {};
  for(const {start,end,first,last} of pairs){
    if(a===b||(start.x!==end.x&&start.y!==end.y))continue;
    const dx=end.x-start.x,dy=end.y-start.y;
    if(!(dx||dy)||(first.x-start.x)*dx+(first.y-start.y)*dy<=0||(last.x-end.x)*dx+(last.y-end.y)*dy>=0)continue;
    const lines=segments([start,end]),s=lines[0];
    if(others.some(r=>penetrates(s,r,EDGE_SPACING)))continue;
    const c=conflicts(s,previous);
    if(c.parallel||c.crossings)continue;
    return [start,end];
  }
  const seen = new Map<EndpointPair, Set<string>>(), segmentCosts = new Map<string, SegmentCost>();
  /**
   * @brief Reuse obstacle and connector scores for repeated candidate segments.
   * @param [in] s Segment bounds.
   * @return Segment cost (node hits, lazily computed line conflicts).
   */
  function segmentCost(s: Segment){
    const key=s.left+","+s.top+","+s.right+","+s.bottom;
    let cost=segmentCosts.get(key);
    if(!cost){
      let hits=0;
      for(const r of others){
        if(penetrates(s,r,EDGE_SPACING)){hits++;}
      }
      cost={hits,conflict:null};segmentCosts.set(key,cost);
    }
    return cost;
  }
  /**
   * @brief Evaluate one orthogonal candidate using node conflicts, line conflicts, bends and distance.
   * @param [in] pair Endpoint and escape-point pair.
   * @param [in] middle Intermediate points between escape points.
   */
  function consider(pair: EndpointPair,middle: Point[]){
    const {start,end,first,last}=pair,inner=simplify([first,...middle,last]);
    const key=inner.map(p=>p.x+","+p.y).join(";");
    let keys=seen.get(pair);
    if(!keys){keys=new Set();seen.set(pair,keys);}
    if(keys.has(key))return;
    keys.add(key);
    // All middle segments must remain outside both endpoint rectangles.
    let hits=segments(inner).reduce((sum,s)=>sum+Number(penetrates(s,a))+Number(b!==a&&penetrates(s,b)),0);
    const points=simplify([start,...inner,end]);
    const lines=segments(points);
    if(!lines.length||lines.some(s=>!s.vertical&&!s.horizontal))return;
    if(a===b&&lines.length<4)return;
    // Avoid immediate reversals at the endpoint and within the route.
    for(let i=1;i<points.length-1;i++){
      const p=points[i-1],q=points[i],r=points[i+1];
      if((p.x===q.x&&q.x===r.x&&(q.y-p.y)*(r.y-q.y)<0)||(p.y===q.y&&q.y===r.y&&(q.x-p.x)*(r.x-q.x)<0)){
        hits++;
      }
    }
    if(best.cost&&hits>best.cost[0])return;
    const costs=[];
    for(const s of lines){
      const cost=segmentCost(s);costs.push(cost);hits+=cost.hits;
      if(best.cost&&hits>best.cost[0])return;
    }
    let parallel=0,crossings=0,length=0;
    for(const [i,s] of lines.entries()){
      const c=costs[i].conflict??(costs[i].conflict=conflicts(s,previous!));parallel+=c.parallel;crossings+=c.crossings;
      if(best.cost&&hits===best.cost[0]&&parallel+crossings>best.cost[1])return;
      length+=s.right-s.left+s.bottom-s.top;
    }
    const cost=[hits,parallel+crossings,parallel,lines.length-1,length];
    if(cheaper(cost,best.cost)){
      best.points=points;best.cost=cost;
    }
  }
  if(a===b&&fixedStart&&fixedEnd&&fixedStart.x===fixedEnd.x&&fixedStart.y===fixedEnd.y){
    const pair=pairs[0],f=pair.first,vertical=f.x===pair.start.x;
    const outward=vertical?Math.sign(f.y-pair.start.y):Math.sign(f.x-pair.start.x);
    const p=vertical?{x:f.x,y:f.y+outward*24}:{x:f.x+outward*24,y:f.y};
    const q=vertical?{x:p.x+32,y:p.y}:{x:p.x,y:p.y+32};
    const r=vertical?{x:q.x,y:f.y}:{x:f.x,y:q.y};
    return simplify([pair.start,f,p,q,r,f,pair.end]);
  }
  for(const pair of pairs){
    const {first:f,last:l}=pair;
    if(f.x===l.x||f.y===l.y){
      consider(pair,[]);
    }
    // Midpoint elbows are symmetric when no obstacle demands a detour.
    const mx=(f.x+l.x)/2,my=(f.y+l.y)/2;
    consider(pair,[{x:mx,y:f.y},{x:mx,y:l.y}]);
    consider(pair,[{x:f.x,y:my},{x:l.x,y:my}]);
    consider(pair,[{x:f.x,y:l.y}]);
    consider(pair,[{x:l.x,y:f.y}]);
    if(best.cost?.slice(0,4).every(n=>n===0))return best.points!;
  }
  // Search a bounded set of lanes only when basic orthogonal candidates conflict.
  if(!best.cost||best.cost[0]||best.cost[1]){
    for(const pair of pairs){
      const {first:f,last:l}=pair;
      const xs=lanes(all,"x",f,l),ys=lanes(all,"y",f,l);
      for(const x of xs){
        consider(pair,[{x,y:f.y},{x,y:l.y}]);
      }
      for(const y of ys){
        consider(pair,[{x:f.x,y},{x:l.x,y}]);
      }
      if(!best.cost||best.cost[0]||best.cost[1]){
        for(const x of xs){
          for(const y of ys){
            consider(pair,[{x,y:f.y},{x,y},{x:l.x,y}]);
            consider(pair,[{x:f.x,y},{x,y},{x,y:l.y}]);
          }
        }
      }
    }
  }
  // A fixed self-loop with identical ports needs an out-and-back rectangular loop.
  if(!best.points&&a===b){
    const pair=pairs[0],f=pair.first,vertical=f.x===pair.start.x;
    const outward=vertical?Math.sign(f.y-pair.start.y):Math.sign(f.x-pair.start.x);
    const p=vertical?{x:f.x,y:f.y+outward*24}:{x:f.x+outward*24,y:f.y};
    const q=vertical?{x:p.x+32,y:p.y}:{x:p.x,y:p.y+32};
    const r=vertical?{x:q.x,y:f.y}:{x:f.x,y:q.y};
    consider(pair,[p,q,r,f]);
  }
  return best.points??[pairs[0].start,pairs[0].first,{x:pairs[0].first.x,y:pairs[0].last.y},pairs[0].last,pairs[0].end];
}
/** @brief Join a compatible incoming route at a right-angle junction.
 * @param [in] a Source rectangle.
 * @param [in] b Destination rectangle.
 * @param [in] geometry Explicit endpoint preferences.
 * @param [in] obstacles Node rectangles.
 * @param [in] trunk Existing path ending at the same node.
 * @param [in] independent Other paths.
 * @param [in] baseline Independent route.
 * @return Joined path or null.
 */
export function shareRoute(a: Rectangle,b: Rectangle,geometry: RouteGeometry,obstacles: Rectangle[],trunk: Point[],independent: Iterable<Point[]>,baseline: Point[]){
  if(a===b||geometry.mode==="straight"||geometry.points?.length||trunk.length<2)return null;
  const end=trunk.at(-1)!,before=trunk.at(-2)!;
  if(Math.abs(end.x-before.x)+Math.abs(end.y-before.y)<32||(end.x!==before.x&&end.y!==before.y))return null;
  const target=geometry.toPort&&ports(b)[geometry.toPort];
  if(target&&(target.x!==end.x||target.y!==end.y))return null;
  const junction={x:(end.x+before.x)/2,y:(end.y+before.y)/2};
  const starts=geometry.fromPort&&ports(a)[geometry.fromPort]?[ports(a)[geometry.fromPort]]:sidePorts(a);
  const others=obstacles.filter(r=>r!==a&&r!==b),existing=Array.from(independent).flatMap(segments),trunkLines=segments(trunk);
  const baseLines=segments(baseline),baseLength=baseLines.reduce((sum,s)=>sum+s.right-s.left+s.bottom-s.top,0);
  let best=null,bestCost=null;
  for(const start of starts){
    const first=escapePort(a,start);
    for(const middle of [[first,{x:first.x,y:junction.y},junction],[first,{x:junction.x,y:first.y},junction]]){
      const prefix=simplify([start,...middle]),lines=segments(prefix);
      if(!lines.length||segments(middle).some(s=>penetrates(s,a)||penetrates(s,b)))continue;
      if(lines.some(s=>others.some(r=>penetrates(s,r,EDGE_SPACING))))continue;
      if(lines.some(s=>conflicts(s,trunkLines).parallel||conflicts(s,trunkLines).crossings))continue;
      if(lines.at(-1)!.vertical===(end.x===before.x))continue;
      if(lines.some(s=>conflicts(s,existing).parallel||conflicts(s,existing).crossings))continue;
      const points=simplify([...prefix,end]),full=segments(points);
      const length=full.reduce((sum,s)=>sum+s.right-s.left+s.bottom-s.top,0);
      if(full.length>baseLines.length+1||length>baseLength+40)continue;
      const cost=[full.length,length];
      if(cheaper(cost,bestCost)){
        best=points;bestCost=cost;
      }
    }
  }
  return best;
}
/** @brief Locate the midpoint along a connector.
 * @param [in] points Polyline.
 * @return Midpoint.
 */
export function midpoint(points: Point[]){
  const lengths=points.slice(1).map((p,i)=>Math.hypot(p.x-points[i].x,p.y-points[i].y));
  let d=lengths.reduce((sum,n)=>sum+n,0)/2;
  for(let i=0;i<lengths.length;i++){
    if(lengths[i]&&d<=lengths[i]){const a=points[i],b=points[i+1],t=d/lengths[i];return {x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t};}
    d-=lengths[i];
  }
  return points[0];
}
