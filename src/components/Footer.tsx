/** @file @brief Footer markup shared by the browser and VS Code. */

import type {WorkspaceView, WorkspaceCommands} from "../application/workspace-view.ts";

/** @brief Render the existing editor controls with stable DOM identifiers. */
export function Footer({view,commands}:{view:WorkspaceView;commands:React.RefObject<WorkspaceCommands|null>}) {
  return <footer>
<span id="saveWarning" className="error" role="alert" hidden={!view.saveWarning}>別タブとの競合を防ぐため自動保存を停止しています。編集内容をJSON保存し、他のタブを閉じて再読み込みしてください。</span>
<button type="button" id="saveRecoveryOriginal" hidden={!view.recoveryAvailable} onClick={()=>commands.current?.exportRecovery()}>元の復元データを書き出す</button>
<div className="document-info">
<span id="status" role="status" className={view.messages.status.error?"error":undefined}>{view.messages.status.text}</span>
<span>Ver.{import.meta.env.PACKAGE_VERSION} · <a href="https://github.com/chuta2323/sadamaru/blob/main/LICENSE" target="_blank" rel="noopener noreferrer">MIT License</a></span>
</div>
<div id="drawingTools" className="zoom" role="group" aria-label="表示設定" hidden={view.mode!=="diagram"}>
<button id="fit" onClick={()=>commands.current?.fitDrawing()} disabled={!view.editable} type="button" className="icon-button" aria-label="全体表示" title="全体表示" >
<svg className="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 3H3v6m12-6h6v6M3 15v6h6m12-6v6h-6"/></svg></button>
<button type="button" id="zoom" onClick={()=>commands.current?.resetZoom()} title="倍率・位置をリセット" aria-label="倍率・位置をリセット">100%</button>
<button type="button" id="minus" onClick={()=>commands.current?.zoomBy(1/1.25)} className="icon-button" title="縮小" aria-label="縮小">
<svg className="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
<circle cx="10" cy="10" r="6.5"/>
<path d="m15 15 6 6 M7 10h6"/></svg></button>
<input id="zoomRange" type="range" min="25" max="400" defaultValue="100" aria-label="倍率（%）" disabled={!view.editable} onChange={event=>commands.current?.zoomTo(event.currentTarget.valueAsNumber/100)}/>
<button type="button" id="plus" onClick={()=>commands.current?.zoomBy(1.25)} className="icon-button" title="拡大" aria-label="拡大">
<svg className="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
<circle cx="10" cy="10" r="6.5"/>
<path d="m15 15 6 6 M7 10h6 M10 7v6"/></svg></button>
</div>
</footer>;
}
