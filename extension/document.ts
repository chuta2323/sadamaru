/** @file @brief Loss-aware document conversion for the VS Code text file host. */

/** @brief Locate the sole Mermaid fenced block without interpreting fences inside another block. */
/** @brief Positions and markers for the supported Markdown code block. */
interface Fence {
  marker: string;
  start: number;
  eol: string;
  mermaid: boolean;
}

type FileFormat = 'markdown' | 'mermaid' | 'json';

function mermaidBlock(text: string) {
  const matches = [];
  let offset = 0;
  let fence: Fence | undefined;
  for (const line of text.match(/[^\r\n]*(?:\r\n|\r|\n|$)/g) ?? []) {
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})([^\r\n]*)(\r\n|\r|\n|$)$/);
    if (marker && fence && marker[1][0] === fence.marker[0] && marker[1].length >= fence.marker.length && !marker[2].trim()) {
      if (fence.mermaid) matches.push({...fence, end: offset});
      fence = undefined;
    } else if (marker && !fence) {
      fence = {marker: marker[1], start: offset + line.length, eol: marker[3] || '\n', mermaid: /^mermaid\s*$/i.test(marker[2].trim())};
    }
    offset += line.length;
  }
  if (matches.length !== 1 || fence?.mermaid) throw Error('Markdownファイルは閉じたMermaidコードブロックを1つ含む必要があります。');
  return matches[0];
}

/** @brief Identify the supported filename formats without registering a proprietary suffix. */
export function fileFormat(filename: string): FileFormat {
  return /\.md$/i.test(filename) ? 'markdown' : /\.(mmd|mermaid)$/i.test(filename) ? 'mermaid' : 'json';
}

/** @brief Project file text into the editor's version-3 document model. */
export function readProject(text: string, format: FileFormat) {
  if (format === 'json') return text;
  const block = format === 'markdown' ? mermaidBlock(text) : undefined;
  const source = (block ? text.slice(block.start, block.end) : text).replace(/\r\n?/g, '\n');
  return JSON.stringify({version: 3, source, positions: {}, labels: {}, routes: {}});
}

/** @brief Update the source while preserving all text outside the Markdown fence. */
export function writeProject(original: string, format: FileFormat, project: unknown) {
  if (typeof project !== 'string' || project.length > 2_000_000) throw Error('図面ファイルのサイズが上限を超えています。');
  const parsed = JSON.parse(project);
  if (parsed?.version !== 3 || typeof parsed.source !== 'string' || parsed.source.length > 100_000) {
    throw Error('図面の形式が正しくありません。');
  }
  if (format === 'json') return JSON.stringify(parsed, null, 2) + '\n';
  if (format === 'mermaid') return original.includes('\r\n') ? parsed.source.replace(/\r?\n/g, '\r\n') : parsed.source;
  const block = mermaidBlock(original);
  const body = parsed.source.replace(/\r\n?|\n/g, block.eol);
  const closing = block.marker[0];
  const wouldClose = new RegExp('^ {0,3}' + closing + '{' + block.marker.length + ',}[ \\t]*$', 'm');
  if (wouldClose.test(body)) throw Error('Mermaidの内容とMarkdownのフェンスが競合しています。Markdown側でフェンスを調整してください。');
  const updated = body && !/[\r\n]$/.test(body) ? body + block.eol : body;
  return original.slice(0, block.start) + updated + original.slice(block.end);
}

/** @brief Return the smallest single text replacement without splitting a CRLF line ending. */
export function changedRange(before: string, after: string) {
  let start = 0, common = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  while (common < before.length - start && common < after.length - start &&
         before[before.length - common - 1] === after[after.length - common - 1]) common++;
  if (before[start - 1] === '\r' && before[start] === '\n') start--;
  if (before[before.length - common - 1] === '\r' && before[before.length - common] === '\n') common--;
  return {start, end: before.length - common, text: after.slice(start, after.length - common)};
}
