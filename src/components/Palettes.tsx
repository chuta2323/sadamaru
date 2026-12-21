/** @file @brief React-owned shape and relation palette buttons. */
import {useLayoutEffect, useRef} from 'react';
import {NODE_TYPES, EDGE_TYPES} from '../domain/model.ts';
import {definitions, edgeAppearance, svg} from '../engine/diagram-svg.ts';
import type {WorkspaceCommands, WorkspaceView} from '../application/workspace-view.ts';

interface Props {
  view: WorkspaceView;
  commands: React.RefObject<WorkspaceCommands | null>;
}

function ShapeIcon({kind}: {kind: string}) {
  const attrs={fill:"none",stroke:"currentColor",strokeWidth:1.8};
  return <svg viewBox="0 0 64 42" aria-hidden="true">
    {kind==="decision"?<path d="M32 3 60 21 32 39 4 21Z" {...attrs}/>:
    kind==="io"?<path d="M12 7H60L52 35H4Z" {...attrs}/>:
    kind==="start"||kind==="end"?<><circle cx={32} cy={21} r={11} {...attrs} fill={kind==="start"?"currentColor":"none"}/>{kind==="end"&&<circle cx={32} cy={21} r={7} fill="currentColor"/>}</>:
    kind==="actor"?<><circle cx={32} cy={10} r={5} {...attrs}/><path d="M32 15v12 M20 21h24 M32 27l-10 12 M32 27l10 12" {...attrs}/></>:
    <><rect x={4} y={6} width={56} height={30} rx={["terminal","state"].includes(kind)?12:0} {...attrs}/>{kind==="class"&&<path d="M4 17H60M4 26H60" {...attrs}/>}</>}
  </svg>;
}

/** @brief Reuse canvas marker drawing within the dedicated palette SVG ref. */
function EdgeIcon({op,index}: {op:string;index:number}) {
  const ref=useRef<SVGSVGElement>(null);
  useLayoutEffect(()=>{
    const icon=ref.current;
    if(!icon)return;
    const prefix="edge-palette-"+index+"-";
    icon.replaceChildren();
    definitions(icon,prefix,"currentColor","var(--bg)");
    icon.append(svg("line",{x1:7,y1:13,x2:57,y2:13,...edgeAppearance(op,prefix,"currentColor")}));
  },[op,index]);
  return <svg ref={ref} viewBox="0 0 64 26" aria-hidden="true"/>;
}

export function ShapePalette({view,commands}: Props) {
  return <div id="palette" className="palette" data-type={view.type??undefined}>
    {view.type&&Object.entries(NODE_TYPES[view.type]).map(([kind,name])=>
      <button key={kind} type="button" draggable data-kind={kind} title={name} aria-label={name} disabled={!view.editable}
        onPointerDown={event=>{if(commands.current?.preserveInline("shapeMenu",kind))event.preventDefault();}}
        onClick={()=>commands.current?.pickShape(kind)}
        onDragStart={event=>{event.dataTransfer.setData("application/x-sadamaru-shape",kind);event.dataTransfer.effectAllowed="copy";}}
        onDragEnd={()=>commands.current?.closeMenus()}>
        <ShapeIcon kind={kind}/><span>{name}</span>
      </button>)}
  </div>;
}

export function EdgePalette({view,commands}: Props) {
  return <div id="edgePalette" className="palette" data-type={view.type??undefined}>
    {view.type&&Object.entries(EDGE_TYPES[view.type]).map(([op,name],index)=>
      <button key={op} type="button" data-op={op} title={name+" ("+op+")"} aria-label={name} aria-pressed={view.edgeOp===op} disabled={!view.editable}
        onPointerDown={event=>{if(commands.current?.preserveInline("edgeMenu",op))event.preventDefault();}}
        onClick={()=>commands.current?.pickEdge(op)}>
        <EdgeIcon op={op} index={index}/><span>{name}</span>
      </button>)}
  </div>;
}
