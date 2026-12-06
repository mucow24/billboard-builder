/**
 * The e2e test harness's reads: `window.__BB_TEST__.state()` and
 * `window.__BB_TEST__.point()`. The same object also carries the synthetic
 * pointer dispatcher (`canvasTestApi.ts`) and the proof kit's capture and
 * renderer stats (`SceneProbes.tsx`). It is compiled only into a build made with
 * VITE_BB_TEST=1 (as `npm run e2e` makes it) and into the dev server; see
 * `__BB_TEST_HARNESS__` in vite.config.ts and scripts/check-bundle.mjs, which
 * proves the deployed build holds none of it.
 */
import type { Point } from '../../../geometry/transform2d';

// The data shapes are type aliases, not interfaces, so a test can hand them to
// matchers that take a plain record (toMatchObject).

type Rect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

/** A box and its turn, in canvas coordinates. */
export type BBTestTurnedBox = Rect & {
  rotation: number;
};

/** An item as the harness reports it: its box, its turn and its display kind ('line' for an open polygon). */
export type BBTestBox = BBTestTurnedBox & {
  id: string;
  kind: string;
};

/** A selected item as drawn, with the points its outline runs through (a line's are its vertices). */
export type BBTestSelectedItem = BBTestBox & {
  outlinePoints: Point[];
};

/** The selection frame of a multi-selection, as drawn. */
export type BBTestFrame = BBTestTurnedBox & {
  center: Point;
};

export type BBTestCropSession = {
  crop: Rect;
  previewItem: BBTestTurnedBox;
  fullImageItem: BBTestTurnedBox;
  /** Canvas coordinates. */
  cropHandlePoints: Record<string, Point>;
  /** Canvas coordinates. */
  fullImageHandlePoints: Record<string, Point>;
  /** Viewport coordinates (CSS pixels from the canvas's corner). */
  cropHandleViewportPoints: Record<string, Point> | null;
  fullImageHandleViewportPoints: Record<string, Point> | null;
  fullImageRotaterViewportPoint: Point | null;
};

/**
 * What the editor shows. Everything but `mounted` and `lastPressTarget` is the
 * stage's React state; those two are read from the Pixi scene, which commits a
 * task later, so a reader polls until two reads agree (e2e/support/harness.ts).
 */
export type BBTestState = {
  /** The renderer has started and its canvas is in the page. */
  ready: boolean;
  viewport: { zoom: number; rasterZoom: number; panX: number; panY: number };
  /** The stage's size in CSS pixels. */
  stageSize: { width: number; height: number };
  /** The gesture in progress; 'image-crop' while crop mode is open. */
  sessionKind: string | null;
  sessionHandle: string | null;
  selectedNodeIds: string[];
  renderedItemCount: number;
  /** The one selected item as the document holds it. */
  documentItem: BBTestBox | null;
  /** The item a single-item gesture is previewing. */
  previewItem: BBTestBox | null;
  selectedItems: BBTestSelectedItem[];
  groupFrame: BBTestFrame | null;
  /** Viewport coordinates of the group frame's handles; null when it has none. */
  groupHandleViewportPoints: Record<string, Point> | null;
  groupRotaterViewportPoint: Point | null;
  subgroupOutlineFrames: Rect[];
  cropSession: BBTestCropSession | null;
  lastDrilldownSource: 'item-hit' | 'stage-surface' | null;
  guideCount: number;
  /**
   * Labels of the visible nodes of the editing overlays in the Pixi scene:
   * 'handle:<name>' (a single item's box), 'group-handle:<name>',
   * 'vertex:<i>', 'edge:<i>', 'crop-handle:<name>', 'crop-full-handle:<name>',
   * 'crop-pan-area' and the overlays' containers.
   */
  mounted: string[];
  /** The label (an item's is its id) of the scene node the last press on the canvas reached. */
  lastPressTarget: string | null;
};

/** A mounted label, a canvas point, or an item (its middle, from its geometry). */
export type BBTestTarget = string | Point | { item: string };

/**
 * 'press' refuses a point where the canvas is covered (a press there would
 * not reach it); 'move' does not, as moves are heard by the window.
 */
export type BBTestPointUse = 'press' | 'move';

export interface BBTestHarness {
  state(): BBTestState;
  /** Page coordinates of a target. Throws when a label is not mounted exactly once. */
  point(target: BBTestTarget, use: BBTestPointUse): Point;
}
