import type { TextCanvasItem } from '../../document/documentTypes';
import type { RichTextPaint } from '../../document/richText';
import { computeGradientEndpoints } from '../../geometry/gradientGeometry';
import { getRenderBox } from '../../geometry/renderBox';
import { boxAround, decorationInkArea, layoutText } from '../../text/layoutText';
import type { TextLayout } from '../../text/layoutText';
import { outlinedPieceArea, outlineText } from '../../text/outlineText';
import type { GlyphGroups, OutlinedPiece } from '../../text/outlineText';
import type { TextDecorationBox } from '../../text/textDecoration';
import { TEXT_STROKE_JOIN } from '../../text/textStroke';
import type { TextStrokePaint } from '../../text/textStroke';
import { paintAttrs, toSvgPaint } from './svgColor';
import { fmt } from './svgEscape';
import {
  TEXT_SHADOW_BLUR_TO_STDDEV,
  gradientOrSolidFill,
  itemFilterDef,
  linearGradientDef,
  wrapItem,
} from './svgPrimitives';
import type { SvgExportDeps, SvgExportWarning } from './svgExportTypes';

/**
 * Serialize a text item as glyph outlines (`<path>`). The layout — wrap, line
 * and fragment positions, baseline — is `layoutText`'s, and the glyphs are
 * `outlineText`'s, both measured with the injected measurer (canvas
 * `measureText`, the source Pixi renders with); opentype supplies only glyph
 * shapes. When no outline font is available the item is omitted and a warning is
 * recorded (the controller then blocks the export).
 *
 * Bold and italic that the font file lacks, and the browser therefore fakes on
 * the canvas, are faked here the same way (see syntheticFontStyle): italic by
 * leaning the outlines, bold by a stroke or by smeared copies of them.
 *
 * Characters the item's font has no glyph for, and the emoji fallback has, are
 * outlined from the fallback, as the canvas draws them, in a path of their own.
 *
 * The canvas draws the outline of faked bold from the same layout and glyphs
 * (`outlineShapes`, `rendering/stage/vectorTextOutline`), so a change to them
 * moves it on the canvas.
 */
export function textSvg(
  item: TextCanvasItem,
  effectiveOpacity: number,
  deps: SvgExportDeps,
  defs: string[],
  warnings: SvgExportWarning[],
): string {
  const layout = layoutText(item, getRenderBox(item), deps.measurer);
  const outline = outlineText(item, layout, deps.fontOutlines, deps.measurer);
  if (!outline.ok) {
    warnings.push({
      kind: 'unvectorizable-text',
      itemId: item.id,
      itemName: item.name,
      fontFamily: item.fontFamily,
      reason: outline.reason,
    });
    return '';
  }
  // Text with tags has a layout of its own, which also places underlines and
  // strikethroughs; other text is untouched by them.
  return layout.rule === 'plain'
    ? plainTextSvg(item, layout, outline.pieces, effectiveOpacity, defs)
    : taggedTextSvg(item, layout, outline.pieces, effectiveOpacity, defs);
}

/** Serialize plain text: all of its glyphs in one piece, filled with the item's own fill. */
function plainTextSvg(
  item: TextCanvasItem,
  layout: TextLayout,
  pieces: OutlinedPiece[],
  effectiveOpacity: number,
  defs: string[],
): string {
  const [piece] = pieces;
  if (!piece) return '';

  const fillAttr = gradientOrSolidFill(item, defs, layout.box.width, layout.box.height);
  // Room around the lines for ink that leaves them, the stroke included.
  const area = outlinedPieceArea(layout, piece);
  const pathEls = glyphGroupElements(piece.groups, item, fillAttr, area, defs, `bold-${item.id}`);
  // The outline goes under the fill, and the shadow is cast from both.
  const { stroke } = layout;
  const strokeEls = stroke
    ? strokeLayer(strokeElements(piece.groups, stroke, item, area, defs, `outline-${item.id}`), stroke)
    : '';
  const filterAttr = pushTextFilter(item, defs, area);
  return wrapItem(item, effectiveOpacity, strokeEls + pathEls.join(''), filterAttr);
}

