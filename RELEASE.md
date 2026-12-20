[アプリを開く](https://chuta2323.github.io/sadamaru/)

図形と接続線の編集、状態遷移表、Mermaidプレビューを共通化しました。接続線の経路計算を高速化し、更新時に検証済みのMermaidを再利用します。配置や追記を保存する場合はJSONを使ってください。MarkdownではMermaidブロックが1つの文書を扱えます。

- PWA版はブラウザに自動保存します。旧版の保存記録を残したまま同じURLで初回に読み込みます。更新前に編集中の文書をJSONで保存し、旧版のタブをすべて閉じてください。
- IISでは `-pwa.zip` を展開し、HTTPSの静的サイトで配信します。Node.jsは不要です。
- VS Codeでは `.vsix` をインストールして「エディターを再度開く」を選びます。標準の保存とUndo/Redoが使えます。
- 自動試験はLinuxのChromiumとVS Codeで実施しています。スマートフォン、Windows版VS Code、IIS実機は未確認です。
