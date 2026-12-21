/** @file @brief Clipboard I/O for the shared diagram editor. */
import {rasterizePng, type Drawing} from '../engine/drawing-export.ts';

/** @brief Preserve the original click activation by passing a promise to ClipboardItem. */
export async function copyDrawingPng(drawing:()=>Drawing) {
  if(!navigator.clipboard?.write||typeof ClipboardItem!=="function")throw Error("PNGコピー非対応のブラウザです。");
  const blob=rasterizePng(drawing());
  // Some platforms reject the clipboard write before consuming the promised image.
  blob.catch(()=>{});
  await navigator.clipboard.write([new ClipboardItem({"image/png":blob})]);
}
