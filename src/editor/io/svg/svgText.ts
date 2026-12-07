import type { TextCanvasItem } from '../../document/documentTypes';
import type { RichTextPaint } from '../../document/richText';
import { getRenderBox } from '../../geometry/renderBox';
import { boxAround, decorationInkArea, layoutText } from '../../text/layoutText';
import { outlinedPieceArea, outlineText } from '../../text/outlineText';
import type { GlyphGroups } from '../../text/outlineText';
import type { TextDecorationBox } from '../../text/textDecoration';
import { resolveTextPaint } from '../../text/textPaint';
import type { ResolvedTextPaint } from '../../text/textPaint';
import { TEXT_STROKE_JOIN } from '../../text/textStroke';
import type { TextStrokePaint } from '../../text/textStroke';
import { paintAttrs, toSvgPaint } from './svgColor';
import { fmt } from './svgEscape';
import {
  TEXT_SHADOW_BLUR_TO_STDDEV,
  castsShadow,
  itemFilterDef,
  linearGradientDef,
  shadowOnlyFilterDef,
  wrapItem,
} from './svgPrimitives';
import type { SvgExportDeps, SvgExportWarning, SvgIds } from './svgExportTypes';

/**
 * Serialize a text item as glyph outlines (`<path>`). The layout — wrap, line
 * and fragment positions, baseline — is `layoutText`'s, and the glyphs are
 * `outlineText`'s, both measured with the injected measurer (canvas
 * `measureText`, the source Pixi renders with); the font file supplies only glyph
 * shapes. When no outline font is available the item is omitted and a warning is
 * recorded (the controller then blocks the export).
 *
 * Text is written the same way under both of the layout's rules: each
 * outlined piece (all of plain text, or one fragment of tagged text) as the
 * paths of its glyph groups (`glyphGroupElements`), with the fonts of its own
 * weight and style, filled with its paint (`resolveTextPaint`): a run's colour,
 * a run's gradient across the fragment's line box, or else the item's fill.
 * Each underline and strikethrough of tagged text (see `text/textDecoration`)
 * is a `<rect>`, painted and outlined as the text it belongs to. The outlines
 * of all of them go under all of the fills, and one filter around everything
 * casts the shadow, so no piece's shadow falls on another.
 *
 * Bold and italic that the font file lacks, and the browser therefore fakes on
 * the canvas, are faked here the same way (see syntheticFontStyle): italic by
 * leaning the outlines, bold by a stroke or by smeared copies of them.
 *
 * Characters the item's font has no glyph for, and the emoji fallback has, are
 * outlined from the fallback, as the canvas draws them, in a path of their own.
 *
 * The canvas draws the outline of faked bold from the same layout and glyphs
 * (`outlineShapes`, `text/vectorTextOutline`), so a change to them
 * moves it on the canvas.
 */
