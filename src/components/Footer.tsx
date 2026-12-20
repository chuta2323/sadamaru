/** @file @brief Footer markup shared by the browser and VS Code. */

/** @brief Render the existing editor controls with stable DOM identifiers. */
export function Footer() {
  return <footer>
<span id="saveWarning" className="error" role="alert" hidden>別タブとの競合を防ぐため自動保存を停止しています。編集内容をJSON保存し、他のタブを閉じて再読み込みしてください。</span>
<button type="button" id="saveRecoveryOriginal" hidden>元の復元データを書き出す</button>
<span id="status" role="status">図形を選択して＋・Enterで連続作図</span>
<span>Ver.{import.meta.env.PACKAGE_VERSION} · <a href="https://github.com/chuta2323/sadamaru/blob/main/LICENSE" target="_blank" rel="noopener noreferrer">MIT License</a></span></footer>;
}
