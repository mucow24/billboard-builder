import type { GeneratorCanvasItem } from '../../document/documentTypes';
import type { FontOutlineProvider, OutlineUnavailableReason, TextMeasurer, TextOutlineShape } from '../../text/types';

export interface NodeRasterizer {
  /** Rasterize a full-canvas generator to a PNG data URL. */
  rasterizeGenerator(item: GeneratorCanvasItem, canvasWidth: number, canvasHeight: number): string;
}

export interface SvgExportDeps {
  fontOutlines: FontOutlineProvider;
  measurer: TextMeasurer;
  rasterizer: NodeRasterizer;
  /**
   * Told every piece of a text item's outline as it is written (see
   * `TextOutlineShape`). The canvas draws the outline of faked bold from these
   * (`rendering/stage/vectorTextOutline`).
   */
  onTextOutline?: (shape: TextOutlineShape) => void;
}

/**
 * A text layer that could not be vectorized. The serializer omits the layer and
 * records this; the controller's blocking policy refuses the download when any
 * are present (decision: block + warn over degrading fidelity).
 */
export interface SvgExportWarning {
  kind: 'unvectorizable-text';
  itemId: string;
  itemName: string;
  fontFamily: string;
  reason: OutlineUnavailableReason;
}

export interface SvgExportResult {
  svg: string;
  warnings: SvgExportWarning[];
}
