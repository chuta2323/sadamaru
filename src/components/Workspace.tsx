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
    <section id="workspace" hidden={view.mode!=="diagram"} className="panel drawing" role="region" aria-label="作図">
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
    <section id="tableWorkspace" className="panel transition-workspace" role="region" aria-label="状態遷移表" hidden={view.mode!=="table"}>{view.table&&<TransitionWorkspace {...view.table} save={(target,text,revision)=>commands.current?.saveNote(target,text,revision)}/>}</section>
    <section id="mermaidWorkspace" role="region" aria-label="Mermaidコードとプレビュー" hidden={view.mode!=="mermaid"}>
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
</main>
<Footer view={view} commands={commands}/>
<dialog id="helpDialog" aria-labelledby="helpHeading">
<div className="dialog-head">
<h2 id="helpHeading">キーボードショートカット</h2>
<button id="closeHelp" type="button" className="icon-button" aria-label="閉じる" title="閉じる" >
<svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
<path d="m6 6 12 12M18 6 6 18"/></svg></button></div>
<p>Macでは Ctrl を ⌘、Alt を Option に読み替えてください。</p>
<table><thead><tr><th scope="col">操作</th><th scope="col">キー</th></tr></thead><tbody>
<tr><th scope="row">接続先を追加</th><td><kbd>Enter</kbd></td></tr>
<tr><th scope="row">分岐／シーケンス図の参加者追加</th><td><kbd>Shift + Enter</kbd></td></tr>
<tr><th scope="row">選択・編集中の図形／接続線の種類を変更</th><td><kbd>Tab</kbd> / <kbd>Shift + Tab</kbd></td></tr>
<tr><th scope="row">編集中の文字を改行</th><td><kbd>Alt + Enter</kbd></td></tr>
<tr><th scope="row">図形・接続線の直接編集</th><td><kbd>F2</kbd> / ダブルクリック</td></tr>
<tr><th scope="row">クラスの属性・操作を編集</th><td><kbd>Shift + F2</kbd> / 下段をダブルクリック</td></tr>
<tr><th scope="row">入力確定</th><td><kbd>Ctrl + Enter</kbd></td></tr>
<tr><th scope="row">入力を破棄・選択解除</th><td><kbd>Esc</kbd></td></tr>
<tr><th scope="row">複製</th><td><kbd>Ctrl + D</kbd></td></tr>
<tr><th scope="row">削除</th><td><kbd>Delete</kbd></td></tr>
<tr><th scope="row">元に戻す</th><td><kbd>Ctrl + Z</kbd></td></tr>
<tr><th scope="row">やり直す</th><td><kbd>Ctrl + Shift + Z</kbd></td></tr>
<tr><th scope="row">保存</th><td><kbd>Ctrl + S</kbd></td></tr>
<tr><th scope="row">PNGコピー</th><td><kbd>Ctrl + Shift + C</kbd></td></tr></tbody></table></dialog>
</>;
}
