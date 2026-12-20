# sadamaru. v5.0.0

PWAとVS CodeがReactのヘッダー・ワークスペース・フッターを共用します。図形、接続線、状態遷移表、Mermaidの細かな操作は4.2.3のコントローラーと描画ロジックを引き継ぎます。

## 開発と確認

- Node.js 22.12以上で `npm ci`、`npm run dev`。
- `npm run build` の出力は `dist/`。そのままHTTPSの静的ホストのサブパスに置けます。IIS用の `web.config` を含みます。
- `npm test` で文書変換とモデルの回帰試験。`npx playwright install chromium` の後、`npm run test:browser` で配布ビルドを確認できます。
- VS Codeはビルド後に `code --extensionDevelopmentPath=<editorの絶対パス>` で起動します。JSON、Mermaid、Mermaidコードブロックが1つあるMarkdownを「エディターを再度開く」から選択できます。
- MermaidとMarkdownには配置や補足を保存できないため、保持する場合はJSONを書き出してください。MarkdownのMermaidブロック外は維持します。

## 処理を追う場所

| 変更対象 | ファイル |
| --- | --- |
| 配色・レイアウト | `src/styles/theme.css` |
| ボタンや作図ワークスペース | `src/components/` |
| 作図・状態遷移表・Mermaidの操作 | `src/engine/app.mjs` |
| Mermaid構文・図形の配置 | `src/domain/model.mjs`、`src/domain/layout.mjs` |
| PWA自動復元・競合防止 | `src/platform/browser.ts` |
| VS Code保存とUndo/Redo | `src/platform/vscode.ts` → `extension/extension.cjs` |

PWAは配信パス別の自動保存領域を使用し、初回は現行版の自動保存から読み取ります。元の保存領域はそのままです。VS Codeの履歴はTextDocumentが管理します。ファイルが競合した場合は編集中の図面をJSONとして取り出せます。

`npm run package:vscode` はインストール用の `.pack/sadamaru-phase4.vsix` を生成します。Phase 4のCIはこのVSIXと、PagesやIISの配下に置ける同じ静的ビルドのZIPをテスト用成果物として添付します。