/**
 * Serialize a text item with tags (see `document/richText`): the glyph outlines
 * of each fragment, a piece of one run on one line, as elements of their own.
 *
 * A fragment is drawn as plain text is (`glyphGroupElements`), with the fonts
 * of its run's own weight and style, and filled with its run's paint: a
 * colour, a gradient across the fragment's own box, or else the item's fill.
 * One filter around them all casts the shadow, so no fragment's shadow falls on
 * another.
 *
 * Text with an underline or a strikethrough is serialized here too, tags or
 * none: each of their rectangles (see `text/textDecoration`) is a
 * `<rect>`, painted and outlined as the text it belongs to.
 */
function taggedTextSvg(
  item: TextCanvasItem,
  layout: TextLayout,
  pieces: OutlinedPiece[],
  effectiveOpacity: number,
  defs: string[],
): string {
  // The item's own fill, defined once however many fragments take it.
  let itemFill: string | null = null;
  const itemFillAttr = () => (itemFill ??= gradientOrSolidFill(item, defs, layout.box.width, layout.box.height));

  const elements: string[] = [];
  // The outline of every fragment, under the fill of every fragment.
  const { stroke } = layout;
  const strokeEls: string[] = [];
  // The area of every fragment written: together they hold all of the text's ink.
  const areas: Area[] = [];
  /**
   * The fill of a fragment, or of a line under or through it, painted by
   * `paint`: a colour, a gradient across `box` (the fragment's width, and its
   * line box from top to bottom), or else the item's fill. `colours` are the
   * colours it paints with; `id` names the gradient, where it defines one.
   */
  const fillOf = (
    paint: RichTextPaint | null,
    box: TextDecorationBox,
    id: string,
  ): { fillAttr: string; colours: { fill: string; secondaryFill: string } } => {
    const endpoints =
      paint?.kind === 'gradient'
        ? computeGradientEndpoints({ gradientEnabled: true, gradientAngle: paint.angle }, box.width, box.height)
        : null;
    if (paint?.kind === 'gradient' && endpoints) {
      defs.push(
        linearGradientDef(
          id,
          {
            x0: endpoints.x0 + box.x,
            y0: endpoints.y0 + box.y,
            x1: endpoints.x1 + box.x,
            y1: endpoints.y1 + box.y,
          },
          paint.start,
          paint.end,
        ),
      );
      return { fillAttr: `fill="url(#${id})"`, colours: { fill: paint.start, secondaryFill: paint.end } };
    }
    if (paint) {
      const color = paint.kind === 'color' ? paint.color : paint.start;
      return { fillAttr: paintAttrs('fill', color), colours: { fill: color, secondaryFill: color } };
    }
    return { fillAttr: itemFillAttr(), colours: item };
  };

  // Each piece numbers the ids of its gradient and mask.
  pieces.forEach((piece, written) => {
    if (!piece.fragment) return;
    const line = layout.lines[piece.fragment.line];
    const fragment = line.fragments[piece.fragment.index];
    const left = line.left + fragment.x;

    const fragmentId = `${item.id}-${written}`;
    const { fillAttr, colours } = fillOf(
      fragment.run.paint,
      { x: left, y: line.top, width: fragment.width, height: layout.lineHeight },
      `grad-${fragmentId}`,
    );

    const area = outlinedPieceArea(layout, piece);
    areas.push(area);
    elements.push(...glyphGroupElements(piece.groups, colours, fillAttr, area, defs, `bold-${fragmentId}`));
    if (stroke) {
      strokeEls.push(...strokeElements(piece.groups, stroke, colours, area, defs, `outline-${fragmentId}`));
    }
  });

  // Underlines and strikethroughs, over the glyphs as on the canvas; their
  // outlines go with the glyphs' own, under every fill.
  layout.decorations.forEach((rect, index) => {
    const box = `x="${fmt(rect.x)}" y="${fmt(rect.y)}" width="${fmt(rect.width)}" height="${fmt(rect.height)}"`;
    const { fillAttr } = fillOf(rect.paint, rect.paintBox, `grad-${item.id}-line-${index}`);
    elements.push(`<rect ${box} ${fillAttr}/>`);
    if (stroke) {
      strokeEls.push(
        `<rect ${box} fill="none" stroke="${stroke.color}" stroke-width="${fmt(stroke.width)}" ` +
          `stroke-linejoin="${TEXT_STROKE_JOIN}"/>`,
      );
    }
    areas.push(decorationInkArea(layout, rect));
  });

  if (elements.length === 0) return '';
  const inner = (stroke ? strokeLayer(strokeEls, stroke) : '') + elements.join('');
  return wrapItem(item, effectiveOpacity, inner, pushTextFilter(item, defs, boxAround(areas)));
}

