import type { TextCanvasItem } from '../../document/documentTypes';
import { getRenderBox } from '../../geometry/renderBox';
import { layoutText } from '../../text/layoutText';
import type { TextLayout } from '../../text/layoutText';
import type { TextMeasure } from '../../text/types';

/** A rectangle in the item's own box: x and y from its top left corner. */
export interface TextHitRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * The band of each line that draws something, in the item's own box: from the
 * line's left end across its width, a line's height or the font size tall,
 * whichever is more (glyphs stand about a font size tall however the lines
 * are spaced), centred on the middle of the line's box, where its glyphs are
 * centred (`capCentredBaseline`). A line height of 0 or below puts that middle
 * at or above the line's top: its box reaches up from there. Blank lines draw
 * nothing and give no band.
 */
export function textLineHitRects(
  layout: Pick<TextLayout, 'lines' | 'lineHeight'>,
  fontSize: number,
): TextHitRect[] {
  const height = Math.max(Math.abs(layout.lineHeight), fontSize);
  return layout.lines
    .filter((line) => line.fragments.length > 0 && line.width > 0)
    .map((line) => ({
      x: line.left,
      y: line.top + layout.lineHeight / 2 - height / 2,
      width: line.width,
      height,
    }));
}

function rectContains(rect: TextHitRect, x: number, y: number) {
  return x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height;
}

/**
 * Whether a point in a text's own box hits the text: anywhere in its box, as
 * before, or on a line drawn outside it (text that overflows its box). The
 * lines are asked for only when a point misses the box, and once.
 */
export function textHitTest(
  box: { width: number; height: number },
  lineRects: () => readonly TextHitRect[],
): (x: number, y: number) => boolean {
  let rects: readonly TextHitRect[] | null = null;
  return (x, y) => {
    if (rectContains({ x: 0, y: 0, width: box.width, height: box.height }, x, y)) return true;
    rects ??= lineRects();
    return rects.some((rect) => rectContains(rect, x, y));
  };
}

/** `textHitTest` for `item`, its lines laid out by `layoutText` with `measure`. */
export function textItemHitTest(item: TextCanvasItem, measure: TextMeasure): (x: number, y: number) => boolean {
  const box = getRenderBox(item);
  return textHitTest(box, () => textLineHitRects(layoutText(item, box, measure), item.fontSize));
}
