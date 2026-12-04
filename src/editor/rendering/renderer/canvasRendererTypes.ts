/**
 * Thin abstraction layer between business logic and the canvas rendering backend.
 *
 * It covers the three seams where the renderer would otherwise leak into
 * renderer-agnostic code: pointer events (CanvasPointerEvent), the stage
 * handle (CanvasRendererHandle) and export (handle.exportToDataURL).
 */

/** Normalized pointer event, as the event handlers receive it. */
export interface CanvasPointerEvent {
  /** Pointer position in viewport (stage pixel) coordinates. */
  viewportPointer: { x: number; y: number } | null;
  /** The underlying browser event. */
  nativeEvent: MouseEvent | WheelEvent;
  /** Stop propagation within the renderer's scene graph. */
  stopPropagation(): void;
  /** Whether the event hit the canvas surface/backdrop (not an item). Determined by the renderer. */
  isCanvasSurface?: boolean;
}

/**
 * A node of the drawn scene, as the e2e test harness reads it
 * (`testHarness/sceneReader.ts`): a Pixi Container fits it. Positions are in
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

/** Abstraction over the renderer's stage/application. */
export interface CanvasRendererHandle {
  /** The root of the drawn scene, once the renderer has started. Read by the e2e test harness only. */
  getSceneRoot(): SceneNode | null;

  /**
   * The node a press at a viewport point would reach, by the renderer's own
   * hit test, or null. Read by the e2e test harness only.
   */
  pickSceneNode(viewportPoint: { x: number; y: number }): SceneNode | null;

  /** The DOM element containing the canvas (for getBoundingClientRect). */
  getContainerElement(): HTMLElement | null;

  /** Get pointer position in viewport coordinates from a mouse event. */
  getPointerPosition(event?: MouseEvent): { x: number; y: number } | null;

  /**
   * Export canvas content to a data URL.
   * Implementation hides overlays, resets viewport, renders, and restores.
   *
   * The area exported is `contentWidth` by `contentHeight` canvas px from
   * (`x`, `y`), which is (0, 0) unless given: the proof kit's capture
   * (`stage/exportCapture`) exports one cell of a document at a time.
   *
   * Rejects with 'The canvas is not ready.' before the renderer has started.
   */
  exportToDataURL(options: {
    x?: number;
    y?: number;
    contentWidth: number;
    contentHeight: number;
    pixelRatio: number;
    mimeType?: string;
  }): Promise<string>;
}
