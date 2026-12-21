/** @file @brief Display the derived transition matrix with edit actions for each cell. */
import type {TransitionNote} from '../application/transition-notes.ts';

/** @brief Derived display data for one visible matrix row. */
interface TransitionRow {
  id: string;
  name: string;
  cells: {event: string; text: string}[];
}

/** @brief Properties for the visible transition matrix. */
interface TransitionMatrixProps {
  rows: TransitionRow[];
  events: string[];
  notes: TransitionNote[];
  readOnly: boolean;
  editNote: (from: string, event: string, name: string, index: number) => void;
}

/** @brief Render cells and detached supplements without owning the diagram or its history.
 * @param [in] props Current matrix data and the annotation edit action.
 * @return Transition matrix and detached supplements.
 */
export function TransitionMatrix({rows, events, notes, readOnly, editNote}: TransitionMatrixProps) {
  const active = new Map(notes.flatMap((note, index) => note.detached ? [] : [[JSON.stringify([note.from, note.event]), index]]));
  return <>
    <table id="transitionMatrix" aria-label="状態とイベントの対応表">
      <thead><tr>
        <th scope="col">現在の状態 / イベント</th>
        {events.map(event => <th key={event} scope="col">{event || '（イベントなし）'}</th>)}
      </tr></thead>
      <tbody>{rows.map(row => <tr key={row.id}>
        <th scope="row">{row.name}</th>
        {row.cells.map(({event, text}) => {
          const index = active.get(JSON.stringify([row.id, event])) ?? -1;
          return <td key={event}><button type="button" className="transition-cell"
            data-state={row.id} data-event={event} disabled={readOnly}
            aria-label={row.name + ' / ' + (event || 'イベントなし') + ' の補足を編集'}
            onClick={() => editNote(row.id, event, row.name, index)}>
            <span className="transition-value">{text}</span>
            <span className="transition-note">{notes[index]?.text || '＋ 補足'}</span>
          </button></td>;
        })}
      </tr>)}</tbody>
    </table>
    <details id="detachedNotes" hidden={!notes.some(note => note.detached)}>
      <summary>図から対応が外れた補足（保持済み）</summary>
      <div id="detachedNoteList">{notes.map((note, index) => note.detached &&
        <button key={index} type="button" className="detached-note" disabled={readOnly}
          onClick={() => editNote(note.from, note.event, note.stateName, index)}>
          {note.stateName + ' (' + note.from + ') / ' + (note.event || 'イベントなし') + '\n' + note.text}
        </button>)}</div>
    </details>
  </>;
}
