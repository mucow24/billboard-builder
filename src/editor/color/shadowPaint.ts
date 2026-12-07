import { hexColorChannels, parseHexColor } from './hexColor';

/**
 * A drop shadow's colour as Pixi draws it: the colour made opaque, and one
 * alpha for the whole shadow, the colour's own alpha times the shadow's
 * Opacity.
 *
 * Every Pixi shadow path takes its alpha from one number and the colour's
 * red, green and blue alone (the drop shadow filter copies only those into
 * its uniform; a text style's shadow replaces the colour's alpha with its
 * own), so a see-through colour has to be folded into that number. The SVG
 * export does the same: flood-opacity is the colour's alpha times Opacity.
 *
 * Colours are stored as #rrggbb or #rrggbbaa; a file may give 3 or 4 digits.
 * Any other string is handed to Pixi as it is, with Opacity alone, as before.
 */
export function shadowPaintOf(shadow: { color: string; opacity: number }): { color: string; alpha: number } {
  if (hexColorChannels(shadow.color) === null) return { color: shadow.color, alpha: shadow.opacity };
  const { hex, alpha } = parseHexColor(shadow.color);
  return { color: hex, alpha: alpha * shadow.opacity };
}

/** A drop shadow's settings, as every item stores them. */
interface ShadowSettings {
  color: string;
  opacity: number;
  blur: number;
  offsetX: number;
  offsetY: number;
}

/**
 * The paint of `shadow` (`shadowPaintOf`) where it shows, or null where it
 * shows nothing: no shadow, no blur and no offset, or no alpha (Opacity 0, or
 * a colour whose own alpha is 0). The one test the canvas and the SVG export
 * both make (B92): the SVG export tested Opacity alone, and wrote a drop
 * shadow of a see-through colour that drew nothing and widened the filter.
 */
export function visibleShadowOf(shadow: ShadowSettings | undefined): { color: string; alpha: number } | null {
  if (!shadow) return null;
  const reaches = shadow.blur > 0 || shadow.offsetX !== 0 || shadow.offsetY !== 0;
  const paint = shadowPaintOf(shadow);
  return reaches && paint.alpha > 0 ? paint : null;
}
