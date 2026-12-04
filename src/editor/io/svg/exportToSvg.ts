import type { ProjectDocument, TextCanvasItem } from '../../document/documentTypes';
import { drawnFontOf } from '../../document/boldWeight';
import { EMOJI_FALLBACK_FAMILY } from '../../document/emojiFallbackFamily';
import { isVariantMissing, registeredFonts } from '../../fonts/fontRegistry';
import { parseRichText } from '../../document/richText';
import { isCanvasItemNode, visitNodes } from '../../document/sceneGraph';
import { richTextRunItem } from '../../text/textMeasurement';
import { documentToSvg } from './documentToSvg';
import { fontOutlineProvider, loadRunOutline, type RunOutline } from '../../text/fontOutlines';
import type { NodeRasterizer, SvgExportResult } from './svgExportTypes';
import type { FontOutlineProvider, OutlineResult, TextMeasure } from '../../text/types';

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
  const fontOutlines = await resolveFontOutlines(doc, collectTextItems(doc));

  return documentToSvg(doc, {
    fontOutlines,
    measurer: deps.measurer,
    rasterizer: deps.rasterizer,
  });
}

/**
 * The outline fonts of `items`, the items of `textItemsOf` of `doc`, read in
 * full: each text's own font, and the emoji fallback where its text needs it.
 */
async function resolveFontOutlines(doc: ProjectDocument, items: TextCanvasItem[]): Promise<FontOutlineProvider> {
  const runs = await Promise.all(
    items.map(async (run) => ({ run, outline: exportedOutline(doc, run, await loadRunOutline(run)) })),
  );
  return fontOutlineProvider(runs);
}

/**
 * What the export makes of a text's outlines (`read`): the canvas draws the
 * text, but the export refuses whatever it would draw wrongly (decision 13 of
 * docs/reviews/plan-to-a-2026-12-03.md: block, as for system fonts). A family
 * that has no registered file is drawn by a system font, unless `doc` stores a
 * file of it, which then did not register: the font is missing. So is the
 * file of `run`'s own weight and style where another file of the family draws
 * it in its place (`isVariantMissing`). Characters only the emoji fallback
 * draws cannot be outlined without it.
 */
function exportedOutline(doc: ProjectDocument, run: TextCanvasItem, read: RunOutline): OutlineResult {
  const { outline } = read;
  if (!outline.ok) {
    const family = outline.fontFamily;
    const stored = doc.fonts.some((font) => font.family === family && font.kind !== 'system');
    return outline.reason === 'system-font' && stored ? { ...outline, reason: 'font-missing' } : outline;
  }
  const fonts = registeredFonts();
  const drawn = drawnFontOf(run, fonts);
  const variant = { family: drawn.fontFamily, weight: drawn.fontWeight === 'bold' ? '700' : '400', style: drawn.fontStyle } as const;
  if (isVariantMissing(variant, doc.fonts, fonts)) return { ok: false, reason: 'font-missing', fontFamily: drawn.fontFamily };
  return read.fallbackUnavailable ? { ok: false, reason: 'fallback-unavailable', fontFamily: EMOJI_FALLBACK_FAMILY } : outline;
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
