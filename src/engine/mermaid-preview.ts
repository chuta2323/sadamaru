/** @file mermaid-preview.ts @brief Load the bundled renderer on demand inside an isolated iframe. */
const PREVIEW_URL="./preview.html";
const BUNDLE_URL="./vendor/mermaid-11.16.1/mermaid.min.js";
const LOAD_TIMEOUT=20000;

/** @brief Create a lazy, network-isolated preview controller.
 * @param [in] frame Sandboxed iframe.
 * @param [in] status Preview status element.
 * @return Controller with render(source).
 */
export function createPreview(frame: HTMLIFrameElement, status: HTMLElement, signal: AbortSignal){
  let source = "";
  let sent: string | null = null, bundle: string | null = null;
  let ready = false, loading = false;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  /** @brief Display a load error and allow retry on the next render request.
   * @param [in] message Error message.
   */
  function fail(message: string){
    clearTimeout(timeout);timeout=undefined;bundle=null;loading=false;ready=false;sent=null;
    frame.removeAttribute("srcdoc");status.textContent=message;status.classList.add("error");
  }
  /** @brief Send the latest source to the initialized renderer. */
  function send(){
    if(ready&&sent!==source){
      frame.contentWindow?.postMessage({kind:"render",source},"*");sent=source;
    }
  }
  /** @brief Fetch the cached shell and renderer from the controlled parent page. */
  async function load(){
    loading=true;status.textContent="読み込み中…";status.classList.remove("error");
    try{
      const localPreview=document.querySelector<HTMLMetaElement>('meta[name="sadamaru-preview"]')?.content;
      const localBundle=document.querySelector<HTMLMetaElement>('meta[name="sadamaru-bundle"]')?.content;
      const responses=await Promise.all([fetch(localPreview || PREVIEW_URL, {signal}), fetch(localBundle || BUNDLE_URL, {signal})]);
      if(responses.some(response=>!response.ok))throw Error("同梱ファイルがありません。");
      const [html,js]=await Promise.all(responses.map(response=>response.text()));
      if(!js.trim())throw Error("Mermaid本体が空です。");
      bundle=js;timeout=setTimeout(()=>fail("初期化がタイムアウトしました。Mermaid画面を開き直してください。"),LOAD_TIMEOUT);frame.srcdoc=html;
    }catch(error){
      if (!signal.aborted) {
        fail("読み込み失敗: " + (error instanceof Error ? error.message : String(error)) + "。Mermaid画面を開き直してください。");
      }
    }
  }
  window.addEventListener("message",event=>{
    if(event.source!==frame.contentWindow||event.origin!=="null")return;
    const data=event.data;
    if(data?.kind==="ready"&&loading&&bundle!==null){
      frame.contentWindow?.postMessage({kind:"initialize",bundle},"*");bundle=null;
    }else if(data?.kind==="renderer-ready"&&loading){
      clearTimeout(timeout);timeout=undefined;ready=true;loading=false;status.textContent="11.16.1";send();
    }else if(data?.kind==="renderer-error"&&loading){
      fail("初期化失敗: "+String(data.message??"不明なエラー"));
    }
  },{signal});
  signal?.addEventListener("abort",()=>clearTimeout(timeout),{once:true});
  return {
    /** @brief Render the latest Mermaid source, initializing the renderer only once.
     * @param [in] value Mermaid source.
     */
    render(value: string){
      source=value;
      if(ready){send();}
      else if(!loading){load();}
    }
  };
}
