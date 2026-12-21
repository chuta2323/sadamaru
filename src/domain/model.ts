/** @file @brief Conservative Mermaid parser and serializer for graphical editing. */
export const TYPES={flow:["フローチャート","flowchart TD"],class:["クラス図","classDiagram"],state:["ステートマシン図","stateDiagram-v2"],sequence:["シーケンス図","sequenceDiagram"]};
export const NODE_TYPES={flow:{terminal:"開始・終了",process:"処理",decision:"分岐",io:"入出力"},class:{class:"クラス"},state:{state:"状態",start:"開始",end:"終了"},sequence:{participant:"参加者",actor:"アクター"}};
export const EDGE_TYPES={flow:{"-->":"矢印","---":"実線","-.->":"点線","==>":"太線"},class:{"-->":"有向関連","--":"関連","<|--":"汎化","..|>":"実現","..>":"依存","o--":"集約","*--":"合成","<|..":"実現（逆）","--|>":"汎化（逆）"},state:{"-->":"遷移"},sequence:{"->>":"同期メッセージ","-->>":"応答","-)":"非同期","--)":"非同期（点線）"}};
/** @brief Supported Mermaid diagram families. */
export type DiagramType = keyof typeof TYPES;
/** @brief A node as read before its implicit attributes are filled in. */
interface NodeDescriptor {id: string; kind?: string; label?: string}
/** @brief Editable shape, including class members when present. */
export interface DiagramNode {id: string; kind: string; label: string; members: string[]}
/** @brief Directed relationship between two nodes. */
export interface DiagramEdge {id: string; from: string; to: string; op: string; label: string}
/** @brief Validated editable Mermaid model. */
export interface Graph {type: DiagramType; direction: string; nodes: DiagramNode[]; edges: DiagramEdge[]; comments: string[]}
/** @brief Sparse matrix derived from a state diagram. */
export interface TransitionTable {
  rows: DiagramNode[];
  events: string[];
  cells: Map<string, {to: string; name: string; label: string}[]>;
  names: Map<string, string>;
}
const ID="[A-Za-z_][A-Za-z0-9_]*";
const VALID_ID=new RegExp("^"+ID+"$");
const HEADERS={flow:/^(?:flowchart|graph)\s+(TD|TB|BT|LR|RL)$/i,class:/^classDiagram$/,state:/^stateDiagram(?:-v2)?$/,sequence:/^sequenceDiagram$/};
const MAX_SOURCE=100000,MAX_NODES=250,MAX_EDGES=600;
const FLOW_NODE_PATTERN=new RegExp("^("+ID+")(.*)$");
const CLASS_PATTERN=new RegExp("^class\\s+("+ID+")(?:\\s*\\[\"([^\"]*)\"\\])?\\s*(\\{)?$");
const FIELD_PATTERN=new RegExp("^("+ID+")\\s*:\\s*(.+)$");
const STATE_PATTERN=new RegExp('^state\\s+"([^"]+)"\\s+as\\s+('+ID+')$');
const SEQUENCE_PATTERN=new RegExp("^(participant|actor)\\s+("+ID+")(?:\\s+as\\s+(.+))?$");
const EDGE_PATTERNS=Object.fromEntries((["class","state","sequence"] as const).map(type=>{
  const ops=Object.keys(EDGE_TYPES[type]).sort((a,b)=>b.length-a.length).map(x=>x.replace(/[.*+?^$\x7b\x7d()|[\]\\]/g,"\\$&")).join("|");
  const token=type==="state"?ID+"|\\[\\*\\]":ID;
  return [type,new RegExp("^("+token+")\\s*("+ops+")\\s*("+token+")(?:\\s*:\\s*(.*))?$")];
}));
/** @brief Identify a supported header, including sources with frontmatter.
 * @param [in] source Mermaid text.
 * @return Diagram type or null.
 */
export function detectType(source: string): DiagramType | null {
  let front=false;
  for(const raw of source.split(/\r?\n/)){
    const line=raw.trim();
    if(line==="---"){front=!front;continue;}
    if(front||!line||line.startsWith("%%"))continue;
    return (Object.keys(HEADERS) as DiagramType[]).find(k=>HEADERS[k].test(line))??null;
  }
  return null;
}
/** @brief Validate editable label text.
 * @param [in] raw Label.
 * @return Safe label.
 */
