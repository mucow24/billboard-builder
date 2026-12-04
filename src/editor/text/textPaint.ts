/**
 * The paint of a piece of text, resolved for drawing: what fills a fragment of
 * a text, or a line under or through one, as a colour or as a gradient along a
 * line in px of the item. The SVG export (`io/svg/svgText`) writes its fills
 * from here. The canvas lays its gradients along the same line from the same
 * box (`buildPixiGradient`, `textGradientFill` in the stage).
 */
import type { TextCanvasItem } from '../document/documentTypes';
import type { RichTextPaint } from '../document/richText';
import { computeGradientEndpoints } from '../geometry/gradientGeometry';
import type { TextDecorationBox } from './textDecoration';

/**
 * A paint resolved for drawing. Colours are as stored (`#rrggbb` or
 * `#rrggbbaa`), their alpha kept: what is done with it is the drawing's part.
 */
export type ResolvedTextPaint =
  | { kind: 'solid'; color: string }
  | {
      kind: 'linear';
      /** Where the gradient starts and ends, in px of the item. */
      from: { x: number; y: number };
      to: { x: number; y: number };
      start: string;
      end: string;
    };

type ItemFill = Pick<TextCanvasItem, 'fill' | 'secondaryFill' | 'gradientEnabled' | 'gradientAngle'>;

/**
 * `paint` resolved across `box`: a run's colour or gradient (see
 * `document/richText`), or for null the item's own fill, its gradient where it
 * has one turned on.
 *
 * `box` is what a gradient spans: for the item's own fill the item's box, for a
 * run's paint the line box of its fragment, or a decoration's `paintBox`. The
 * gradient runs through the box's centre at its angle, out to its edges
 * (`computeGradientEndpoints`).
 */
export function resolveTextPaint(
  item: ItemFill,
  paint: RichTextPaint | null,
  box: TextDecorationBox,
): ResolvedTextPaint {
  if (paint?.kind === 'color') return { kind: 'solid', color: paint.color };
  const gradient = paint ?? (item.gradientEnabled ? { angle: item.gradientAngle, start: item.fill, end: item.secondaryFill } : null);
  if (!gradient) return { kind: 'solid', color: item.fill };
  const endpoints = computeGradientEndpoints({ gradientEnabled: true, gradientAngle: gradient.angle }, box.width, box.height);
  if (!endpoints) return { kind: 'solid', color: gradient.start };
  return {
    kind: 'linear',
    from: { x: endpoints.x0 + box.x, y: endpoints.y0 + box.y },
    to: { x: endpoints.x1 + box.x, y: endpoints.y1 + box.y },
    start: gradient.start,
    end: gradient.end,
  };
}
