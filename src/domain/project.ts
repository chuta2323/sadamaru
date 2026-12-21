/** @file @brief Validate and serialize the diagram project shared by both hosts. */
import {transitionNotes, type TransitionNote} from '../application/transition-notes.ts';
import type {Point, RouteGeometry} from './layout.ts';

export const MAX_SOURCE = 100_000;
export const MAX_COORD = 12_000;

/** @brief A persisted coordinate, optionally with a size and additional metadata. */
export interface SavedPosition extends Point {
  w?: number;
  h?: number;
  [key: string]: unknown;
}

/** @brief Validated saved project, retaining unrecognized auxiliary fields. */
export interface Project {
  source: string;
  positions: Record<string, SavedPosition>;
  labels: Record<string, SavedPosition>;
  routes: Record<string, RouteGeometry>;
  transitionNotes?: TransitionNote[];
  [key: string]: unknown;
}

/** @brief Check an input value for record access before reading its properties.
 * @param [in] value Input.
 * @retval true The value is an object record.
 * @retval false The value is null, an array, or a primitive.
 */
function record(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

/** @brief Accept only finite coordinates inside the drawing bounds.
 * @param [in] value Coordinate.
 * @retval true The coordinate can be rendered.
 * @retval false The coordinate is invalid or outside the bounds.
 */
function coordinate(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= MAX_COORD;
}

/** @brief Validate optional coordinate maps while retaining harmless additional fields.
 * @param [in] value Stored position or label map.
 * @param [in] dimensions Preserve supported dimensions.
 * @return Safe position map.
 */
function coordinates(value: unknown, dimensions = false): Record<string, SavedPosition> {
  const result: Record<string, SavedPosition> = Object.create(null);
  if (!record(value)) return result;
  for (const [id, point] of Object.entries(value).slice(0, 1000)) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(id) || !record(point)) continue;
    const {x, y, w, h, ...extra} = point;
    if (!coordinate(x) || !coordinate(y)) continue;
    const entry: SavedPosition = {...extra, x, y};
    if (dimensions && typeof w === 'number' && typeof h === 'number' && w >= 40 && h >= 40 && w <= 4000 && h <= 4000) {
      entry.w = w;
      entry.h = h;
    }
    result[id] = entry;
  }
  return result;
}

/** @brief Validate connector endpoints and user-defined bends.
 * @param [in] value Stored route map.
 * @return Safe route map.
 */
function routes(value: unknown): Record<string, RouteGeometry> {
  const result: Record<string, RouteGeometry> = Object.create(null);
  if (!record(value)) return result;
  for (const [id, route] of Object.entries(value).slice(0, 600)) {
    if (!/^e\d+$/.test(id) || !record(route)) continue;
    const {mode, fromPort, toPort, points, ...extra} = route;
    const entry: RouteGeometry = {...extra, mode: mode === 'straight' ? 'straight' : 'orthogonal'};
    for (const [key, value] of [['fromPort', fromPort], ['toPort', toPort]] as const) {
      if (typeof value === 'string' && /^(nw|n|ne|e|se|s|sw|w|[vm][0-3])$/.test(value)) {
        entry[key] = value;
      }
    }
    if (Array.isArray(points)) {
      entry.points = points.slice(0, 100).flatMap(point =>
        record(point) && coordinate(point.x) && coordinate(point.y) ? [{x: point.x, y: point.y}] : [],
      );
    }
    result[id] = entry;
  }
  return result;
}

/** @brief Validate one imported project without modifying the source record.
 * @param [in] value Untrusted imported JSON.
 * @return Validated working document.
 */
export function readProject(value: unknown): Project {
  if (!record(value) || value.version !== 3 || typeof value.source !== 'string' || value.source.length > MAX_SOURCE) {
    throw Error('対応する図面JSON形式（version: 3）ではありません。');
  }
  const {version, source, positions, labels, routes: rawRoutes, transitionNotes: rawNotes, ...extra} = value;
  const project: Project = {...extra, source, positions: coordinates(positions, true), labels: coordinates(labels), routes: routes(rawRoutes)};
  const notes = transitionNotes(rawNotes);
  if (notes.length) {
    project.transitionNotes = notes;
  }
  return project;
}

/** @brief Serialize the same JSON document for browser persistence and workspace edits.
 * @param [in] project Validated working document.
 * @return Versioned JSON.
 */
export function writeProject(project: Project): string {
  return JSON.stringify({version: 3, ...project});
}
