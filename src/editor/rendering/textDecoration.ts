/**
 * Underline and strikethrough: where their lines go.
 *
 * Neither the canvas (Pixi draws text through a 2D canvas, which has no text
 * decoration) nor the SVG export (glyph outlines) gets these lines from a font
 * or a browser. Both draw them as rectangles, and both take the rectangles
 * from here, so the two cannot drift apart.
 *
 * A text has a line where the whole item asks for one (`underline`,
 * `strikethrough`) or a tag does (`<u>`, `<s>`, see `document/richText`). Text
 * with a line is laid out fragment by fragment, as text with tags is (see
 * `richTextLayout`), whether or not it has tags: the fragments say where on
 * each line the rectangles start and end.
 *
 * The lines are placed and sized by the item's font size alone, not by the
 * font or by a run's weight, so a line runs straight through bold and regular
 * text alike.
 */
import type { TextCanvasItem } from '../document/documentTypes';
import { sameRichTextPaint } from '../document/richText';
import type { RichTextPaint } from '../document/richText';
import type { RichTextLine } from './richTextLayout';

export type TextDecorationKind = 'underline' | 'strikethrough';

const TEXT_DECORATION_KINDS: readonly TextDecorationKind[] = ['underline', 'strikethrough'];

type DecoratedItem = Pick<TextCanvasItem, TextDecorationKind>;

/** Whether all of `item`'s text has a line: such text is drawn in fragments even without tags. */
export function hasTextDecoration(item: DecoratedItem): boolean {
  return item.underline || item.strikethrough;
}

export interface TextDecorationLine {
  /** From the baseline down to the top of the line, in px. Negative is above the baseline. */
  offset: number;
  /** Height of the line, in px. */
  thickness: number;
}

// All as shares of the font size, about what browsers draw for a typical text face.
/** Thickness of either line. */
const DECORATION_THICKNESS_PER_FONT_SIZE = 0.06;
/** From the baseline down to the top of the underline: clear of the letters' feet, across their descenders. */
const UNDERLINE_GAP_PER_FONT_SIZE = 0.1;
/** From the baseline up to the middle of the strikethrough: about half the height of a lower-case letter. */
const STRIKETHROUGH_HEIGHT_PER_FONT_SIZE = 0.27;

/**
 * Where the line of `kind` sits against the baseline of text `fontSize` px
 * tall, and how thick it is.
 */
export function textDecorationLine(kind: TextDecorationKind, fontSize: number): TextDecorationLine {
  const thickness = fontSize * DECORATION_THICKNESS_PER_FONT_SIZE;
  return kind === 'underline'
    ? { offset: fontSize * UNDERLINE_GAP_PER_FONT_SIZE, thickness }
    : { offset: -(fontSize * STRIKETHROUGH_HEIGHT_PER_FONT_SIZE + thickness / 2), thickness };
}

/** A box in px of the item. */
export interface TextDecorationBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** One rectangle of an underline or a strikethrough, in px of the item. */
export interface TextDecorationRect extends TextDecorationBox {
  kind: TextDecorationKind;
  /** The paint of the text the line belongs to: a tag's, or null for the item's own. */
  paint: RichTextPaint | null;
  /**
   * The box a gradient `paint` runs across: the line box of the fragment the
   * rectangle starts in, as for that fragment's glyphs.
   */
  paintBox: TextDecorationBox;
}

/**
 * The rectangles that draw the underlines and strikethroughs of `item`, laid
 * out as `lines`. `origins` has the left end and the top of each line's box,
 * `firstBaseline` the distance from that top to the baseline, all in px of the
 * item.
 *
 * A rectangle runs from the start of its first fragment to the end of its
 * last. Neighbouring fragments with the same line share one rectangle where
 * they are painted alike, so that nothing shows where they meet; where they
 * are not, the first one's rectangle ends where the second one's starts, the
 * letter spacing between them included. A fragment painted with a gradient of
 * its own always has a rectangle of its own.
 */
export function textDecorationRects(
  item: DecoratedItem & Pick<TextCanvasItem, 'fontSize' | 'lineHeight'>,
  lines: readonly RichTextLine[],
  origins: readonly { left: number; top: number }[],
  firstBaseline: number,
): TextDecorationRect[] {
  const lineHeight = item.fontSize * item.lineHeight;
  const rects: TextDecorationRect[] = [];

  lines.forEach((line, lineIndex) => {
    const { left, top } = origins[lineIndex];
    for (const kind of TEXT_DECORATION_KINDS) {
      const { offset, thickness } = textDecorationLine(kind, item.fontSize);
      const has = (index: number) => {
        const fragment = line.fragments[index];
        return fragment !== undefined && (item[kind] || fragment.run[kind]);
      };
      // The rectangle that reaches the current fragment, if any.
      let reaching: TextDecorationRect | null = null;
      line.fragments.forEach((fragment, index) => {
        if (!has(index)) {
          reaching = null;
          return;
        }
        const start = left + fragment.x;
        const end = has(index + 1) ? left + line.fragments[index + 1].x : start + fragment.width;
        const paint = fragment.run.paint;
        if (reaching && paint?.kind !== 'gradient' && sameRichTextPaint(reaching.paint, paint)) {
          reaching.width = end - reaching.x;
          return;
        }
        reaching = {
          kind,
          x: start,
          y: top + firstBaseline + offset,
          width: end - start,
          height: thickness,
          paint,
          paintBox: { x: start, y: top, width: fragment.width, height: lineHeight },
        };
        rects.push(reaching);
      });
    }
  });

  return rects.filter((rect) => rect.width > 0 && rect.height > 0);
}
