/** @file @brief View state and actions shared by the React workspace and drawing controller. */
import type {DiagramType, TransitionTable} from '../domain/model.ts';
import type {NoteTarget, TransitionNote} from './transition-notes.ts';

export type WorkspaceMode = 'diagram' | 'table' | 'mermaid';
export type WorkspaceMenu = 'shapeMenu' | 'edgeMenu' | 'exportMenu' | 'copyMenu';

export interface TableView {
  table: TransitionTable;
  notes: TransitionNote[];
  revision: string;
  readOnly: boolean;
}

export type StatusKind = "status" | "codeStatus" | "previewStatus";
type StatusMessages = Record<StatusKind,{text:string;error:boolean}>;

export interface ContextActions {
  well: boolean;
  duplicate: boolean;
  remove: boolean;
  route: boolean;
  straight: boolean;
}

/** @brief Renderable state only; geometry and the working document stay outside React. */
export interface WorkspaceView {
  mode: WorkspaceMode;
  tableAvailable: boolean;
  source: string;
  sourceDisabled: boolean;
  canUndo: boolean;
  canRedo: boolean;
  type: DiagramType | null;
  editable: boolean;
  canReset: boolean;
  canExportDrawing: boolean;
  canCopy: boolean;
  menu: WorkspaceMenu | null;
  edgeOp: string;
  context: ContextActions;
  table: TableView | null;
  messages:StatusMessages;
  saveWarning:boolean;
  recoveryAvailable:boolean;
}

export const initialContext: ContextActions = {well:false,duplicate:false,remove:false,route:false,straight:false};

export const initialWorkspace: WorkspaceView = {
  mode:'diagram',source:'',tableAvailable:false,sourceDisabled:true,canUndo:false,canRedo:false,
  type:null,editable:false,canReset:false,canExportDrawing:false,canCopy:false,menu:null,edgeOp:'-->',
  context:initialContext,table:null,saveWarning:false,recoveryAvailable:false,
  messages:{status:{text:"図形を選択して＋・Enterで連続作図",error:false},codeStatus:{text:"",error:false},previewStatus:{text:"",error:false}},
};

/** @brief Commands from the React shell into the active editor. */
export interface WorkspaceCommands {
  selectMode(mode: WorkspaceMode): void;
  changeSource(value: string): void;
  newDocument(): void;
  openDocument(file: File): Promise<void>;
  saveDocument(): void;
  exportJson(): void;
  exportSource(): void;
  exportRecovery(): void;
  exportCsv(): void;
  exportSvg(): void;
  copyText(format: 'json' | 'mermaid' | 'csv' | 'svg'): Promise<void>;
  printDocument(): void;
  zoomTo(scale: number): void;
  copyPng(): Promise<void>;
  undo(): void;
  redo(): void;
  changeType(type: DiagramType): void;
  zoomBy(factor: number): void;
  resetZoom(): void;
  fitDrawing(): void;
  resetLayout(): void;
  duplicate(): void;
  remove(): void;
  toggleRoute(): void;
  continueDrawing(): void;
  pickShape(kind: string): void;
  pickEdge(op: string): void;
  preserveInline(menu: WorkspaceMenu, kind?: string): boolean;
  toggleMenu(menu: WorkspaceMenu): void;
  closeMenus(): boolean;
  saveNote(target: NoteTarget, text: string, revision: string): void;
  layout(): void;
  dispose(): void;
}
