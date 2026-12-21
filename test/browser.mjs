/** @file @brief Run the existing editor behavior suite against the new build and test the shared Webview. */
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {extname, resolve, sep} from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {chromium} from 'playwright';
import {verifyPhase8} from './phase8-regression.mjs';
import {measureBaseline} from './phase8-baseline.mjs';
import {verifyLifecycle} from './phase8-lifecycle.mjs';

const ROOT = resolve('dist');
const URL_BASE = 'http://127.0.0.1:8765';
const TYPES = {'.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.webmanifest':'application/manifest+json', '.png':'image/png'};
const rendererRequests = [];
const server = createServer(async (request, response) => {
  try {
    const pathname = new URL(request.url, URL_BASE).pathname;
    if (pathname.endsWith('/mermaid.min.js')) {
      rendererRequests.push(pathname);
    }
    const path = pathname.replace(/^\/(?:one|two)\//, '/');
    const target = resolve(ROOT, '.' + path, ...(path.endsWith('/') ? ['index.html'] : []));
    if (!target.startsWith(ROOT + sep) || path.endsWith('/web.config')) throw Error();
    const body = await readFile(target);
    response.writeHead(200, {'Content-Type': TYPES[extname(target)] ?? 'application/octet-stream', 'Cache-Control':'no-cache'});
    response.end(body);
  } catch {
    response.writeHead(404).end();
  }
});
server.listen(8765, '127.0.0.1');
await once(server, 'listening');

try {
  const suite = new URL('./offline-editor.mjs', import.meta.url);
  const child = spawn(process.execPath, [fileURLToPath(suite)], {stdio:'inherit'});
  const [code] = await once(child, 'exit');
  assert.equal(code, 0, 'existing diagram, layout, exports, offline and recovery behaviors');

  const browser = await chromium.launch({headless: true, executablePath: process.env.SADAMARU_CHROMIUM});
  try { await measureBaseline(browser, URL_BASE + "/one/", "sadamaru"); await verifyPhase8(browser, URL_BASE); await verifyLifecycle(browser, URL_BASE); } catch (error) { await browser.close(); throw error; }
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    // An old unscoped record must not silently populate an unrelated subpath.
    const recovery = await browser.newContext();
    try {
      const original = JSON.stringify({version:3, source:'flowchart TD\n A[LegacyOnly]', positions:{}, labels:{}, routes:{}});
      await recovery.addInitScript(value => {
        if (window === window.top) localStorage.setItem('modelium.next.v1', value);
      }, original);
      const isolated = await recovery.newPage();
      isolated.once('dialog', dialog => dialog.dismiss());
      await isolated.goto(URL_BASE + '/one/');
      await isolated.locator('#canvas [data-node]').first().waitFor();
      assert.equal(await isolated.locator('#canvas').getByText('LegacyOnly', {exact:true}).count(), 0);
      assert.equal(await isolated.evaluate(() => localStorage.getItem('sadamaru:editor:/one/')), null);
      isolated.once('dialog', dialog => dialog.accept());
      await isolated.reload();
      await isolated.locator('#canvas').getByText('LegacyOnly', {exact:true}).waitFor();
      assert.equal(await isolated.evaluate(() => localStorage.getItem('modelium.next.v1')), original);
    } finally {
      await recovery.close();
    }
    console.log('PASS legacy recovery consent for another deployment path');
    for (const fields of [
      {positions: {A: {x: 'bad', y: 80}}},
      {labels: {e0: {x: 3}}},
      {routes: {e0: {mode: 'straight', points: [{x: 'bad', y: 0}]}}},
      null,
    ]) {
      const context = await browser.newContext();
      const before = fields === null ? '{broken' : JSON.stringify({version: 3, source: 'flowchart TD\n A --> B', ...fields});
      try {
        const page = await context.newPage();
        await page.addInitScript(raw => localStorage.setItem('sadamaru:editor:/one/', raw), before);
        await page.goto(URL_BASE + '/one/');
        const recovery = page.getByRole('button', {name: '元の復元データを書き出す'});
        await recovery.waitFor();
        const download = page.waitForEvent('download');
        await recovery.click();
        assert.equal(await readFile(await (await download).path(), 'utf8'), before);
        assert.equal(await page.evaluate(() => localStorage.getItem('sadamaru:editor:/one/')), before);
      } finally {
        await context.close();
      }
    }
    console.log('PASS recovery preserves original positions, labels, routes and malformed JSON');


    // Simulate two updates. One cache contains the expected renderer, the other is stale.
    await page.goto(URL_BASE + '/manifest.webmanifest');
    await page.evaluate(async () => {
      const renderer = 'vendor/mermaid-11.16.1/mermaid.min.js';
      const first = await caches.open('sadamaru-editor:' + location.origin + '/one/:old');
      const second = await caches.open('sadamaru-editor:' + location.origin + '/two/:old');
      await first.add('/one/' + renderer);
      await second.put('/two/' + renderer, new Response('stale'));
    });
    rendererRequests.length = 0;
    await page.goto(URL_BASE + '/one/');
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload();
    await page.goto(URL_BASE + '/two/');
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload();
    const keys = await page.evaluate(() => caches.keys());
    assert.ok(keys.some(key => key.includes('/one/:')));
    assert.ok(keys.some(key => key.includes('/two/:')));
    assert.deepEqual(rendererRequests, ['/two/vendor/mermaid-11.16.1/mermaid.min.js']);
    assert.ok(!keys.some(key => key.endsWith(':old')));
    await context.setOffline(true);
    await page.goto(URL_BASE + '/one/');
    await page.locator('#canvas').waitFor({state:'visible'});
    await page.locator('#mermaidMode').click();
    await page.frameLocator('#official').locator('svg').first().waitFor();
    console.log('PASS verified renderer reuse, stale fallback and offline preview');
    await context.close();

    const webview = await browser.newPage();
    await webview.route(URL_BASE + '/', async route => {
      const html = await readFile(resolve(ROOT, 'index.html'), 'utf8');
      await route.fulfill({contentType:'text/html', body: html.replace('<head>', '<head><meta name="sadamaru-format" content="json"><meta name="sadamaru-preview" content="./preview.html"><meta name="sadamaru-bundle" content="./vendor/mermaid-11.16.1/mermaid.min.js">')});
    });
    await webview.addInitScript(() => {
      if (window !== window.top) return;
      window.hostRequests = [];
      let version = 1;
      const data = {version:3, source:'flowchart TD\n A[既存の図面]', positions:{A:{x:80,y:100}}, labels:{}, routes:{}, extra:{keep:true}};
      window.acquireVsCodeApi = () => ({postMessage(message) {
        window.hostRequests.push(message);
        if (message.kind === 'ready') {
          window.postMessage({kind:'document', version, text:JSON.stringify(data)}, '*');
        } else {
          window.postMessage({kind:'ack', request:message.request, version:++version, saved:message.kind==='save'}, '*');
        }
      }});
    });
    await webview.goto(URL_BASE + '/');
    await webview.locator('#canvas').getByText('既存の図面', {exact:true}).waitFor();
    await webview.locator('#mermaidMode').click();
    await webview.locator('#source').evaluate(element => {
      const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
      set.call(element, 'flowchart TD\n A[修正した図面]');
      element.dispatchEvent(new Event('input', {bubbles:true}));
      element.dispatchEvent(new KeyboardEvent('keydown', {key:'s',ctrlKey:true,bubbles:true,cancelable:true}));
    });
    await webview.frameLocator('#official').locator('svg').getByText('修正した図面', {exact:true}).waitFor();
    await webview.waitForFunction(() => window.hostRequests.some(message => message.kind === 'save'));
    const requests = await webview.evaluate(() => window.hostRequests);
    assert.deepEqual(requests.map(message => message.kind), ['ready', 'edit', 'save']);
    const edits = requests.filter(message => message.kind === 'edit');
    assert.equal(edits.length, 1);
    assert.equal(edits[0].version, 1);
    assert.deepEqual(JSON.parse(edits[0].text).extra, {keep:true});
    assert.equal(await webview.evaluate(() => localStorage.length), 0);
    console.log('PASS hosted diagram, sandboxed Mermaid preview, versioned edit and native save bridge');
  } finally {
    await browser.close();
  }
} finally {
  server.close();
}