export function textSvg(
  item: TextCanvasItem,
  effectiveOpacity: number,
  deps: SvgExportDeps,
  defs: string[],
  ids: SvgIds,
  warnings: SvgExportWarning[],
): string {
  const layout = layoutText(item, getRenderBox(item), deps.measurer);
  const outline = outlineText(item, layout, deps.fontOutlines, deps.measurer);
  const refused = outline.ok ? outline.unexportable : outline;
  if (refused) {
    warnings.push({
      kind: 'unvectorizable-text',
      itemId: item.id,
      itemName: item.name,
      fontFamily: refused.fontFamily,
      reason: refused.reason,
    });
    return '';
  }
  if (!outline.ok) return '';

  // The item's own fill spans the item's box, and is defined once however
  // many pieces take it.
  const itemBox = { x: 0, y: 0, width: layout.box.width, height: layout.box.height };
  let itemFill: string | null = null;
  /**
   * The fill of a piece, or of a line under or through one, painted by
   * `paint` (null for the item's own fill) across `box`, and the colours it
   * paints with. `gradientId` names the gradient a run's paint defines.
   */
  const fillOf = (paint: RichTextPaint | null, box: TextDecorationBox, gradientId: string): PieceFill => {
    if (!paint) {
      itemFill ??= fillAttrOf(resolveTextPaint(item, null, itemBox), () => ids.next('grad'), defs);
      // The item's second colour counts even where its gradient is off, as on the canvas.
      return { fillAttr: itemFill, colours: item };
    }
    const resolved = resolveTextPaint(item, paint, box);
    return { fillAttr: fillAttrOf(resolved, () => gradientId, defs), colours: paintColours(resolved) };
  };

  const elements: string[] = [];
  // The outline of every piece, under the fill of every piece.
  const { stroke } = layout;
  const strokeEls: string[] = [];
  // The area of every piece written: together they hold all of the text's ink.
  const areas: Area[] = [];
  // The text's ink, fill and outline, painted opaque: what its shadow is cast
  // from where any of it is see-through (see `shadowOfOpaqueInk`).
  const casterEls: string[] = [];
  const opaqueStroke = stroke ? { ...stroke, color: CASTER_PAINT.fill, alpha: 1 } : null;
  let seeThrough = stroke !== null && stroke.alpha < 1;
  const noteColours = (colours: PieceFill['colours']) => {
    if (toSvgPaint(colours.fill).alpha < 1 || toSvgPaint(colours.secondaryFill).alpha < 1) seeThrough = true;
  };

  outline.pieces.forEach((piece) => {
    let fill: PieceFill;
    if (piece.fragment) {
      const line = layout.lines[piece.fragment.line];
      const fragment = line.fragments[piece.fragment.index];
      const box = { x: line.left + fragment.x, y: line.top, width: fragment.width, height: layout.lineHeight };
      // A fragment has an id for a gradient of its own, whether its paint has one or not.
      fill = fillOf(fragment.run.paint, box, ids.next('grad'));
    } else {
      fill = fillOf(null, itemBox, '');
    }

    const area = outlinedPieceArea(layout, piece);
    areas.push(area);
    elements.push(...glyphGroupElements(piece.groups, fill.colours, fill.fillAttr, area, defs, ids.next('bold')));
    if (stroke) {
      strokeEls.push(...strokeElements(piece.groups, stroke, fill.colours, area, defs, ids.next('outline')));
    }
    noteColours(fill.colours);
    // Opaque, so neither defines a mask and neither uses its id.
    casterEls.push(...glyphGroupElements(piece.groups, CASTER_PAINT, CASTER_FILL, area, defs, ''));
    if (opaqueStroke) casterEls.push(...strokeElements(piece.groups, opaqueStroke, CASTER_PAINT, area, defs, ''));
  });

  // Underlines and strikethroughs, over the glyphs as on the canvas; their
  // outlines go with the glyphs' own, under every fill.
  layout.decorations.forEach((rect) => {
    const box = `x="${fmt(rect.x)}" y="${fmt(rect.y)}" width="${fmt(rect.width)}" height="${fmt(rect.height)}"`;
    const { fillAttr, colours } = fillOf(rect.paint, rect.paintBox, ids.next('grad'));
    elements.push(`<rect ${box} ${fillAttr}/>`);
    noteColours(colours);
    casterEls.push(`<rect ${box} ${CASTER_FILL}/>`);
    if (stroke) {
      const outlineOf = (color: string) =>
        `<rect ${box} fill="none" stroke="${color}" stroke-width="${fmt(stroke.width)}" ` +
        `stroke-linejoin="${TEXT_STROKE_JOIN}"/>`;
      strokeEls.push(outlineOf(stroke.color));
      casterEls.push(outlineOf(CASTER_PAINT.fill));
    }
    areas.push(decorationInkArea(layout, rect));
  });

  if (elements.length === 0) return '';
  const inner = (stroke ? strokeLayer(strokeEls, stroke) : '') + elements.join('');
  const inkArea = boxAround(areas);
  const shadow = seeThrough ? shadowOfOpaqueInk(item, casterEls, defs, ids, inkArea) : null;
  if (!shadow) return wrapItem(item, effectiveOpacity, inner, pushTextFilter(item, defs, ids, inkArea));
  return wrapItem(item, effectiveOpacity, shadow.under + inner, shadow.filter);
}

