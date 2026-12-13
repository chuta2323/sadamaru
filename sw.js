/** @file sw.js @brief Versioned offline application shell for sadamaru. */
const CACHE_PREFIX="sadamaru-shell-";
const CACHE_NAME=CACHE_PREFIX+"4.0.0-r1";
const SHELL_FILES=["./index.html","./style.css?v=4.0.0","./app.mjs?v=4.0.0-r1","./model.mjs?v=4.0.0","./layout.mjs?v=4.0.0","./mermaid-preview.mjs?v=4.0.0","./preview.html?v=4.0.0","./vendor/mermaid-11.16.1/mermaid.min.js","./manifest.webmanifest","./icons/icon-192.png?v=4.0.0","./icons/icon-512.png?v=4.0.0"];
const INDEX_URL=new URL("./index.html",self.registration.scope).href;
const SHELL_URLS=new Set(SHELL_FILES.map(path=>new URL(path,self.registration.scope).href));

self.addEventListener("install",event=>{
  // Fetch a complete release before activation; do not interrupt an open editor.
  event.waitUntil(caches.open(CACHE_NAME).then(cache=>cache.addAll(SHELL_FILES.map(path=>new Request(new URL(path,self.registration.scope),{cache:"reload"})))));
});

self.addEventListener("activate",event=>{
  // Only remove this application's obsolete caches, not other GitHub Pages apps.
  event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>(key.startsWith(CACHE_PREFIX)&&key!==CACHE_NAME)).map(key=>caches.delete(key)))));
});

self.addEventListener("fetch",event=>{
  const request=event.request,url=new URL(request.url);
  if (request.method!=="GET"||url.origin!==self.location.origin||!url.href.startsWith(self.registration.scope)) return;
  const navigation=request.mode==="navigate"&&(url.pathname===new URL("./",self.registration.scope).pathname||url.pathname===new URL(INDEX_URL).pathname);
  if (!navigation&&!SHELL_URLS.has(url.href)) return;
  // A single active worker serves one coherent release, even during an update.
  event.respondWith(caches.open(CACHE_NAME).then(async cache=>{
    const cached=await cache.match(navigation?INDEX_URL:request);
    return cached??fetch(request);
  }));
});
