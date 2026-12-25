import type {
  CanvasItem,
  EllipseCanvasItem,
  GeneratorCanvasItem,
  ImageCanvasItem,
  NgonCanvasItem,
  PolygonCanvasItem,
  RectangleCanvasItem,
} from '../../document/documentTypes';
import { isPartialArc } from '../../document/ellipseArc';
import { ellipseArcPathData } from '../../geometry/ellipseArcGeometry';
import { computeNgonPoints } from '../../geometry/ngonGeometry';
import { buildPolygonPathSegments } from '../../geometry/polygonGeometry';
import { shapeStrokeOf } from '../../geometry/shapeDrawing';
import {
  brightnessContrastMatrix,
  saturateMatrix,
  tintMatrix,
  type ColorMatrix,
} from '../../color/colorMatrix';
import { visibleShadowOf } from '../../color/shadowPaint';
import { getRenderableImageAdjustments } from '../../document/renderableImageAdjustments';
import { getImageNodePresentation } from '../../geometry/imagePresentation';
import { computeGradientEndpoints, type GradientEndpoints } from '../../color/gradientLine';
import { paintAttrs, toSvgPaint } from './svgColor';
import { escapeXml, fmt } from './svgEscape';
import type { SvgIds } from './svgExportTypes';

interface GradientCapable {
  gradientEnabled: boolean;
  gradientAngle: number;
  fill: string;
  secondaryFill: string;
}

/**
 * The Gaussians that come closest to what the canvas draws, measured on
 * Export > PNG: a Gaussian edge fitted, by least squares, to the edge of a
 * blurred square and to the edge of the blurred shadow of a square, for blur
 * values from 1 to 32. The results are the same at every device pixel ratio.
 *
 * - `blurRadius` goes to Pixi's BlurFilter as its strength. Its edge is a
 *   Gaussian with a standard deviation of 1.355 times the radius, to within
 *   1.6% of full opacity anywhere along the edge.
 * - A shape's shadow blur goes, halved, to a Kawase blur of 8 passes
 *   (DropShadowFilter). Its edge is a Gaussian, to within 1%, with a standard
 *   deviation of 0.905 times the blur plus 1.5 px: every pass samples half a
 *   texel off, which blurs a little whatever the blur is. A blur of 0 skips
 *   the passes and leaves the shadow sharp.
 */
const BLUR_RADIUS_TO_STDDEV = 1.355;
const SHADOW_BLUR_TO_STDDEV = 0.905;
const SHADOW_BLUR_STDDEV_FLOOR = 1.5;

/** Standard deviation of the Gaussian that matches a shape's shadow at `blur` on the canvas. */
function shapeShadowStdDev(blur: number): number {
  return blur > 0 ? blur * SHADOW_BLUR_TO_STDDEV + SHADOW_BLUR_STDDEV_FLOOR : 0;
}

/**
 * Pixi's default miter limit, which the canvas draws the corners of an n-gon
 * with: a corner is mitred while its tip is at most this many half stroke
 * widths from its vertex, and bevelled past that. SVG has the same rule with a
 * default of 4.
 */
export const NGON_MITER_LIMIT = 10;
/** Pixi renders text shadow via the canvas-2D text style with an un-halved blur, so text uses a larger sigma than shapes. */
export const TEXT_SHADOW_BLUR_TO_STDDEV = 0.5;
/** A Gaussian blur paints nothing that shows further out than this many standard deviations. */
const GAUSSIAN_REACH_IN_STDDEVS = 3;

interface PositionedItem {
  x: number;
  y: number;
  rotation: number;
}

interface Strokable {
  stroke: string;
  strokeWidth: number;
}

/** `translate(x y)` plus `rotate(deg)` when rotated. Rotation is degrees in both the doc and SVG, and pivots on the local origin (matching Pixi's pivot=(0,0)). */
export function itemTransform(item: PositionedItem): string {
  const parts = [`translate(${fmt(item.x)} ${fmt(item.y)})`];
  if (item.rotation) parts.push(`rotate(${fmt(item.rotation)})`);
  return parts.join(' ');
}

/** Wrap a shape drawn in local space in its transform/opacity group. */
export function wrapItem(
  item: PositionedItem,
  effectiveOpacity: number,
  inner: string,
  extraAttrs = '',
): string {
  const opacity = effectiveOpacity < 1 ? ` opacity="${fmt(effectiveOpacity)}"` : '';
  return `<g transform="${itemTransform(item)}"${opacity}${extraAttrs}>${inner}</g>`;
}

