/** @file @brief Edit and validate the supplements attached to transition cells. */
import {transitionTable, type Graph} from "../domain/model.ts";

/** @brief Saved supplemental text and its link to a transition cell. */
export interface TransitionNote {
  from: string;
  event: string;
  stateName: string;
  text: string;
  detached: boolean;
  [key: string]: unknown;
}

/** @brief Identifies the cell and the existing supplement being edited. */
export interface NoteTarget {
  from: string;
  event: string;
  stateName: string;
  index: number;
}

const MAX_NOTE_LENGTH = 4000;
const MAX_NOTES = 1000;
const MAX_SERIALIZED_LENGTH = 200_000;

/** @brief Validate annotations while preserving additional saved fields.
 * @param [in] value Untrusted saved annotations.
 * @return Validated annotations.
 */
export function transitionNotes(value: unknown): TransitionNote[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_NOTES || JSON.stringify(value).length > MAX_SERIALIZED_LENGTH) {
    throw Error('状態遷移表の補足が多すぎます。');
  }
  const notes: TransitionNote[] = [];
  const keys = new Set<string>();
  for (const note of value) {
    if (!note || typeof note.from !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(note.from) ||
        typeof note.event !== 'string' || typeof note.stateName !== 'string' ||
        typeof note.text !== 'string' || note.text.length > MAX_NOTE_LENGTH || typeof note.detached !== 'boolean') {
      throw Error('状態遷移表の補足形式が不正です。');
    }
    if (!note.detached) {
      const key = JSON.stringify([note.from, note.event]);
      if (keys.has(key)) throw Error('状態遷移表の補足が重複しています。');
      keys.add(key);
    }
    notes.push({...note});
  }
  return notes;
}

/** @brief Apply one supplement change to a new array.
 * @param [in] current Supplemental text before editing.
 * @param [in] target Cell and annotation selected by the user.
 * @param [in] input User-entered text. An empty value removes the annotation.
 * @return Validated replacement annotations.
 */
export function updateTransitionNote(current: TransitionNote[], target: NoteTarget, input: string): TransitionNote[] {
  const text = input.trim();
  const notes = [...current];
  const {index, from, event, stateName} = target;
  if (index >= 0) {
    const note = notes[index];
    if (!note || note.from !== from || note.event !== event) throw Error('状態遷移表が更新されました。');
    if (text) {
      notes[index] = {...note, text};
    } else {
      notes.splice(index, 1);
    }
  } else if (text) {
    notes.push({from, event, stateName, text, detached: false});
  }
  return transitionNotes(notes);
}


/** @brief Detach annotations with no matching state/event and refresh state names.
 * @param [in] current Saved annotations.
 * @param [in] next Successfully parsed graph.
 * @return Reconciled annotations, without modifying the input.
 */
export function reconcileTransitionNotes(current: TransitionNote[], next: Graph): TransitionNote[] {
  if (!current.length) return current;
  const table=next.type==="state"?transitionTable(next):null;
  const rows=new Set(table?.rows.map(n=>n.id)??[]),events=new Set(table?.events??[]);
  return current.map(note => {
    if (note.detached) return note;
    if (!rows.has(note.from)||!events.has(note.event)) return {...note, detached:true};
    return {...note,stateName:table?.names.get(note.from)??note.stateName};
  });
}
