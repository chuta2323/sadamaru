/** @file offline-editor.test.mjs @brief Verify independent workspaces, offline official rendering and data preservation. */
import assert from "node:assert/strict";
import {chromium} from "playwright";

const browser=await chromium.launch({headless:true});
try{
  const context=await browser.newContext({serviceWorkers:"allow",viewport:{width:1280,height:800}});
  const page=await context.newPage(),errors=[],requests=[];
  page.on("pageerror",error=>errors.push(error.message));
  page.on("request",request=>requests.push(request.url()));
  await context.addInitScript(()=>{
    if(window!==window.top)return;
    if(!localStorage.getItem("modelium.next.v1")){
      localStorage.setItem("modelium.next.v1",JSON.stringify({version:3,source:"flowchart TD\n A[SavedBeforeRename]",positions:{A:{x:100,y:100}},labels:{},routes:{}}));
    }
  });
  await page.goto("http://127.0.0.1:8765/");
  assert.match(await page.title(),/^sadamaru\./);
  assert.equal(await page.locator("header .brand").textContent(),"sadamaru.");
  await page.locator("#canvas").getByText("SavedBeforeRename",{exact:true}).waitFor();
  await page.evaluate(()=>navigator.serviceWorker.ready);
  await page.reload();
  await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
  const cache=await page.evaluate(async()=>({
    keys:await caches.keys(),
    entries:(await (await caches.open("sadamaru-shell-2.4.0")).keys()).map(request=>request.url)
  }));
  assert.ok(cache.keys.includes("sadamaru-shell-2.4.0"));
  assert.equal(cache.entries.length,11);
  assert.ok(cache.entries.some(url=>url.endsWith("/vendor/mermaid-11.16.1/mermaid.min.js")));
  assert.ok(cache.entries.some(url=>url.endsWith("/preview.html?v=2.4.0")));
  await context.setOffline(true);
  requests.length=0;
  await page.reload({waitUntil:"load"});
  await page.locator("#canvas").waitFor({state:"visible"});
  assert.equal(await page.locator("#source").isVisible(),false);
  assert.equal(await page.locator("#official").getAttribute("srcdoc"),null);
  assert.equal(requests.some(url=>url.includes("mermaid.min.js")||url.includes("preview.html")),false);
  const diagramWidth=(await page.locator("#surface").boundingBox()).width;
  assert.ok(diagramWidth>1000,"drawing canvas should occupy most of the window");
  const frame=page.frameLocator("#official"),source=page.locator("#source");
  const diagrams=[
    ["flowchart TD\n A[OfflineFlow] --> B[Finish]","OfflineFlow"],
    ["classDiagram\n class OfflineClass\n OfflineClass : +run()","OfflineClass"],
    ["stateDiagram-v2\n [*] --> OfflineState\n OfflineState --> [*]","OfflineState"],
    ["sequenceDiagram\n participant A\n participant B\n A->>B: OfflineMessage","OfflineMessage"]
  ];
  await page.locator("#mermaidMode").click();
  await frame.locator("#diagram svg").waitFor({timeout:30000});
  assert.equal(await page.locator("#workspace").isVisible(),false);
  assert.equal(await page.locator("#drawingTools").isVisible(),false);
  for(const [code,expected] of diagrams){
    await source.fill(code);
    await frame.locator("#diagram svg").getByText(expected,{exact:true}).first().waitFor({timeout:30000});
    assert.equal(await frame.locator("#error").textContent(),"");
    await page.locator("#diagramMode").click();
    await page.locator("#canvas").getByText(expected,{exact:true}).first().waitFor({timeout:10000});
    assert.equal(await page.locator("#palette button").first().isEnabled(),true);
    assert.equal(await source.isVisible(),false);
    await page.locator("#mermaidMode").click();
    assert.equal(await source.inputValue(),code);
    console.log("PASS offline bidirectional workspace "+expected);
  }
  const unsupported="sequenceDiagram\n participant A\n participant B\n loop repeat\n A->>B: OfflineLoop\n end";
  await source.fill(unsupported);
  await frame.locator("#diagram svg").getByText("OfflineLoop",{exact:true}).first().waitFor({timeout:30000});
  await page.locator("#diagramMode").click();
  await page.locator("#invalidDrawing").waitFor({state:"visible"});
  assert.equal(await page.locator("#canvas").isVisible(),false);
  assert.equal(await page.locator("#palette button").first().isEnabled(),false);
  assert.equal(await page.locator("#svgSave").isEnabled(),false);
  assert.equal(await page.locator("#pngCopy").isEnabled(),false);
  assert.equal(await page.locator("#sourceSave").isEnabled(),true);
  assert.equal(await page.locator("#save").isEnabled(),true);
  assert.equal(await source.inputValue(),unsupported);
  await page.waitForFunction(value=>JSON.parse(localStorage.getItem("modelium.next.v1")).source===value,unsupported);
  await page.reload();
  await source.waitFor({state:"visible"});
  assert.equal(await source.inputValue(),unsupported);
  await frame.locator("#diagram svg").getByText("OfflineLoop",{exact:true}).first().waitFor({timeout:30000});
  await source.fill(diagrams[0][0]);
  await page.locator("#diagramMode").click();
  await page.locator("#canvas").getByText("OfflineFlow",{exact:true}).waitFor();
  await page.locator("#palette button[data-kind=process]").click();
  assert.equal(await page.locator("#canvas [data-node]").count(),3);
  assert.match(await source.inputValue(),/N1\["処理"\]/);
  const readState=()=>page.evaluate(()=>JSON.parse(localStorage.getItem("modelium.next.v1")));
  const edited=await readState();
  await page.locator("#mermaidMode").click();
  await frame.locator("#diagram svg").getByText("処理",{exact:true}).first().waitFor({timeout:30000});
  await page.locator("#diagramMode").click();
  assert.deepEqual(await readState(),edited);
  await page.locator("#undo").click();
  assert.equal(await page.locator("#canvas [data-node]").count(),2);
  await page.locator("#redo").click();
  assert.equal(await page.locator("#canvas [data-node]").count(),3);
  assert.deepEqual(await readState(),edited);
  assert.equal(await page.locator("#edgePalette button").count(),4);
  await page.locator('#edgePalette button[data-op="-.->"]').click();
  assert.equal(await page.locator('#edgePalette button[data-op="-.->"]').getAttribute("aria-pressed"),"true");
  assert.equal(await page.locator('#edgePalette button[aria-pressed=true]').count(),1);
  const port=page.locator('#canvas [data-node="A"] [data-port-id="e"]');
  const dest=page.locator('#canvas [data-node="B"]');
  const start=await port.boundingBox(),end=await dest.boundingBox();
  await page.mouse.move(start.x+start.width/2,start.y+start.height/2);
  await page.mouse.down();
  await page.mouse.move(end.x+end.width/2,end.y+end.height/2,{steps:12});
  await page.mouse.up();
  assert.match(await source.inputValue(),/A -\.-> B/);
  assert.equal(await page.locator('#canvas [data-edge="e1"] polyline[stroke-dasharray="6 4"]').count(),1);
  await page.locator("#mermaidMode").click();
  await source.fill(diagrams[1][0]);
  await page.locator("#diagramMode").click();
  assert.equal(await page.locator("#edgePalette button").count(),9);
  assert.equal(await page.locator('#edgePalette button[aria-pressed=true]').count(),1);
  assert.equal(await page.locator('#edgePalette button[data-op="o--"] svg line').getAttribute("marker-start"),"url(#edge-palette-5-diamond)");
  const typeButtons=page.locator("#diagramTypes button");
  assert.equal(await typeButtons.count(),4);
  assert.equal(await page.locator('#diagramTypes button[data-type="class"]').getAttribute("aria-pressed"),"true");
  const beforeChange=await readState();
  await page.locator('#diagramTypes button[data-type="class"]').click();
  assert.deepEqual(await readState(),beforeChange);
  page.once("dialog",dialog=>dialog.dismiss());
  await page.locator('#diagramTypes button[data-type="state"]').click();
  assert.deepEqual(await readState(),beforeChange);
  assert.equal(await page.locator('#diagramTypes button[data-type="class"]').getAttribute("aria-pressed"),"true");
  page.once("dialog",dialog=>dialog.accept());
  await page.locator('#diagramTypes button[data-type="state"]').click();
  assert.equal(await source.inputValue(),"stateDiagram-v2\n");
  assert.equal(await page.locator('#diagramTypes button[data-type="state"]').getAttribute("aria-pressed"),"true");
  assert.equal(await page.locator('#diagramTypes button[aria-pressed=true]').count(),1);
  await page.locator("#undo").click();
  assert.deepEqual(await readState(),beforeChange);
  assert.equal(await page.locator('#diagramTypes button[data-type="class"]').getAttribute("aria-pressed"),"true");
  await page.locator("#redo").click();
  assert.equal(await page.locator('#diagramTypes button[data-type="state"]').getAttribute("aria-pressed"),"true");
  await page.locator("#mermaidMode").click();
  assert.equal(await page.locator("#diagramTypes").isVisible(),false);
  await source.fill(diagrams[3][0]);
  await page.locator("#diagramMode").click();
  assert.equal(await page.locator('#diagramTypes button[data-type="sequence"]').getAttribute("aria-pressed"),"true");
  await page.setViewportSize({width:390,height:844});
  const sizes=await typeButtons.evaluateAll(buttons=>buttons.map(button=>({w:button.offsetWidth,h:button.offsetHeight})));
  assert.ok(sizes.every(size=>size.w>=44&&size.h>=44));
  assert.equal(await page.locator("#commandBar").count(),0);
  await page.setViewportSize({width:1280,height:800});
  await page.locator("#mermaidMode").click();
  await source.fill("flowchart TD\n");
  await page.locator("#diagramMode").click();
  const input=page.locator("#inlineText"),well=page.locator("#nodeWell");
  await well.click();
  await input.waitFor({state:"visible"});
  assert.equal(await page.locator("#canvas [data-node]").count(),0);
  // Process -> decision -> terminal with a shape cycle and no phantom nodes.
  await input.fill("開始処理");
  await input.press("Enter");
  assert.equal(await page.locator("#canvas [data-node]").count(),1);
  assert.equal(await input.evaluate(el=>document.activeElement===el),true);
  await input.press("Tab");
  assert.equal(await input.getAttribute("placeholder"),"分岐");
  await input.fill("判定");
  await input.dispatchEvent("keydown",{key:"Enter",isComposing:true});
  assert.equal(await page.locator("#canvas [data-node]").count(),1);
  await input.press("Enter");
  const prior=await readState();
  await input.press("Tab");await input.press("Tab");
  await page.locator('#palette button[data-kind="terminal"]').click();
  assert.equal(await input.getAttribute("placeholder"),"開始・終了");
  await input.fill("終了");
  await input.press("Control+Enter");
  const chain=await readState();
  assert.match(chain.source,/N1\["開始処理"\]/);
  assert.match(chain.source,/N2\{"判定"\}/);
  assert.match(chain.source,/N3\(\["終了"\]\)/);
  assert.match(chain.source,/N1 --> N2/);
  assert.match(chain.source,/N2 --> N3/);
  assert.equal(await page.locator("#canvas [data-node]").count(),3);
  assert.equal(await page.locator("#canvas [data-edge]").count(),2);
  assert.equal(await input.isVisible(),false);
  await page.locator("#undo").click();assert.deepEqual(await readState(),prior);
  await page.locator("#redo").click();assert.deepEqual(await readState(),chain);
  // Selected existing node is the branch source; Shift+Enter creates its sibling.
  await page.locator('#canvas [data-node="N2"]').getByText("判定",{exact:true}).click();
  await page.keyboard.press("Shift+Enter");
  await input.fill("別処理");await input.press("Control+Enter");
  assert.match(await source.inputValue(),/N1 --> N4/);
  assert.equal((await readState()).positions.N4.y,chain.positions.N2.y);
  await well.click();await input.fill("破棄");await input.press("Escape");
  assert.equal(await page.locator("#canvas [data-node]").count(),4);
  assert.doesNotMatch(await source.inputValue(),/破棄/);
  await well.click();await input.press("Enter");
  assert.equal(await input.isVisible(),false);
  assert.equal(await page.locator("#canvas [data-node]").count(),4);
  await page.locator("#mermaidMode").click();
  await frame.locator("#diagram svg").getByText("別処理",{exact:true}).first().waitFor({timeout:30000});
  await page.locator("#diagramMode").click();
  await page.reload();
  assert.match(await source.inputValue(),/N1 --> N4/);
  for(const [code,expected] of [[diagrams[1][0],"class N1"],[diagrams[2][0],'state "Next" as N1'],[diagrams[3][0],"participant N1 as Next"]]){
    await page.locator("#mermaidMode").click();await source.fill(code);await page.locator("#diagramMode").click();
    await page.locator("#canvas [data-node]").first().locator("text").first().click();
    await well.click();await input.fill("Next");await input.press("Control+Enter");
    assert.ok((await source.inputValue()).includes(expected));
  }
  assert.deepEqual(errors,[]);
  console.log("PASS direct draft input, chaining, branch placement, IME, undo/redo and Mermaid sync");
  console.log("PASS source preservation, lazy preview, recovery, GUI edit, mode switch and history");
}finally{
  await browser.close();
}
