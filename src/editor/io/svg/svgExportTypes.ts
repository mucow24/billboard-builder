import type { GeneratorCanvasItem } from '../../document/documentTypes';
import type { FontOutlineProvider, OutlineUnavailableReason, TextMeasure } from '../../text/types';

export interface NodeRasterizer {
  /** Rasterize a full-canvas generator to a PNG data URL; an empty string when it cannot be drawn. */
  rasterizeGenerator(item: GeneratorCanvasItem, canvasWidth: number, canvasHeight: number): string;
}

export interface SvgExportDeps {
  fontOutlines: FontOutlineProvider;
  measurer: TextMeasure;
  rasterizer: NodeRasterizer;
}

/**
 * The ids of one SVG's definitions (gradients, filters, masks): each `next`
 * is new in that SVG. They are numbered, never made from item ids, which may
 * hold any character and need not be unique in a document.
 */
export interface SvgIds {
  next(prefix: string): string;
}

/** A fresh `SvgIds`, for one SVG: `grad-1`, `fx-2`, `bold-3` and so on. */
export function createSvgIds(): SvgIds {
  let count = 0;
  return {
    next: (prefix) => {
      count += 1;
      return `${prefix}-${count}`;
    },
  };
}

/**
 * A layer the SVG cannot hold as it is drawn. The serializer omits it and
 * records this; the controller's blocking policy refuses the download when any
 * are present (decision: block + warn over degrading fidelity).
 */
export type SvgExportWarning =
  | {
      /** A text layer that could not be vectorized. */
      kind: 'unvectorizable-text';
      itemId: string;
      itemName: string;
      fontFamily: string;
      reason: OutlineUnavailableReason;
    }
  | {
      /** A generator layer whose picture the browser could not draw (B87). */
      kind: 'unrasterizable-generator';
      itemId: string;
      itemName: string;
    };

export interface SvgExportResult {
  svg: string;
  warnings: SvgExportWarning[];
}
