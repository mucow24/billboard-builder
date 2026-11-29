import { parseHexColor } from '../../color/hexColor';
import type { CanvasShadow } from '../../document/documentTypes';

/** The colours the inspector stores: #rrggbb, or #rrggbbaa with an alpha. */
const HEX_COLOR = /^#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?$/;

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
 * Colours are stored as #rrggbb or #rrggbbaa. Any other string is handed to
 * Pixi as it is, with Opacity alone, as before.
 */
export function shadowPaintOf(shadow: Pick<CanvasShadow, 'color' | 'opacity'>): { color: string; alpha: number } {
  if (!HEX_COLOR.test(shadow.color.trim())) return { color: shadow.color, alpha: shadow.opacity };
  const { hex, alpha } = parseHexColor(shadow.color);
  return { color: hex, alpha: alpha * shadow.opacity };
}

