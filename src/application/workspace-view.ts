/** @file @brief View state and actions shared by the React workspace and drawing controller. */

/** @brief Available views of the same saved diagram. */
export type WorkspaceMode = 'diagram' | 'table' | 'mermaid';

/** @brief Editor state needed by the React tabs and source field. */
export interface WorkspaceView {
  mode: WorkspaceMode;
  tableAvailable: boolean;
  source: string;
  sourceDisabled: boolean;
  canUndo: boolean;
  canRedo: boolean;
}

/** @brief Commands from the React shell into the active editor session. */
export interface WorkspaceCommands {
  selectMode(mode: WorkspaceMode): void;
  changeSource(value: string): void;
  newDocument(): void;
  openDocument(file: File): Promise<void>;
  saveDocument(): void;
  exportJson(): void;
  undo(): void;
  redo(): void;
  dispose(): void;
}
