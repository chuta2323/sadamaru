/** @file @brief Cached bounds and connector paths for a diagram. */
import {autoLayout, size, route, recordSegments, shareRoute, type Point, type Rectangle, type RouteGeometry, type Segment} from '../domain/layout.ts';
import type {Graph, DiagramNode} from '../domain/model.ts';
import type {Project} from '../domain/project.ts';

/** @brief Placed node and its source model. */
export interface PlacedNode extends Rectangle {node: DiagramNode}

/** @brief Allocate sequence message rows with room for explicit line breaks.
 * @param [in] map Node rectangles.
 * @return Message baselines, including the next draft row.
 */
export function sequenceRows(graph: Graph, map: ReadonlyMap<string, Rectangle>){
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
/** @brief Keep derived geometry local to one editor session.
 * @return Bounds and path computations accepting the current project.
 */
export function createDiagramGeometry() {
  let rectangleCache: {graph: Graph; key: string; layout?: Map<string, Point>; dimensions: Map<string, {w: number; h: number}>; map: Map<string, PlacedNode>} | undefined;
  let pathCache: {map: Map<string, PlacedNode>; key: string; paths: Map<string, Point[]>} | undefined;

  /** @brief Build diagram rectangles from persisted or generated positions.
   * @return Map of node geometry.
   */
  function rectangles(graph: Graph, positions: Project["positions"]){
    const key=JSON.stringify(positions);
    if(rectangleCache && rectangleCache.graph===graph&&rectangleCache.key===key)return rectangleCache.map;
    // The automatic layout depends only on the immutable parsed graph.
    const cached=rectangleCache?.graph===graph?rectangleCache:null;
    let layout=cached?.layout;
    const dimensions=cached?.dimensions??new Map(graph.nodes.map(n=>[n.id,size(n,graph.type)])),map=new Map<string, PlacedNode>();
    for(const n of graph.nodes){
      const p = Object.hasOwn(positions,n.id) ? positions[n.id] : {...(layout ??= autoLayout(graph)).get(n.id)!, w: 0, h: 0};
      const natural=dimensions.get(n.id)!,fixed=["start","end"].includes(n.kind);
      map.set(n.id,{...p,w:fixed?natural.w:Math.max(natural.w,p.w??0),h:fixed||graph.type==="sequence"?natural.h:Math.max(natural.h,p.h??0),node:n,y:graph.type==="sequence"?40:p.y});
    }
    rectangleCache={graph,key,layout,dimensions,map};
    return map;
  }
  /** @brief Compute shared connector geometry in stable model order.
   * @param [in] map Node rectangle map.
   * @return Map of edge IDs to polylines.
   */
  function diagramPaths(graph: Graph, map: Map<string, PlacedNode>, routes: Project["routes"]){
    const key=JSON.stringify(routes);
    if(pathCache?.map===map&&pathCache.key===key)return pathCache.paths;
    const paths=new Map<string, Point[]>(),previousSegments: Segment[]=[],obstacles=[...map.values()],sequence=graph.type==="sequence";
    const counts=new Map<string, number>(),incoming=new Map<string, number[]>(),outgoing=new Map<string, number[]>();
    const rows=sequence ? sequenceRows(graph, map) : [];
    if(graph.type==="flow"){
      for(const e of graph.edges){
        counts.set(e.from,(counts.get(e.from)??0)+1);
      }
    }
    for(const [i,e] of graph.edges.entries()){
      const a=map.get(e.from),b=map.get(e.to);
      if(!a||!b)continue;
      const geometry: RouteGeometry=routes[e.id]??{};
      let points=route(a,b,sequence,i,sequence?{...geometry,sequenceY:rows[i]}:geometry,obstacles,undefined,previousSegments);
      if(graph.type==="flow"&&points.length>2&&!e.label&&a!==b&&geometry.mode!=="straight"&&!geometry.points?.length){
        const split=(counts.get(e.from)??0)>=3;
        const candidates=[...new Set([...(incoming.get(e.to)??[]),...(split?outgoing.get(e.from)??[]:[])])].sort((a,b)=>a-b);
        for(const index of candidates){
          const previous=graph.edges[index];
          const trunk=paths.get(previous.id),saved=routes[previous.id]??{};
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
      if(!sequence){
        recordSegments(previousSegments,points);
      }
      if(graph.type==="flow"&&!e.label&&e.from!==e.to&&geometry.mode!=="straight"&&!geometry.points?.length){
        if(!incoming.has(e.to)){incoming.set(e.to,[]);}
        if(!outgoing.has(e.from)){outgoing.set(e.from,[]);}
        incoming.get(e.to)!.push(i);outgoing.get(e.from)!.push(i);
      }
    }
    pathCache={map,key,paths};
    return paths;
  }
  return {rectangles, diagramPaths};
}
