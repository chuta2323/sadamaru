/** @file @brief Exercise delayed Web Locks callbacks across browser history navigation. */
import assert from 'node:assert/strict';
import test from 'node:test';
import {browserHost} from '../src/platform/browser.ts';

test('only the restored page may acquire the autosave lock after pagehide', () => {
  const requests = [];
  const records = new Map();
  const key = 'sadamaru:editor:/test/';
  let conflicts = 0;
  const page = new EventTarget();
  Object.assign(globalThis, {
    window: page,
    location: new URL('https://example.org/test/'),
    localStorage: {
      getItem: name => records.get(name) ?? null,
      setItem: (name, value) => records.set(name, value),
    },
  });
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: {request: (name, options, callback) => new Promise(resolve => {
      requests.push(lock => resolve(callback(lock)));
    })},
  });

  const host = browserHost();
  try {
    host.start({conflict: () => { ++conflicts; }, status: assert.fail, load: assert.fail});
    host.update('first');
    page.dispatchEvent(new Event('pagehide'));
    page.dispatchEvent(Object.assign(new Event('pageshow'), {persisted: true}));
    assert.equal(requests.length, 2);
    requests[0]({});
    assert.equal(records.has(key), false);
    requests[1]({});
    assert.equal(records.get(key), 'first');

    page.dispatchEvent(new Event('pagehide'));
    host.update('second');
    assert.equal(records.get(key), 'first');
    page.dispatchEvent(Object.assign(new Event('pageshow'), {persisted: true}));
    page.dispatchEvent(new Event('pagehide'));
    requests[2](null);
    assert.equal(conflicts, 0);

    page.dispatchEvent(Object.assign(new Event('pageshow'), {persisted: true}));
    records.set(key, 'other tab');
    assert.equal(requests.length, 4);
    requests[3]({});
    assert.equal(conflicts, 1);
    assert.equal(records.get(key), 'other tab');
  } finally {
    host.dispose();
    delete navigator.locks;
    delete globalThis.window;
    delete globalThis.location;
    delete globalThis.localStorage;
  }
});
