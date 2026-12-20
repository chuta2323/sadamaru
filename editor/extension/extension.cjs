/** @file @brief Bind the shared editor to VS Code TextDocument, save and undo commands. */
'use strict';
const vscode = require('vscode');
const fs = require('node:fs/promises');
const {createHash, randomBytes} = require('node:crypto');
const {fileFormat, readProject, writeProject, changedRange} = require('./document.cjs');

/** @brief Apply a version-checked edit as one VS Code workspace operation. */
async function replaceProject(document, expected, project) {
  if (document.version !== expected) throw Error('文書は別のエディターで更新されています。');
  const before = document.getText();
  const after = writeProject(before, fileFormat(document.fileName), project);
  if (before === after) return;
  const change = changedRange(before, after);
  const edit = new vscode.WorkspaceEdit();
  edit.replace(document.uri, new vscode.Range(document.positionAt(change.start), document.positionAt(change.end)), change.text);
  if (!await vscode.workspace.applyEdit(edit)) throw Error('編集をファイルに反映できませんでした。');
}

/** @brief Register the editor using the regular workspace text document as the source of truth. */
function activate(context) {
  const documentQueues = new WeakMap();
  const provider = {
    async resolveCustomTextEditor(document, panel) {
      const dist = vscode.Uri.joinPath(context.extensionUri, 'dist');
      const webview = panel.webview;
      const nonce = randomBytes(18).toString('base64');
      const format = fileFormat(document.fileName);
      let executing = false, ready = false, disposed = false;
      webview.options = {enableScripts: true, localResourceRoots: [dist]};
      const asset = path => webview.asWebviewUri(vscode.Uri.joinPath(dist, path)).toString();
      const reply = (kind, request, extras) => webview.postMessage({kind, request, version: document.version, ...extras});
      /** @brief Send the authoritative contents and report unsupported Markdown without changing it. */
      async function publish(request) {
        try {
          await reply('document', request, {text: readProject(document.getText(), format)});
        } catch (error) {
          await reply('error', request, {text: String(error.message ?? error)});
        }
      }
      const changes = vscode.workspace.onDidChangeTextDocument(event => {
        if (ready && event.document === document && !executing && event.contentChanges.length) {
          void publish();
        }
      });
      const incoming = webview.onDidReceiveMessage(message => {
        const predecessor = documentQueues.get(document) ?? Promise.resolve();
        documentQueues.set(document, predecessor.then(async () => {
          if (disposed) return;
          executing = true;
          try {
            if (message.kind === 'ready') {
              ready = true;
              await publish();
            } else if (message.kind === 'edit') {
              await replaceProject(document, message.version, message.text);
              await reply('ack', message.request);
            } else if (message.kind === 'save') {
              if (document.version !== message.version || !await document.save()) throw Error('文書を保存できませんでした。');
              await reply('ack', message.request, {saved: true});
            } else if (message.kind === 'undo' || message.kind === 'redo') {
              if (!panel.active || document.version !== message.version) throw Error('文書が更新されたため操作を取り消しました。');
              await vscode.commands.executeCommand(message.kind);
              await publish(message.request);
            }
          } catch (error) {
            await reply('error', message.request, {text: String(error.message ?? error)});
          } finally {
            executing = false;
          }
        }).catch(error => console.error('sadamaru:', error)));
      });
      panel.onDidDispose(() => {
        disposed = true;
        incoming.dispose();
        changes.dispose();
      });
      const [html, preview] = await Promise.all(['index.html', 'preview.html'].map(path =>
        fs.readFile(vscode.Uri.joinPath(dist, path).fsPath, 'utf8')));
      // The opaque iframe inherits the Webview CSP. Permit the exact local renderer
      // bootstrap and its in-memory bundle without allowing arbitrary inline scripts.
      const bootstrap = preview.match(/<script>([\s\S]*?)<\/script>/)?.[1];
      if (!bootstrap) throw Error('Mermaidプレビューの起動コードが見つかりません。');
      const hash = createHash('sha256').update(bootstrap.replace(/\r\n?/g, '\n')).digest('base64');
      const csp = `default-src 'none'; script-src 'nonce-${nonce}' 'sha256-${hash}' ${webview.cspSource} blob:; style-src ${webview.cspSource} 'unsafe-inline'; img-src ${webview.cspSource} data: blob:; connect-src ${webview.cspSource}; frame-src ${webview.cspSource}; font-src ${webview.cspSource};`;
      const settings = `<meta name="sadamaru-format" content="${format === 'json' ? 'json' : 'source'}"><meta name="sadamaru-preview" content="${asset('preview.html')}"><meta name="sadamaru-bundle" content="${asset('vendor/mermaid-11.16.1/mermaid.min.js')}">`;
      webview.html = html.replace('<head>', `<head><meta http-equiv="Content-Security-Policy" content="${csp}">${settings}`)
        .replace(/<link[^>]*rel="manifest"[^>]*>/g, '')
        .replace(/(src|href)="\.\/([^"]+)"/g, (_, attribute, path) => `${attribute}="${asset(path)}"`)
        .replace(/<script /g, `<script nonce="${nonce}" `);
    },
  };
  context.subscriptions.push(vscode.window.registerCustomEditorProvider('sadamaru.editor', provider, {supportsMultipleEditorsPerDocument: true}));
}

module.exports = {activate, replaceProject};
