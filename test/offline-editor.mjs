/** @file offline-editor.test.mjs @brief Verify independent workspaces, offline official rendering and data preservation. */
import assert from "node:assert/strict";
import manifest from "../package.json" with {type: "json"};
import {chromium} from "@playwright/test";
import {size,route,autoLayout,shareRoute,flowLines} from "../src/domain/layout.ts";

// Pure geometry regression checks run before the browser starts.
const rect=(x,y,kind="process")=>({x,y,w:120,h:40,node:{kind}});
const a=rect(0,0),b=rect(0,160),obstacle=rect(0,80);
assert.deepEqual(size({kind:"process",label:"処理"},"flow"),{w:160,h:40});
assert.deepEqual(size({kind:"decision",label:"判定"},"flow"),{w:160,h:80});
assert.deepEqual(route(a,b,false,0),[{x:60,y:40},{x:60,y:160}]);
const detour=route(a,b,false,0,{},[a,b,obstacle]);
assert.ok(detour.some(p=>p.x<0||p.x>120));
assert.ok(detour.slice(1).every((p,i)=>p.x===detour[i].x||p.y===detour[i].y));
assert.notDeepEqual(route(a,b,false,1,{},[a,b,obstacle],[detour]),detour);
const fixed=route(a,b,false,0,{fromPort:"s",toPort:"n"},[a,b,obstacle]);
assert.deepEqual(fixed[0],{x:60,y:40});assert.deepEqual(fixed.at(-1),{x:60,y:160});
const manual={x:200,y:100};const bent=route(a,b,false,0,{fromPort:"s",toPort:"n",points:[manual]});assert.ok(bent.some(p=>p.x===manual.x&&p.y===manual.y));assert.ok(bent.slice(1).every((p,i)=>p.x===bent[i].x||p.y===bent[i].y));
const loop=route(a,a,false,0,{fromPort:"e",toPort:"e"});assert.ok(new Set(loop.map(p=>p.y)).size>1&&new Set(loop.map(p=>p.x)).size>2);
const layout=autoLayout({type:"flow",direction:"TD",nodes:[{id:"A",kind:"process",label:"A"},{id:"B",kind:"decision",label:"B"}],edges:[{from:"A",to:"B"}]});assert.equal(layout.get("A").x,layout.get("B").x);
const longLabel="長い条件判定の文章を横幅を変えずに折り返す";
assert.equal(size({kind:"decision",label:longLabel},"flow").w,160);
assert.ok(size({kind:"decision",label:longLabel},"flow").h>80);
assert.equal(flowLines(longLabel,"decision").join(""),longLabel);
for(const kind of ["process","terminal","io"]){assert.deepEqual(size({kind,label:"短"},"flow"),{w:160,h:40});}

