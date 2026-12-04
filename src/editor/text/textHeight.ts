/**
 * The measured height of a text item's text: the smallest height its box may
 * have. The lines are
 * `layoutText`'s, so they are the lines the SVG export and the outline of
 * faked bold lay out.
 */
import type { TextCanvasItem } from '../document/documentTypes';
import { canvasTextMeasure } from './canvasTextMeasurer';
import { layoutText } from './layoutText';
import type { TextMeasure } from './types';

/**
 * Height of the lines of `item`'s text laid out `width` wide, measured with
 * `measure`, plus the padding, rounded up to whole px. Lines stack by the line
 * height, so this is 0 or less for a line height of 0 or below, where a box
 * must not be sized by it. Vertical alignment goes by the exact height,
 * `lines * fontSize * lineHeight`, where `layoutText` puts the first line.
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
