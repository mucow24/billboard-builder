/**
 * What the interaction code and the app know of the stage: the handle the
 * stage gives its ref, and what it exports.
 */

/** What to export: an area of the canvas, in canvas px, at a pixel ratio. */
export interface StageExportOptions {
  x: number;
  y: number;
  contentWidth: number;
  contentHeight: number;
  pixelRatio: number;
  /**
   * What the canvas shows has just changed outside the document (images tried
   * again): wait two frames for it to draw that. A change to the document, a
   * font registered or contours read need no flag: every export waits for the
   * canvas to have drawn the document the editor holds with them (B45, B47).
   */
  afterChange: boolean;
  /**
   * Take the pictures the screen draws for its zoom as they are, instead of
   * drawing them again at the export's resolution: its text (B3), its
   * generators and its SVG images (B104). For the library's preview
   * thumbnail, made at every save to the library, which would pay those
   * redraws each time and needs no exact pixels. False for every file.
   */
  screenPictures: boolean;
}

/**
 * A node of the drawn scene, as the e2e test harness reads it
 * (`stage/testHarness/sceneReader.ts`): a Pixi Container fits it. Positions are in
 * the renderer's global coordinates, which are CSS pixels from the canvas's
 * top-left corner.
 */
export interface SceneNode {
  label: string | null;
  visible: boolean;
  parent: SceneNode | null;
  children: readonly SceneNode[];
  getBounds(): { x: number; y: number; width: number; height: number };
  toGlobal(point: { x: number; y: number }): { x: number; y: number };
}

/**
 * The stage, as its ref holds it: the canvas and the export for the app, and
 * two reads for the e2e test harness alone.
 */
export interface StageHandle {
  /** The root of the drawn scene, once the renderer has started. Read by the e2e test harness only. */
  getSceneRoot(): SceneNode | null;

  /**
   * The node a press at a viewport point would reach, by the renderer's own
   * hit test, or null. Read by the e2e test harness only.
   */
  pickSceneNode(viewportPoint: { x: number; y: number }): SceneNode | null;
  /** The canvas element the stage draws on (for getBoundingClientRect and hit tests). */
  getCanvasElement(): HTMLCanvasElement | null;

  /**
   * The canvas content as a canvas of its own, drawn without the editing
   * overlays, the viewport's pan and zoom put back afterwards. The caller
   * encodes it: a file with `toBlob`, which does not hold up the page while
   * a large picture is encoded (B88).
   *
   * The area exported is `contentWidth` by `contentHeight` canvas px from
   * (`x`, `y`), which is (0, 0) unless given: the proof kit's capture
   * (`stage/testHarness/exportCapture`) exports one cell of a document at a time.
   *
   * Rejects with 'The canvas is not ready.' before the renderer has started,
   * and with why if the canvas has not drawn the document the editor holds
   * within 10 s (B45).
   */
  exportToCanvas(options: StageExportOptions): Promise<HTMLCanvasElement>;
}
