import type { Filter } from 'pixi.js';

import type { ImageCanvasItem } from '../../../document/documentTypes';
import { getRenderableImageAdjustments } from '../../../document/renderableImageAdjustments';
import { brightnessContrastMatrix, saturateMatrix, tintMatrix } from '../../../color/colorMatrix';
import { ClampedColorMatrixFilter } from '../filters/clampedColorMatrixFilter';

// ---------------------------------------------------------------------------
// Image adjustment filters (brightness and contrast, saturation, tint, in that order)
// ---------------------------------------------------------------------------

export function buildImageAdjustmentFilters(
  adjustments: ImageCanvasItem['adjustments'],
): Filter[] | undefined {
  const adj = getRenderableImageAdjustments(adjustments);
  if (!adj.isActive) return undefined;

  const filters: Filter[] = [];

  // Matrix math lives in ../../color/colorMatrix so the SVG exporter
  // emits the identical adjustment via <feColorMatrix>, which clamps each
  // result to 0..1 as the clamped filter does (B106).
  const brightnessContrast = brightnessContrastMatrix(adj.brightness, adj.contrast);
  if (brightnessContrast) {
    const cm = new ClampedColorMatrixFilter();
    cm.matrix = brightnessContrast as typeof cm.matrix;
    filters.push(cm);
  }

  // Before the tint, so a tint keeps its own colour at Saturation 0.
  const saturation = saturateMatrix(adj.saturation);
  if (saturation) {
    const cm = new ClampedColorMatrixFilter();
    cm.matrix = saturation as typeof cm.matrix;
    filters.push(cm);
  }

  const tint = tintMatrix(adj.tintRed, adj.tintGreen, adj.tintBlue, adj.tintAlpha);
  if (tint) {
    const cm = new ClampedColorMatrixFilter();
    cm.matrix = tint as typeof cm.matrix;
    filters.push(cm);
  }

  return filters.length > 0 ? filters : undefined;
}
