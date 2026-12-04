import type { ProjectDocument } from '../../document/documentTypes';
import { canvasTextMeasure } from '../../text/canvasTextMeasurer';
import { createGeneratorRasterizer } from './generatorRasterizer';
import { exportToSvg } from './exportToSvg';
import type { SvgExportResult } from './svgExportTypes';

/**
 * Production SVG export entry point: assembles the real browser deps (canvas
 * measurement, generator rasterization) and runs the serializer, which reads
 * the outlines of the registered fonts. Returns the SVG and any block+warn
 * warnings.
 */
export function runSvgExport(doc: ProjectDocument): Promise<SvgExportResult> {
  return exportToSvg(doc, {
    measurer: canvasTextMeasure(),
    rasterizer: createGeneratorRasterizer(),
  });
}
