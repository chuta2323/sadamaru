/** @file @brief Render a clean SVG and rasterize it without changing the editor. */
import {svg} from './diagram-svg.ts';

export interface Drawing {source:string;w:number;h:number}

/** @brief Export the editable diagram without grid or handles.
 * @return SVG source and dimensions.
 */
export function exportDrawing(draw: (root:SVGSVGElement)=>SVGGElement): Drawing {
  const root=svg("svg",{width:1,height:1});
  root.style.position="absolute";root.style.left="-20000px";document.body.append(root);
  try{
    const content=draw(root),box=content.getBBox(),x=box.x-30,y=box.y-30,w=Math.ceil(box.width+60),h=Math.ceil(box.height+60);
    root.setAttribute("viewBox",[x,y,w,h].join(" "));root.setAttribute("width",String(w));root.setAttribute("height",String(h));
    const background=svg("rect",{x,y,width:w,height:h,fill:"white"});root.insertBefore(background,content);root.removeAttribute("style");
    return {source:new XMLSerializer().serializeToString(root),w,h};
  }finally{root.remove();}
}
/** @brief Rasterize a clean SVG to a bounded PNG.
 * @param [in] drawing SVG export.
 * @return PNG promise.
 */
export async function rasterizePng(drawing: Drawing): Promise<Blob>{
  const url=URL.createObjectURL(new Blob([drawing.source],{type:"image/svg+xml;charset=utf-8"}));
  try{
    const image=new Image();await new Promise<void>((resolve,reject)=>{image.onload=()=>resolve();image.onerror=reject;image.src=url;});
    const scale=Math.min(2,8192/drawing.w,8192/drawing.h,Math.sqrt(16000000/(drawing.w*drawing.h))),out=document.createElement("canvas");
    out.width=Math.max(1,Math.floor(drawing.w*scale));out.height=Math.max(1,Math.floor(drawing.h*scale));
    const ctx=out.getContext("2d");if(!ctx)throw Error("画像生成に失敗しました。");
    ctx.drawImage(image,0,0,out.width,out.height);
    return await new Promise((resolve,reject)=>out.toBlob(blob=>blob?resolve(blob):reject(Error("PNG生成失敗")),"image/png"));
  }finally{URL.revokeObjectURL(url);}
}
