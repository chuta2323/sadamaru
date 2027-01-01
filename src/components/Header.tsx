/** @file @brief Header markup shared by the browser and VS Code. */

import {useRef, type ChangeEvent} from 'react';
import type {WorkspaceCommands, WorkspaceView} from '../application/workspace-view.ts';

/** @brief Render the document controls for the current host.
 * @param [in] props Host mode and current editor commands.
 * @return Editor header.
 */
export function Header({hosted, commands, view}: {hosted: boolean; commands: React.RefObject<WorkspaceCommands | null>; view:WorkspaceView}) {
  const showDiagram = view.mode === "mermaid";
  const switchLabel = showDiagram ? "作図へ" : "Mermaidコードへ";
  const file = useRef<HTMLInputElement>(null);

  /** @brief Pass the selected file to the editor and allow opening it again.
   * @param [in] event File picker change.
   */
  function openFile(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const selected = input.files?.[0];
    input.value = '';
    if (selected) void commands.current?.openDocument(selected);
  }
  return <header>
  <div className="brand-row">
  <a className="brand" href="./">
<span className="logo">
<span className="logo-dot">&gt;</span> sadamaru<span className="logo-dot">.</span></span>
<span className="tagline">構想が、定まる。</span></a>
  <div className="actions header-actions">
    <button id="hostSave" type="button" className="icon-button" hidden={!hosted} onClick={() => commands.current?.saveDocument()}>ファイルを保存</button>
    <button type="button" id="new" hidden={hosted} onClick={() => commands.current?.newDocument()} className="icon-button" title="新規ドキュメント" aria-label="新規ドキュメント">
<svg className="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6Z M14 2v6h6 M12 12v6 M9 15h6"/></svg></button>
<button type="button" id="open" hidden={hosted} onClick={() => file.current?.click()} className="icon-button" title="JSON・Mermaidを開く" aria-label="JSON・Mermaidを開く">
<svg className="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M2 18V5a2 2 0 0 1 2-2h5l3 3h7a2 2 0 0 1 2 2 M2 18l3-7h17l-3 9H4a2 2 0 0 1-2-2Z"/></svg></button>
    <button id="exportMenu" type="button" className="icon-button" aria-label="保存" title="保存" aria-expanded={view.menu==="exportMenu"} aria-controls="exportPanel" onClick={()=>commands.current?.toggleMenu("exportMenu")}>
<svg className="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3h12l4 4v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z M7 3v6h9V3 M7 21v-8h10v8"/></svg> ▾</button>
      <button type="button" id="copyMenu" className="icon-button" title="クリップボードにコピー" aria-label="クリップボードにコピー" aria-expanded={view.menu==="copyMenu"} aria-controls="copyPanel" onClick={()=>commands.current?.toggleMenu("copyMenu")}>
<svg className="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M9 5H6a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2v-1 M9 3h6v4H9Z M15 5h2a2 2 0 0 1 2 2v2 M10 14h12 M18 10l4 4-4 4"/></svg> ▾</button>
    {!hosted && <button type="button" id="print" className="icon-button" title="印刷" aria-label="印刷" disabled={view.mode==="diagram"&&!view.canExportDrawing} onClick={()=>commands.current?.printDocument()}>
      <svg className="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 8V3h12v5 M6 18H4a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2h-2 M6 14h12v7H6Z M17 11h1"/></svg>
    </button>}
    <div id="copyPanel" className="menu export-panel" role="group" aria-label="コピー形式" hidden={view.menu!=="copyMenu"} onClick={()=>commands.current?.closeMenus()}>
      <button type="button" onClick={()=>void commands.current?.copyText("json")}>JSON</button>
      <button type="button" onClick={()=>void commands.current?.copyText("mermaid")}>Mermaid (.mmd)</button>
      <button type="button" hidden={!view.tableAvailable} onClick={()=>void commands.current?.copyText("csv")}>状態遷移表 (.csv)</button>
      <button type="button" hidden={view.mode!=="diagram"} disabled={!view.canExportDrawing} onClick={()=>void commands.current?.copyText("svg")}>SVG</button>
      <button type="button" id="pngCopy" hidden={view.mode!=="diagram"} disabled={!view.canCopy} onClick={()=>void commands.current?.copyPng()} className="icon-button" title="PNGをクリップボードにコピー (Ctrl+Shift+C)" aria-label="PNGをクリップボードにコピー">
<svg className="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M9 5H6a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2v-1 M9 3h6v4H9Z M15 5h2a2 2 0 0 1 2 2v2 M10 14h12 M18 10l4 4-4 4"/></svg>
PNG</button>
    </div>
    <input id="file" ref={file} onChange={openFile} type="file" accept=".json,.mmd,.mermaid,.txt" hidden/>
    <div id="exportPanel" className="menu export-panel" role="group" aria-label="エクスポート形式" hidden={view.menu!=="exportMenu"}>
      <button type="button" id="save" onClick={() => commands.current?.exportJson()} className="icon-button" title="JSON保存 (Ctrl+S)" aria-label="JSON保存 (Ctrl+S)">
<svg className="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
<path d="M4 3h13l3 3v15H4z M8 3v7h8V3 M8 21v-7h8v7"/></svg>
<span>JSON</span></button>
      <button id="sourceSave" onClick={()=>commands.current?.exportSource()} title="Mermaid保存">Mermaid (.mmd)</button>
      <button id="tableCsv" type="button" title="状態遷移表CSV保存" hidden={!view.tableAvailable} onClick={()=>commands.current?.exportCsv()}>状態遷移表 (.csv)</button>
      <button type="button" id="svgSave" hidden={view.mode!=="diagram"} disabled={!view.canExportDrawing} onClick={()=>commands.current?.exportSvg()} className="icon-button" title="SVG出力" aria-label="SVG出力">
<svg className="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
<path d="M4 12v8h16v-8 M12 3v12 M7 8l5-5 5 5"/></svg>
<span>SVG</span></button>
    </div>
  </div>
  </div>
    <nav className="workspace-bar" aria-label="編集画面と履歴">
      <div className="tabs" role="group" aria-label="編集画面">
        <button id={showDiagram ? "diagramMode" : "mermaidMode"} type="button" className="icon-button" aria-label={switchLabel} title={switchLabel} aria-controls={showDiagram ? "workspace" : "mermaidWorkspace"} onClick={()=>commands.current?.selectMode(showDiagram ? "diagram" : "mermaid")}>
          {showDiagram ? <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
<rect x="8" y="2" width="8" height="6" rx="1"/>
<path d="M12 8v6M6 16v-3h12v3"/>
<rect x="2" y="16" width="8" height="6" rx="1"/>
<rect x="14" y="16" width="8" height="6" rx="1"/></svg> : <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
<path d="M3 18V6l5 6 5-6v12M18 6v12M15 15l3 3 3-3"/></svg>}
        </button>
        <button id="tableMode" type="button" className="icon-button" aria-label="状態遷移表" title="状態遷移表" aria-controls="tableWorkspace" aria-pressed={view.mode === "table"} onClick={() => commands.current?.selectMode(view.mode==="table" ? "diagram" : "table")} hidden={!view.tableAvailable}>
<svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
<rect x="3" y="4" width="18" height="16" rx="2"/>
<path d="M3 9h18M3 14h18M10 4v16M16 4v16"/></svg></button>
        
      </div>
      <div className="toolbar">
<button type="button" id="undo" onClick={()=>commands.current?.undo()} disabled={!view.canUndo} className="icon-button" title="元に戻す (Ctrl+Z)" aria-label="元に戻す (Ctrl+Z)">
<svg className="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M9 6 3 12l6 6 M3 12h12a5 5 0 0 1 5 5v2"/></svg></button>
<button type="button" id="redo" onClick={()=>commands.current?.redo()} disabled={!view.canRedo} className="icon-button" title="やり直す (Ctrl+Shift+Z)" aria-label="やり直す (Ctrl+Shift+Z)">
<svg className="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m15 6 6 6-6 6 M21 12H9a5 5 0 0 0-5 5v2"/></svg></button>
</div>
      <div id="diagramTypes" hidden={view.mode!=="diagram"} role="group" aria-label="図の種類">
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
      <button id="shortcutHelp" type="button" className="icon-button" aria-label="キーボードショートカット" title="キーボードショートカット" >
<svg className="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM6 9h1m3 0h1m3 0h1m3 0h1M6 12h1m3 0h1m3 0h1m3 0h1M7 15h10"/></svg></button>
    </nav>
</header>;
}
