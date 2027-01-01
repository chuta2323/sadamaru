/** @file @brief Verify pending edits, canceled gestures and storage errors before refactoring. */
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

/**
 * @brief Exercise a fresh document and ensure the host stays authoritative.
 * @param [in] browser Chromium instance.
 * @param [in] base Static server origin.
 */
export async function verifyPhase8(browser, base) {
  const context = await browser.newContext({viewport: {width: 1280, height: 800}});
  try {
    const page = await context.newPage();
    const key = 'sadamaru:editor:/one/';
    const initial = {version: 3, source: 'flowchart TD\n A[Start] --> B[End]', positions: {A:{x:100,y:100},B:{x:100,y:220}}, labels:{}, routes:{}};
    await page.addInitScript(({key, initial}) => {
      localStorage.setItem(key, JSON.stringify(initial));
      const original = Storage.prototype.setItem;
      window.failWrite = false;
      Storage.prototype.setItem = function(name, value) {
        if (window.failWrite && name === key) throw new DOMException('Test quota', 'QuotaExceededError');
        original.call(this, name, value);
      };
    }, {key, initial});
    await page.goto(base + '/one/');
    const read = () => page.evaluate(key => JSON.parse(localStorage.getItem(key)), key);
    const node = page.locator('#canvas [data-node="A"]');
    await node.waitFor();
    for (const width of [320, 390, 768, 1280]) {
      await page.setViewportSize({width, height: 800});
      const controls = page.locator('header .brand-row #print, header .workspace-bar #shortcutHelp, footer #fit, footer #plus');
      assert.equal(await controls.count(), 4);
      for (const control of await controls.all()) {
        const box = await control.boundingBox();
        assert.ok(box && box.x >= 0 && box.x + box.width <= width && box.y + box.height <= 800);
      }
      assert.ok(await page.locator('#surface').evaluate(surface => surface.clientHeight > 400));
    }
    assert.equal(await page.locator('#diagramMode, #mermaidMode').count(), 1);
    await page.locator('#zoomRange').fill('150');
    assert.equal(await page.locator('#zoom').textContent(), '150%');
    await page.locator('#zoom').click();
    assert.equal(await page.locator('#zoomRange').inputValue(), '100');
    await page.evaluate(() => {
      window.print = () => { window.printedDiagram = !!document.querySelector('#printSheet svg'); };
    });
    await page.locator('#print').click();
    assert.ok(await page.evaluate(() => window.printedDiagram && !document.querySelector('#printSheet')));
    await page.waitForFunction(async key => (await navigator.locks.query()).held.some(lock => lock.name === key), key);
    const before = await read();
    // Delay the second pointerup handler's clock, independently of input arrival time.
    // Prevent the native dblclick fallback from hiding a missed pointer double-tap.
    await page.evaluate(() => {
      const canvas = document.querySelector('#canvas');
      const original = performance.now.bind(performance);
      let releases = 0, delayed = false;
      const times = [];
      const controller = new AbortController();
      const options = {capture:true, signal:controller.signal};
      canvas.addEventListener('dblclick', event => event.stopImmediatePropagation(), options);
      canvas.addEventListener('pointerup', event => {
        times.push(event.timeStamp);
        if (++releases === 2) {
          performance.now = () => original() + 600;
          delayed = true;
        }
      }, options);
      window.finishDelayedTap = () => {
        performance.now = original;
        controller.abort();
        return {times, delayed};
      };
    });
    await node.dblclick();
    const timing = await page.evaluate(() => window.finishDelayedTap());
    assert.equal(timing.delayed, true);
    assert.ok(timing.times[1] - timing.times[0] < 420, 'input events arrive within the double-tap interval');
    const inline = page.locator('#inlineText');
    assert.equal(await inline.isVisible(), true, 'double-tap editing survives a delayed handler');
    await inline.fill('DelayedEdit');
    await inline.press('Control+Enter');
    await node.getByText('DelayedEdit', {exact:true}).waitFor();
    assert.ok((await read()).source.includes('DelayedEdit'));
    await page.locator('#undo').click();
    assert.deepEqual(await read(), before);
    await page.locator('#redo').click();
    await node.getByText('DelayedEdit', {exact:true}).waitFor();
    await page.locator('#undo').click();
    assert.deepEqual(await read(), before);
    console.log('PASS Phase 8 delayed double-tap edit, save and single-step history');
    await page.locator('#mermaidMode').click();
    assert.ok(await page.locator('footer .zoom').isHidden());
    assert.ok(await page.locator('#pngCopy').isHidden());
    const source = page.locator('#source');
    const updated = initial.source.replace('Start', 'Committed');
    // Two input events and the command occur in a single browser task, before the debounce expires.
    await source.evaluate((element, value) => {
      const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
      for (const next of [value + ' ', value]) {
        set.call(element, next);
        element.dispatchEvent(new Event('input', {bubbles: true}));
      }
      document.querySelector('#diagramMode').click();
    }, updated);
    await node.getByText('Committed', {exact:true}).waitFor();
    assert.equal((await read()).source, updated);
    await page.waitForTimeout(300);
    await page.locator('#undo').click();
    assert.deepEqual(await read(), before);
    await page.locator('#redo').click();
    assert.equal((await read()).source, updated);

    const stable = await read();
    for (const type of ['pointercancel', 'lostpointercapture']) {
      await page.locator('#zoom').click();
      const box = await node.boundingBox();
      const x = box.x + box.width / 2, y = box.y + box.height / 2;
      await page.evaluate(() => {
        document.addEventListener('pointerdown', event => {window.testPointer = event.pointerId;}, {once:true, capture:true});
      });
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 35, y + 22, {steps: 5});
      await page.locator('#canvas').evaluate((canvas, type) => {
        canvas.dispatchEvent(new PointerEvent(type, {pointerId: window.testPointer, bubbles:true}));
      }, type);
      await page.mouse.up();
      assert.deepEqual(await read(), stable);
    }
    await page.locator('#undo').click();
    assert.deepEqual(await read(), before, 'canceled gestures do not insert history');
    await page.locator('#redo').click();

    await page.locator('#mermaidMode').click();
    await page.locator('#exportMenu').click();
    const rapid = updated.replace('Committed', 'RapidExport');
    const immediateDownload = page.waitForEvent('download');
    await source.evaluate((element, value) => {
      const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
      set.call(element, value);
      element.dispatchEvent(new Event('input', {bubbles:true}));
      document.querySelector('#save').click();
    }, rapid);
    assert.equal(JSON.parse(await readFile(await (await immediateDownload).path(), 'utf8')).source, rapid);
    assert.equal((await read()).source, rapid);
    await page.waitForTimeout(300);
    await page.locator('#undo').click();
    assert.equal((await read()).source, updated);
    await source.fill('not a supported diagram');
    await page.locator('#diagramMode').click();
    assert.equal((await read()).source, 'not a supported diagram');
    await page.locator('#mermaidMode').click();
    await page.evaluate(() => {window.failWrite = true;});
    const lastSaved = await read();
    const rescued = updated.replace('Committed', 'Rescue');
    await source.fill(rescued);
    await page.locator('#diagramMode').click();
    await node.getByText('Rescue', {exact:true}).waitFor();
    assert.deepEqual(await read(), lastSaved);
    await page.getByText('自動保存できません。JSONで保存してください。', {exact:true}).waitFor();
    await page.locator('#exportMenu').click();
    const download = page.waitForEvent('download');
    await page.locator('#save').click();
    assert.equal(JSON.parse(await readFile(await (await download).path(), 'utf8')).source, rescued);
    console.log('PASS Phase 8 pending source, invalid source, canceled gestures, quota failure and JSON rescue');
  } finally {
    await context.close();
  }
}
