/** @file @brief Shared React entry point and environment selection. */
import {useEffect, useRef} from 'react';
import {createRoot} from 'react-dom/client';
import {Header} from './components/Header.tsx';
import {Workspace} from './components/Workspace.tsx';
import {mountEditor} from './engine/app.mjs';
import {browserHost} from './platform/browser.ts';
import {vscodeHost} from './platform/vscode.ts';
import './styles/theme.css';

const HOSTED = document.querySelector('meta[name="sadamaru-format"]') !== null;

/** @brief Mount the same header, drawing workspace, and footer in both hosts. */
function App() {
  const shell = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!shell.current) return;
    return mountEditor(shell.current, HOSTED ? vscodeHost() : browserHost());
  }, []);
  return <div ref={shell} className="app-shell"><Header/><Workspace/></div>;
}

createRoot(document.getElementById('root')!).render(<App/>);
if (!HOSTED && import.meta.env.PROD && 'serviceWorker' in navigator && window.isSecureContext) {
  void navigator.serviceWorker.register(new URL('./sw.js', document.baseURI), {scope: './', updateViaCache: 'none'})
    .catch(error => console.warn('Offline support:', error));
}
