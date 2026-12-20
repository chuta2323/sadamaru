/** @file @brief Host boundary for the shared diagram editor. */

/** @brief Host actions available to the existing diagram controller. */
export interface EditorHost {
  mode: 'browser' | 'vscode';
  format?: 'json' | 'source';
  start(callbacks: {load: (text: string) => void; status: (message: string, error?: boolean) => void; conflict: () => void}): void;
  update(snapshot: string): void;
  save?(): void;
  history?(direction: 'undo' | 'redo'): void;
  dispose(): void;
}
