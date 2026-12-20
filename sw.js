const PREFIX='sadamaru-editor:'+self.registration.scope+':';
const CACHE=PREFIX+"37ca78fe76ceea41";
const ASSETS=["./assets/index-D8xkIDgc.js","./assets/index-VGyBLQm4.css","./icons/icon-192.png","./icons/icon-512.png","./index.html","./manifest.webmanifest","./preview.html","./vendor/mermaid-11.16.1/mermaid.min.js"];
const RENDERER="./vendor/mermaid-11.16.1/mermaid.min.js";
const DIGEST="GDJ773DZb7UF/nKH2fanNi6/B/9ldt36/7Ggbz4aKVQ=";
/** @brief Reuse only verified renderer bytes from this application's previous installation.
 * @param [in] cache Destination cache for the new build.
 */
async function installRenderer(cache) {
  for (const name of await caches.keys()) {
    if (!name.startsWith(PREFIX) || name === CACHE) continue;
    const hit = await caches.match(RENDERER, {cacheName:name});
    if (!hit) continue;
    const hash = await crypto.subtle.digest('SHA-256', await hit.clone().arrayBuffer());
    if (btoa(String.fromCharCode(...new Uint8Array(hash))) === DIGEST) return cache.put(RENDERER, hit);
  }
  return cache.add(new Request(RENDERER, {cache:'reload', integrity:'sha256-' + DIGEST}));
}
/** @brief Keep the active cache until the entire replacement is available. */
async function installShell() {
  const cache = await caches.open(CACHE);
  const shell = ASSETS.filter(path => path !== RENDERER).map(path => new Request(path,{cache:'reload'}));
  await Promise.all([cache.addAll(shell), installRenderer(cache)]);
}
self.addEventListener('install',event=>event.waitUntil(installShell()));
self.addEventListener('activate',event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key.startsWith(PREFIX)&&key!==CACHE).map(key=>caches.delete(key))))));
self.addEventListener('fetch',event=>{
  if(event.request.method!=='GET')return;
  const url=new URL(event.request.url);
  if(!url.href.startsWith(self.registration.scope))return;
  const shell=new URL('./index.html',self.registration.scope);
  if(event.request.mode==='navigate'&&(url.href===self.registration.scope||url.href===shell.href)){
    event.respondWith(caches.open(CACHE).then(cache=>cache.match(shell.href)).then(hit=>hit||fetch(event.request)));return;
  }
  if(ASSETS.some(path=>new URL(path,self.registration.scope).href===url.href)){
    event.respondWith(caches.open(CACHE).then(cache=>cache.match(event.request)).then(hit=>hit||fetch(event.request)));
  }
});