/** @file @brief Browser recovery isolated by deployment path and writer ownership. */
import {readProject} from '../domain/project.ts';
import type {EditorHost} from './types.ts';

const LEGACY_KEY = 'modelium.next.v1';

/** @brief Recover old work, preserving the legacy slot for rollback. */
export function browserHost(): EditorHost {
  const path = new URL('./', location.href).pathname;
  const key = 'sadamaru:editor:' + path;
  const events = new AbortController();
  let baseline: string | null = null;
  let snapshot: string | undefined;
  let recoveryOriginal: string | undefined;
  let writable = !navigator.locks;
  let blocked = false;
  let declinedRecovery = false;
  let initialSnapshot: string | undefined;
  let writerRequest: symbol | undefined;
  let releaseWriter: (() => void) | undefined;
  let callbacks: Parameters<EditorHost['start']>[0];

  /** @brief Write only when this view still owns the loaded document slot. */
  function persist() {
    if (!writable || blocked || snapshot === undefined || snapshot === baseline) return;
    try {
      if (localStorage.getItem(key) !== baseline) {
        blocked = true;
        callbacks.conflict();
        return;
      }
      localStorage.setItem(key, snapshot);
      baseline = snapshot;
    } catch {
      callbacks.status('自動保存できません。JSONで保存してください。', true);
    }
  }

  /** @brief Hold the writer lock while this page is active. */
  function acquireLock() {
    if (!navigator.locks || blocked || writerRequest) return;
    // A delayed result must not affect the next visit after a history restore.
    const request = Symbol();
    writerRequest = request;
    void navigator.locks.request(key, {ifAvailable: true}, async lock => {
      if (writerRequest !== request || blocked) return;
      if (!lock) {
        blocked = true;
        callbacks.conflict();
        return;
      }
      writable = true;
      persist();
      await new Promise<void>(resolve => { releaseWriter = resolve; });
    }).catch(() => {
      if (writerRequest !== request || blocked) return;
      blocked = true;
      callbacks.conflict();
    });
  }

  /** @brief Release the writer when the page is cached or closed. */
  function release() {
    writerRequest = undefined;
    if (releaseWriter) {
      writable = false;
      releaseWriter();
      releaseWriter = undefined;
    }
  }

  /** @brief Retain a recovery record if validation drops any saved data.
   * @param [in] raw Original browser record.
   */
  function loadRecovery(raw: string) {
    recoveryOriginal = raw;
    const value = JSON.parse(raw);
    const safe = readProject(value);
    for (const field of ['positions', 'labels', 'routes', 'transitionNotes'] as const) {
      if (value[field] !== undefined && !containsSavedFields(value[field], safe[field] ?? [])) {
        blocked = true;
      }
    }
    callbacks.load(raw);
    if (!blocked) recoveryOriginal = undefined;
    else callbacks.status('復元した図面に欠落があります。元の自動保存データを保護しています。', true);
  }

  return {
    mode: 'browser',
    /** @brief Decode a supported local file without replacing invalid bytes.
     * @param [in] file Selected file.
     * @return UTF-8 text.
     */
    async readFile(file) {
      if (file.size > 2_000_000) throw Error('ファイルが大きすぎます。');
      return new TextDecoder('utf-8', {fatal: true}).decode(await file.arrayBuffer());
    },
    /** @brief Export local data through the browser's download UI.
     * @param [in] name Suggested filename.
     * @param [in] mimeType Content type.
     * @param [in] text File contents.
     */
    exportFile(name, mimeType, text) {
      const url = URL.createObjectURL(new Blob([text], {type: mimeType}));
      const link = document.createElement('a');
      link.href = url;
      link.download = name;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    },
    start(target) {
      callbacks = target;
      try {
        baseline = localStorage.getItem(key);
        if (baseline !== null) {
          loadRecovery(baseline);
        } else {
          const previous = localStorage.getItem(LEGACY_KEY);
          if (previous !== null) {
            const originalPath = location.hostname === 'chuta2323.github.io' ? '/sadamaru/' : '/';
            if (path === originalPath || window.confirm('旧版の保存図面を、この配信先に復元しますか？')) {
              loadRecovery(previous);
            } else {
              declinedRecovery = true;
            }
          }
        }
      } catch {
        blocked = true;
        target.status('以前の自動保存を保護しています。', true);
      }
      window.addEventListener('storage', event => {
        if (event.storageArea === localStorage && (event.key === null || event.key === key) && localStorage.getItem(key) !== baseline) {
          blocked = true;
          target.conflict();
        }
      }, {signal: events.signal});
      window.addEventListener('pagehide', release, {signal: events.signal});
      window.addEventListener('pageshow', event => {
        if (event.persisted) acquireLock();
      }, {signal: events.signal});
      acquireLock();
    },
    recoveryOriginal: () => recoveryOriginal,
    update(text) {
      if (declinedRecovery) {
        initialSnapshot ??= text;
        if (text === initialSnapshot) return;
        declinedRecovery = false;
      }
      snapshot = text;
      persist();
    },
    dispose() {
      events.abort();
      release();
    },
  };
}

/** @brief Verify that normalization retained all fields supplied by the saved document.
 * @param [in] original Value in the original record.
 * @param [in] restored Value available in the editor.
 * @retval true All supplied values are still present.
 * @retval false A supplied value was modified or dropped.
 */
function containsSavedFields(original: unknown, restored: unknown): boolean {
  if (original === restored) return true;
  if (!original || !restored || typeof original !== 'object' || typeof restored !== 'object') return false;
  if (Array.isArray(original) !== Array.isArray(restored)) return false;
  return Object.entries(original).every(([key, value]) =>
    Object.hasOwn(restored, key) && containsSavedFields(value, (restored as Record<string, unknown>)[key]));
}
