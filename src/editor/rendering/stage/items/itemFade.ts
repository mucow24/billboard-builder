import { visibleShadowOf } from '../../../color/shadowPaint';
import type { CanvasItem } from '../../../document/documentTypes';
import { parseRichText } from '../../../document/richText';
import { shapeStrokeOf } from '../../../geometry/shapeDrawing';
import { hasTextDecoration } from '../../../text/textDecoration';
import { hasOutlineOrShadow } from './pixiTextLayers';

/**
 * Whether an item's opacity fades it as one picture, by a filter last in its
 * container's list, rather than by the container's alpha.
 *
 * Pixi multiplies a container's alpha into each thing drawn inside it, so a
 * half-opaque rectangle showed its fill through the inner half of its stroke,
 * and a shadow showed through what casts it. The SVG export fades the whole
 * item (`<g opacity>`), which is what Opacity means. An item that draws one
 * layer fades the same either way, and plain alpha costs nothing, so the
 * picture is drawn only for an item that draws more than one:
 *
 * - any item with a drop shadow (the shadow filter of a shape, an image or a
 *   generator; a text's own shadow layer);
 * - a shape with a stroke (its fill and its stroke; a line's stroke alone
 *   overlaps itself at its joins);
 * - a text with an outline, a line through or under it, or tags (fragments
 *   and their lines).
 *
 * An item at Opacity 0 keeps plain alpha too: Pixi draws nothing of it.
 */
export function fadesAsOne(item: CanvasItem): boolean {
  // At 0 the container's alpha is what lets Pixi skip the item altogether.
  if (item.opacity <= 0 || item.opacity >= 1) return false;
  switch (item.kind) {
    case 'text':
      return hasOutlineOrShadow(item) || hasTextDecoration(item) || parseRichText(item.text).hasMarkup;
    case 'rectangle':
    case 'ellipse':
    case 'ngon':
    case 'polygon':
      return shapeStrokeOf(item) !== null || visibleShadowOf(item.shadow) !== null;
    case 'image':
    case 'generator':
      return visibleShadowOf(item.shadow) !== null;
  }
}
