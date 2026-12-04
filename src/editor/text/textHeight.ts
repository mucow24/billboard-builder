/**
 * The measured height of a text item's text: what vertical alignment places
 * the lines by, and the smallest height its box may have. The lines are
 * `layoutText`'s, so they are the lines the SVG export and the outline of
 * faked bold lay out.
 */
import type { TextCanvasItem } from '../document/documentTypes';
import { canvasTextMeasure } from './canvasTextMeasurer';
import { layoutText } from './layoutText';
import type { TextMeasure } from './types';

/**
 * Height of the lines of `item`'s text laid out `width` wide, measured with
 * `measure`, plus the padding, in whole px. Lines stack by the line height, so
 * this is 0 or less for a line height of 0 or below: the figure the text is
 * vertically aligned by, where a box must not be sized by it.
 */
export function measureTextBlockHeight(item: TextCanvasItem, width: number, measure: TextMeasure): number {
  const verticalPadding = item.padding.top + item.padding.bottom;
  const lineCount = layoutText(item, { width, height: item.height }, measure).lines.length;
  return Math.ceil(verticalPadding + lineCount * item.fontSize * item.lineHeight);
}

/** `measureTextBlockHeight` as the canvas measures (`canvasTextMeasure`). */
export function measureWordWrappedTextBlockHeight(item: TextCanvasItem, width: number): number {
  return measureTextBlockHeight(item, width, canvasTextMeasure());
}

/** Height of a box that holds the wrapped text and its padding: at least 1 px. */
export function measureWordWrappedTextHeight(item: TextCanvasItem, width: number): number {
  return Math.max(1, measureWordWrappedTextBlockHeight(item, width));
}
