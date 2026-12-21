/** @file @brief Verify the real shared editor lifecycle without modifying app entry points. */
import assert from 'node:assert/strict';
import {build} from 'esbuild';

/**
 * @brief Check that unmount cancels pending edits and remount registers one active session.
 * @param [in] browser Chromium instance.
 * @param [in] base Local server origin.
 */
export async function verifyLifecycle(browser,base) {
  const bundle = await build({entryPoints:['test/phase8-lifecycle.tsx'],bundle:true,write:false,format:'iife',jsx:'automatic',define:{'process.env.NODE_ENV':'"production"','import.meta.env.PACKAGE_VERSION':'"test"'}});
  const context = await browser.newContext({serviceWorkers:'block'});
  try {
    const page = await context.newPage();
    await page.route(base+'/lifecycle-harness.html', route=>route.fulfill({contentType:'text/html',body:'<!doctype html><style>svg{width:600px;height:400px} button svg{width:18px;height:18px}</style><div id="root"></div><script src="./lifecycle-harness.js"></script>'}));
    await page.route(base+'/lifecycle-harness.js', route=>route.fulfill({contentType:'text/javascript',body:bundle.outputFiles[0].text}));
    await page.goto(base+'/lifecycle-harness.html');
    await page.evaluate(()=>{
      window.diagramPaints=0;
      new MutationObserver(records=>{
        for(const record of records){
          if(record.target.id!=='canvas')continue;
          for(const child of record.addedNodes){
            if(child.localName==='g' && child.querySelector('[data-node]')){
              window.diagramPaints++;
            }
          }
        }
      }).observe(document.querySelector('#root'),{childList:true,subtree:true});
      window.mountPhase8();
    });
    await page.locator('#canvas [data-node="A"]').waitFor({state:'attached'});
    assert.equal(await page.evaluate(()=>window.diagramPaints),1,'one paint during recovery');
    await page.locator('#canvas [data-node="A"]').click();
    await page.locator('#canvas').press('F2');
    const input=page.locator('#inlineText');
    await input.fill('Edited');
    const paints=await page.evaluate(()=>window.diagramPaints);
    await input.press('Control+Enter');
    await page.locator('#canvas').getByText('Edited',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.diagramPaints),paints+1,'one paint per committed label');
    assert.equal(await page.evaluate(()=>window.phase8Counters.updates.filter(text=>text.includes('Edited')).length),1);
    await page.locator('#mermaidMode').click();
    await page.locator('#source').fill('flowchart TD\n X --> Y');
    await page.evaluate(()=>{window.unmountPhase8();window.mountPhase8();});
    await page.waitForTimeout(350);
    const before = await page.evaluate(()=>structuredClone(window.phase8Counters));
    assert.equal(before.mounts,2);
    assert.equal(before.disposals,1);
    assert.ok(!before.updates.some(value=>value.includes('X --> Y')));
    await page.locator('#mermaidMode').click();
    await page.locator('#source').fill('flowchart TD\n A[New] --> B');
    await page.locator('#diagramMode').click();
    const after = await page.evaluate(()=>structuredClone(window.phase8Counters));
    assert.equal(after.updates.filter(value=>value.includes('A[New]')).length,1);
    await page.locator('#file').setInputFiles({name:'late.json',mimeType:'application/json',buffer:Buffer.from('{}')});
    await page.waitForFunction(()=>window.phase8Counters.reads===1);
    let dialogs=0;
    page.on('dialog',dialog=>{dialogs++;void dialog.accept();});
    await page.evaluate(()=>{window.unmountPhase8();window.resolvePhase8Read();});
    await page.waitForTimeout(250);
    assert.equal(dialogs,0,'a disposed editor must not prompt for late file replacement');
    assert.equal(await page.evaluate(()=>window.phase8Counters.disposals),2);
    assert.ok(!(await page.evaluate(()=>window.phase8Counters.updates)).some(value=>value.includes('Late --> File')));
    console.log('PASS Phase 8 real controller unmount, timer cancellation, remount and single update');
  } finally {
    await context.close();
  }
}