/** What the shadow of see-through text is cast from: its ink, painted opaque. */
const CASTER_PAINT = { fill: '#000000', secondaryFill: '#000000' };
const CASTER_FILL = 'fill="#000000"';

/**
 * The drop shadow of a text whose ink is see-through somewhere (a fill, a
 * gradient's colour, a run's colour or the outline), as the canvas casts it:
 * from the ink painted opaque, as strong as under opaque ink. (Pixi's text
 * draws the shadow pass in black, and the stage casts a see-through shadow
 * from its texts painted opaque, `richTextShadow`.) An SVG drop shadow is cast
 * from what it filters, colours and all, so it would come out as faint as the
 * ink. So the shadow is drawn on its own, from `casterEls`, an opaque copy of
 * the ink, under the text, and the item's blur, if any, filters both, as the
 * canvas blurs the shadow with the text.
 *
 * Null where the item casts no shadow: then its filter is `pushTextFilter`'s.
 */
function shadowOfOpaqueInk(
  item: TextCanvasItem,
  casterEls: string[],
  defs: string[],
  ids: SvgIds,
  inkArea: Area,
): { under: string; filter: string } | null {
  if (!castsShadow(item.shadow)) return null;
  const id = ids.next('fx');
  const shadow = shadowOnlyFilterDef(id, item.shadow, item.shadow.blur * TEXT_SHADOW_BLUR_TO_STDDEV, inkArea);
  if (!shadow) return null;
  defs.push(shadow.def);
  const under = `<g filter="url(#${id})">${casterEls.join('')}</g>`;
  const blurId = ids.next('fx');
  const blur = itemFilterDef(blurId, item, { includeShadow: false, inkArea: shadow.area });
  if (!blur) return { under, filter: '' };
  defs.push(blur);
  return { under, filter: ` filter="url(#${blurId})"` };
}

/** The fill attribute of a piece of text, and the colours it paints with, the first and the last. */
interface PieceFill {
  fillAttr: string;
  colours: { fill: string; secondaryFill: string };
}

/**
 * The fill attribute that paints `paint`: a colour, or a `<linearGradient>`
 * pushed into `defs` under the id `gradientId` gives.
 */
function fillAttrOf(paint: ResolvedTextPaint, gradientId: () => string, defs: string[]): string {
  if (paint.kind === 'solid') return paintAttrs('fill', paint.color);
  const id = gradientId();
  const endpoints = { x0: paint.from.x, y0: paint.from.y, x1: paint.to.x, y1: paint.to.y };
  defs.push(linearGradientDef(id, endpoints, paint.start, paint.end));
  return `fill="url(#${id})"`;
}

/** The colours `paint` paints with, the first and the last. */
function paintColours(paint: ResolvedTextPaint): PieceFill['colours'] {
  return paint.kind === 'solid'
    ? { fill: paint.color, secondaryFill: paint.color }
    : { fill: paint.start, secondaryFill: paint.end };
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
 * `area` has to contain all of their ink; `maskId` is unique in the SVG.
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
 * all of the text's ink; `maskId` is unique in the SVG.
 *
 * The canvas draws the outline of faked bold from the same glyphs
 * (`outlineShapes`, `text/vectorTextOutline`), and decides by the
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
  /** The id of the mask, where one is needed: unique in the SVG. */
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
function pushTextFilter(item: TextCanvasItem, defs: string[], ids: SvgIds, inkArea: Area): string {
  const id = ids.next('fx');
  const def = itemFilterDef(id, item, {
    includeShadow: true,
    shadowStdDevFactor: TEXT_SHADOW_BLUR_TO_STDDEV,
    inkArea,
  });
  if (!def) return '';
  defs.push(def);
  return ` filter="url(#${id})"`;
}
