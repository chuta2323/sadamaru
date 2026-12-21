/** @file @brief Test-only mount/unmount harness for the shared editor. */
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {useState, useRef, useLayoutEffect} from 'react';
import {Header} from '../src/components/Header.tsx';
import {Workspace} from '../src/components/Workspace.tsx';
import {mountEditor} from '../src/engine/app.ts';
import {initialWorkspace, type WorkspaceCommands, type WorkspaceView} from '../src/application/workspace-view.ts';
import type {EditorHost} from '../src/platform/types.ts';

const counters = {mounts:0, disposals:0, updates:[] as string[]};
const initial = {version:3, source:'flowchart TD\n A[Initial] --> B[End]',positions:{},labels:{},routes:{}};
const root = createRoot(document.getElementById('root')!);

/** @brief Mount the real editor with an isolated, observable host. */
function Harness() {
  const shell = useRef<HTMLDivElement>(null);
  const canvas = useRef<SVGSVGElement>(null);
  const commands = useRef<WorkspaceCommands|null>(null);
  const [view,setView] = useState<WorkspaceView>(initialWorkspace);
  useLayoutEffect(()=>{
    const host: EditorHost = {
      mode:'browser',
      start(callbacks) {counters.mounts++;callbacks.load(JSON.stringify(initial));},
      update(snapshot) {counters.updates.push(snapshot);},
      exportFile() {},
      dispose() {counters.disposals++;},
    };
    const editor = mountEditor(shell.current!,canvas.current!,host,setView);
    commands.current = editor;
    return () => {commands.current=null;editor.dispose();};
  },[]);
  return <div ref={shell}><Header hosted={false} commands={commands} view={view}/>
    <Workspace view={view} canvasRef={canvas} commands={commands}/></div>;
}

Object.assign(window,{
  phase8Counters:counters,
  mountPhase8:()=>flushSync(()=>root.render(<Harness/>)),
  unmountPhase8:()=>flushSync(()=>root.render(null)),
});
