/** @file @brief Boundary between React and the diagram interaction controller. */
import type {EditorHost} from '../platform/types.ts';
export function mountEditor(root: HTMLElement, host: EditorHost): () => void;
