import type { ProjectDocument, TextCanvasItem } from '../../document/documentTypes';
import { parseRichText } from '../../document/richText';
import { isCanvasItemNode, visitNodes } from '../../document/sceneGraph';
import { richTextRunItem } from '../../text/textMeasurement';
import { documentToSvg } from './documentToSvg';
import { fontOutlineProvider, loadRunOutline } from '../../text/fontOutlines';
import type { NodeRasterizer, SvgExportResult } from './svgExportTypes';
import type { FontOutlineProvider, TextMeasure } from '../../text/types';

export interface ExportToSvgDeps {
  measurer: TextMeasure;
  rasterizer: NodeRasterizer;
}

/**
 * Browser entry point: read the outlines of every text's fonts (the only async
 * part) into a synchronous lookup, then run the pure serializer. Which file a
 * text is outlined from is decided by the fonts registered now, as what the
 * canvas draws it with is (`text/fontOutlines`). Returns the SVG plus
 * any unvectorizable-text warnings for the controller's block decision.
 */
export async function exportToSvg(doc: ProjectDocument, deps: ExportToSvgDeps): Promise<SvgExportResult> {
  const fontOutlines = await resolveFontOutlines(collectTextItems(doc));

  return documentToSvg(doc, {
    fontOutlines,
    measurer: deps.measurer,
    rasterizer: deps.rasterizer,
  });
}

/**
 * The outline fonts of `items`, the items of `textItemsOf`, read in full: each
 * text's own font, and the emoji fallback where its text needs it.
 */
async function resolveFontOutlines(items: TextCanvasItem[]): Promise<FontOutlineProvider> {
  const runs = await Promise.all(items.map(async (run) => ({ run, ...(await loadRunOutline(run)) })));
  return fontOutlineProvider(runs);
}

/** The items of `textItemsOf` for every text item of `doc`. */
function collectTextItems(doc: ProjectDocument): TextCanvasItem[] {
  const items: TextCanvasItem[] = [];
  visitNodes(doc.nodes, (node) => {
    if (isCanvasItemNode(node) && node.kind === 'text') items.push(...textItemsOf(node));
  });
  return items;
}

/**
 * A text item as its fonts are resolved for: itself, or for one with tags (see
 * `document/richText`) the item in the style of each of its runs, with that
 * run's text. A bold run needs the family's bold file, and the emoji fallback
 * where its own text calls for it.
 */
export function textItemsOf(item: TextCanvasItem): TextCanvasItem[] {
  const rich = parseRichText(item.text);
  if (!rich.hasMarkup) return [item];
  return rich.runs.map((run) => ({ ...richTextRunItem(item, run), text: run.text }));
}
