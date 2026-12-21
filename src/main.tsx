/** @file @brief Shared React entry point and environment selection. */
import {useEffect, useRef, useState} from 'react';
import type {WorkspaceCommands, WorkspaceView} from './application/workspace-view.ts';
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
  const [view, setView] = useState<WorkspaceView>({
    mode: 'diagram', source: '', tableAvailable: false, sourceDisabled: true, canUndo: false, canRedo: false,
  });
  useEffect(() => {
    if (!shell.current || !canvas.current) return;
    const editor = mountEditor(shell.current, canvas.current, HOSTED ? vscodeHost() : browserHost(), setView);
    commands.current = editor;
    return () => {
      commands.current = null;
      editor.dispose();
    };
  }, []);
  return <div ref={shell} className="app-shell"><Header hosted={HOSTED} commands={commands}/>
    <Workspace view={view} canvasRef={canvas}
      selectMode={mode => commands.current?.selectMode(mode)} changeSource={source => commands.current?.changeSource(source)}
      undo={() => commands.current?.undo()} redo={() => commands.current?.redo()}/>
  </div>;
}

createRoot(document.getElementById('root')!).render(<App/>);
if (!HOSTED && import.meta.env.PROD && 'serviceWorker' in navigator && window.isSecureContext) {
  void navigator.serviceWorker.register(new URL('./sw.js', document.baseURI), {scope: './', updateViaCache: 'none'})
    .catch(error => console.warn('Offline support:', error));
}
