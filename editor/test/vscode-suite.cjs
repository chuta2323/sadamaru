/** @file @brief Verify workspace edits, save, undo and redo inside VS Code. */
'use strict';
const assert = require('node:assert/strict');
const vscode = require('vscode');
const {replaceProject} = require('../extension/extension.cjs');
const {fileFormat, readProject} = require('../extension/document.cjs');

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
    await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
    console.log('PASS VS Code ' + name + ' edit/undo/redo/save');
  }
}
module.exports = {run};