function text(raw: string){
  const s=String(raw).trim();
  if(/["\r\n;<>|{}\x00-\x1f]/.test(s)||s.includes("%%"))throw Error("GUI未対応の文字です。コードで編集してください。");
  return s;
}
/** @brief Convert only Mermaid line-break tags into editable line breaks.
 * @param [in] raw Source label.
 * @return Validated multiline label.
 */
function decodeLabel(raw: string){
  const s=String(raw).replace(/<br\s*\/?>/gi,"\n").trim();
  if(/["\r;<>|{}\x00-\x09\x0b-\x1f]/.test(s)||s.includes("%%"))throw Error("GUI未対応の文字です。コードで編集してください。");
  return s;
}
/** @brief Encode an editable label without admitting arbitrary HTML.
 * @param [in] raw Editable label.
 * @return Mermaid-compatible label.
 */
function encodeLabel(raw: string){
  const s=String(raw).replace(/\r\n?/g,"\n").trim();
  if(/["\r;<>|{}\x00-\x09\x0b-\x1f]/.test(s)||s.includes("%%"))throw Error("GUI未対応の文字です。コードで編集してください。");
  return s.replace(/\n/g,"<br/>");
}
/** @brief Read a quoted or bare label.
 * @param [in] raw Source label.
 * @return Label.
 */
function label(raw: string){
  const s=raw.trim();
  return decodeLabel(s.startsWith('"')&&s.endsWith('"')?s.slice(1,-1):s);
}
/** @brief Parse a basic flowchart node.
 * @param [in] raw Node expression.
 * @return Node descriptor.
 */
function flowNode(raw: string): NodeDescriptor{
  const m=raw.trim().match(FLOW_NODE_PATTERN);
  if(!m)throw Error("未対応の図形ID");
  if(!m[2])return {id:m[1]};
  for(const [kind,re] of ([["terminal",/^\(\[(.+)\]\)$/],["decision",/^\{(.+)\}$/],["io",/^\[\/(.+)\/\]$/],["process",/^\[(.+)\]$/]] as const)){
    const x=m[2].match(re);
    if(x){
      const value=label(x[1]);
      if(/[\[\]]/.test(value)||/-->|---|==>|-\.->/.test(value))throw Error("GUI未対応の図形構文");
      return {id:m[1],kind,label:value};
    }
  }
  throw Error("GUI未対応の図形構文");
}
/** @brief Recognize simple edge syntax for each diagram family.
 * @param [in] type Diagram type.
 * @param [in] line Statement.
 * @return Edge descriptor or null.
 */
function edgeParts(type: DiagramType, line: string){
  if(type==="flow"){
    const m=line.match(/^(.*?)\s*(-->|---|-.->|==>)\s*(?:\|([^|]*)\|\s*)?(.+)$/);
    return m?{a:flowNode(m[1]),b:flowNode(m[4]),op:m[2],label:label(m[3]??"")}:null;
  }
  const m=line.match(EDGE_PATTERNS[type]);
  if(!m)return null;
  if(type==="sequence"&&(m[4]===undefined||!m[4].trim()))throw Error("空メッセージはコード専用です。");
  return {a:{id:m[1]==="[*]"?"__start":m[1]},b:{id:m[3]==="[*]"?"__end":m[3]},op:m[2],label:decodeLabel(m[4]??"")};
}
/** @brief Parse only the lossless editable subset. Reject every unknown statement.
 * @param [in] source Mermaid text.
 * @return Graph.
 */
export function parse(source: string): Graph{
  if(typeof source!=="string"||source.length>MAX_SOURCE)throw Error("コードが長すぎます。");
  const type=detectType(source);
  if(!type)throw Error("未対応の図種です。");
  const graph: Graph = {type,direction:"TD",nodes:[],edges:[],comments:[]};
  const nodes = new Map<string, DiagramNode>();
  const lines = source.split(/\r?\n/);
  let header = false;
  let member: DiagramNode | null = null;
  const ensure = (n: NodeDescriptor): DiagramNode => {
    if(!VALID_ID.test(n.id)||["__proto__","constructor","prototype"].includes(n.id))throw Error("不正なID");
    if(type==="state"&&["__start","__end"].includes(n.id)){
      if(n.kind)throw Error("開始・終了用の予約IDです。");
      n={id:n.id,kind:n.id==="__start"?"start":"end",label:n.id==="__start"?"開始":"終了"};
    }
    const old=nodes.get(n.id);
    if(!old){
      nodes.set(n.id,{id:n.id,kind:n.kind??(type==="flow"?"process":Object.keys(NODE_TYPES[type])[0]),label:n.label??n.id,members:[]});
    }else if(n.kind){
      old.kind=n.kind;old.label=n.label??n.id;
    }
    return nodes.get(n.id)!;
  };
  for(let i=0;i<lines.length;i++){
    const line=lines[i].trim();
    if(!line)continue;
    try{
      if(line.startsWith("%%")&&!line.startsWith("%%{")){
        if(type==="state"&&/^%% sadamaru: (start|end)$/.test(line)){
          ensure({id:"__"+line.split(" ").at(-1)});
        }else{
          graph.comments.push(line);
        }
        continue;
      }
      if(!header){
        if(!HEADERS[type].test(line))throw Error("拡張設定はコード専用です。");
        header=true;
        if(type==="flow"){graph.direction=line.split(/\s+/)[1].toUpperCase();}
        continue;
      }
      if(member){
        if(line==="}"){member=null;continue;}
        member.members.push(text(line));continue;
      }
      if(/^direction (TD|TB|BT|LR|RL)$/.test(line)&&["class","state"].includes(type)){
        graph.direction=line.split(" ")[1];continue;
      }
      if(type==="class"){
        const m=line.match(CLASS_PATTERN);
        if(m){const n=ensure({id:m[1],kind:"class",label:label(m[2]??m[1])});if(m[3]){member=n;}continue;}
        const field=line.match(FIELD_PATTERN);
        if(field){ensure({id:field[1]}).members.push(text(field[2]));continue;}
      }
      if(type==="state"){
        const m=line.match(STATE_PATTERN);
        if(m){ensure({id:m[2],kind:"state",label:label(m[1])});continue;}
      }
      if(type==="sequence"){
        const m=line.match(SEQUENCE_PATTERN);
        if(m){ensure({id:m[2],kind:m[1],label:decodeLabel(m[3]??m[2])});continue;}
      }
      const edge=edgeParts(type,line);
      if(edge){
        const a=ensure(edge.a),b=ensure(edge.b);
        graph.edges.push({id:"e"+graph.edges.length,from:a.id,to:b.id,op:edge.op,label:edge.label});continue;
      }
      if(type==="flow"){ensure(flowNode(line));continue;}
      if(type==="state"&&VALID_ID.test(line)&&!["__start","__end"].includes(line)){ensure({id:line});continue;}
      throw Error("GUI未対応の構文です。");
    }catch(error){throw Error((i+1)+"行目: "+(error instanceof Error ? error.message : String(error)));}
  }
  if(!header||member)throw Error("未完了の宣言です。");
  graph.nodes=[...nodes.values()];
  // State pseudo nodes are implicitly declared by transitions; normalize their order.
  if(type==="state"){graph.nodes.sort((a,b)=>Number(a.kind!=="state")-Number(b.kind!=="state")||a.id.localeCompare(b.id));}
  if(graph.nodes.length>MAX_NODES||graph.edges.length>MAX_EDGES)throw Error("GUI編集の要素数上限を超えています。");
  return graph;
}
/** @brief Serialize the supported graph into basic Mermaid syntax.
 * @param [in] graph Editable graph.
 * @return Mermaid source.
 */
export function serialize(graph: Graph){
  const {type}=graph,out=[type==="flow"?"flowchart "+graph.direction:TYPES[type][1],...graph.comments];
  if(["class","state"].includes(type)&&graph.direction!=="TD"){out.push("  direction "+graph.direction);}
  const id=(x: string)=>type==="state"&&["__start","__end"].includes(x)?"[*]":x;
  for(const n of graph.nodes){
    if(!VALID_ID.test(n.id)||!Object.hasOwn(NODE_TYPES[type],n.kind))throw Error("不正な図形");
    const name=encodeLabel(n.label),q='"'+name+'"';
    if(type==="flow"){
      const delimiters: Record<string, string> = {process:"["+q+"]",decision:"{"+q+"}",terminal:"(["+q+"])",io:"[/"+q+"/]"};
      out.push("  "+n.id+delimiters[n.kind]);
    }else if(type==="class"){
      out.push("  class "+n.id+(name===n.id?"":"["+q+"]"));
      for(const m of n.members){out.push("  "+n.id+" : "+text(m));}
    }else if(type==="state"){
      if(n.kind==="state"){
        out.push("  state "+q+" as "+n.id);
      }else if(!graph.edges.some(e=>e.from===n.id||e.to===n.id)){
        out.push("  %% sadamaru: "+n.kind);
      }
    }else if(type==="sequence"){
      out.push("  "+n.kind+" "+n.id+(name===n.id?"":" as "+name));
    }
  }
  for(const e of graph.edges){
    if(!Object.hasOwn(EDGE_TYPES[type],e.op))throw Error("不正な接続種類");
    const name=encodeLabel(e.label);
    if(type==="flow"){
      out.push("  "+e.from+" "+e.op+(name?"|"+name+"|":"")+" "+e.to);
    }else if(type==="sequence"){
      out.push("  "+e.from+e.op+e.to+": "+(name||"message"));
    }else{
      out.push("  "+id(e.from)+" "+e.op+" "+id(e.to)+(name?" : "+name:""));
    }
  }
  return out.join("\n")+"\n";
}
/** @brief Allocate an unused node ID.
 * @param [in] graph Diagram.
 * @param [in] kind Node type.
 * @return Identifier.
 */
export function newId(graph: Graph, kind: string){
  if(graph.type==="state"&&["start","end"].includes(kind)){
    const id="__"+kind;
    if(graph.nodes.some(n=>n.id===id))throw Error("開始・終了は各1個までです。");
    return id;
  }
  let i=1;
  while(graph.nodes.some(n=>n.id==="N"+i)){i++;}
  return "N"+i;
}
/** @brief Starter source for each diagram.
 * @param [in] type Diagram type.
 * @return Source.
 */
export function example(type: DiagramType){
  return {flow:'flowchart TD\n  A(["開始"]) --> B{"判定"}\n  B -->|Yes| C["処理"]\n  B -->|No| D(["終了"])\n  C --> D\n',class:'classDiagram\n  class User\n  User : +name\n  User : +login()\n  class Service\n  Service : +authenticate()\n  User --> Service : uses\n',state:'stateDiagram-v2\n  [*] --> Idle\n  Idle --> Running : start\n  Running --> Idle : stop\n  Idle --> [*]\n',sequence:'sequenceDiagram\n  actor User as 利用者\n  participant App as アプリ\n  participant DB\n  User->>App: 要求\n  App->>DB: 検索\n  DB-->>App: 結果\n  App-->>User: 応答\n'}[type]??"";
}

/** @brief Extract an event from conventional UML labels without discarding the original label.
 * @param [in] value Transition label.
 * @return Event text; empty means no explicit event.
 */
export function transitionEvent(value: string){
  const label=value.trim();
  const guarded=label.match(/^([^\[\]\n]*?)\s*\[[^\[\]]+\]\s*(?:\/[\s\S]*)?$/);
  if(guarded)return guarded[1].trim();
  const action=label.match(/^(.*?)\s+\/\s+[\s\S]+$/);
  if(action)return action[1].trim();
  return label;
}
/** @brief Derive a sparse state/event matrix from the supported statechart model.
 * @param [in] graph Parsed statechart.
 * @return Rows, event columns and transition cells.
 */
export function transitionTable(graph: Graph): TransitionTable{
  if(graph.type!=="state")throw Error("ステートマシン図ではありません。");
  const counts = new Map<string, number>();
  for(const n of graph.nodes){counts.set(n.label,(counts.get(n.label)??0)+1);}
  const names=new Map(graph.nodes.map(n=>[n.id,(counts.get(n.label) ?? 0)>1?n.label+" ("+n.id+")":n.label]));
  const rows=graph.nodes.filter(n=>n.kind!=="end").sort((a,b)=>Number(b.kind==="start")-Number(a.kind==="start"));
  const events=[...new Set(graph.edges.map(e=>transitionEvent(e.label)))];
  const cells: TransitionTable["cells"] = new Map();
  for(const e of graph.edges){
    const event=transitionEvent(e.label),key=JSON.stringify([e.from,event]);
    if(!cells.has(key)){cells.set(key,[]);}
    cells.get(key)!.push({to:e.to,name:names.get(e.to) ?? e.to,label:e.label});
  }
  return {rows,events,cells,names};
}
/** @brief Render every destination and preserve the full condition/action label where needed.
 * @param [in] table Derived state transition table.
 * @param [in] from State ID.
 * @param [in] event Event text.
 * @return Cell text.
 */
export function transitionCell(table: TransitionTable, from: string, event: string){
  const edges=table.cells.get(JSON.stringify([from,event]))??[];
  return edges.length?edges.map(e=>e.name+(e.label!==event?"\n"+e.label:"")).join("\n\n"):"—";
}
/** @brief Encode a complete matrix as spreadsheet-safe UTF-8 CSV.
 * @param [in] table Derived state transition table.
 * @param [in] notes Supplemental notes keyed by serialized state/event pair.
 * @return CSV text including BOM.
 */
export function transitionCsv(table: TransitionTable, notes: ReadonlyMap<string, string> = new Map()){
  const quote=(value: string | undefined)=>{
    const s=String(value);
    // Prevent formula execution in spreadsheet applications.
    return '"'+(/^[\s\uFEFF]*[=+\-@]/.test(s)||/^[\t\r\n]/.test(s)?"'":"")+s.replace(/"/g,'""')+'"';
  };
  const lines=[["現在の状態 / イベント",...table.events.map(e=>e||"（イベントなし）")].map(quote).join(",")];
  for(const row of table.rows){
    lines.push([table.names.get(row.id),...table.events.map(event=>{
      const key=JSON.stringify([row.id,event]),note=notes.get(key);
      return transitionCell(table,row.id,event)+(note?"\n\n補足: "+note:"");
    })].map(quote).join(","));
  }
  return "\uFEFF"+lines.join("\r\n")+"\r\n";
}
