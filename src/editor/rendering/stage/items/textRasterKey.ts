/**
 * The content key of a text item's raster (see
 * `docs/design/a6-rasteriser-types.md`, "Layering and the raster key"): the
 * same key means the same `textRasterInput`, so the canvas is drawn again only
 * when it changes, or when the resolution does. The resolution is not in it.
 *
 * Its fields come from an allowlist, never from the item less a denylist:
 * fields that move, turn, fade, blur, hide or name the item, or say where it
 * is in the tree (which drilling into a group changes), draw nothing new.
 * Opacity and item blur are applied to the sprite as a whole.
 *
 * Built here, in the stage, where the fonts' contours are counted
 * (`fontOutlinesVersion`).
 */
import { usesBold } from '../../../document/boldWeight';
import type { TextCanvasItem } from '../../../document/documentTypes';
import { getTextFontRegistrationCount } from '../../../fonts/emojiFallback';
import { getRenderBox } from '../../../geometry/renderBox';
import { fontOutlinesVersion } from '../../../text/fontOutlines';
import { wantsVectorOutline } from '../../../text/vectorTextOutline';

export function textRasterKey(item: TextCanvasItem): string {
  const box = getRenderBox(item);
  return JSON.stringify([
    // Layout and glyphs.
    item.text,
    item.fontFamily,
    item.fontSize,
    item.fontStyle,
    item.fontWeight,
    item.underline,
    item.strikethrough,
    item.align,
    item.verticalAlign,
    item.lineHeight,
    item.letterSpacing,
    item.padding.top,
    item.padding.right,
    item.padding.bottom,
    item.padding.left,
    // The box wraps, aligns and spans the gradients; scaleX and scaleY count through it.
    box.width,
    box.height,
    // Paints.
    item.fill,
    item.secondaryFill,
    item.gradientEnabled,
    item.gradientAngle,
    item.stroke,
    item.strokeWidth,
    // Drawn inside the canvas.
    item.shadow.color,
    item.shadow.opacity,
    item.shadow.blur,
    item.shadow.offsetX,
    item.shadow.offsetY,
    // A late font changes glyphs, metrics and faked bold: counted per typeface.
    getTextFontRegistrationCount(item.fontFamily, usesBold(item)),
    // The contours arrive after the first raster; items that do not use them are not drawn again for them.
    wantsVectorOutline(item) ? fontOutlinesVersion() : 0,
  ]);
}
