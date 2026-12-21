/** @file @brief Verify workspace edits, save, undo and redo inside VS Code. */
'use strict';
const assert = require('node:assert/strict');
const vscode = require('vscode');
const {chromium} = require('@playwright/test');
const {setTimeout: delay} = require('node:timers/promises');
const {replaceProject, fileFormat, readProject} = require('../extension/extension.cjs');

/** @brief Wait for a condition inside the isolated test process. */
async function waitFor(check, message, timeout = 20000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const result = await check();
    if (result) return result;
    await delay(100);
  }
  throw Error(message);
}

/** @brief Verify real clicks, preview and save through the installed Webview bridge. */
async function verifyWebview(folder) {
  const uri = vscode.Uri.joinPath(folder, 'actual-webview.json');
  const before = {version:3, source:'flowchart TD\n A[BeforeWebview]', positions:{}, labels:{}, routes:{}};
  await vscode.workspace.fs.writeFile(uri, Buffer.from(JSON.stringify(before)));
  const browser = await chromium.connectOverCDP('http://127.0.0.1:' + process.env.SADAMARU_TEST_DEBUG_PORT);
  try {
    await vscode.commands.executeCommand('vscode.openWith', uri, 'sadamaru.editor');
    const frame = await waitFor(async () => {
      for (const context of browser.contexts()) {
        for (const page of context.pages()) {
          for (const candidate of page.frames()) {
            if (await candidate.locator('#canvas').getByText('BeforeWebview', {exact:true}).isVisible().catch(() => false)) return candidate;
          }
        }
      }
    }, 'VS CodeのWebviewに図面が表示されません。');
    await frame.locator('#mermaidMode').click({timeout:10000});
    await frame.locator('#source').fill('flowchart TD\n A[AfterWebview]');
    await frame.locator('#hostSave').click({timeout:10000});
    await waitFor(async () => {
      const document = vscode.workspace.textDocuments.find(item => item.uri.toString() === uri.toString());
      if (!document || document.isDirty || !document.getText().includes("AfterWebview")) return false;
      const content = Buffer.from(await vscode.workspace.fs.readFile(uri)).toString();
      return JSON.parse(content).source.includes('AfterWebview');
    }, 'Webviewの保存がファイルに反映されません。');
    const preview = frame.frameLocator('#official');
    try {
      await preview.locator('svg').getByText('AfterWebview', {exact:true}).waitFor({timeout:22000});
    } catch (error) {
      console.error('Preview status:', await frame.locator('#previewStatus').textContent(),
        'iframe:', await preview.locator('#error').textContent({timeout:1000}).catch(() => '(unavailable)'));
      throw error;
    }
    await frame.locator('#undo').click({timeout:10000});
    await waitFor(async () => (await frame.locator('#source').inputValue()).includes('BeforeWebview'), 'WebviewのUndoが反映されません。');
    await frame.locator('#redo').click({timeout:10000});
    await waitFor(async () => (await frame.locator('#source').inputValue()).includes('AfterWebview'), 'WebviewのRedoが反映されません。');
    console.log('PASS actual VS Code Webview diagram, Mermaid preview, save, undo and redo');
  } finally {
    await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
    await browser.close();
  }
}

/** @brief Exercise the adapter against actual files and the standard history actions. */
async function run() {
  const extension = vscode.extensions.getExtension('chuta2323.sadamaru-editor');
  assert.ok(extension);
  await extension.activate();
  const folder = vscode.workspace.workspaceFolders[0].uri;
  const fixtures = {
    'diagram.json': JSON.stringify({version:3, source:'flowchart TD\n A --> B', positions:{A:{x:80,y:60}}, labels:{},routes:{},aux:{keep:true}}, null, 2) + '\n',
    'diagram.mmd': 'flowchart TD\n A --> B\n',
    'notes.md': '# Design\n\n```mermaid\nflowchart TD\n A --> B\n```\n\nNotes.\n',
  };
  for (const [name, before] of Object.entries(fixtures)) {
    const uri = vscode.Uri.joinPath(folder, name);
    await vscode.workspace.fs.writeFile(uri, Buffer.from(before));
    await vscode.commands.executeCommand('vscode.openWith', uri, 'sadamaru.editor');
    const document = await vscode.workspace.openTextDocument(uri);
    const version = document.version;
    const model = JSON.parse(readProject(before, fileFormat(name)));
    model.source = model.source.replace('A --> B', 'A --> C');
    await replaceProject(document, version, JSON.stringify(model));
    const after = document.getText();
    assert.equal(after, before.replace('A --> B', 'A --> C'));
    assert.ok(document.isDirty);
    await assert.rejects(() => replaceProject(document, version, JSON.stringify(model)), /別のエディター/);
    await vscode.commands.executeCommand('undo');
    assert.equal(document.getText(), before);
    await vscode.commands.executeCommand('redo');
    assert.equal(document.getText(), after);
    await vscode.commands.executeCommand('workbench.action.files.save');
    assert.equal(Buffer.from(await vscode.workspace.fs.readFile(uri)).toString(), after);
    await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
    console.log('PASS VS Code ' + name + ' edit/undo/redo/save');
  }
  await verifyWebview(folder);
}
module.exports = {run};
