/** @file @brief Host boundary for the shared diagram editor. */

/** @brief Host actions available to the existing diagram controller. */
export interface EditorHost {
  mode: 'browser' | 'vscode';
  format?: 'json' | 'source';
  start(callbacks: {load: (text: string) => void; status: (message: string, error?: boolean) => void; conflict: () => void}): void;
  update(snapshot: string): void;
  readFile?(file: File): Promise<string>;
  exportFile(name: string, mimeType: string, text: string): void;
  recoveryOriginal?(): string | undefined;
  save?(): void;
  history?(direction: 'undo' | 'redo'): void;
  dispose(): void;
}
