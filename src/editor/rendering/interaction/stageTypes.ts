/**
 * What the interaction code and the app know of the stage: a pointer event as
 * the stage's handlers receive it, and the handle the stage gives its ref.
 */

/** A pointer event on the stage, as its handlers receive it. */
export interface StagePointerEvent {
  /** Pointer position in viewport (stage pixel) coordinates, where the stage knows it. */
  viewportPointer: { x: number; y: number } | null;
  /** The underlying browser event. */
  nativeEvent: MouseEvent | WheelEvent;
  /** Stop propagation within the stage's scene graph. */
  stopPropagation(): void;
  /** Whether the event hit the canvas surface or its backdrop, not an item. */
  isCanvasSurface: boolean;
}

/** What to export: an area of the canvas, in canvas px, at a pixel ratio. */
export interface StageExportOptions {
  x?: number;
  y?: number;
  contentWidth: number;
  contentHeight: number;
  pixelRatio: number;
  mimeType?: string;
}

/** The stage, as its ref holds it. */
export interface StageHandle {
  /** The canvas element the stage draws on (for getBoundingClientRect and hit tests). */
  getCanvasElement(): HTMLCanvasElement | null;

  /**
   * The canvas content as a data URL, drawn without the editing overlays,
   * the viewport's pan and zoom put back afterwards.
   *
   * The area exported is `contentWidth` by `contentHeight` canvas px from
   * (`x`, `y`), which is (0, 0) unless given: the proof kit's capture
   * (`stage/testHarness/exportCapture`) exports one cell of a document at a time.
   *
   * Rejects with 'The canvas is not ready.' before the renderer has started.
   */
  exportToDataURL(options: StageExportOptions): Promise<string>;
}
