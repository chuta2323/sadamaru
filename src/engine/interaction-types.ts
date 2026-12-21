/** @file @brief Transient drawing and input state, excluded from saved documents. */
import type {DiagramEdge} from '../domain/model.ts';
import type {Point, RouteGeometry} from '../domain/layout.ts';
import type {PlacedNode} from './diagram-geometry.ts';
import type {Selection} from './diagram-svg.ts';

/** @brief SVG viewport in drawing units. */
export interface View extends Point {scale: number}
/** @brief Pending new node before a graph edit is committed. */
export interface Draft {kind: 'draft'; from: string | null; nodeKind: string; op: string; rect: PlacedNode}
/** @brief Pending sequence message. */
export interface Message {kind: 'message'; from: string; to: string; op: string}
/** @brief The three inline input paths supported by the editor. */
export type Inline = (Draft | Message | Selection) & {members?: boolean};
/** @brief Drawing state shared by all pointer gestures. */
export interface Gesture {pointer: number; start: Point; matrix: DOMMatrix; before: string; moved: boolean}
/** @brief Drag state, discriminated by the interaction that created it. */
export type Drag = Gesture & (
  {kind: 'pan'; view: View; clientX: number; clientY: number} |
  {kind: 'connect'; id: string; port: string; end: Point} |
  {kind: 'reconnect'; id: string; side: 'from' | 'to'; anchor: Point; end: Point} |
  {kind: 'resize'; id: string; corner: string; origin: PlacedNode} |
  {kind: 'bend'; id: string; index: number; path: Point[]; segment: boolean; original?: RouteGeometry; fromPort: string; toPort: string} |
  {kind: 'node'; id: string; origin: Point; members: boolean; graphic?: SVGGElement; paintOrigin?: Point; incident?: {edge: DiagramEdge; lines: NodeListOf<SVGPolylineElement>; points: Point[]}[]} |
  {kind: 'label'; id: string; origin: Point; members: boolean; labelGraphic?: SVGGElement; labelPaintOrigin?: Point} |
  {kind: 'edge'; id: string}
);
/** @brief Last tap candidate for touch double-tap editing. */
export type Tap = Point & Selection & {members: boolean; time: number};
/** @brief Two-finger zoom anchor. */
export type Pinch = Point & {ids: number[]; scale: number; distance: number};
/** @brief Typed port attachment. */
export interface PortHit {id: string; port: string}