/** Leading-space stroke attributes, where the canvas draws a stroke (`shapeStrokeOf`). */
export function strokeAttr(item: Strokable): string {
  const stroke = shapeStrokeOf(item);
  return stroke ? ` ${paintAttrs('stroke', stroke.color)} stroke-width="${fmt(stroke.width)}"` : '';
}

export function rectShape(item: RectangleCanvasItem, fillAttr: string): string {
  const rx = item.cornerRadius > 0 ? ` rx="${fmt(item.cornerRadius)}"` : '';
  return `<rect x="0" y="0" width="${fmt(item.width)}" height="${fmt(item.height)}"${rx} ${fillAttr}${strokeAttr(item)}/>`;
}

/**
 * An ellipse, or the part of one its arc length draws, as the canvas draws it
 * (`buildShapeDrawing`): a whole one is an `<ellipse>`; a wedge is a closed
 * `<path>` with round joins; an open one, whole or not, has no fill, and an
 * open arc's ends are square-cut (SVG's default butt cap).
 */
export function ellipseShape(item: EllipseCanvasItem, fillAttr: string): string {
  const rx = item.width / 2;
  const ry = item.height / 2;
  const fill = item.arcClosed ? fillAttr : 'fill="none"';
  const stroke = strokeAttr(item);
  if (!isPartialArc(item)) {
    return `<ellipse cx="${fmt(rx)}" cy="${fmt(ry)}" rx="${fmt(rx)}" ry="${fmt(ry)}" ${fill}${stroke}/>`;
  }
  const d = ellipseArcPathData(rx, ry, item.arcLength, item.arcClosed, fmt);
  const join = stroke && item.arcClosed ? ' stroke-linejoin="round"' : '';
  return `<path d="${d}" ${fill}${stroke}${join}/>`;
}

export function ngonShape(item: NgonCanvasItem, fillAttr: string): string {
  const points = computeNgonPoints(item.width, item.height, item.sides)
    .map((p) => `${fmt(p.x)},${fmt(p.y)}`)
    .join(' ');
  const stroke = strokeAttr(item);
  const miter = stroke ? ` stroke-miterlimit="${NGON_MITER_LIMIT}"` : '';
  return `<polygon points="${points}" ${fillAttr}${stroke}${miter}/>`;
}

/**
 * Freeform polygon as a `<path>` in local (AABB-relative) space, sharing the
 * renderer's segment builder so canvas and SVG tessellate identically. Open
 * chains (lines) are stroke-only: no fill, no closing edge, and square-cut
 * ends that stop exactly at the first and last vertex.
 */
export function polygonShape(item: PolygonCanvasItem, fillAttr: string): string {
  const local = item.vertices.map((v) => ({ x: v.x - item.x, y: v.y - item.y }));
  const segments = buildPolygonPathSegments(local, item.curveRadius, item.closed);
  let d = '';
  for (const segment of segments) {
    switch (segment.type) {
      case 'move':
        d += `M ${fmt(segment.x)} ${fmt(segment.y)}`;
        break;
      case 'line':
        d += ` L ${fmt(segment.x)} ${fmt(segment.y)}`;
        break;
      case 'quad':
        d += ` Q ${fmt(segment.cx)} ${fmt(segment.cy)} ${fmt(segment.x)} ${fmt(segment.y)}`;
        break;
      case 'close':
        d += ' Z';
        break;
    }
  }
  const fill = item.closed ? fillAttr : 'fill="none"';
  const stroke = strokeAttr(item);
  return `<path d="${d}" ${fill}${stroke}${stroke ? ' stroke-linejoin="round"' : ''}/>`;
}

/** A `<linearGradient>` def in the item's local box space, with primary→secondary stops. */
export function linearGradientDef(
  id: string,
  endpoints: GradientEndpoints,
  fill: string,
  secondaryFill: string,
): string {
  return (
    `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" ` +
    `x1="${fmt(endpoints.x0)}" y1="${fmt(endpoints.y0)}" ` +
    `x2="${fmt(endpoints.x1)}" y2="${fmt(endpoints.y1)}">` +
    stopEl(0, fill) +
    stopEl(1, secondaryFill) +
    `</linearGradient>`
  );
}

function stopEl(offset: number, color: string): string {
  const { hex, alpha } = toSvgPaint(color);
  const opacity = alpha < 1 ? ` stop-opacity="${fmt(alpha)}"` : '';
  return `<stop offset="${offset}" stop-color="${hex}"${opacity}/>`;
}

