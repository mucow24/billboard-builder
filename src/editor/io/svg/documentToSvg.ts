import type { CanvasItem, ProjectDocument } from '../../document/documentTypes';
import { isOpenArc } from '../../document/ellipseArc';
import { bakeItemScale } from '../../document/itemScale';
import { flattenVisibleLeafNodes, type FlattenedLeafNode } from '../../document/sceneGraph';
import { shapeStrokeOf } from '../../geometry/shapeDrawing';
import { isFullyTransparent, paintAttrs } from './svgColor';
import {
  ellipseShape,
  generatorImage,
  gradientOrSolidFill,
  imageShape,
  itemFilterDef,
  NGON_MITER_LIMIT,
  ngonShape,
  polygonShape,
  rectShape,
  wrapItem,
} from './svgPrimitives';
import { textSvg } from './svgText';
import { fmt } from './svgEscape';
import { createSvgIds, type SvgExportDeps, type SvgExportResult, type SvgExportWarning, type SvgIds } from './svgExportTypes';

/**
 * Pure, synchronous SVG serializer. Walks the document's visible leaves
 * (hidden subtrees skipped; the opacity of a group that fades as one is a
 * `<g opacity>` around its leaves, any other group's is composed into each
 * leaf by `flattenVisibleLeafNodes`) and emits a standalone SVG string plus a list of
 * warnings for content that could not be vectorized.
 *
 * The ids of its definitions are numbered for this SVG (`SvgIds`), never made
 * from item ids, which may hold characters that break an attribute.
 *
 * Browser-specific work (glyph outlines, text measurement, generator
 * rasterization) is supplied through `deps`; see `svgExportTypes.ts`.
 */
export function documentToSvg(doc: ProjectDocument, deps: SvgExportDeps): SvgExportResult {
  const { width, height } = doc.canvas;
  const warnings: SvgExportWarning[] = [];
  const defs: string[] = [];
  const ids = createSvgIds();
  const body: string[] = [];

  if (!isFullyTransparent(doc.background)) {
    body.push(
      `<rect x="0" y="0" width="${fmt(width)}" height="${fmt(height)}" ${paintAttrs('fill', doc.background)}/>`,
    );
  }

  // Document order is back-to-front, which matches SVG paint order (later = on top).
  // A group that fades as one wraps its run of leaves in one <g opacity>,
  // nested as the groups are (`fadedGroups`, outermost first).
  const open: string[] = [];
  for (const leaf of flattenVisibleLeafNodes(doc.nodes)) {
    let shared = 0;
    while (shared < open.length && open[shared] === leaf.fadedGroups[shared]?.id) shared += 1;
    for (; open.length > shared; open.pop()) body.push('</g>');
    for (const group of leaf.fadedGroups.slice(shared)) {
      body.push(`<g opacity="${fmt(group.opacity)}">`);
      open.push(group.id);
    }
    body.push(serializeLeaf(leaf, deps, defs, ids, warnings));
  }
  body.push('</g>'.repeat(open.length));

  const defsBlock = defs.length > 0 ? `<defs>${defs.join('')}</defs>` : '';
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${fmt(width)}" height="${fmt(height)}" ` +
    `viewBox="0 0 ${fmt(width)} ${fmt(height)}">${defsBlock}${body.join('')}</svg>`;

  return { svg, warnings };
}

// Returns the SVG markup for one leaf, pushing gradient/filter <defs> and
// warnings as needed. Text outlines and generator rasters are added in later steps.
function serializeLeaf(
  leaf: FlattenedLeafNode,
  deps: SvgExportDeps,
  defs: string[],
  ids: SvgIds,
  warnings: SvgExportWarning[],
): string {
  const { effectiveOpacity } = leaf;
  // Everything below writes an item's box from its width and height, so it
  // gets the item with its scale folded in: the size the canvas draws it at.
  const item = bakeItemScale(leaf.item);

  // Text and generators build their own filters/markup; everything else shares
  // the container filter computed here.
  if (item.kind === 'text') {
    return textSvg(item, effectiveOpacity, deps, defs, ids, warnings);
  }

  const filterAttr = pushItemFilter(item, defs, ids);
  switch (item.kind) {
    case 'rectangle':
      return wrapItem(
        item,
        effectiveOpacity,
        rectShape(item, gradientOrSolidFill(item, defs, ids, item.width, item.height)),
        filterAttr,
      );
    case 'ellipse':
      return wrapItem(
        item,
        effectiveOpacity,
        // An open ellipse is never filled, so it needs no gradient def.
        ellipseShape(item, isOpenArc(item) ? 'fill="none"' : gradientOrSolidFill(item, defs, ids, item.width, item.height)),
        filterAttr,
      );
    case 'ngon':
      return wrapItem(
        item,
        effectiveOpacity,
        ngonShape(item, gradientOrSolidFill(item, defs, ids, item.width, item.height)),
        filterAttr,
      );
    case 'polygon':
      return wrapItem(
        item,
        effectiveOpacity,
        polygonShape(item, gradientOrSolidFill(item, defs, ids, item.width, item.height)),
        filterAttr,
      );
    case 'image':
      return wrapItem(item, effectiveOpacity, imageShape(item, defs, ids), filterAttr);
    case 'generator': {
      const dataUrl = deps.rasterizer.rasterizeGenerator(item, item.width, item.height);
      if (dataUrl === '') {
        warnings.push({ kind: 'unrasterizable-generator', itemId: item.id, itemName: item.name });
        return '';
      }
      // The normalizer pins a generator to the origin, unturned, which is
      // where the canvas draws it.
      return wrapItem(item, effectiveOpacity, generatorImage(item, dataUrl), filterAttr);
    }
    default:
      return '';
  }
}

/**
 * The area that holds all of a non-text item's ink, in the coordinates of the
 * item's group (origin at the item's top-left corner, before rotation): its box,
 * and as far past it as its stroke reaches.
 *
 * A stroke is centred on the outline, so it reaches half its width past the box.
 * The corners of a rectangle stay inside that, an ellipse has none, a freeform
 * polygon has round joins and a line square-cut ends. Only the mitred corners of
 * an n-gon go further: up to the miter limit, past which they are bevelled.
 */
export function itemInkArea(item: Exclude<CanvasItem, { kind: 'text' }>): {
  x: number;
  y: number;
  width: number;
  height: number;
} {
  const stroke = 'strokeWidth' in item ? shapeStrokeOf(item) : null;
  const reach = stroke ? (stroke.width / 2) * (item.kind === 'ngon' ? NGON_MITER_LIMIT : 1) : 0;
  return { x: -reach, y: -reach, width: item.width + 2 * reach, height: item.height + 2 * reach };
}

/**
 * Push the item's blur/shadow filter into <defs>, returning a `filter="url(#id)"` attribute (or '').
 *
 * The filter's region is measured from the item's ink. The default one is
 * measured from the bounding box of the geometry, strokes left out: it cuts off
 * a wide stroke and a shadow longer than half the item, and is empty for a
 * horizontal or vertical line, which then is not drawn at all.
 */
function pushItemFilter(item: Exclude<CanvasItem, { kind: 'text' }>, defs: string[], ids: SvgIds): string {
  const id = ids.next('fx');
  const def = itemFilterDef(id, item, { inkArea: itemInkArea(item) });
  if (!def) return '';
  defs.push(def);
  return ` filter="url(#${id})"`;
}
