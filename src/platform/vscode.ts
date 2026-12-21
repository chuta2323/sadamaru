/** @file @brief Serialize edits to the VS Code TextDocument and retain conflicting work for export. */
import type {EditorHost} from './types.ts';

declare function acquireVsCodeApi(): {postMessage: (message: unknown) => void};

/** @brief Create a version-aware editor session without a second undo history. */
export function vscodeHost(): EditorHost {
  const api = acquireVsCodeApi();
  let version: number | undefined;
  let request = 0;
  let pending: number | undefined;
  let latest = '';
  let blocked = false;
  let callbacks: Parameters<EditorHost['start']>[0];
  const queue: {kind: 'edit' | 'save' | 'undo' | 'redo'; text?: string}[] = [];

  /** @brief Send the next operation after the previous request is acknowledged. */
  function drain() {
    if (version === undefined || pending !== undefined || blocked) return;
    const operation = queue.shift();
    if (!operation) return;
    pending = ++request;
    api.postMessage({...operation, version, request: pending});
  }

  /** @brief Keep local work available for export if the authoritative file changed. */
  function conflict(message: string) {
    blocked = true;
    queue.length = 0;
    callbacks.status(message + ' 編集中の図面はエクスポートからJSONで保存できます。', true);
  }

  /** @brief Receive authoritative snapshots or acknowledgements. */
  function receive(event: MessageEvent) {
    const message = event.data;
    if (!message) return;
    if (message.kind === 'exportStatus' && typeof message.text === 'string') {
      callbacks.status(message.text, Boolean(message.error));
      return;
    }
    if (typeof message.version !== 'number') return;
    if (message.kind === 'error' && (version === undefined || message.request === pending)) {
      conflict(String(message.text));
      return;
    }
    if (message.kind === 'ack' && message.request === pending) {
      version = message.version;
      pending = undefined;
      if (message.saved) {
        callbacks.status('保存しました。');
      }
      drain();
      return;
    }
    if (message.kind !== 'document' || typeof message.text !== 'string' || blocked) return;
    if (version !== undefined && message.version < version) return;
    if (message.request === pending && pending !== undefined) {
      pending = undefined;
    } else if (pending !== undefined || queue.length) {
      conflict('外部で文書が変更されたため、上書きを停止しました。');
      return;
    }
    version = message.version;
    try {
      latest = message.text;
      callbacks.load(message.text);
    } catch {
      conflict('文書を開けませんでした。元のファイルは保持されています。');
    }
    drain();
  }

  return {
    mode: 'vscode',
    format: document.querySelector<HTMLMetaElement>('meta[name="sadamaru-format"]')?.content === 'source' ? 'source' : 'json',
    start(target) {
      callbacks = target;
      window.addEventListener('message', receive);
      api.postMessage({kind: 'ready'});
    },
    update(text) {
      if (version === undefined || blocked || text === latest) return;
      latest = text;
      queue.push({kind: 'edit', text});
      drain();
    },
    /** @brief Request the native save dialog alongside the open document.
     * @param [in] name Suggested filename.
     * @param [in] _mimeType Media type used by the browser host.
     * @param [in] text File contents.
     */
    exportFile(name, _mimeType, text) {
      api.postMessage({kind: 'export', name, text});
    },
    save() {
      queue.push({kind: 'save'});
      drain();
    },
    history(direction) {
      queue.push({kind: direction});
      drain();
    },
    dispose() {
      window.removeEventListener('message', receive);
      queue.length = 0;
      blocked = true;
    },
  };
}
