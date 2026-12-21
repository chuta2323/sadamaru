/** @file @brief Own the working document, source draft, history and persistence boundary. */
import {detectType, example, parse, serialize, type Graph} from "../domain/model.ts";
import {MAX_SOURCE, readProject, writeProject, type Project} from "../domain/project.ts";
import {remapRelations} from "../domain/relation-geometry.ts";
import {reconcileTransitionNotes, updateTransitionNote, type NoteTarget} from "./transition-notes.ts";
import type {Point} from "../domain/layout.ts";
import type {EditorHost} from "../platform/types.ts";

const MAX_HISTORY = 50;

interface SessionView {
  refresh(parsed?: Graph | null, error?: unknown): void;
  changed(): void;
  sourceError(message: string): void;
  editError(error: unknown): void;
}

/** @brief Create an empty document with independent geometry maps. */
export function emptyProject(source = example("flow")): Project {
  return {source,positions:Object.create(null),labels:Object.create(null),routes:Object.create(null)};
}

/** @brief Document operations shared by all editing surfaces and both host environments. */
export class EditorSession {
  private current = emptyProject();
  private draft = this.current.source;
  private lastValidGraph: Graph | null = null;
  private undoStack: string[] = [];
  private redoStack: string[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private loading = false;
  private awaiting: boolean;
  private acknowledged = "";
  private sent = "";
  private readonly hosted: boolean;

  private readonly host: EditorHost;
  private readonly ui: SessionView;

  constructor(host: EditorHost, ui: SessionView) {
    this.host = host;
    this.ui = ui;
    this.hosted = host.mode === "vscode";
    this.awaiting = this.hosted;
  }

  /** @brief Live document for synchronous drawing mutations; commit at gesture end. */
  get document() { return this.current; }
  get source() { return this.draft; }
  get awaitingFile() { return this.awaiting; }
  get canUndo() { return !this.awaiting && (this.hosted || this.undoStack.length > 0); }
  get canRedo() { return !this.awaiting && (this.hosted || this.redoStack.length > 0); }

  snapshot() { return writeProject(this.current); }

  /** @brief Retain the last valid graph while an invalid source draft is being edited. */
  recordGraph(graph: Graph) { this.lastValidGraph = graph; }

  /** @brief A source edit is one transaction even when multiple input events occur. */
  changeSource(value: string) {
    this.draft = value;
    this.ui.changed();
    this.cancelTimer();
    this.timer = setTimeout(() => { this.timer = null; this.flush(); }, 220);
  }

  private cancelTimer() {
    if (this.timer !== null) { clearTimeout(this.timer); this.timer = null; }
  }

  /** @brief Record a changed browser document; VS Code alone owns its history. */
  remember(before: string) {
    if (this.hosted || before === this.snapshot()) return;
    this.undoStack.push(before);
    if (this.undoStack.length > MAX_HISTORY) this.undoStack.shift();
    this.redoStack = [];
  }

  /** @brief Pass the current document to the host, never echo during an authoritative load. */
  persist() {
    if (this.loading || this.awaiting) return;
    const value = this.snapshot();
    if (!this.hosted || this.sent !== value) {
      this.sent = value;
      this.host.update(value);
    }
  }

  /** @brief Commit pending source before a conflicting action, preserving invalid source. */
  flush() {
    this.cancelTimer();
    if (this.awaiting || this.draft === this.current.source) return;
    const before = this.snapshot(), oldType = detectType(this.current.source), newType = detectType(this.draft);
    if (this.draft.length > MAX_SOURCE) {
      this.ui.sourceError("コードは10万文字までです。");
      this.draft = this.current.source;
      this.ui.changed();
      return;
    }
    this.current.source = this.draft;
    if (oldType && newType && oldType !== newType) {
      this.current.positions = Object.create(null);
      this.current.labels = Object.create(null);
      this.current.routes = Object.create(null);
    }
    let next: Graph | null = null, parseError: unknown = null;
    try { next = parse(this.current.source); } catch (error) { parseError = error; }
    if (next) {
      this.reconcileNotes(next);
      if (this.lastValidGraph?.type === next.type) {
        Object.assign(this.current, remapRelations(this.lastValidGraph, next, this.current));
      } else {
        this.current.labels = Object.create(null);
        this.current.routes = Object.create(null);
      }
    }
    this.remember(before);
    this.ui.refresh(next, parseError);
  }

  /** @brief Validate a GUI operation and roll back the entire document on rejection. */
  edit(graph: Graph, positions: () => Iterable<[string, Point]>, change: (graph: Graph) => void, rollbackView: () => void) {
    if (this.awaiting) return false;
    const before = this.snapshot(), next = structuredClone(graph);
    try {
      for (const [id,r] of positions()) {
        if (!Object.hasOwn(this.current.positions,id)) this.current.positions[id] = {x:r.x,y:r.y};
      }
      change(next);
      const code = serialize(next), parsed = parse(code);
      if (parsed.nodes.length !== next.nodes.length || parsed.edges.length !== next.edges.length) {
        throw Error("Mermaidに変換できない図形・接続があります。");
      }
      this.current.source = code;
      this.draft = code;
      this.reconcileNotes(parsed);
      this.remember(before);
      this.ui.refresh(parsed);
      return true;
    } catch (error) {
      this.rollback(before);
      this.draft = this.current.source;
      rollbackView();
      this.ui.refresh();
      this.ui.editError(error);
      return false;
    }
  }

  /** @brief Restore uncommitted geometry; the caller redraws without recording history. */
  rollback(before: string) { this.current = readProject(JSON.parse(before)); }

  /** @brief Replace the working document and keep the previous snapshot in browser history. */
  replace(next: Project) {
    const before = this.snapshot();
    this.setDocument(next);
    this.remember(before);
  }

  private setDocument(next: Project) {
    this.current = next;
    this.lastValidGraph = null;
    this.draft = next.source;
  }

  /** @brief Use browser snapshots or delegate to VS Code's standard history. */
  restore(direction: "undo" | "redo", finishInline: () => void, resetView: () => void) {
    this.flush();
    if (this.hosted) {
      finishInline();
      this.host.history?.(direction);
      return;
    }
    const from = direction === "undo" ? this.undoStack : this.redoStack;
    const to = direction === "undo" ? this.redoStack : this.undoStack;
    if (!from.length) return;
    to.push(this.snapshot());
    this.setDocument(readProject(JSON.parse(from.pop()!)));
    resetView();
    this.ui.refresh();
  }

  /** @brief Accept host data only when it cannot overwrite pending hosted input. */
  load(text: string, hasPendingInteraction: boolean, refresh: () => void) {
    const next = readProject(JSON.parse(text));
    if (this.hosted && this.acknowledged && (this.draft !== this.current.source || hasPendingInteraction)) {
      throw Error("まだ確定していない入力があります。");
    }
    this.loading = true;
    try {
      this.awaiting = false;
      this.acknowledged = text;
      this.setDocument(next);
      this.sent = this.snapshot();
      refresh();
    } finally { this.loading = false; }
  }

  /** @brief Apply one table note if its original document revision is still current. */
  saveNote(target: NoteTarget, text: string, revision: string) {
    const before = this.snapshot();
    if (revision !== before) throw Error("図面が更新されました。補足を開き直してください。");
    const notes = updateTransitionNote(this.current.transitionNotes ?? [], target, text);
    if (notes.length) this.current.transitionNotes = notes;
    else delete this.current.transitionNotes;
    this.remember(before);
    this.persist();
  }

  private reconcileNotes(next: Graph) {
    if (this.current.transitionNotes?.length) {
      this.current.transitionNotes = reconcileTransitionNotes(this.current.transitionNotes, next);
    }
  }

  dispose() { this.cancelTimer(); }
}
