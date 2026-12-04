import type { CanvasShadow } from '../../../document/documentTypes';

/**
 * The shadow's offset on screen, in px: its offset in the item's own axes,
 * turned with the item by `rotation` degrees and scaled by `zoom`.
 *
 * A filter's offset is in the axes of the surface it draws to, which the
 * stage never turns; the item's shadow belongs in the item's own axes, where
 * a text's shadow is drawn and where the SVG export puts it. Items are kept
 * in canvas coordinates, with any turn of the groups they are in already in
 * their own rotation.
 */
export function shadowScreenOffset(
  shadow: Pick<CanvasShadow, 'offsetX' | 'offsetY'>,
  rotation: number,
  zoom: number,
): { x: number; y: number } {
  const angle = (rotation * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return {
    x: (shadow.offsetX * cos - shadow.offsetY * sin) * zoom,
    y: (shadow.offsetX * sin + shadow.offsetY * cos) * zoom,
  };
}
