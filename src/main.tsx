/** @file @brief Shared React entry point and environment selection. */
import {useEffect, useRef, useState} from 'react';
import {initialWorkspace, type WorkspaceCommands, type WorkspaceView} from './application/workspace-view.ts';
import {createRoot} from 'react-dom/client';
import {Header} from './components/Header.tsx';
import {Workspace} from './components/Workspace.tsx';
import {mountEditor} from './engine/app.ts';
import {browserHost} from './platform/browser.ts';
import {vscodeHost} from './platform/vscode.ts';
import './styles/theme.css';

const HOSTED = document.querySelector('meta[name="sadamaru-format"]') !== null;

/** @brief Mount the same header, drawing workspace, and footer in both hosts. */
function App() {
  const shell = useRef<HTMLDivElement>(null);
  const canvas = useRef<SVGSVGElement>(null);
  const commands = useRef<WorkspaceCommands | null>(null);
  const [view, setView] = useState<WorkspaceView>(initialWorkspace);
  useEffect(() => {
    if (!shell.current || !canvas.current) return;
    const editor = mountEditor(shell.current, canvas.current, HOSTED ? vscodeHost() : browserHost(), setView);
    commands.current = editor;
    return () => {
      commands.current = null;
      editor.dispose();
    };
  }, []);
  return <div ref={shell} className="app-shell"><Header hosted={HOSTED} commands={commands} view={view}/>
    <Workspace view={view} canvasRef={canvas} commands={commands}/>
  </div>;
}

createRoot(document.getElementById('root')!).render(<App/>);
if (!HOSTED && import.meta.env.PROD && 'serviceWorker' in navigator && window.isSecureContext) {
  void navigator.serviceWorker.register(new URL('./sw.js', document.baseURI), {scope: './', updateViaCache: 'none'})
    .catch(error => console.warn('Offline support:', error));
}
