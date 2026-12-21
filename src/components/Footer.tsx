/** @file @brief Footer markup shared by the browser and VS Code. */

import type {WorkspaceView, WorkspaceCommands} from "../application/workspace-view.ts";

/** @brief Render the existing editor controls with stable DOM identifiers. */
export function Footer({view,commands}:{view:WorkspaceView;commands:React.RefObject<WorkspaceCommands|null>}) {
  return <footer>
<span id="saveWarning" className="error" role="alert" hidden={!view.saveWarning}>別タブとの競合を防ぐため自動保存を停止しています。編集内容をJSON保存し、他のタブを閉じて再読み込みしてください。</span>
<button type="button" id="saveRecoveryOriginal" hidden={!view.recoveryAvailable} onClick={()=>commands.current?.exportRecovery()}>元の復元データを書き出す</button>
<span id="status" role="status" className={view.messages.status.error?"error":undefined}>{view.messages.status.text}</span>
<span>Ver.{import.meta.env.PACKAGE_VERSION} · <a href="https://github.com/chuta2323/sadamaru/blob/main/LICENSE" target="_blank" rel="noopener noreferrer">MIT License</a></span></footer>;
}
