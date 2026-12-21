# > sadamaru.

フローチャート、クラス図、状態図、シーケンス図を作図し、Mermaidで確認できます。

[ブラウザで開く](https://chuta2323.github.io/sadamaru/) · [配布ファイル](https://github.com/chuta2323/sadamaru/releases/latest)

1. 図の種類を選び、作図領域で図形と接続線を追加します。ラベルはダブルクリックで編集します。
2. 状態図では状態遷移表を開き、セルに補足を書き足せます。「Mermaid」ではソースの編集とプレビューができます。
3. ブラウザに編集中の図面を自動保存します。配置・経路・補足を保持する場合や、別端末に移す場合はJSONで書き出します。

初回のオンライン読み込みが済むとオフラインでも利用できます。VS CodeではVSIXをインストールし、JSON・Markdown・Mermaidファイルを「エディターを再度開く」から sadamaru. で開きます。Markdownは閉じたMermaidコードブロックが1つのファイルに対応します。保存とUndo/RedoはVS Codeの標準操作です。

座標・経路・状態遷移表の補足を保持するにはJSONを使います。復元時に欠落があれば、画面から元の保存データを書き出せます。

自分のサーバーではReleaseのPWA ZIPをHTTPSで静的配信できます。[IISの設定と開発手順](CONTRIBUTING.md)
