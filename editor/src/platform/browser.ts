/** @file @brief Browser recovery isolated by deployment path and writer ownership. */
import type {EditorHost} from './types.ts';

const LEGACY_KEY = 'modelium.next.v1';

/** @brief Recover old work, preserving the legacy slot for rollback. */
export function browserHost(): EditorHost {
  const key = 'sadamaru:editor:' + new URL('./', location.href).pathname;
  const events = new AbortController();
  let baseline: string | null = null;
  let snapshot: string | undefined;
  let writable = !navigator.locks;
  let blocked = false;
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
    if (!navigator.locks || blocked) return;
    void navigator.locks.request(key, {ifAvailable: true}, async lock => {
      if (events.signal.aborted) return;
      if (!lock) {
        blocked = true;
        callbacks.conflict();
        return;
      }
      writable = true;
      persist();
      await new Promise<void>(resolve => { releaseWriter = resolve; });
    }).catch(() => callbacks.conflict());
  }

  /** @brief Release the writer when the page is cached or closed. */
  function release() {
    if (releaseWriter) {
      writable = false;
      releaseWriter();
      releaseWriter = undefined;
    }
  }

  return {
    mode: 'browser',
    start(target) {
      callbacks = target;
      try {
        baseline = localStorage.getItem(key);
        const text = baseline ?? localStorage.getItem(LEGACY_KEY);
        if (text) {
          target.load(text);
        }
      } catch {
        blocked = true;
        target.status('以前の自動保存を保護しています。JSONで保存してください。', true);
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
    update(text) {
      snapshot = text;
      persist();
    },
    dispose() {
      events.abort();
      release();
    },
  };
}
