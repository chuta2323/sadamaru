/** @file @brief Record a synthetic, reproducible startup, edit and viewport baseline. */
import {createServer} from 'node:http';
import {once} from 'node:events';
import {execFileSync} from 'node:child_process';
import {resolve,sep,extname} from 'node:path';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir, readdir, stat} from 'node:fs/promises';

/**
 * @brief Measure cold startup and saved edits, and record screenshots for layout comparisons.
 * @param [in] browser Chromium instance.
 * @param [in] base Deployment URL ending in a slash.
 */
export async function measureBaseline(browser, base) {
  const app = 'sadamaru';
  const key = 'sadamaru:editor:/one/';
  const fixture = {version:3, source:'flowchart TD\n' + Array.from({length:79}, (_,i) => ' N'+i+'[Node'+i+'] --> N'+(i+1)+'[Node'+(i+1)+']').join('\n'), positions:Object.fromEntries(Array.from({length:80},(_,i)=>['N'+i,{x:100+220*(i%8),y:100+100*Math.floor(i/8)}])), labels:{}, routes:{}};
  const metrics = [];
  const output = 'test-results/phase8';
  await mkdir(output, {recursive:true});
  const variants = {step2:'1557f0fefbfcc26e0a300af6a232a675fc4bf1d2',step4:'f61c34ad2aa31b4acc6522b6fae942f8edf79d36', current:null};
  const roots = {};
  for(const [version,sha] of Object.entries(variants)){
    if(!sha){ roots[version]=resolve('dist'); continue; }
    const cwd=resolve(output,version);
    await mkdir(cwd,{recursive:true});
    execFileSync('git',['fetch','--no-tags','--depth=1','origin',sha]);
    const archive=execFileSync('git',['archive',sha,'src','public','index.html','vite.config.ts','package.json'],{maxBuffer:16*1024*1024});
    execFileSync('tar',['-xf','-'],{cwd,input:archive});
    execFileSync(process.execPath,[resolve('node_modules/vite/bin/vite.js'),'build'],{cwd,stdio:'inherit'});
    roots[version]=resolve(cwd,'dist');
  }
  let root;
  const server=createServer(async(req,res)=>{
    try{
      const path=new URL(req.url,'http://localhost').pathname;
      const file=resolve(root,path.slice(5)||'index.html');
      if(!path.startsWith('/one/')||!file.startsWith(root+sep))throw Error('invalid path');
      const data=await readFile(file);
      res.writeHead(200,{'Content-Type':{'.js':'text/javascript','.css':'text/css','.html':'text/html','.png':'image/png'}[extname(file)]||'application/octet-stream','Cache-Control':'no-cache'}).end(data);
    }catch{res.writeHead(404).end();}
  }).listen(0,'127.0.0.1');
  await once(server,'listening');
  const url='http://127.0.0.1:'+server.address().port+'/one/';
  try{
  const versions=Object.keys(roots);
  for (let i = 0; i < 11; i++) {
    const order=versions.slice(i%versions.length).concat(versions.slice(0,i%versions.length));
    for(const version of order){
    root=roots[version];
    const context = await browser.newContext({viewport:{width:1280,height:800},deviceScaleFactor:1,serviceWorkers:'block'});
    try {
      await context.addInitScript(({key, fixture}) => {
        localStorage.setItem(key, JSON.stringify(fixture));
        const set = Storage.prototype.setItem;
        Storage.prototype.setItem = function(name, value) {
          set.call(this, name, value);
          if (name === key && value.includes('Changed')) window.savedAt = performance.now();
        };
      }, {key, fixture});
      const page = await context.newPage();
      await page.goto(url, {waitUntil:'domcontentloaded'});
      const node = page.locator('#canvas [data-node="N0"]');
      await node.waitFor();
      const startup = await page.evaluate(() => ({ms:performance.now(), bytes:[...performance.getEntriesByType('navigation'),...performance.getEntriesByType('resource')].reduce((n,r)=>n+r.transferSize,0)}));
      await page.waitForFunction(async key => (await navigator.locks.query()).held.some(lock => lock.name === key),key);
      await node.dblclick();
      const input = page.locator('#inlineText');
      await input.fill('Changed');
      await page.evaluate(()=>{window.editAt=performance.now();});
      await input.press('Control+Enter');
      const changed = page.locator('#canvas').getByText('Changed',{exact:true});
      await changed.waitFor();
      const visible = await page.evaluate(()=>performance.now()-window.editAt);
      await page.waitForFunction(()=>window.savedAt!==undefined);
      const saved = await page.evaluate(()=>window.savedAt-window.editAt);
      const surface = page.locator('#surface');
      // Measure frame intervals while a real pointer moves along the drawing area.
      const box = await surface.boundingBox();
      const target = await changed.boundingBox();
      const x = Math.min(box.x+box.width-60, Math.max(box.x+50,target.x+target.width/2));
      const y = Math.min(box.y+box.height-60, Math.max(box.y+50,target.y+target.height/2));
      await page.mouse.move(x,y);
      await page.mouse.down({button:'left'});
      await page.evaluate(()=>{
        window.frameTimes=[];
        window.recordFrames=true;
        const record=time=>{
          window.frameTimes.push(time);
          if (window.recordFrames) requestAnimationFrame(record);
        };
        requestAnimationFrame(record);
      });
      for(let step=1;step<=20;step++) {
        await page.mouse.move(x+step*2,y+step);
        await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(resolve)));
      }
      const frames = await page.evaluate(()=>{
        window.recordFrames=false;
        return window.frameTimes.slice(1).map((v,i)=>v-window.frameTimes[i]);
      });
      await page.mouse.up({button:'left'});
      const frameMs = frames.reduce((a,b)=>a+b,0)/Math.max(1,frames.length);
      const sample={startup:startup.ms, bytes:startup.bytes, visible, saved, frameMs};
      if(i){
        console.log('PAIRED '+JSON.stringify({version,i,...sample}));
        if(version==='current')metrics.push(sample);
      }
      if(i===10 && version==='current'){
        const moved=await page.evaluate(key=>JSON.parse(localStorage.getItem(key)).positions.N0,key);
        assert.ok(moved.x!==100 || moved.y!==100,'drag must move the saved node');
        for(let j=0;j<60;j++){
          await node.click();
          await page.locator('#canvas').press('F2');
          await input.fill('Round'+j);
          await input.press('Control+Enter');
          await node.getByText('Round'+j,{exact:true}).waitFor();
        }
        for(let j=0;j<50;j++)await page.locator('#undo').click();
        await node.getByText('Round9',{exact:true}).waitFor();
        for(let j=0;j<50;j++)await page.locator('#redo').click();
        await node.getByText('Round59',{exact:true}).waitFor();
        const last=await page.evaluate(key=>JSON.parse(localStorage.getItem(key)),key);
        assert.deepEqual(last.positions.N0,moved);
        assert.ok(last.source.includes('Round59'));
        console.log('STRESS PASS 60 edits, 50 undo, 50 redo, saved drag',moved);
      }
    } finally {
      await context.close();
    }
    }
  }
  }finally{server.close();}
  const median = values => {const sorted = [...values].sort((a,b)=>a-b);return (sorted[4]+sorted[5])/2;};
  const assetSizes = await Promise.all((await readdir('dist/assets')).filter(f=>/\.(js|css)$/.test(f)).map(async f=>({file:f,bytes:(await stat('dist/assets/'+f)).size})));
  console.log('PHASE8_BASELINE '+JSON.stringify({app,browser:browser.version(),fixture:'80 nodes / 79 edges',samples:metrics,median:Object.fromEntries(Object.keys(metrics[0]).map(k=>[k,median(metrics.map(m=>m[k]))])),assets:assetSizes}));
  for (const mobile of [false,true]) {
    const viewport = mobile ? {width:390,height:844}:{width:1280,height:800};
    const context = await browser.newContext({viewport,hasTouch:mobile,isMobile:mobile,deviceScaleFactor:1,serviceWorkers:'block'});
    try {
      const page = await context.newPage();
      await page.goto(base);
      const small = {version:3,source:'stateDiagram-v2\n A --> B : start',positions:{A:{x:100,y:100},B:{x:100,y:220}},labels:{},routes:{}};
      page.once('dialog',d=>d.accept());
      await page.locator('#file').setInputFiles({name:'sample.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(small))});
      const node = page.locator('#canvas [data-node="A"]');
      await node.waitFor();
      const capture = async name => {
        const filename = output+'/'+viewport.width+'-'+name+'.png';
        const bytes = await page.screenshot({path:filename,animations:'disabled',caret:'hide'});
        const surface = await page.locator('#surface').boundingBox();
        console.log('PHASE8_SCREEN '+JSON.stringify({app,viewport,name,surface,hash:createHash('sha256').update(bytes).digest('hex')}));
      };
      await capture('normal');
      await node.click();
      await capture('selected');
      await page.locator('#canvas').press('F2');
      const field = page.locator('#inlineText');
      await field.waitFor();
      await capture('edit');
      await field.press('Escape');
      await page.locator('#tableMode').click();
      await capture('alternate');
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    } finally {
      await context.close();
    }
  }
}