/** Solid `fill="#hex"` (+ opacity), or a `<linearGradient>` reference (pushed into `defs`) when gradient-enabled. */
export function gradientOrSolidFill(
  item: GradientCapable,
  defs: string[],
  ids: SvgIds,
  boxWidth: number,
  boxHeight: number,
): string {
  if (item.gradientEnabled) {
    const endpoints = computeGradientEndpoints(item, boxWidth, boxHeight);
    if (endpoints) {
      const id = ids.next('grad');
      defs.push(linearGradientDef(id, endpoints, item.fill, item.secondaryFill));
      return `fill="url(#${id})"`;
    }
  }
  return paintAttrs('fill', item.fill);
}

/**
 * Combined blur + drop-shadow filter for an item, chained in Pixi's order (blur
 * first, then shadow casts off the blurred shape). Returns null when the item has
 * neither. Text shadow is handled separately (Pixi renders it via the text style),
 * so this skips shadow for text.
 *
 * The filter draws nothing outside its region. By default that is the bounding
 * box of what it filters and half as much again on every side, a box that leaves
 * strokes out. `inkArea`, in the item's own coordinates, replaces it with a
 * region measured from the item: that area, which has to contain all of the
 * item's ink, and as far beyond it as the blur and the shadow reach.
 */
export function itemFilterDef(
  id: string,
  item: CanvasItem,
  opts?: {
    includeShadow?: boolean;
    shadowStdDevFactor?: number;
    inkArea?: { x: number; y: number; width: number; height: number };
  },
): string | null {
  // Shapes/lines/images route their shadow through this filter; text passes
  // includeShadow + its own (larger) sigma because Pixi renders text shadow
  // via the text style rather than the container filter.
  const includeShadow = opts?.includeShadow ?? item.kind !== 'text';
  const shadowStdDevFactor = opts?.shadowStdDevFactor;

  const primitives: string[] = [];
  let input = 'SourceGraphic';
  // How far past the ink the filter paints, on each side.
  const reach = { left: 0, top: 0, right: 0, bottom: 0 };

  if (item.blurRadius > 0) {
    const stdDev = item.blurRadius * BLUR_RADIUS_TO_STDDEV;
    primitives.push(`<feGaussianBlur in="${input}" stdDeviation="${fmt(stdDev)}" result="blurred"/>`);
    input = 'blurred';
    const blurReach = stdDev * GAUSSIAN_REACH_IN_STDDEVS;
    reach.left = reach.top = reach.right = reach.bottom = blurReach;
  }

  const s = item.shadow;
  if (includeShadow && castsShadow(s)) {
    const { hex, alpha } = toSvgPaint(s.color);
    const floodOpacity = alpha * s.opacity;
    const stdDev =
      shadowStdDevFactor === undefined ? shapeShadowStdDev(s.blur) : s.blur * shadowStdDevFactor;
    primitives.push(
      `<feDropShadow in="${input}" dx="${fmt(s.offsetX)}" dy="${fmt(s.offsetY)}" ` +
        `stdDeviation="${fmt(stdDev)}" ` +
        `flood-color="${hex}" flood-opacity="${fmt(floodOpacity)}"/>`,
    );
    // The shadow is cast from the blurred shape, and falls to one side of it.
    const shadowReach = stdDev * GAUSSIAN_REACH_IN_STDDEVS;
    reach.left += Math.max(0, shadowReach - s.offsetX);
    reach.right += Math.max(0, shadowReach + s.offsetX);
    reach.top += Math.max(0, shadowReach - s.offsetY);
    reach.bottom += Math.max(0, shadowReach + s.offsetY);
  }

  if (primitives.length === 0) return null;
  const area = opts?.inkArea;
  const region = area
    ? `filterUnits="userSpaceOnUse" x="${fmt(area.x - reach.left)}" y="${fmt(area.y - reach.top)}" ` +
      `width="${fmt(area.width + reach.left + reach.right)}" height="${fmt(area.height + reach.top + reach.bottom)}"`
    : 'x="-50%" y="-50%" width="200%" height="200%"';
  return `<filter id="${id}" ${region}>${primitives.join('')}</filter>`;
}

/** Whether `shadow` casts anything, as the canvas decides it (`visibleShadowOf`). */
export function castsShadow(shadow: CanvasItem['shadow'] | undefined): shadow is CanvasItem['shadow'] {
  return visibleShadowOf(shadow) !== null;
}

