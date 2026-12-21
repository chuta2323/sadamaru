/** @file @brief Direct-input markup shared by both hosts; the native editor retains composition and selection. */
export function InlineField() {
  return <>
    <textarea id="inlineText" rows={1} maxLength={1000} aria-label="図面の文字を直接編集" autoComplete="off" autoCapitalize="off" spellCheck="false" enterKeyHint="next" hidden/>
    <select id="messageTarget" aria-label="メッセージの接続先" hidden/>
  </>;
}
