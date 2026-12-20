/** @file @brief Check filename formats and lossless editing outside Mermaid blocks. */
import assert from 'node:assert/strict';
import test from 'node:test';
import {fileFormat, readProject, writeProject, changedRange} from '../extension/document.cjs';

test('Markdown changes preserve all surrounding content and CRLF', () => {
  const original = '# 設計\r\n\r\n```mermaid\r\nflowchart TD\r\n A --> B\r\n```\r\n\r\n注記\r\n';
  const project = JSON.parse(readProject(original, 'markdown'));
  project.source = 'flowchart TD\n A --> C\n';
  const updated = writeProject(original, 'markdown', JSON.stringify(project));
  assert.equal(updated, original.replace('A --> B', 'A --> C'));
  const range = changedRange(original, updated);
  assert.equal(original.slice(0,range.start)+range.text+original.slice(range.end), updated);
});

test('Markdown ignores Mermaid-like fences inside code and refuses ambiguous or unsafe edits', () => {
  const fenced = '~~~~text\n```mermaid\nnot code\n```\n~~~~\n\n```mermaid\nflowchart TD\n```\n';
  assert.equal(JSON.parse(readProject(fenced, 'markdown')).source, 'flowchart TD\n');
  assert.throws(() => readProject(fenced + '```mermaid\nflowchart TD\n```\n', 'markdown'));
  assert.throws(() => writeProject(fenced, 'markdown', JSON.stringify({version:3,source:'flowchart TD\n```\n'})));
});

test('JSON retains routes, notes and auxiliary fields', () => {
  const drawing = {version:3,source:'stateDiagram-v2\n A --> B',positions:{A:{x:1,y:2}},routes:{e0:{mode:'straight'}},
    transitionNotes:[{from:'A',event:'go',stateName:'A',text:'手順',detached:false}],extra:{value:7}};
  assert.deepEqual(JSON.parse(writeProject('', 'json', JSON.stringify(drawing))), drawing);
  assert.equal(fileFormat('one.MD'), 'markdown');
  assert.equal(fileFormat('one.mmd'), 'mermaid');
});
