/** @file @brief Native text input APIs for immediate focus, IME and viewport alignment. */
import {MAX_SOURCE} from '../domain/project.ts';
import {midpoint, type Point} from '../domain/layout.ts';
import type {Inline, View} from './interaction-types.ts';
import type {PlacedNode} from './diagram-geometry.ts';

interface InputCommands {
  current(): Inline|null;
  finish(commit:boolean,retry?:boolean):boolean;
  position():void;
  changeTarget(id:string):void;
  cycleEdge(reverse:boolean):void;
  cycleDraft(reverse:boolean):void;
  continueDrawing(branch:boolean):void;
}

/** @brief Keep native input value, selection and composition local to the input element. */
export function createInlineField(input:HTMLTextAreaElement,target:HTMLSelectElement, signal:AbortSignal, commands:InputCommands){
  function focus(select=false){
    input.focus({preventScroll:true});
    if(select)input.select();
  }

  function show(value:string,placeholder:string,members=false){
    input.hidden=false;input.placeholder=placeholder;input.value=value;
    input.toggleAttribute("data-members",members);
    input.maxLength=members?MAX_SOURCE:1000;
    input.enterKeyHint=members?"enter":"next";
  }

  function close(){
    input.hidden=true;input.placeholder="";input.removeAttribute("data-members");
    input.maxLength=1000;input.enterKeyHint="next";target.hidden=true;
  }

  function showTargets(options:{id:string;label:string}[],recipient:string){
    target.replaceChildren(...options.map(({id,label})=>{
      const option=document.createElement("option");option.value=id;option.textContent=label;return option;
    }));
    target.value=recipient;target.hidden=false;
  }

  function position(inline:Inline,map:Map<string,PlacedNode>|null,points:Point[]|null, view:View,sw:number,sh:number){
    input.rows=Math.min(inline.members?12:6,Math.max(inline.members?3:1,input.value.split("\n").length));
    if(inline.kind==="draft"||inline.kind==="node"){
      const r=inline.kind==="draft"?inline.rect:map?.get(inline.id);
      if(r){
        const w=Math.min(sw,Math.max(120,r.w*view.scale-12));
        const headerHeight=36+(r.node.label.split("\n").length-1)*16;
        const y=inline.members?r.y+(headerHeight+r.h)/2:r.node.kind==="class"?r.y+20:r.y+r.h/2;
        input.style.width=w+"px";
        input.style.left=Math.max(0,Math.min(sw-w,(r.x+r.w/2-view.x)*view.scale-w/2))+"px";
        input.style.top=Math.max(0,Math.min(sh-input.offsetHeight,(y-view.y)*view.scale-input.offsetHeight/2))+"px";
      }
    }else if(points){
      const p=midpoint(points),w=Math.min(sw,Math.max(160,Math.min(360,sw-16)));
      input.style.width=w+"px";
      input.style.left=Math.max(0,Math.min(sw-w,(p.x-view.x)*view.scale-w/2))+"px";
      input.style.top=Math.max(0,Math.min(sh-input.offsetHeight,(p.y-view.y)*view.scale-input.offsetHeight/2))+"px";
      if(inline.kind==="message"){
        target.style.left=input.style.left;target.style.width=input.style.width;
        target.style.top=Math.max(0,Math.min(sh-target.offsetHeight,parseFloat(input.style.top)+input.offsetHeight+8))+"px";
      }
    }
  }

  target.addEventListener("change",()=>{commands.changeTarget(target.value);focus();},{signal});
  target.addEventListener("keydown",event=>{if(event.key==="Escape"){event.preventDefault();commands.finish(false);}},{signal});
  input.addEventListener("blur",event=>{
    if(commands.current()?.kind==="message"&&event.relatedTarget===target)return;
    commands.finish(true);
  },{signal});
  input.addEventListener("input",commands.position,{signal});
  input.addEventListener("keydown",event=>{
    if(event.isComposing||event.keyCode===229)return;
    if(event.repeat){if(event.key==="Enter"){event.preventDefault();}return;}
    if(event.key==="Escape"){event.preventDefault();commands.finish(false);return;}
    if(event.key==="F2"||event.key==="Enter"&&(event.ctrlKey||event.metaKey)){
      event.preventDefault();commands.finish(true,true);return;
    }
    const inline=commands.current();
    if(inline?.members&&!event.altKey)return;
    if(event.key==="Tab"&&!event.ctrlKey&&!event.metaKey&&!event.altKey){
      if(inline?.kind==="message"){
        event.preventDefault();
        const n=target.options.length;
        if(n)commands.changeTarget(target.options[(target.selectedIndex+(event.shiftKey?n-1:1))%n].value);
        return;
      }
      if(inline?.kind==="edge"){event.preventDefault();commands.cycleEdge(event.shiftKey);return;}
      if(inline?.kind==="draft"||inline?.kind==="node"){event.preventDefault();commands.cycleDraft(event.shiftKey);return;}
    }
    if(event.key==="Enter"&&event.altKey&&!event.ctrlKey&&!event.metaKey){
      event.preventDefault();
      if(input.value.length-(input.selectionEnd-input.selectionStart)<input.maxLength){
        input.setRangeText("\n",input.selectionStart,input.selectionEnd,"end");commands.position();
      }
      return;
    }
    if(inline?.members)return;
    if(event.key==="Enter"){event.preventDefault();commands.continueDrawing(event.shiftKey);}
  },{signal});

  return {
    show,close,showTargets,focus,position,
    get value(){return input.value;},
    set value(value:string){input.value=value;},
    set placeholder(value:string){input.placeholder=value;},
    set recipient(value:string){target.value=value;},
  };
}