interface Area {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * The elements that draw the glyph groups, the text's own font first: a `<path>`
 * each, grown into faked bold where the group fakes it by a stroke (see
 * `strokedBoldPath`). `fillAttr` paints them, with the colours of `paint`;
 * `area` has to contain all of their ink; `maskId` is unique in the document.
 */
function glyphGroupElements(
  groups: GlyphGroups,
  paint: { fill: string; secondaryFill: string },
  fillAttr: string,
  area: { x: number; y: number; width: number; height: number },
  defs: string[],
  maskId: string,
): string[] {
  return [groups.own, ...(groups.fallback ? [groups.fallback] : [])]
    .filter((group) => group.paths.length > 0)
    .map((group) => {
      const d = group.paths.join(' ');
      if (group.bold?.kind !== 'stroke') return `<path d="${d}" ${fillAttr}/>`;
      const id = group === groups.own ? maskId : `${maskId}-fallback`;
      return strokedBoldPath(paint, d, fillAttr, group.bold.width, area, defs, id);
    });
}

/**
 * The elements that draw the outline of a text (see `text/textStroke`)
 * around the glyphs of `groups`: a stroked `<path>` each, to go under the
 * elements that fill them. Round joins and caps, as on the canvas.
 *
 * Where a group's bold is faked by a stroke, the canvas outlines the glyphs as
 * that bold has grown them, so the stroke here is wider by as much: its outer
 * edge is then where the canvas has it. Its inner edge reaches further into the
 * glyph than the outline does. Where it is faked by smearing, the stroke runs
 * around every copy of the glyph, inside the smear as well. Under an opaque
 * fill neither shows. Where `paint`, the colours the glyphs are filled with, is
 * see-through, the stroke is cut back to the outline by a mask
 * (`boldOutlineMask`, `smearOutlineMask`) over `area`, which has to contain
 * all of the text's ink; `maskId` is unique in the document.
 *
 * The canvas draws the outline of faked bold from the same glyphs
 * (`outlineShapes`, `rendering/stage/vectorTextOutline`), and decides by the
 * same test of `paint` whether to: a change to when the stroke is masked
 * changes what is on the canvas too.
 */
function strokeElements(
  groups: GlyphGroups,
  stroke: TextStrokePaint,
  paint: { fill: string; secondaryFill: string },
  area: Area,
  defs: string[],
  maskId: string,
): string[] {
  const seeThrough = toSvgPaint(paint.fill).alpha < 1 || toSvgPaint(paint.secondaryFill).alpha < 1;
  return [groups.own, ...(groups.fallback ? [groups.fallback] : [])]
    .filter((group) => group.paths.length > 0)
    .map((group) => {
      const d = group.paths.join(' ');
      const boldWidth = group.bold?.kind === 'stroke' ? group.bold.width : 0;
      let mask = '';
      if (group.bold && seeThrough) {
        const id = group === groups.own ? maskId : `${maskId}-fallback`;
        defs.push(
          group.bold.kind === 'stroke'
            ? boldOutlineMask(id, d, stroke.width, boldWidth, area)
            : smearOutlineMask(id, group.unsmearedPaths.join(' '), group.bold.offsets, stroke.width, area),
        );
        mask = ` mask="url(#${id})"`;
      }
      return (
        `<path d="${d}" fill="none" stroke="${stroke.color}" ` +
        `stroke-width="${fmt(stroke.width + boldWidth)}" stroke-linejoin="${TEXT_STROKE_JOIN}" ` +
        `stroke-linecap="${TEXT_STROKE_JOIN}"${mask}/>`
      );
    });
}

/**
 * The mask that leaves, of a stroke around the glyph outlines `d`, only the
 * outline of their faked bold: everything but the inside of the bold shape,
 * that shape made smaller by half of `strokeWidth`.
 *
 * The edge of the bold lies half of `boldWidth` outside the outlines, so the
 * inner edge of its outline lies half of `boldWidth - strokeWidth` outside
 * them. Where that is outside, the shape to hide is the outlines grown as the
 * bold itself is, filled and stroked with mitered joins. Where it is inside,
 * it is the filled outlines less a stroke with round joins.
 */
function boldOutlineMask(id: string, d: string, strokeWidth: number, boldWidth: number, area: Area): string {
  const rect = `x="${fmt(area.x)}" y="${fmt(area.y)}" width="${fmt(area.width)}" height="${fmt(area.height)}"`;
  const difference = boldWidth - strokeWidth;
  const hidden =
    difference >= 0
      ? `<path d="${d}" fill="#000" stroke="#000" stroke-width="${fmt(difference)}" ` +
        `stroke-linejoin="miter" stroke-miterlimit="4"/>`
      : `<path d="${d}" fill="#000"/>` +
        `<path d="${d}" fill="none" stroke="#fff" stroke-width="${fmt(-difference)}" ` +
        `stroke-linejoin="round" stroke-linecap="round"/>`;
  return `<mask id="${id}" maskUnits="userSpaceOnUse" ${rect}><rect ${rect} fill="#fff"/>${hidden}</mask>`;
}

/**
 * The masks that leave, of a stroke around every copy of smeared glyphs, only
 * the outline of the smear: everything but the inside of the smear, made
 * smaller by half of `strokeWidth`.
 *
 * `d` is the glyph outlines at their pen positions, `offsets` how far right of
 * them the copies are. What is hidden is one copy made smaller by half the
 * stroke (the first mask: its fill less its own stroke), smeared as the
 * glyphs are: drawn once at every offset. That is the smear made smaller,
 * except in a stem thinner than the stroke is wide, where a sliver narrower
 * than the smear's distance stays in the outline's colour.
 */
function smearOutlineMask(
  id: string,
  d: string,
  offsets: readonly number[],
  strokeWidth: number,
  area: Area,
): string {
  const rect = `x="${fmt(area.x)}" y="${fmt(area.y)}" width="${fmt(area.width)}" height="${fmt(area.height)}"`;
  const smaller =
    `<mask id="${id}-copy" maskUnits="userSpaceOnUse" ${rect}>` +
    `<path d="${d}" fill="#fff" stroke="#000" stroke-width="${fmt(strokeWidth)}" ` +
    `stroke-linejoin="round" stroke-linecap="round"/></mask>`;
  // A mask is laid out in the coordinates of the element that uses it: each
  // copy is cut by the same mask, moved along with it.
  const hidden = offsets
    .map(
      (offset) =>
        `<g transform="translate(${fmt(offset)} 0)"><rect ${rect} fill="#000" mask="url(#${id}-copy)"/></g>`,
    )
    .join('');
  return (
    smaller + `<mask id="${id}" maskUnits="userSpaceOnUse" ${rect}><rect ${rect} fill="#fff"/>${hidden}</mask>`
  );
}

/**
 * The outline of a whole text item: `elements` (see `strokeElements`) painted
 * opaque and, where the outline's colour is see-through, made see-through
 * together, so that strokes that overlap do not come out darker there.
 */
function strokeLayer(elements: string[], stroke: TextStrokePaint): string {
  if (elements.length === 0) return '';
  if (stroke.alpha >= 1) return elements.join('');
  return `<g opacity="${fmt(stroke.alpha)}">${elements.join('')}</g>`;
}

/**
 * The glyph outlines `d` grown into faked bold: filled, and stroked `strokeWidth`
 * wide in the same paint. Mitered joins (limit 4) are what the browser's own
 * faked bold has.
 *
 * Where the paint is see-through, stroke and fill must not both show in the band
 * where they overlap, or that band comes out darker than the rest. A solid colour
 * is therefore painted opaque and the element made see-through as a whole. A
 * gradient with a see-through stop cannot be: it is painted through a mask of the
 * grown outlines instead, over `area`, which has to contain all of the text's ink.
 *
 * Known limit: the stroke is a live attribute. A program that shows the SVG as a
 * picture scales it with everything else, but one that converts the SVG into
 * shapes of its own (Illustrator, Figma) may keep the stroke's width when the
 * shapes are resized, which thins or thickens the bold. Baking the stroke into
 * the outlines would avoid that, at the cost of a path-offsetting dependency.
 */
function strokedBoldPath(
  paint: { fill: string; secondaryFill: string },
  d: string,
  fillAttr: string,
  strokeWidth: number,
  area: { x: number; y: number; width: number; height: number },
  defs: string[],
  /** The id of the mask, where one is needed: unique in the document. */
  id: string,
): string {
  const outline = ` stroke-width="${fmt(strokeWidth)}" stroke-linejoin="miter" stroke-miterlimit="4"`;

  if (!fillAttr.startsWith('fill="url(')) {
    const { hex, alpha } = toSvgPaint(paint.fill);
    const opacity = alpha < 1 ? ` opacity="${fmt(alpha)}"` : '';
    return `<path d="${d}" fill="${hex}" stroke="${hex}"${outline}${opacity}/>`;
  }

  const opaque = toSvgPaint(paint.fill).alpha >= 1 && toSvgPaint(paint.secondaryFill).alpha >= 1;
  if (opaque) {
    return `<path d="${d}" ${fillAttr} ${fillAttr.replace('fill=', 'stroke=')}${outline}/>`;
  }

  const rect = `x="${fmt(area.x)}" y="${fmt(area.y)}" width="${fmt(area.width)}" height="${fmt(area.height)}"`;
  defs.push(
    `<mask id="${id}" maskUnits="userSpaceOnUse" ${rect}>` +
      `<path d="${d}" fill="#fff" stroke="#fff"${outline}/></mask>`,
  );
  return `<rect ${rect} ${fillAttr} mask="url(#${id})"/>`;
}

/**
 * Text filter combines blurRadius with a text-tuned drop shadow (Pixi renders text shadow via the text style).
 *
 * `inkArea` has to contain all of the text's ink, its outline included. The
 * filter's region is measured from it: the default one is measured from the
 * bounding box of the glyphs, which has no room for a wide outline or a long
 * shadow and cuts them off.
 */
function pushTextFilter(item: TextCanvasItem, defs: string[], inkArea: Area): string {
  const id = `fx-${item.id}`;
  const def = itemFilterDef(id, item, {
    includeShadow: true,
    shadowStdDevFactor: TEXT_SHADOW_BLUR_TO_STDDEV,
    inkArea,
  });
  if (!def) return '';
  defs.push(def);
  return ` filter="url(#${id})"`;
}
