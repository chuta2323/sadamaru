/** @file @brief Preserve geometry through source edits without relying on positional edge IDs. */
import type {DiagramEdge, Graph} from "./model.ts";
import type {Project} from "./project.ts";

/** @brief Transfer geometry to unchanged relations in source order, including duplicates.
 * @param [in] old Previous parsed graph.
 * @param [in] next New parsed graph.
 */
export function remapRelations(old: Graph,next: Graph, geometry: Pick<Project,"labels" | "routes">): Pick<Project,"labels" | "routes"> {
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
  const labels: Project["labels"]=Object.create(null),routes: Project["routes"]=Object.create(null);
  for(const [edge,match] of matches){
    if(Object.hasOwn(geometry.labels,match.id)){labels[edge.id]=geometry.labels[match.id];}
    if(Object.hasOwn(geometry.routes,match.id)){routes[edge.id]=geometry.routes[match.id];}
  }
  return {labels,routes};
}
