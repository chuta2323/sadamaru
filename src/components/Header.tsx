/** @file @brief Header markup shared by the browser and VS Code. */

import {useRef, type ChangeEvent} from 'react';
import type {WorkspaceCommands, WorkspaceView} from '../application/workspace-view.ts';

/** @brief Render the document controls for the current host.
 * @param [in] props Host mode and current editor commands.
 * @return Editor header.
 */
export function Header({hosted, commands, view}: {hosted: boolean; commands: React.RefObject<WorkspaceCommands | null>; view:WorkspaceView}) {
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
  <a className="brand" href="./">
<span className="logo">
<span className="logo-dot">&gt;</span> sadamaru<span className="logo-dot">.</span></span>
<span className="tagline">構想が、定まる。</span></a>
  <div className="actions header-actions">
    <button id="hostSave" type="button" className="icon-button" hidden={!hosted} onClick={() => commands.current?.saveDocument()}>ファイルを保存</button>
    <button type="button" id="new" hidden={hosted} onClick={() => commands.current?.newDocument()} className="icon-button" title="新規ドキュメント" aria-label="新規ドキュメント">
<svg className="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
<path d="M5 3h9l5 5v13H5z M14 3v5h5 M12 11v6 M9 14h6"/></svg></button>
<button type="button" id="open" hidden={hosted} onClick={() => file.current?.click()} className="icon-button" title="JSON・Mermaidを開く" aria-label="JSON・Mermaidを開く">
<svg className="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
<path d="M3 7V5h7l2 2h9v3 M3 7v13h16l3-10H7l-4 10"/></svg></button>
    <button id="exportMenu" type="button" className="icon-button" aria-label="エクスポート" title="エクスポート" aria-expanded={view.menu==="exportMenu"} aria-controls="exportPanel" onClick={()=>commands.current?.toggleMenu("exportMenu")}>
<svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
<path d="M12 15V3M7 8l5-5 5 5M4 17v4h16v-4"/></svg></button>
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
      <button type="button" id="pngCopy" hidden={view.mode!=="diagram"} disabled={!view.canCopy} onClick={()=>void commands.current?.copyPng()} className="icon-button" title="PNGをクリップボードにコピー (Ctrl+Shift+C)" aria-label="PNGをクリップボードにコピー">
<svg className="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
<rect x="7" y="3" width="10" height="4" rx="1"/>
<path d="M7 5H5v16h14V5h-2"/>
<rect x="8" y="10" width="8" height="8" rx="1"/>
<path d="m8 16 3-3 2 2 1-1 2 2"/></svg>
<span>PNGコピー</span></button>
    </div>
  </div>
</header>;
}
