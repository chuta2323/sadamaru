/** @file @brief Bind the shared editor to VS Code TextDocument, save and undo commands. */
import * as vscode from 'vscode';
import * as fs from 'node:fs/promises';
import {basename} from 'node:path';
import {createHash, randomBytes} from 'node:crypto';
import {fileFormat, readProject, writeProject, changedRange} from './document.ts';

/** @brief Apply a version-checked edit as one VS Code workspace operation. */
export async function replaceProject(document: vscode.TextDocument, expected: number, project: unknown) {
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
export function activate(context: vscode.ExtensionContext) {
  const documentQueues = new WeakMap<vscode.TextDocument, Promise<void>>();
  const provider: vscode.CustomTextEditorProvider = {
    async resolveCustomTextEditor(document, panel) {
      const dist = vscode.Uri.joinPath(context.extensionUri, 'dist');
      const webview = panel.webview;
      const nonce = randomBytes(18).toString('base64');
      const format = fileFormat(document.fileName);
      let executing = false, ready = false, disposed = false;
      webview.options = {enableScripts: true, localResourceRoots: [dist]};
      const asset = (path: string) => webview.asWebviewUri(vscode.Uri.joinPath(dist, path)).toString();
      const reply = (kind: string, request?: number, extras?: Record<string, unknown>) => webview.postMessage({kind, request, version: document.version, ...extras});
      /** @brief Send the authoritative contents and report unsupported Markdown without changing it. */
      async function publish(request?: number) {
        try {
          await reply('document', request, {text: readProject(document.getText(), format)});
        } catch (error) {
          await reply('error', request, {text: error instanceof Error ? error.message : String(error)});
        }
      }
      const changes = vscode.workspace.onDidChangeTextDocument(event => {
        if (ready && event.document === document && !executing && event.contentChanges.length) {
          void publish();
        }
      });
      /** @brief Save a generated file using the native file dialog.
       * @param [in] name Suggested filename from the editor.
       * @param [in] text Generated file contents.
       */
      async function exportFile(name: unknown, text: unknown) {
        const names = ['sadamaru.json', 'sadamaru.mmd', 'sadamaru.svg', 'state-transitions.csv'];
        if (typeof name !== 'string' || !names.includes(name) || typeof text !== 'string' || text.length > 12_000_000) {
          throw Error('書き出し内容が上限を超えたか、形式が正しくありません。');
        }
        const parent = vscode.Uri.joinPath(document.uri, '..');
        const target = await vscode.window.showSaveDialog({defaultUri: vscode.Uri.joinPath(parent, name)});
        if (!target) return;
        const open = vscode.workspace.textDocuments.some(file => file.uri.toString() === target.toString());
        if (open) throw Error('開いているファイルとは別の保存先を選択してください。');
        await vscode.workspace.fs.writeFile(target, Buffer.from(text, 'utf8'));
        await reply('exportStatus', undefined, {text: basename(target.path) + ' に書き出しました。'});
      }

      const incoming = webview.onDidReceiveMessage(message => {
        if (message?.kind === 'export') {
          void exportFile(message.name, message.text).catch(error =>
            reply('exportStatus', undefined, {text: String(error), error: true}));
          return;
        }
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
            await reply('error', message.request, {text: error instanceof Error ? error.message : String(error)});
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

export {fileFormat, readProject};
