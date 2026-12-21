/** @file @brief Relative static output and scoped application-shell cache generation. */
import {defineConfig} from 'vite';
import {readdir,readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
export default defineConfig({
  base:'./',
  define: {'import.meta.env.PACKAGE_VERSION': JSON.stringify(process.env.npm_package_version)},
  plugins:[{name:'offline-shell',async closeBundle(){
    const root=resolve('dist');
    const paths=(await readdir(root,{recursive:true,withFileTypes:true})).filter(entry=>entry.isFile() && !['sw.js', 'web.config', '.nojekyll', 'LICENSE', 'THIRD-PARTY-NOTICES.txt', 'provenance.json'].includes(entry.name)).map(entry=>resolve(entry.parentPath,entry.name)).sort();
    const hash=createHash('sha256');
    for(const path of paths){hash.update(path.slice(root.length));hash.update(await readFile(path));}
    const version=hash.digest('hex').slice(0,16);
    const assets=paths.map(path=>'./'+path.slice(root.length+1).replaceAll('\\','/'));
    const renderer = assets.find(path => path.endsWith('/mermaid.min.js'));
    if (!renderer) throw Error('Missing offline Mermaid renderer');
    const digest = createHash('sha256').update(await readFile(resolve(root, renderer))).digest('base64');
    const script=`const PREFIX='sadamaru-editor:'+self.registration.scope+':';
const CACHE=PREFIX+${JSON.stringify(version)};
const ASSETS=${JSON.stringify(assets)};
const RENDERER=${JSON.stringify(renderer)};
const DIGEST=${JSON.stringify(digest)};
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
});`;
    await writeFile(resolve(root,'sw.js'),script);
  }}]
});