interface Area {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * A filter that draws only the drop shadow of what it filters, cast from the
 * shape of its ink (`SourceAlpha`), blurred by a Gaussian of `stdDev`: the
 * colours that paint the ink make no difference, see-through or not. Null where
 * `shadow` casts nothing.
 *
 * Its region holds `inkArea` (in the item's own coordinates, all of the ink),
 * which the blur reads, and as far as the shadow reaches; `area` is that region,
 * for a filter around the shadow and the item together.
 */
export function shadowOnlyFilterDef(
  id: string,
  shadow: CanvasItem['shadow'] | undefined,
  stdDev: number,
  inkArea: Area,
): { def: string; area: Area } | null {
  if (!castsShadow(shadow)) return null;
  const { hex, alpha } = toSvgPaint(shadow.color);
  const reach = stdDev * GAUSSIAN_REACH_IN_STDDEVS;
  const left = inkArea.x + Math.min(0, shadow.offsetX - reach);
  const top = inkArea.y + Math.min(0, shadow.offsetY - reach);
  const right = inkArea.x + inkArea.width + Math.max(0, shadow.offsetX + reach);
  const bottom = inkArea.y + inkArea.height + Math.max(0, shadow.offsetY + reach);
  const area = { x: left, y: top, width: right - left, height: bottom - top };
  const def =
    `<filter id="${id}" filterUnits="userSpaceOnUse" x="${fmt(area.x)}" y="${fmt(area.y)}" ` +
    `width="${fmt(area.width)}" height="${fmt(area.height)}">` +
    `<feGaussianBlur in="SourceAlpha" stdDeviation="${fmt(stdDev)}" result="spread"/>` +
    `<feOffset in="spread" dx="${fmt(shadow.offsetX)}" dy="${fmt(shadow.offsetY)}" result="cast"/>` +
    `<feFlood flood-color="${hex}" flood-opacity="${fmt(alpha * shadow.opacity)}"/>` +
    `<feComposite in2="cast" operator="in"/>` +
    `</filter>`;
  return { def, area };
}

/**
 * An image as the canvas draws it: the whole picture placed by its source
 * transform (moved, turned, mirrored; see getImageNodePresentation), seen
 * through its frame, with its colour adjustments.
 *
 * The frame is a nested <svg> viewport, which clips what it holds to its own
 * box without a clip path. The adjustments are the canvas's own colour
 * matrices, pushed into `defs` as a filter on the picture alone, worked in
 * sRGB as the canvas works them.
 */
export function imageShape(item: ImageCanvasItem, defs: string[], ids: SvgIds): string {
  const frameWidth = item.width * item.scaleX;
  const frameHeight = item.height * item.scaleY;
  const p = getImageNodePresentation(item.sourceTransform, item.mirrorHorizontal);
  const transform = [`translate(${fmt(p.x)} ${fmt(p.y)})`];
  if (p.rotation) transform.push(`rotate(${fmt(p.rotation)})`);
  if (p.scaleX !== 1) transform.push(`scale(${fmt(p.scaleX)} 1)`);

  let filterAttr = '';
  const adjustmentId = ids.next('adj');
  const adjustmentFilter = imageAdjustmentFilterDef(adjustmentId, item);
  if (adjustmentFilter) {
    defs.push(adjustmentFilter);
    filterAttr = ` filter="url(#${adjustmentId})"`;
  }

  return (
    `<svg x="0" y="0" width="${fmt(frameWidth)}" height="${fmt(frameHeight)}" overflow="hidden">` +
    `<image transform="${transform.join(' ')}" x="0" y="0" width="${fmt(p.width)}" height="${fmt(p.height)}" ` +
    `preserveAspectRatio="none" href="${escapeXml(item.src)}"${filterAttr}/>` +
    `</svg>`
  );
}

/** An image's brightness and contrast, saturation and tint as an SVG filter, in the canvas's order; null when they change nothing. */
function imageAdjustmentFilterDef(id: string, item: ImageCanvasItem): string | null {
  const adj = getRenderableImageAdjustments(item.adjustments);
  if (!adj.isActive) return null;
  const matrices = [
    brightnessContrastMatrix(adj.brightness, adj.contrast),
    saturateMatrix(adj.saturation),
    tintMatrix(adj.tintRed, adj.tintGreen, adj.tintBlue, adj.tintAlpha),
  ].filter((m): m is ColorMatrix => m !== null);
  if (matrices.length === 0) return null;
  const primitives = matrices.map(
    (m) => `<feColorMatrix type="matrix" values="${m.map((value) => fmt(value)).join(' ')}"/>`,
  );
  return `<filter id="${id}" color-interpolation-filters="sRGB">${primitives.join('')}</filter>`;
}

/** Generators have no vector form — their rasterized bitmap is embedded as a full-frame image. */
export function generatorImage(item: GeneratorCanvasItem, dataUrl: string): string {
  return (
    `<image x="0" y="0" width="${fmt(item.width)}" height="${fmt(item.height)}" ` +
    `preserveAspectRatio="none" href="${escapeXml(dataUrl)}"/>`
  );
}