const mergeSource=rect(220,0),trunk=route(a,b,false,0),baseline=route(mergeSource,b,false,0,{},[a,b,mergeSource]);
const joined=shareRoute(mergeSource,b,{},[a,b,mergeSource],trunk,[],baseline);
assert.ok(joined);assert.deepEqual(joined.at(-1),trunk.at(-1));
const browser=await chromium.launch({headless:true, executablePath: process.env.SADAMARU_CHROMIUM});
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
  assert.match(await page.title(),/^> sadamaru\./);
  assert.equal(await page.locator("header .logo").textContent(),"> sadamaru.");
  assert.equal(await page.locator("body").evaluate(el=>getComputedStyle(el).backgroundColor),"rgb(16, 21, 30)");
  assert.equal(await page.locator("#canvas").evaluate(el=>getComputedStyle(el).backgroundColor),"rgb(255, 255, 255)");
  assert.equal(await page.locator("header .logo-dot").last().evaluate(el=>getComputedStyle(el).color),"rgb(255, 155, 74)");
  assert.equal(await page.locator('meta[name="theme-color"]').getAttribute("content"),"#10151e");
  assert.equal((await page.locator("footer").textContent()).match(/Ver\.([0-9.]+)/)?.[1], manifest.version);
  assert.doesNotMatch(await page.locator("footer").textContent(),/外部送信なし/);
  await page.locator("#canvas").getByText("SavedBeforeRename",{exact:true}).waitFor();
  await page.evaluate(()=>navigator.serviceWorker.ready);
  await page.reload();
  await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
  const cache=await page.evaluate(async()=>({
    keys:await caches.keys(),
    entries:(await (await caches.open((await caches.keys()).find(key=>key.startsWith("sadamaru-editor:")))).keys()).map(request=>request.url)
  }));
  assert.ok(cache.keys.some(key=>key.startsWith("sadamaru-editor:")));
  assert.ok(cache.entries.length>=7);assert.ok(cache.entries.every(url=>!url.endsWith("web.config")));
  assert.ok(cache.entries.some(url=>url.endsWith("/vendor/mermaid-11.16.1/mermaid.min.js")));
  assert.ok(cache.entries.some(url=>url.endsWith("/preview.html")));
  for(const dimension of [192,512]){
    const path="./icons/icon-"+dimension+".png";
    assert.ok(cache.entries.some(url=>url.endsWith(path.slice(1))));
    const dimensions=await page.evaluate(async path=>{
      const response=await fetch(path);const bitmap=await createImageBitmap(await response.blob());
      const result=[bitmap.width,bitmap.height];bitmap.close();return result;
    },path);
    assert.deepEqual(dimensions,[dimension,dimension]);
  }
  await context.setOffline(true);
  requests.length=0;
  await page.reload({waitUntil:"load"});
  await page.locator("#canvas").waitFor({state:"visible"});
  assert.equal(await page.locator("#source").isVisible(),false);
  assert.equal(await page.locator("#official").getAttribute("srcdoc"),null);
  assert.equal(requests.some(url=>url.includes("mermaid.min.js")||url.includes("preview.html")),false);
  const diagramWidth=(await page.locator("#surface").boundingBox()).width;
  assert.ok(diagramWidth>1150,"drawing canvas should occupy most of the window");
  assert.equal(await page.locator("#shapePanel").isVisible(),false);
  assert.equal(await page.locator("#edgePanel").isVisible(),false);
  assert.equal(await page.locator("#contextPanel").count(),0);
  for(const id of ["duplicate","remove","routeToggle"]){assert.equal(await page.locator("#"+id).isVisible(),false);}
  const actionBox=await page.locator("#drawingActions").boundingBox(),initialSurface=await page.locator("#surface").boundingBox();
  assert.ok(actionBox.x>=initialSurface.x&&actionBox.y>=initialSurface.y&&actionBox.x+actionBox.width<=initialSurface.x+initialSurface.width&&actionBox.y+actionBox.height<=initialSurface.y+initialSurface.height);
  assert.equal(await page.locator("#drawingTools #shapeMenu").count(),0);
  assert.equal(await page.locator("#drawingTools #reset").count(),0);
  assert.equal(await page.locator("#drawingTools #fit").count(),1);
  assert.equal(await page.locator("#exportPanel").isVisible(),false);
  await page.locator("#exportMenu").click();
  assert.equal(await page.locator("#exportPanel").isVisible(),true);
  assert.equal(await page.locator("#save").isVisible(),true);
  assert.equal(await page.locator("#sourceSave").isVisible(),true);
  assert.equal(await page.locator("#svgSave").isVisible(),true);
  await page.locator("#copyMenu").click();
  assert.equal(await page.locator("#exportPanel").isVisible(),false);
  assert.equal(await page.locator("#pngCopy").isVisible(),true);
  await page.keyboard.press("Escape");
  assert.equal(await page.locator("#exportPanel").isVisible(),false);
  await page.locator("#shortcutHelp").click();
  assert.equal(await page.locator("#helpDialog").isVisible(),true);
  await page.locator("#closeHelp").click();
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
  assert.equal(await page.locator("#drawingActions").isVisible(),false);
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
  // Verify both the official renderer and graphical editor for multiline labels.
  const multiline=[
    'flowchart TD\n A["NodeFirst<br/>NodeSecond"] -->|EdgeFirst<br/>EdgeSecond| B["Target"]',
    'classDiagram\n class A["NodeFirst<br/>NodeSecond"]\n class B\n A --> B : EdgeFirst<br/>EdgeSecond',
    'stateDiagram-v2\n state "NodeFirst<br/>NodeSecond" as A\n A --> B : EdgeFirst<br/>EdgeSecond',
    'sequenceDiagram\n participant A as NodeFirst<br/>NodeSecond\n participant B\n A->>B: EdgeFirst<br/>EdgeSecond'
  ];
  for(const code of multiline){
    await source.fill(code);
    await frame.locator("#diagram svg").getByText("NodeSecond",{exact:true}).first().waitFor({timeout:30000});
    await frame.locator("#diagram svg").getByText("EdgeSecond",{exact:true}).first().waitFor({timeout:30000});
    assert.equal(await frame.locator("#error").textContent(),"");
    await page.locator("#diagramMode").click();
    await page.locator('#canvas [data-node="A"]').getByText("NodeSecond",{exact:true}).waitFor();
    await page.locator('#canvas [data-label="e0"]').getByText("EdgeSecond",{exact:true}).waitFor();
    await page.locator("#mermaidMode").click();
    assert.equal(await source.inputValue(),code);
  }
  await source.fill(multiline[0]);await page.locator("#diagramMode").click();
  await page.locator('#canvas [data-node="A"] text').first().dblclick();
  const multiInput=page.locator("#inlineText");
  await multiInput.fill("UserFirst");await multiInput.press("End");await multiInput.press("Alt+Enter");await multiInput.pressSequentially("UserSecond");
  assert.equal(await multiInput.inputValue(),"UserFirst\nUserSecond");
  await multiInput.press("Control+Enter");
  assert.match(await source.inputValue(),/UserFirst<br\/>UserSecond/);
  await page.locator("#undo").click();assert.equal(await source.inputValue(),multiline[0]);
  await page.locator("#redo").click();assert.match(await source.inputValue(),/UserFirst<br\/>UserSecond/);
  await page.locator('#canvas [data-label="e0"] text').dblclick();
  await multiInput.fill("LineOne");await multiInput.press("End");await multiInput.press("Alt+Enter");await multiInput.pressSequentially("LineTwo");
  await multiInput.press("Control+Enter");assert.match(await source.inputValue(),/LineOne<br\/>LineTwo/);
  await page.locator("#mermaidMode").click();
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
  await page.waitForFunction(value=>JSON.parse(localStorage.getItem("sadamaru:editor:/")).source===value,unsupported);
  await page.reload();
  await source.waitFor({state:"visible"});
  assert.equal(await source.inputValue(),unsupported);
  await frame.locator("#diagram svg").getByText("OfflineLoop",{exact:true}).first().waitFor({timeout:30000});
  await source.fill(diagrams[0][0]);
  await page.locator("#diagramMode").click();
  await page.locator("#canvas").getByText("OfflineFlow",{exact:true}).waitFor();
  await page.locator("#shapeMenu").click();
  await page.locator("#palette button[data-kind=process]").click();
  assert.equal(await page.locator("#shapePanel").isVisible(),false);
  await page.locator("#inlineText").fill("処理");
  await page.locator("#inlineText").press("Control+Enter");
  assert.equal(await page.locator("#canvas [data-node]").count(),3);
  assert.match(await source.inputValue(),/N1\["処理"\]/);
  const readState=()=>page.evaluate(()=>JSON.parse(localStorage.getItem("sadamaru:editor:/")));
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
  await page.locator("#edgeMenu").click();
  await page.locator('#edgePalette button[data-op="-.->"]').click();
  assert.equal(await page.locator("#edgePanel").isVisible(),false);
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
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  const compactCanvas=await page.locator("#surface").boundingBox();
  assert.ok(compactCanvas.width>=370,"mobile canvas must not lose width to a sidebar");
  await page.locator("#shapeMenu").click();
  assert.equal(await page.locator("#shapePanel").isVisible(),true);
  await page.locator("#edgeMenu").click();
  assert.equal(await page.locator("#shapePanel").isVisible(),false);
  assert.equal(await page.locator("#edgePanel").isVisible(),true);
  await page.locator("#edgeMenu").click();
  await page.locator("#fit").click();
  assert.ok(await page.locator("#canvas").isVisible());
  assert.equal(await page.locator("#commandBar").count(),0);
  await page.setViewportSize({width:1280,height:800});
  await page.locator("#zoom").click();
  await page.locator("#mermaidMode").click();
  await source.fill("flowchart TD\n");
  await page.locator("#diagramMode").click();
  const input=page.locator("#inlineText"),well=page.locator("#nodeWell");
  await well.click();
  await input.waitFor({state:"visible"});
  assert.equal(await page.locator("#canvas [data-node]").count(),0);
  // Terminal is the default; switch to process for this chain.
  assert.equal(await input.getAttribute("placeholder"),"開始・終了");
  await input.press("Tab");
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
  assert.equal(await input.getAttribute("placeholder"),"分岐");
  await input.press("Tab");
  await page.locator("#shapeMenu").click();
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
  await page.locator("#fit").click();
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
    if(code===diagrams[3][0]){await page.keyboard.press("Shift+Enter");}else{await well.click();}
    await input.fill("Next");await input.press("Control+Enter");
    assert.ok((await source.inputValue()).includes(expected));
  }
  // Tab changes existing shapes, including while editing, without losing links.
  await page.locator("#mermaidMode").click();
  await source.fill('flowchart TD\n A["元"]\n B["先"]\n A --> B');
  await page.locator("#diagramMode").click();
  await page.locator("#zoom").click();
  await page.locator('#canvas [data-node="A"]').getByText("元",{exact:true}).click();
  const beforeTab=await readState();
  await page.keyboard.press("Tab");
  assert.match(await source.inputValue(),/A\{"元"\}/);
  assert.match(await source.inputValue(),/A --> B/);
  assert.equal(await page.locator('#canvas [data-node="A"] polygon').count(),1);
  await page.locator("#undo").click();
  assert.deepEqual(await readState(),beforeTab);
  await page.locator("#redo").click();
  await page.locator("#fit").click();
  await page.locator('#canvas [data-node="A"]').getByText("元",{exact:true}).click();
  await page.keyboard.press("Shift+Tab");
  assert.match(await source.inputValue(),/A\["元"\]/);
  await page.keyboard.press("F2");
  await input.fill("編集中");
  await input.press("Tab");
  assert.equal(await input.inputValue(),"編集中");
  assert.equal(await input.evaluate(el=>document.activeElement===el),true);
  await input.press("Control+Enter");
  assert.match(await source.inputValue(),/A\{"編集中"\}/);
  // The first terminal is a default only, not a reset on subsequent Enter or resume.
  await page.locator("#mermaidMode").click();await source.fill("flowchart TD\n");await page.locator("#diagramMode").click();
  await well.click();await input.press("Tab");assert.equal(await input.getAttribute("placeholder"),"処理");
  for(const label of ["Continue1","Continue2","Continue3"]){
    await input.fill(label);await input.press("Enter");assert.equal(await input.getAttribute("placeholder"),"処理");
  }
  await input.fill("Continue4");await input.press("Control+Enter");
  await page.keyboard.press("Escape");await page.locator("#canvas").focus();await page.keyboard.press("Enter");
  assert.equal(await input.getAttribute("placeholder"),"処理");
  await input.press("Escape");
  assert.equal((await source.inputValue()).split("\n").filter(line=>/N\d+\["Continue\d+"\]/.test(line)).length,4);
  // Cycle class connectors with Tab while selected and during label editing.
  await page.locator("#mermaidMode").click();
  await source.fill('classDiagram\n class A\n class B\n A --> B : Link');
  await page.locator("#diagramMode").click();await page.locator("#zoom").click();
  await page.locator('#canvas [data-label="e0"] text').click();
  const edgeBefore=await readState(),nodeGeometry=()=>page.locator("#canvas [data-node]").evaluateAll(nodes=>nodes.map(n=>({id:n.dataset.node,x:n.getBBox().x,y:n.getBBox().y})));
  const geometryBefore=await nodeGeometry();
  await page.keyboard.press("Tab");assert.match(await source.inputValue(),/A -- B : Link/);
  const edgeAfter=await readState();
  assert.deepEqual(edgeAfter.routes,edgeBefore.routes);assert.deepEqual(edgeAfter.labels,edgeBefore.labels);assert.deepEqual(await nodeGeometry(),geometryBefore);
  await page.locator("#undo").click();assert.deepEqual(await readState(),edgeBefore);
  await page.locator("#redo").click();assert.deepEqual(await readState(),edgeAfter);
  await page.locator('#canvas [data-label="e0"] text').click();
  await page.keyboard.press("Shift+Tab");assert.match(await source.inputValue(),/A --> B : Link/);
  await page.keyboard.press("F2");await input.fill("EditedLink");await input.press("Tab");
  assert.equal(await input.inputValue(),"EditedLink");await input.press("Control+Enter");
  assert.match(await source.inputValue(),/A -- B : EditedLink/);
  await page.locator("#fit").click();
  await page.locator('#canvas [data-node="B"] text').first().click();await page.keyboard.press("Enter");await input.press("Tab");
  await input.fill("Child");await input.press("Control+Enter");assert.match(await source.inputValue(),/B <\|-- N1/);
  // Cancel actual pointer movement after the preview changes, for every handle type.
  const cancelHandle=async(selector,dx,dy)=>{
    const before=await readState();
    const beforeSvg=await page.locator("#canvas").innerHTML();
    for(const type of ["pointercancel","lostpointercapture"]){
      const box=await page.locator(selector).boundingBox();
      assert.ok(box,selector);
      const x=box.x+box.width/2,y=box.y+box.height/2;
      await page.evaluate(()=>document.addEventListener("pointerdown",e=>{window.cancelPointer=e.pointerId;},{once:true,capture:true}));
      await page.mouse.move(x,y);await page.mouse.down();
      await page.mouse.move(x+dx,y+dy,{steps:6});
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      await page.locator("#canvas").evaluate((canvas,type)=>canvas.dispatchEvent(new PointerEvent(type,{pointerId:window.cancelPointer,bubbles:true})),type);
      await page.mouse.up();
      assert.deepEqual(await readState(),before,selector+" "+type+" document");
      assert.equal(await page.locator("#canvas").innerHTML(),beforeSvg,selector+" "+type+" drawing");
    }
  };
  // Move an edge label independently of its route using both text and the dedicated grip.
  await page.locator("#mermaidMode").click();
  await source.fill('flowchart TD\n LabelA["元"] -->|Yes| LabelB["先"]');
  await page.locator("#diagramMode").click();await page.locator("#zoom").click();
  const movableLabel=page.locator('#canvas [data-label="e0"]');
  await movableLabel.locator("text").click();
  const grip=page.locator('#canvas [data-label-move="e0"]');
  await grip.waitFor({state:"visible"});
  await cancelHandle('[data-label-move="e0"]',50,-30);
  const beforeLabel=await readState(),gripBox=await grip.boundingBox();
  await page.mouse.move(gripBox.x+gripBox.width/2,gripBox.y+gripBox.height/2);
  await page.mouse.down();
  await page.evaluate(()=>{window.__labelDragGroup=document.querySelector("#canvas > g");});
  await page.mouse.move(gripBox.x+gripBox.width/2+50,gripBox.y+gripBox.height/2-30,{steps:8});
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  assert.equal(await page.evaluate(()=>window.__labelDragGroup===document.querySelector("#canvas > g")),true);
  await page.mouse.up();
  const movedLabel=await readState();
  assert.deepEqual(movedLabel.labels.e0,{x:50,y:-30});
  assert.deepEqual(movedLabel.routes,beforeLabel.routes);assert.equal(movedLabel.source,beforeLabel.source);
  await page.locator("#undo").click();assert.deepEqual(await readState(),beforeLabel);
  await page.locator("#redo").click();assert.deepEqual(await readState(),movedLabel);
  await page.reload();assert.deepEqual(await readState(),movedLabel);
  const labelBox=await movableLabel.locator("text").boundingBox();
  await page.mouse.move(labelBox.x+labelBox.width/2,labelBox.y+labelBox.height/2);
  await page.mouse.down();await page.mouse.move(labelBox.x+labelBox.width/2+20,labelBox.y+labelBox.height/2+10,{steps:6});await page.mouse.up();
  const movedAgain=await readState();
  assert.deepEqual(movedAgain.labels.e0,{x:70,y:-20});
  assert.deepEqual(movedAgain.routes,beforeLabel.routes);
  // Pointer-only connector previews should preserve the rendered SVG and its routes.
  await page.locator("#mermaidMode").click();
  await source.fill('flowchart TD\n PerfA["A"] --> PerfB["B"]');
  await page.locator("#diagramMode").click();await page.locator("#zoom").click();
  await page.locator('#canvas [data-node="PerfA"]').getByText("A",{exact:true}).click();
  const perfPort=page.locator('#canvas [data-port="PerfA"][data-port-id="e"]');
  const perfBox=await perfPort.boundingBox();
  await page.mouse.move(perfBox.x+perfBox.width/2,perfBox.y+perfBox.height/2);await page.mouse.down();
  await page.evaluate(()=>{window.__perfGroup=document.querySelector("#canvas > g");});
  await page.mouse.move(perfBox.x+perfBox.width/2+80,perfBox.y+perfBox.height/2+20,{steps:12});
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  assert.equal(await page.evaluate(()=>window.__perfGroup===document.querySelector("#canvas > g")),true);
  await page.keyboard.press("Escape");await page.mouse.up();
  assert.doesNotMatch(await source.inputValue(),/PerfA --> PerfA/);
  // Drag the displayed connector segment, then the actual rendered corner.
  await page.locator("#mermaidMode").click();
  await source.fill('flowchart TD\n BendA["A"] --> BendB["B"]');
  await page.locator("#diagramMode").click();await page.locator("#zoom").click();
  const line=page.locator('#canvas .edge[data-edge="e0"] polyline').last();
  const readLine=()=>line.evaluate(el=>el.getAttribute("points").trim().split(/\s+/).map(pair=>{const [x,y]=pair.split(",").map(Number);return {x,y};}));
  const originalLine=await readLine();
  assert.equal(originalLine.length,2);
  const lineBox=await line.boundingBox();
  await page.mouse.click(lineBox.x+lineBox.width/2,lineBox.y+lineBox.height/2);
  const originalRoute=await readState();
  const dragHandle=async(selector,dx,dy)=>{
    const box=await page.locator(selector).boundingBox();
    await page.mouse.move(box.x+box.width/2,box.y+box.height/2);
    await page.mouse.down();
    await page.mouse.move(box.x+box.width/2+dx,box.y+box.height/2+dy,{steps:8});
    await page.mouse.up();
  };
  await cancelHandle('[data-insert-bend="e0"][data-index="0"]',60,0);
  await dragHandle('[data-insert-bend="e0"][data-index="0"]',60,0);
  const shiftedLine=await readLine(),shiftedState=await readState();
  assert.deepEqual(shiftedLine[0],originalLine[0]);
  assert.deepEqual(shiftedLine.at(-1),originalLine.at(-1));
  assert.equal(shiftedLine.length,6);
  assert.ok(shiftedLine.some(p=>p.x===originalLine[0].x+60));
  assert.deepEqual(shiftedState.routes.e0.points,shiftedLine.slice(1,-1));
  await cancelHandle('[data-bend="e0"][data-index="2"]',40,20);
  await dragHandle('[data-bend="e0"][data-index="2"]',40,20);
  const movedCorner=await readLine(),cornerState=await readState();
  assert.ok(movedCorner.some(p=>p.x===shiftedLine[2].x+40&&p.y===shiftedLine[2].y+20));
  assert.deepEqual(movedCorner[0],originalLine[0]);
  assert.deepEqual(movedCorner.at(-1),originalLine.at(-1));
  assert.ok(movedCorner.slice(1).every((p,i)=>p.x===movedCorner[i].x||p.y===movedCorner[i].y));
  assert.equal(cornerState.source,originalRoute.source);
  await page.locator("#undo").click();assert.deepEqual(await readState(),shiftedState);
  await page.locator("#redo").click();assert.deepEqual(await readState(),cornerState);
  await page.reload();assert.deepEqual(await readLine(),movedCorner);
  const bendSelection=await line.evaluate(el=>{
    const p=el.getPointAtLength(el.getTotalLength()/2),q=p.matrixTransform(el.getScreenCTM());return {x:q.x,y:q.y};
  });
  await page.mouse.click(bendSelection.x,bendSelection.y);
  const routeToggle=page.locator("#routeToggle");
  assert.equal(await page.locator("#drawingActions #routeToggle").isVisible(),true);
  assert.equal(await page.locator("#duplicate").isVisible(),false);
  assert.equal(await routeToggle.getAttribute("aria-pressed"),"false");
  await routeToggle.click();
  const straightState=await readState();
  assert.equal(straightState.routes.e0.mode,"straight");assert.deepEqual(straightState.routes.e0.points,[]);
  assert.equal(straightState.source,cornerState.source);assert.deepEqual(straightState.labels,cornerState.labels);
  assert.equal(await routeToggle.getAttribute("aria-pressed"),"true");
  await page.setViewportSize({width:390,height:844});
  const mobilePanel=await page.locator("#drawingActions").boundingBox(),mobileSurface=await page.locator("#surface").boundingBox();
  assert.ok(mobilePanel.x>=mobileSurface.x&&mobilePanel.x+mobilePanel.width<=mobileSurface.x+mobileSurface.width);
  for(const id of ["shapeMenu","edgeMenu","reset","remove","routeToggle"]){
    const b=await page.locator("#"+id).boundingBox();assert.ok(b&&b.x>=mobilePanel.x&&b.x+b.width<=mobilePanel.x+mobilePanel.width);
  }
  await page.locator("#shapeMenu").click();
  await page.locator("#shapePanel").waitFor({state:"visible"});
  await page.waitForFunction(()=>{
    const palette=document.querySelector("#shapePanel").getBoundingClientRect(),toolbar=document.querySelector("#drawingActions").getBoundingClientRect();
    return palette.height>0&&palette.bottom<=toolbar.top-7;
  });
  const mobilePalette=await page.locator("#shapePanel").boundingBox(),openToolbar=await page.locator("#drawingActions").boundingBox();
  assert.ok(mobilePalette&&openToolbar&&mobilePalette.y+mobilePalette.height<=openToolbar.y,JSON.stringify({mobilePalette,openToolbar}));
  assert.equal(await page.locator("#shapeMenu").getAttribute("aria-expanded"),"true");
  await page.keyboard.press("Escape");
  await page.setViewportSize({width:1280,height:800});
  assert.equal(await readLine().then(points=>points.length),2);
  await routeToggle.click();assert.equal((await readState()).routes.e0.mode,"orthogonal");
  assert.equal(await routeToggle.getAttribute("aria-pressed"),"false");
  await page.locator("#undo").click();assert.deepEqual(await readState(),straightState);
  await page.locator("#undo").click();assert.deepEqual(await readState(),cornerState);
  await page.locator("#redo").click();assert.deepEqual(await readState(),straightState);
  await page.reload();assert.equal((await readState()).routes.e0.mode,"straight");
  // Retarget an existing relation without losing its type, label or undo history.
  await page.locator("#mermaidMode").click();
  await source.fill('flowchart TD\n A["元"]\n B["旧先"]\n C["新先"]\n A -.->|条件| B');
  await page.locator("#diagramMode").click();await page.locator("#zoom").click();
  await page.locator('#canvas [data-label="e0"] text').click();
  const endpoint=page.locator('#canvas [data-reconnect="e0"][data-side="to"]');
  const endpointBox=await endpoint.boundingBox(),targetBox=await page.locator('#canvas [data-node="C"] [data-port-id="n"]').boundingBox();
  assert.equal(await endpoint.evaluate(el=>{const b=el.getBoundingClientRect();return document.elementFromPoint(b.x+b.width/2,b.y+b.height/2)===el;}),true,"floating actions must not intercept connector endpoints");
  await cancelHandle('[data-reconnect="e0"][data-side="to"]',targetBox.x+targetBox.width/2-endpointBox.x-endpointBox.width/2,targetBox.y+targetBox.height/2-endpointBox.y-endpointBox.height/2);
  const beforeReconnect=await readState();
  await page.mouse.move(endpointBox.x+endpointBox.width/2,endpointBox.y+endpointBox.height/2);
  await page.mouse.down();await page.mouse.move(targetBox.x+targetBox.width/2,targetBox.y+targetBox.height/2,{steps:12});await page.mouse.up();
  assert.match(await source.inputValue(),/A -\.->\|条件\| C/);
  await page.locator("#undo").click();assert.deepEqual(await readState(),beforeReconnect);
  await page.locator("#redo").click();assert.match(await source.inputValue(),/A -\.->\|条件\| C/);
  // Verify ordinary and canceled resizing on the same selected shape.
  await page.locator('#canvas [data-node="A"] text').click();
  const resizeSelector='#canvas [data-node="A"] [data-resize="se"]';
  await cancelHandle(resizeSelector,60,40);
  const beforeResize=await readState();
  await dragHandle(resizeSelector,60,40);
  const resized=await readState();
  assert.ok(resized.positions.A.w>beforeResize.positions.A.w || resized.positions.A.w>160);
  await page.locator("#undo").click();assert.deepEqual(await readState(),beforeResize);
  await page.locator("#redo").click();assert.deepEqual(await readState(),resized);
  // Start with a pseudonode on an empty state diagram.
  await page.locator("#mermaidMode").click();await source.fill("stateDiagram-v2\n");
  await page.locator("#diagramMode").click();await well.click();
  await input.press("Tab");assert.equal(await input.getAttribute("placeholder"),"開始");
  await input.press("Enter");assert.match(await source.inputValue(),/%% sadamaru: start/);
  assert.equal(await input.getAttribute("placeholder"),"状態");
  await input.fill("First");await input.press("Control+Enter");
  assert.match(await source.inputValue(),/\[\*\] --> N1/);
  // State drafts cycle through start and end without requiring a text label.
  await page.locator("#mermaidMode").click();
  await source.fill('stateDiagram-v2\n state "Ready" as A');
  await page.locator("#diagramMode").click();await page.locator("#zoom").click();
  await page.locator('#canvas [data-node="A"]').getByText("Ready",{exact:true}).click();
  await page.keyboard.press("Enter");await input.press("Tab");
  assert.equal(await input.getAttribute("placeholder"),"開始");
  await input.press("Enter");assert.match(await source.inputValue(),/\[\*\] --> A/);
  await page.keyboard.press("Escape");
  await page.locator('#canvas [data-node="A"]').getByText("Ready",{exact:true}).click();
  await page.keyboard.press("Enter");await input.press("Tab");
  assert.equal(await input.getAttribute("placeholder"),"開始");
  await input.press("Tab");assert.equal(await input.getAttribute("placeholder"),"終了");
  await input.press("Enter");assert.match(await source.inputValue(),/A --> \[\*\]/);
  // Sequence messages are the default keyboard workflow once lifelines exist.
  await page.locator("#mermaidMode").click();await source.fill("sequenceDiagram\n participant A\n participant B\n A->>B: request");
  await page.locator("#diagramMode").click();await page.locator("#zoom").click();
  await page.locator('#canvas [data-node="A"]').getByText("A",{exact:true}).click();
  await page.keyboard.press("Enter");assert.equal(await input.getAttribute("placeholder"),"メッセージ");
  assert.equal(await page.locator("#messageTarget").inputValue(),"B");
  await input.fill("second");await input.press("Enter");
  assert.match(await source.inputValue(),/A->>B: second/);
  assert.equal(await page.locator("#messageTarget").inputValue(),"A");
  await input.fill("response");await input.press("Control+Enter");
  assert.match(await source.inputValue(),/B->>A: response/);
  const surfaceBox=await page.locator("#surface").boundingBox(),panelBox=await page.locator("#drawingActions").boundingBox();
  assert.equal(await page.locator("#routeToggle").isVisible(),false);
  assert.equal(await page.locator("#duplicate").isVisible(),false);
  assert.equal(await page.locator("#remove").isVisible(),true);
  assert.ok(panelBox.x>=surfaceBox.x&&panelBox.y>=surfaceBox.y);
  assert.ok(panelBox.x+panelBox.width<=surfaceBox.x+surfaceBox.width&&panelBox.y+panelBox.height<=surfaceBox.y+surfaceBox.height);
  assert.ok(Math.abs(panelBox.x-surfaceBox.x-8)<1);
  assert.ok(Math.abs(surfaceBox.y+surfaceBox.height-panelBox.y-panelBox.height-8)<1);
  assert.equal(await page.locator("#drawingActions #remove").count(),1);
  // Add further lifelines from a selected message and from an active message draft.
  await page.locator('#canvas [data-label="e2"] text').click();
  await page.keyboard.press("Shift+Enter");await input.press("Tab");
  assert.equal(await input.getAttribute("placeholder"),"アクター");
  await input.fill("Third");await input.press("Control+Enter");
  assert.match(await source.inputValue(),/actor N1 as Third/);
  await page.keyboard.press("Enter");
  await page.keyboard.press("Shift+Enter");
  await input.fill("Fourth");await input.press("Control+Enter");
  assert.match(await source.inputValue(),/participant N2 as Fourth/);
  assert.equal(await page.locator("#canvas [data-node]").count(),4);
  assert.equal(await page.locator("#canvas .edge[data-edge]").count(),3);
  assert.equal((await source.inputValue()).split("\n").filter(line=>/->>|-\)|--\)/.test(line)).length,3);
  // Fit both horizontal and vertical graphs without cropping, including after resize.
  await page.locator("#mermaidMode").click();
  for(const direction of ["LR","TD"]){
    const code="flowchart "+direction+"\n"+Array.from({length:20},(_,i)=>"F"+i+"["+direction+"Fit"+i+"] --> F"+(i+1)+"["+direction+"Fit"+(i+1)+"]").join("\n");
    await source.fill(code);
    const svg=frame.locator("#diagram > svg");
    await svg.getByText(direction+"Fit20",{exact:true}).first().waitFor({timeout:30000});
    const previewFrame=await (await page.locator("#official").elementHandle()).contentFrame();
    for(const viewport of [{width:1280,height:800},{width:390,height:844}]){
      await page.setViewportSize(viewport);
      // ResizeObserver runs after layout; wait for the fitted geometry, not a fixed delay.
      await previewFrame.waitForFunction(()=>{
        const el=document.querySelector("#diagram > svg");
        if(!el)return false;
        const b=el.viewBox.baseVal,r=el.getBoundingClientRect(),p=el.parentElement.getBoundingClientRect();
        const scale=Math.min(p.width/b.width,p.height/b.height);
        return b.width>0&&b.height>0&&p.width>0&&p.height>0&&r.width>0&&r.height>0&&
          Math.abs(r.width-b.width*scale)<1.5&&Math.abs(r.height-b.height*scale)<1.5&&
          r.left>=p.left-1&&r.top>=p.top-1&&r.right<=p.right+1&&r.bottom<=p.bottom+1&&
          p.right<=innerWidth&&p.bottom<=innerHeight&&el.getAttribute("preserveAspectRatio")==="xMidYMid meet";
      },null,{timeout:10000});
      const iframeBox=await page.locator("#official").boundingBox();
      const workspaceBox=await page.locator("#mermaidWorkspace").boundingBox();
      assert.ok(iframeBox.height>100&&iframeBox.y+iframeBox.height<=workspaceBox.y+workspaceBox.height+1);
    }
  }
  await page.setViewportSize({width:1280,height:800});
  // Context controls expose only applicable actions; detailed text is edited directly.
  assert.ok(await source.isVisible());
  await source.fill(diagrams[1][0]);
  await page.locator("#diagramMode").click();
  await page.locator("#canvas").getByText("OfflineClass",{exact:true}).click();
  const selectedPanel=await page.locator("#drawingActions").boundingBox(),selectedSurface=await page.locator("#surface").boundingBox();
  assert.equal(await page.locator("#drawingActions #duplicate").isVisible(),true);
  assert.equal(await page.locator("#drawingActions #remove").isVisible(),true);
  await page.keyboard.press("Escape");
  assert.equal(await page.locator("#drawingActions").isVisible(),true);
  assert.equal(await page.locator("#duplicate").isVisible(),false);
  assert.equal(await page.locator("#remove").isVisible(),false);
  const unselectedPanel=await page.locator("#drawingActions").boundingBox();
  assert.equal(unselectedPanel.x,selectedPanel.x);
  assert.equal(unselectedPanel.y+unselectedPanel.height,selectedPanel.y+selectedPanel.height);
  assert.ok(unselectedPanel.width<selectedPanel.width);
  assert.deepEqual(await page.locator("#surface").boundingBox(),selectedSurface);
  await page.locator("#canvas").getByText("OfflineClass",{exact:true}).click();
  const fullWidth=(await page.locator("#surface").boundingBox()).width;
  assert.equal(await page.locator("#properties,#inspector").count(),0);
  assert.equal(await page.locator("#duplicate").isVisible(),true);
  assert.equal(await page.locator("#routeToggle").isVisible(),false);
  await page.keyboard.press("F2");
  assert.equal(await page.locator("#duplicate").isVisible(),false);
  assert.equal(await page.locator("#remove").isVisible(),false);
  assert.equal(await page.locator("#shapeMenu").isVisible(),true);
  await input.fill("RenamedClass");await input.press("Control+Enter");
  await page.locator("#canvas").getByText("RenamedClass",{exact:true}).click();
  await page.keyboard.press("Shift+F2");await input.fill("+run()\n+stop()");await input.press("Control+Enter");
  assert.match(await source.inputValue(),/RenamedClass/);
  assert.match(await source.inputValue(),/\+stop\(\)/);
  assert.equal((await page.locator("#surface").boundingBox()).width,fullWidth);
  const beforeFit=await readState();
  await page.locator("#fit").click();
  assert.deepEqual(await readState(),beforeFit);
  await page.locator("#undo").click();
  assert.doesNotMatch(await source.inputValue(),/\+stop\(\)/);
  await page.locator("#undo").click();
  assert.doesNotMatch(await source.inputValue(),/RenamedClass/);
  // Direct class member editing: populated and empty compartments, cancellation and history.
  await page.locator("#mermaidMode").click();
  const classSource='classDiagram\n class A["ClassName<br/>SecondLine"]\n A : +run()\n class B\n A --> B';
  await source.fill(classSource);await page.locator("#diagramMode").click();await page.locator("#fit").click();
  const memberInput=page.locator("#inlineText"),classA=page.locator('#canvas [data-node="A"]'),classB=page.locator('#canvas [data-node="B"]');
  await classA.getByText("+run()",{exact:true}).dblclick();
  assert.equal(await memberInput.inputValue(),"+run()");
  await memberInput.press("End");await memberInput.press("Enter");await memberInput.pressSequentially("+stop()");
  assert.equal(await memberInput.inputValue(),"+run()\n+stop()");
  await memberInput.press("Control+Enter");
  assert.match(await source.inputValue(),/A : \+stop\(\)/);
  assert.match(await source.inputValue(),/ClassName<br\/>SecondLine/);
  await classA.getByText("+stop()",{exact:true}).waitFor();
  const memberEdited=await source.inputValue();
  await page.locator("#undo").click();assert.equal(await source.inputValue(),classSource);
  await page.locator("#redo").click();assert.equal(await source.inputValue(),memberEdited);
  await page.locator("#fit").click();
  await classB.locator('rect[data-class-members="B"]').dblclick();
  assert.equal(await memberInput.inputValue(),"");
  await memberInput.fill("+value");await memberInput.press("Escape");
  assert.equal(await source.inputValue(),memberEdited);
  await classB.locator('rect[data-class-members="B"]').dblclick();
  await memberInput.fill("+value");await memberInput.press("Control+Enter");
  assert.match(await source.inputValue(),/B : \+value/);
  await classB.getByText("B",{exact:true}).dblclick();
  assert.equal(await memberInput.inputValue(),"B");
  await memberInput.fill("RenamedB");await memberInput.press("Control+Enter");
  assert.match(await source.inputValue(),/class B\["RenamedB"\]/);
  assert.match(await source.inputValue(),/B : \+value/);
  await classB.getByText("RenamedB",{exact:true}).click();await page.keyboard.press("Shift+F2");
  assert.equal(await memberInput.inputValue(),"+value");
  await memberInput.fill("");await memberInput.press("Control+Enter");
  assert.doesNotMatch(await source.inputValue(),/B : \+value/);
  await page.locator("#mermaidMode").click();
  await frame.locator("#diagram svg").getByText("+stop()",{exact:true}).first().waitFor({timeout:30000});
  assert.equal(await frame.locator("#error").textContent(),"");
  // Derived state matrix: multiple transitions, undefined cells, notes, history, reload and detachment.
  const stateChart='stateDiagram-v2\n [*] --> A\n A --> B : start [ready] / init()\n A --> C : start [fault] / report()\n B --> A : stop\n C --> [*]';
  await source.fill(stateChart);await page.locator("#diagramMode").click();
  await page.locator("#tableMode").click();assert.equal(await page.locator("#workspace").isVisible(),false);
  const startCell=page.locator('#transitionMatrix [data-state="A"][data-event="start"]'),emptyCell=page.locator('#transitionMatrix [data-state="A"][data-event="stop"]');
  assert.match(await startCell.textContent(),/B[\s\S]*C/);
  assert.match(await emptyCell.textContent(),/—/);
  await startCell.click();await page.locator("#tableNoteText").fill("詳細な手順\n安全確認");await page.locator("#tableNoteSave").click();
  assert.match(await startCell.textContent(),/安全確認/);
  await emptyCell.click();await page.locator("#tableNoteText").fill("停止中は無視");await page.locator("#tableNoteSave").click();
  assert.match(await emptyCell.textContent(),/停止中は無視/);
  assert.equal(await source.inputValue(),stateChart);
  await page.locator("#undo").click();assert.doesNotMatch(await emptyCell.textContent(),/停止中は無視/);
  await page.locator("#redo").click();assert.match(await emptyCell.textContent(),/停止中は無視/);
  const annotated=await readState();assert.equal(annotated.transitionNotes.length,2);
  await page.reload();await page.locator("#tableMode").click();assert.match(await startCell.textContent(),/安全確認/);
  await page.locator("#exportMenu").click();
  const csvPromise=page.waitForEvent("download");await page.locator("#tableCsv").click();const csvFile=await csvPromise;
  assert.equal(csvFile.suggestedFilename(),"state-transitions.csv");
  const csvStream=await csvFile.createReadStream(),csvChunks=[];for await(const chunk of csvStream){csvChunks.push(chunk);}
  assert.match(Buffer.concat(csvChunks).toString("utf8"),/安全確認/);
  await page.locator("#mermaidMode").click();await source.fill(stateChart.replace("start [ready]","begin [ready]").replace("start [fault]","begin [fault]"));
  await page.locator("#tableMode").click();await page.locator("#detachedNotes").waitFor({state:"visible"});
  await page.locator("#detachedNotes summary").click();assert.match(await page.locator("#detachedNoteList").textContent(),/安全確認/);
  assert.match(await emptyCell.textContent(),/停止中は無視/);
  await page.locator("#undo").click();assert.match(await startCell.textContent(),/安全確認/);
  await page.locator("#mermaidMode").click();await source.fill("flowchart TD\n X --> Y");await page.locator("#diagramMode").click();
  assert.equal(await page.locator("#tableMode").isVisible(),false);
  // Double-click a connector itself, including the bend handle that appears after selection.
  for(const [code,initial,expected] of [
    ['flowchart TD\n A --> B',"",/A -->\|new label\| B/],
    ['classDiagram\n A --> B : old',"old",/A --> B : new label/],
    ['stateDiagram-v2\n A --> B',"",/A --> B : new label/],
    ['sequenceDiagram\n A->>B: old',"old",/A->>B: new label/]
  ]){
    await page.locator("#mermaidMode").click();await source.fill(code);
    await page.locator("#diagramMode").click();await page.locator("#zoom").click();
    const connector=page.locator('#canvas .edge[data-edge="e0"] polyline').last();
    const clickPoint=await connector.evaluate(el=>{
      const p=el.getPointAtLength(el.getTotalLength()/2),q=p.matrixTransform(el.getScreenCTM());
      return {x:q.x,y:q.y};
    });
    await page.mouse.click(clickPoint.x,clickPoint.y);
    assert.equal(await input.isVisible(),false);
    const beforeConnector=await readState();
    await page.mouse.click(clickPoint.x,clickPoint.y);
    await input.waitFor({state:"visible"});assert.equal(await input.inputValue(),initial);
    await input.fill("new label");await input.press("Control+Enter");
    assert.match(await source.inputValue(),expected);
    const afterConnector=await readState();
    assert.deepEqual(afterConnector.routes,beforeConnector.routes);
    assert.deepEqual(afterConnector.labels,beforeConnector.labels);
    await page.locator("#undo").click();assert.deepEqual(await readState(),beforeConnector);
    await page.locator("#redo").click();assert.deepEqual(await readState(),afterConnector);
    // Direct editing centers the viewport, so resolve the connector's current screen position again.
    const updatedPoint=await connector.evaluate(el=>{
      const p=el.getPointAtLength(el.getTotalLength()/2),q=p.matrixTransform(el.getScreenCTM());
      return {x:q.x,y:q.y};
    });
    await page.mouse.dblclick(updatedPoint.x,updatedPoint.y);
    await input.waitFor({state:"visible"});assert.equal(await input.inputValue(),"new label");
    await input.fill("discard");await input.press("Escape");assert.deepEqual(await readState(),afterConnector);
  }
  // Independent tabs share one autosave slot, while their editable documents stay independent.
  const writerContext=await browser.newContext(),writer=await writerContext.newPage();
  await writer.goto("http://127.0.0.1:8765/");
  const fixture={version:3,source:"flowchart TD\n A -->|one| B\n A -->|two| B",positions:{},labels:{e0:{x:10,y:20},e1:{x:30,y:40}},routes:{e0:{points:[{x:140,y:240}]}}};
  writer.once("dialog",dialog=>dialog.accept());
  await writer.locator("#file").setInputFiles({name:"routes.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(fixture))});
  const saved=()=>writer.evaluate(()=>JSON.parse(localStorage.getItem("sadamaru:editor:/")));
  await writer.waitForFunction(()=>JSON.parse(localStorage.getItem("sadamaru:editor:/"))?.source.includes("|two|"));
  const original=await saved(),peer=await writerContext.newPage();
  await peer.goto(writer.url());await peer.locator("#saveWarning").waitFor();
  await peer.locator("#mermaidMode").click();
  await peer.locator("#source").fill("flowchart TD\n X --> Y");
  await peer.locator("#diagramMode").click();await peer.locator('[data-node="X"]').waitFor();
  assert.deepEqual(await saved(),original);
  await writer.locator("#mermaidMode").click();
  const renamed="flowchart TD\n A -->|two| B\n A -->|new| B";
  await writer.locator("#source").fill(renamed);await writer.locator("#diagramMode").click();
  const renamedState=await saved();
  assert.deepEqual(renamedState.routes.e1,original.routes.e0);
  assert.deepEqual(renamedState.labels,{e0:original.labels.e1,e1:original.labels.e0});
  await writer.locator("#undo").click();assert.deepEqual(await saved(),original);
  await writer.locator("#redo").click();assert.deepEqual(await saved(),renamedState);
  await writer.locator("#mermaidMode").click();
  await writer.locator("#source").fill(renamed.replace("|two|","|left|").replace("|new|","|right|"));
  await writer.locator("#diagramMode").click();
  assert.deepEqual((await saved()).labels,{});assert.deepEqual((await saved()).routes,{});
  await writer.close();await peer.reload();
  await peer.locator("#mermaidMode").click();await peer.locator("#source").fill("flowchart TD\n X --> Z");
  await peer.locator("#diagramMode").click();
  await peer.waitForFunction(()=>JSON.parse(localStorage.getItem("sadamaru:editor:/")).source.includes("X --> Z"));
  await writerContext.close();
  // Touch emulation: pinch must change only the viewport, not the document.
  const touchContext=await browser.newContext({hasTouch:true,isMobile:true,viewport:{width:390,height:844},serviceWorkers:"allow"});
  const touchPage=await touchContext.newPage();
  await touchPage.goto("http://127.0.0.1:8765/");
  await touchPage.locator("#canvas").waitFor({state:"visible"});
  const touchState=await touchPage.locator("#source").inputValue();
  const box=await touchPage.locator("#surface").boundingBox(),x=box.x+box.width/2,y=box.y+box.height/2;
  const cdp=await touchContext.newCDPSession(touchPage);
  await cdp.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x:x-25,y,id:1},{x:x+25,y,id:2}]});
  await cdp.send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{x:x-60,y,id:1},{x:x+60,y,id:2}]});
  await cdp.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
  assert.ok(parseInt(await touchPage.locator("#zoom").textContent(),10)>100);
  assert.equal(await touchPage.locator("#source").inputValue(),touchState);
  assert.equal(await touchPage.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await touchContext.close();
  assert.deepEqual(errors,[]);
  console.log("PASS canvas-first layout, context actions, mobile menus, viewport fit, touch pinch and exports");
  console.log("PASS direct draft input, chaining, branch placement, IME, undo/redo and Mermaid sync");
  console.log("PASS source preservation, lazy preview, recovery, GUI edit, mode switch and history");
}finally{
  await browser.close();
}
