/** @file @brief Workspace markup shared by the browser and VS Code. */

import {useLayoutEffect, type Ref, type RefObject} from 'react';
import type {WorkspaceCommands, WorkspaceView, WorkspaceMenu} from '../application/workspace-view.ts';
import {Footer} from './Footer.tsx';
import {InlineField} from './InlineField.tsx';
import {ShapePalette, EdgePalette} from './Palettes.tsx';
import {TransitionWorkspace} from './TransitionWorkspace.tsx';

/** @brief Render the existing editor controls with stable DOM identifiers. */
export function Workspace({view, canvasRef, commands}: {
  view: WorkspaceView; canvasRef: Ref<SVGSVGElement>; commands: RefObject<WorkspaceCommands | null>;
}) {
  const menuPointerDown=(menu: WorkspaceMenu, event: React.PointerEvent)=> {
    if(commands.current?.preserveInline(menu))event.preventDefault();
  };
  useLayoutEffect(()=>{commands.current?.layout();},[commands,view.mode,view.editable,view.context.well]);
  const routeAction=view.context.straight?"接続経路を直交に切替":"接続経路を直線に切替";
  return <>
<main className="wrap">
  <section className="shell" aria-label="エディター">
    <nav className="workspace-bar" aria-label="編集画面と履歴">
      <div className="tabs" role="tablist" aria-label="編集画面">
        <button id="diagramMode" type="button" className="icon-button" aria-label="UML作図" title="UML作図" role="tab" aria-selected={view.mode === "diagram"} aria-controls="workspace" aria-pressed={view.mode === "diagram"} onClick={() => commands.current?.selectMode("diagram")}>
<svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
<rect x="8" y="2" width="8" height="6" rx="1"/>
<path d="M12 8v6M6 16v-3h12v3"/>
<rect x="2" y="16" width="8" height="6" rx="1"/>
<rect x="14" y="16" width="8" height="6" rx="1"/></svg></button>
        <button id="tableMode" type="button" className="icon-button" aria-label="状態遷移表" title="状態遷移表" role="tab" aria-selected={view.mode === "table"} aria-controls="tableWorkspace" aria-pressed={view.mode === "table"} onClick={() => commands.current?.selectMode("table")} hidden={!view.tableAvailable}>
<svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
<rect x="3" y="4" width="18" height="16" rx="2"/>
<path d="M3 9h18M3 14h18M10 4v16M16 4v16"/></svg></button>
        <button id="mermaidMode" type="button" className="icon-button" aria-label="Mermaid" title="Mermaid" role="tab" aria-selected={view.mode === "mermaid"} aria-controls="mermaidWorkspace" aria-pressed={view.mode === "mermaid"} onClick={() => commands.current?.selectMode("mermaid")}>
<svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
<path d="M3 18V6l5 6 5-6v12M18 6v12M15 15l3 3 3-3"/></svg></button>
      </div>
      <div className="toolbar">
<button type="button" id="undo" onClick={()=>commands.current?.undo()} disabled={!view.canUndo} className="icon-button" title="元に戻す (Ctrl+Z)" aria-label="元に戻す (Ctrl+Z)">
<svg className="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
<path d="M4 9h10a6 6 0 0 1 0 12h-3 M9 4 4 9l5 5"/></svg></button>
<button type="button" id="redo" onClick={()=>commands.current?.redo()} disabled={!view.canRedo} className="icon-button" title="やり直す (Ctrl+Shift+Z)" aria-label="やり直す (Ctrl+Shift+Z)">
<svg className="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
<path d="M20 9H10a6 6 0 0 0 0 12h3 M15 4l5 5-5 5"/></svg></button>
<button id="shortcutHelp" type="button" className="icon-button" aria-label="キーボードショートカット" title="キーボードショートカット" >
<svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
<rect x="2" y="5" width="20" height="14" rx="2"/>
<path d="M6 9h1m3 0h1m3 0h1m3 0h1M6 12h1m3 0h1m3 0h1m3 0h1M7 15h10"/></svg></button></div>
    </nav>
    <section id="workspace" hidden={view.mode!=="diagram"} className="panel drawing" role="tabpanel" aria-labelledby="diagramMode">
      <div id="drawingTools" hidden={view.mode!=="diagram"} className="drawing-head" role="group" aria-label="表示設定">
        <div id="diagramTypes" role="group" aria-label="図の種類">
<button type="button" className="icon-button" data-type="class" onClick={()=>commands.current?.changeType("class")} title="クラス図" aria-label="クラス図" aria-pressed={view.type==="class"}>
<svg className="icon" viewBox="0 0 32 32" aria-hidden="true" focusable="false">
<rect x="10" y="2" width="12" height="9"/>
<path d="M10 5H22M10 8H22M16 11V18M7 22V18H25V22"/>
<rect x="1" y="22" width="12" height="9"/>
<rect x="19" y="22" width="12" height="9"/>
<path d="M1 25H13M19 25H31"/></svg></button>
<button type="button" className="icon-button" data-type="sequence" onClick={()=>commands.current?.changeType("sequence")} title="シーケンス図" aria-label="シーケンス図" aria-pressed={view.type==="sequence"}>
<svg className="icon" viewBox="0 0 32 32" aria-hidden="true" focusable="false">
<rect x="2" y="2" width="10" height="6"/>
<rect x="20" y="2" width="10" height="6"/>
<path d="M7 8V30M25 8V30" stroke-dasharray="2 3"/>
<path d="M7 14H25l-4-3m4 3-4 3M25 23H7l4-3m-4 3 4 3"/></svg></button>
<button type="button" className="icon-button" data-type="state" onClick={()=>commands.current?.changeType("state")} title="ステートマシン図" aria-label="ステートマシン図" aria-pressed={view.type==="state"}>
<svg className="icon" viewBox="0 0 32 32" aria-hidden="true" focusable="false">
<circle cx="4" cy="7" r="2.5" fill="currentColor"/>
<rect x="13" y="2" width="17" height="10" rx="3"/>
<rect x="13" y="21" width="17" height="10" rx="3"/>
<path d="M7 7H13M24 12V21l-3-4m3 4 3-4M18 21V12l-3 4m3-4 3 4M13 26H8"/>
<circle cx="4" cy="26" r="3"/>
<circle cx="4" cy="26" r="1" fill="currentColor"/></svg></button>
<button type="button" className="icon-button" data-type="flow" onClick={()=>commands.current?.changeType("flow")} title="フローチャート" aria-label="フローチャート" aria-pressed={view.type==="flow"}>
<svg className="icon" viewBox="0 0 32 32" aria-hidden="true" focusable="false">
<rect x="10" y="1" width="12" height="6" rx="3"/>
<path d="M16 7V11M16 11L24 17 16 23 8 17ZM8 17H5V25M24 17H27V25"/>
<rect x="1" y="25" width="8" height="6"/>
<rect x="23" y="25" width="8" height="6"/></svg></button></div>
        <div className="zoom">
<button type="button" id="minus" onClick={()=>commands.current?.zoomBy(1/1.25)} className="icon-button" title="縮小" aria-label="縮小">
<svg className="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
<circle cx="10" cy="10" r="6.5"/>
<path d="m15 15 6 6 M7 10h6"/></svg></button>
<button type="button" id="zoom" onClick={()=>commands.current?.resetZoom()} title="倍率・位置をリセット" aria-label="倍率・位置をリセット">100%</button>
<button type="button" id="plus" onClick={()=>commands.current?.zoomBy(1.25)} className="icon-button" title="拡大" aria-label="拡大">
<svg className="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
<circle cx="10" cy="10" r="6.5"/>
<path d="m15 15 6 6 M7 10h6 M10 7v6"/></svg></button>
<button id="fit" onClick={()=>commands.current?.fitDrawing()} disabled={!view.editable} type="button" className="icon-button" aria-label="全体表示" title="全体表示" >
<svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
<path d="M9 3H3v6M15 3h6v6M3 15v6h6M21 15v6h-6"/></svg></button></div>
      </div>
      <div className="canvas-area">
        <div className="drawing-dock">
        <div id="drawingActions" className="floating-actions" role="group" aria-label="編集操作">
          <button id="shapeMenu" type="button" className="icon-button" aria-label="図形を追加・変更" title="図形を追加・変更" aria-expanded={view.menu==="shapeMenu"} disabled={!view.editable} onPointerDown={event=>menuPointerDown("shapeMenu",event)} onClick={()=>commands.current?.toggleMenu("shapeMenu")} aria-controls="shapePanel">
<svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
<rect x="3" y="4" width="11" height="9" rx="1"/>
<path d="M18 13v8m-4-4h8"/></svg></button>
          <button id="edgeMenu" type="button" className="icon-button" aria-label="接続線の種類" title="接続線の種類" aria-expanded={view.menu==="edgeMenu"} disabled={!view.editable} onPointerDown={event=>menuPointerDown("edgeMenu",event)} onClick={()=>commands.current?.toggleMenu("edgeMenu")} aria-controls="edgePanel">
<svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
<path d="M3 18h6V6h12m-4-4 4 4-4 4"/></svg></button>
        <button id="reset" onClick={()=>commands.current?.resetLayout()} disabled={!view.canReset} type="button" className="icon-button" aria-label="自動配置" title="自動配置" >
<svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
<path d="M3 4h7v5H3zM14 4h7v5h-7zM3 15h7v5H3zM14 15h7v5h-7z"/></svg></button>
          <button type="button" id="duplicate" onClick={()=>commands.current?.duplicate()} disabled={!view.context.duplicate} className="icon-button" hidden={!view.context.duplicate} title="複製 (Ctrl+D)" aria-label="複製 (Ctrl+D)">
<svg className="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
<rect x="8" y="8" width="13" height="13" rx="2"/>
<path d="M16 5V3H3v13h2"/></svg></button>
<button type="button" id="remove" onClick={()=>commands.current?.remove()} disabled={!view.context.remove} className="icon-button" hidden={!view.context.remove} title="削除 (Delete)" aria-label="削除 (Delete)">
<svg className="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
<path d="M3 6h18 M9 6V3h6v3 M6 6l1 15h10l1-15 M10 10v7 M14 10v7"/></svg></button>
<button id="routeToggle" onClick={()=>commands.current?.toggleRoute()} type="button" className="icon-button" aria-label={routeAction} title={routeAction} aria-pressed={view.context.straight} hidden={!view.context.route}>
<svg className="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
<path id="routeIcon" d={view.context.straight?"M3 19 21 5":"M3 19h9V5h9"}/></svg></button>
        </div>
        <div id="shapePanel" className="menu palette-panel" role="group" aria-label="図形セット" hidden={view.menu!=="shapeMenu"}>
<ShapePalette view={view} commands={commands}/></div>
        <div id="edgePanel" className="menu palette-panel" role="group" aria-label="接続線の種類" hidden={view.menu!=="edgeMenu"}>
<EdgePalette view={view} commands={commands}/></div>
        </div>
        <div id="surface">
<svg ref={canvasRef} id="canvas" tabIndex={0} xmlns="http://www.w3.org/2000/svg" aria-label="編集図面"></svg>
<InlineField/>
<button id="nodeWell" onPointerDown={event=>event.preventDefault()} onClick={()=>commands.current?.continueDrawing()} type="button" aria-label="接続先の図形を追加" title="接続先の図形を追加 (Enter)" hidden={!view.context.well}>+</button>
<div id="invalidDrawing" role="status" hidden={view.editable}>GUI未対応の構文です。Mermaid画面でコードとプレビューを確認してください。</div>

        </div>
      </div>
    </section>
    <section id="tableWorkspace" className="panel transition-workspace" role="tabpanel" aria-labelledby="tableMode" hidden={view.mode!=="table"}>{view.table&&<TransitionWorkspace {...view.table} save={(target,text,revision)=>commands.current?.saveNote(target,text,revision)}/>}</section>
    <section id="mermaidWorkspace" role="tabpanel" aria-labelledby="mermaidMode" hidden={view.mode!=="mermaid"}>
<section id="codePanel" className="code">
<label htmlFor="source">Mermaid</label>
<textarea id="source" value={view.source} onChange={event => commands.current?.changeSource(event.target.value)} disabled={view.sourceDisabled} spellCheck="false" autoCapitalize="off" autoCorrect="off" aria-label="Mermaidコード"></textarea>
<div id="codeStatus" role="status" className={view.messages.codeStatus.error?"error":undefined}>{view.messages.codeStatus.text}</div></section>
<section className="previewPanel" aria-label="Mermaid公式プレビュー">
<div className="previewHeader">
<span>Mermaid Preview</span>
<span id="previewStatus" role="status" className={view.messages.previewStatus.error?"error":undefined}>{view.messages.previewStatus.text}</span></div>
<iframe id="official" title="Mermaid公式プレビュー" sandbox="allow-scripts"></iframe></section></section>
  </section>
  
<Footer view={view} commands={commands}/>
</main>
<dialog id="helpDialog" aria-labelledby="helpHeading">
<div className="dialog-head">
<h2 id="helpHeading">キーボードショートカット</h2>
<button id="closeHelp" type="button" className="icon-button" aria-label="閉じる" title="閉じる" >
<svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
<path d="m6 6 12 12M18 6 6 18"/></svg></button></div>
<dl>
<dt>接続先を追加</dt>
<dd>Enter</dd>
<dt>分岐／シーケンス図の参加者追加</dt>
<dd>Shift + Enter</dd>
<dt>選択・編集中の図形／接続線の種類を変更</dt>
<dd>Tab / Shift + Tab</dd>
<dt>編集中の文字を改行</dt>
<dd>Alt・Option + Enter</dd>
<dt>図形・接続線の直接編集</dt>
<dd>F2 / ダブルクリック</dd>
<dt>クラスの属性・操作を編集</dt>
<dd>Shift + F2 / 下段をダブルクリック</dd>
<dt>入力確定</dt>
<dd>Ctrl・Cmd + Enter</dd>
<dt>入力を破棄・選択解除</dt>
<dd>Esc</dd>
<dt>複製</dt>
<dd>Ctrl・Cmd + D</dd>
<dt>削除</dt>
<dd>Delete</dd>
<dt>元に戻す / やり直す</dt>
<dd>Ctrl・Cmd + Z / Shift + Z</dd>
<dt>JSON保存</dt>
<dd>Ctrl・Cmd + S</dd>
<dt>PNGコピー</dt>
<dd>Ctrl・Cmd + Shift + C</dd></dl></dialog>
</>;
}
