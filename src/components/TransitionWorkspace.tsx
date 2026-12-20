/** @file @brief Hold pagination and the supplemental-note dialog in React. */
import {useLayoutEffect, useRef, useState} from 'react';
import {transitionCell, type TransitionTable} from '../domain/model.ts';
import type {NoteTarget, TransitionNote} from '../application/transition-notes.ts';
import {TransitionMatrix} from './TransitionMatrix.tsx';

const TABLE_ROWS = 25;
const TABLE_COLUMNS = 12;

/** @brief Data and actions for the state transition view. */
interface Props {
  table: TransitionTable;
  notes: TransitionNote[];
  readOnly: boolean;
  revision: string;
  save: (target: NoteTarget, text: string, revision: string) => void;
}

/** @brief Show a bounded view of a state transition table and its note editor.
 * @param [in] props Current derived matrix and edit callback.
 * @return Shared table workspace.
 */
export function TransitionWorkspace({table, notes, readOnly, revision, save}: Props) {
  const [rowIndex, setRowIndex] = useState(0);
  const [eventIndex, setEventIndex] = useState(0);
  const [draft, setDraft] = useState<(NoteTarget & {revision: string}) | null>(null);
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const scroll = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const rowPages = Math.max(1, Math.ceil(table.rows.length / TABLE_ROWS));
  const eventPages = Math.max(1, Math.ceil(table.events.length / TABLE_COLUMNS));
  const rowPage = Math.min(rowIndex, rowPages - 1);
  const eventPage = Math.min(eventIndex, eventPages - 1);
  const rows = table.rows.slice(rowPage * TABLE_ROWS, (rowPage + 1) * TABLE_ROWS);
  const events = table.events.slice(eventPage * TABLE_COLUMNS, (eventPage + 1) * TABLE_COLUMNS);

  useLayoutEffect(() => {
    scroll.current?.scrollTo(0, 0);
  }, [rowPage, eventPage]);

  useLayoutEffect(() => {
    if (draft && !dialog.current?.open) {
      dialog.current?.showModal();
      field.current?.focus();
    }
  }, [draft]);

  /** @brief Open a note without writing to the document.
   * @param [in] from Source state ID.
   * @param [in] event Transition event.
   * @param [in] stateName Display name.
   * @param [in] index Existing note index, or -1.
   */
  function editNote(from: string, event: string, stateName: string, index: number) {
    if (readOnly) return;
    setError('');
    setText(notes[index]?.text ?? '');
    setDraft({from, event, stateName, index, revision});
  }

  /** @brief Commit the draft and keep it visible if validation fails. */
  function saveNote() {
    if (!draft || readOnly) return;
    try {
      save(draft, text, draft.revision);
      dialog.current?.close();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    }
  }

  return <>
    <div className="transition-head">
      <span>状態遷移表 · 図から自動生成</span>
      <span>セルを選択して補足を編集</span>
    </div>
    <div className="transition-pagers">
      <div id="tableRowsPager" hidden={rowPages <= 1}>
        <button id="tablePrevRows" type="button" aria-label="前の状態" disabled={!rowPage} onClick={() => setRowIndex(rowPage - 1)}>‹</button>
        <span>状態 <span id="tableRowIndicator">{rowPage + 1} / {rowPages}</span></span>
        <button id="tableNextRows" type="button" aria-label="次の状態" disabled={rowPage + 1 >= rowPages} onClick={() => setRowIndex(rowPage + 1)}>›</button>
      </div>
      <div id="tableColumnsPager" hidden={eventPages <= 1}>
        <button id="tablePrevColumns" type="button" aria-label="前のイベント" disabled={!eventPage} onClick={() => setEventIndex(eventPage - 1)}>‹</button>
        <span>イベント <span id="tableColumnIndicator">{eventPage + 1} / {eventPages}</span></span>
        <button id="tableNextColumns" type="button" aria-label="次のイベント" disabled={eventPage + 1 >= eventPages} onClick={() => setEventIndex(eventPage + 1)}>›</button>
      </div>
    </div>
    <div id="transitionScroll" className="transition-scroll" ref={scroll}>
      <p id="tableEmpty" hidden={table.events.length > 0}>遷移を追加するとイベント列が生成されます。</p>
      <TransitionMatrix rows={rows.map(row => ({
        id: row.id, name: table.names.get(row.id) ?? row.id,
        cells: events.map(event => ({event, text: transitionCell(table, row.id, event)})),
      }))} events={events} notes={notes} readOnly={readOnly} editNote={editNote}/>
    </div>
    <dialog id="tableNoteDialog" aria-labelledby="tableNoteHeading" ref={dialog} onClose={() => setDraft(null)}>
      <div className="dialog-head"><h2 id="tableNoteHeading">
        {draft ? draft.stateName + ' / ' + (draft.event || '（イベントなし）') : ''}
      </h2></div>
      <label htmlFor="tableNoteText">補足（空欄で削除）</label>
      <textarea id="tableNoteText" ref={field} rows={7} maxLength={4000} value={text} onChange={event => setText(event.target.value)}/>
      <p id="tableNoteError" role="alert">{error}</p>
      <div className="table-note-actions">
        <button id="tableNoteCancel" type="button" onClick={() => dialog.current?.close()}>キャンセル</button>
        <button id="tableNoteSave" type="button" onClick={saveNote}>反映</button>
      </div>
    </dialog>
  </>;
}
