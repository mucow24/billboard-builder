/**
 * Text layout as data: where every line and every fragment of a text item
 * goes, what paints it, its underlines and strikethroughs, and the box its ink
 * stays inside. The SVG export (`io/svg/svgText`), the outline of faked bold
 * (`rendering/stage/vectorTextOutline`) and the measured height of a text box
 * all take their layout from `layoutText`; the glyphs come from `outlineText`.
 *
 * The layout follows one of two rules, which break and align lines alike:
 *
 * - `plain`, for text without tags, underline or strikethrough: the lines
 *   Pixi draws (`layoutWrappedText`), each one fragment.
 * - `tagged`, for text with tags (see `document/richText`) or with an
 *   underline or a strikethrough: the fragments of `layoutRichText`.
 *
 * Under both, a line is aligned by the larger of its advance and its ink width,
 * plus the letter spacing between its graphemes, as Pixi aligns a line; the ink
 * of a tagged line runs from the leftmost ink of its fragments to the rightmost.
 *
 * Under both, the block of lines is aligned vertically by its exact height,
 * `lines * fontSize * lineHeight`, on the canvas as well (`measureTextTop`);
 * only the height of a text box is rounded up (`measureTextBlockHeight`).
 *
 * Everything here is plain data: numbers, strings and the runs of
 * `document/richText`.
 */
import type { TextCanvasItem } from '../document/documentTypes';
import { parseRichText } from '../document/richText';
import type { RichTextRun } from '../document/richText';
import { graphemes } from './graphemes';
import { layoutRichText } from './richTextLayout';
import type { RichTextLine } from './richTextLayout';
import { hasTextDecoration, textDecorationRects } from './textDecoration';
import type { TextDecorationBox, TextDecorationRect } from './textDecoration';
import { alignedLineLeft, textBlockTop, withoutTrailingSpaces } from './textLineBreaking';
import { drawnRichTextRuns, layoutWrappedText, richTextRunItem } from './textMeasurement';
import { textStrokeOf } from './textStroke';
import type { TextStrokePaint } from './textStroke';
import type { TextMeasure } from './types';

/** A piece of one run on one line, drawn as one text. */
export interface TextLayoutFragment {
  /** As the canvas is given it (`drawnText`), without the spaces it takes off the end of a line. */
  text: string;
  /** The run it is a piece of: its bold, italic, lines and paint (null for the item's own). */
  run: RichTextRun;
  /** Start of the fragment, from the left end of its line. */
  x: number;
  /** Advance width of the fragment, letter spacing between its graphemes included. */
  width: number;
  /** Measured advance width of `text`: kerning included, letter spacing left out. */
  advance: number;
}

export interface TextLayoutLine {
  /** Left end of the line, from the left of the item's box. */
  left: number;
  /** Top of the line's box, from the top of the item's box. */
  top: number;
  /** The baseline every fragment of the line stands on, from the top of the item's box. */
  baseline: number;
  /** The width the line is aligned by. */
  width: number;
  /** None on a blank line. */
  fragments: TextLayoutFragment[];
}

export interface TextLayout {
  /** Which of the two rules laid the text out (see the top of this file). */
  rule: 'plain' | 'tagged';
  /** The box the text is laid out in, in px of the item. */
  box: { width: number; height: number };
  /** `fontSize * lineHeight`: how far each line is below the one before. Negative lines stack upwards. */
  lineHeight: number;
  /**
   * The runs of the text as it is drawn (`drawnRichTextRuns`), in order: every
   * style the text is drawn in, a run that is on no line (spaces at the end of
   * a line) included. The fragments' runs are among them.
   */
  runs: RichTextRun[];
  lines: TextLayoutLine[];
  /** The underlines and strikethroughs, with their paints (see `textDecorationRects`). */
  decorations: TextDecorationRect[];
  /** The outline around the glyphs, or null for none (`textStrokeOf`). */
  stroke: TextStrokePaint | null;
  /**
   * How far ink can leave the box of its line: the glyphs by no more than the
   * font size, and the outline by half its width beyond them.
   */
  inkRoom: number;
  /**
   * A box that holds all of the text's ink, its outline included, in px of
   * the item; null for tagged text with nothing on its lines. For plain text it
   * is the lines' ends and the item's box, grown by `inkRoom`; for tagged text
   * the box of the `fragmentInkArea` of every fragment and the
   * `decorationInkArea` of every line under or through it.
   */
  inkBounds: TextDecorationBox | null;
}

/**
 * Lay out `item`'s text in `box`, the item's box (`getRenderBox`) or one it is
 * being sized to, measuring with `measure`.
 */
export function layoutText(
  item: TextCanvasItem,
  box: { width: number; height: number },
  measure: TextMeasure,
): TextLayout {
  const contentWidth = Math.max(1, box.width - item.padding.left - item.padding.right);
  const lineHeight = item.fontSize * item.lineHeight;
  const rich = parseRichText(item.text);
  const runs = drawnRichTextRuns(rich.runs);
  const rule = rich.hasMarkup || hasTextDecoration(item) ? 'tagged' : 'plain';

  const laidOut: RichTextLine[] =
    rule === 'plain' ? plainLines(item, runs[0], contentWidth, measure) : taggedLines(item, runs, contentWidth, measure);

  const textTop = textBlockTop(item, box.height, laidOut.length * lineHeight);
  // Lines align inside the box, or inside the widest line when that does not fit the box.
  const alignWidth = Math.max(contentWidth, ...laidOut.map((line) => line.width));
  // Every fragment stands on the baseline of the item's own font.
  const firstBaseline = measure.firstBaseline(item);

  const lines: TextLayoutLine[] = laidOut.map((line, lineIndex) => {
    const top = textTop + lineIndex * lineHeight;
    return {
      left: alignedLineLeft(item, alignWidth, line.width),
      top,
      baseline: top + firstBaseline,
      width: line.width,
      fragments: line.fragments,
    };
  });
  const decorations = rule === 'tagged' ? textDecorationRects(item, lines, lines, firstBaseline) : [];
  const stroke = textStrokeOf(item);
  const layout: TextLayout = {
    rule,
    box: { width: box.width, height: box.height },
    lineHeight,
    runs,
    lines,
    decorations,
    stroke,
    inkRoom: item.fontSize + (stroke ? stroke.width / 2 : 0),
    inkBounds: null,
  };
  layout.inkBounds = rule === 'plain' ? plainInkBounds(layout, textTop) : taggedInkBounds(layout);
  return layout;
}

/**
 * The lines of plain text: the lines `layoutWrappedText` breaks it into, each
 * as the canvas draws and aligns it.
 *
 * A line from `layoutWrappedText` can end in spaces: the one it wraps at, and
 * any the text has before a line break or at its end. Pixi (`wordWrap` in
 * pixi.js `scene/text/canvas/utils`) takes the spaces off the end of every line
 * before it measures and draws it. Spaces at the start of a paragraph stay: the
 * canvas text style sets `whiteSpace: 'pre'`, under which Pixi keeps them.
 *
 * Pixi then aligns the line by the larger of its advance width and its ink
 * width, plus the letter spacing between its characters
 * (`CanvasTextMetrics._measureText`). The ink is the wider one when a glyph at
 * either end reaches past its advance, as slanted and swashed glyphs do.
 */
function plainLines(
  item: TextCanvasItem,
  run: RichTextRun | undefined,
  contentWidth: number,
  measure: TextMeasure,
): RichTextLine[] {
  const widths = (text: string) => ({ advance: measure.measureWidth(item, text), ink: measure.measureInkWidth(item, text) });
  return layoutWrappedText(item, contentWidth, widths).map((tokens) => {
    const text = withoutTrailingSpaces(tokens.join(''));
    const advance = measure.measureWidth(item, text);
    const ink = measure.measureInkWidth(item, text);
    const spacing = Math.max(graphemes(text).length - 1, 0) * item.letterSpacing;
    // A line with text has a run: the text's one run.
    const fragments = text.length > 0 && run ? [{ text, run, x: 0, width: advance + spacing, advance }] : [];
    return { fragments, width: Math.max(advance, ink) + spacing };
  });
}

/** The lines of tagged text: `layoutRichText`'s, each run measured in its own style. */
function taggedLines(
  item: TextCanvasItem,
  runs: RichTextRun[],
  contentWidth: number,
  measure: TextMeasure,
): RichTextLine[] {
  const runItems = new Map(runs.map((run) => [run, richTextRunItem(item, run)]));
  return layoutRichText(runs, contentWidth, item.letterSpacing, (text, run) => {
    const runItem = runItems.get(run) ?? item;
    return {
      advance: measure.measureWidth(runItem, text),
      ink: measure.measureInkWidth(runItem, text),
      inkLeft: measure.measureInkLeft(runItem, text),
    };
  });
}

/** The ink bounds of plain text: the item's box and its lines' ends, the block's top and bottom, grown by `inkRoom`. */
function plainInkBounds(layout: TextLayout, textTop: number): TextDecorationBox {
  const { box, inkRoom: room, lines } = layout;
  const measuredHeight = lines.length * layout.lineHeight;
  let inkLeft = 0;
  let inkRight = box.width;
  for (const line of lines) {
    if (line.fragments.length === 0) continue;
    inkLeft = Math.min(inkLeft, line.left);
    inkRight = Math.max(inkRight, line.left + line.width);
  }
  // The lines end above where they start when the line height is negative.
  const top = Math.min(0, textTop, textTop + measuredHeight) - room;
  const bottom = Math.max(box.height, textTop, textTop + measuredHeight) + room;
  return { x: inkLeft - room, y: top, width: inkRight - inkLeft + 2 * room, height: bottom - top };
}

/** The ink bounds of tagged text: the box of its fragments' and lines' ink areas. */
function taggedInkBounds(layout: TextLayout): TextDecorationBox | null {
  const areas = [
    ...layout.lines.flatMap((line) => line.fragments.map((fragment) => fragmentInkArea(layout, line, fragment))),
    ...layout.decorations.map((rect) => decorationInkArea(layout, rect)),
  ];
  return areas.length > 0 ? boxAround(areas) : null;
}

/**
 * A box that holds all of the ink of `fragment` of tagged text, on `line`:
 * the fragment's width and its line box, grown by `inkRoom`.
 */
export function fragmentInkArea(
  layout: TextLayout,
  line: TextLayoutLine,
  fragment: TextLayoutFragment,
): TextDecorationBox {
  const { inkRoom: room, lineHeight } = layout;
  return {
    x: line.left + fragment.x - room,
    // A line box of negative height reaches up from its top.
    y: line.top + Math.min(0, lineHeight) - room,
    width: fragment.width + 2 * room,
    height: Math.abs(lineHeight) + 2 * room,
  };
}

/** A box that holds all of the ink of an underline or a strikethrough, its outline included. */
export function decorationInkArea(layout: TextLayout, rect: TextDecorationRect): TextDecorationBox {
  const room = layout.inkRoom;
  return { x: rect.x - room, y: rect.y - room, width: rect.width + 2 * room, height: rect.height + 2 * room };
}

/** The smallest box around all of `areas` (at least one). */
export function boxAround(areas: readonly TextDecorationBox[]): TextDecorationBox {
  const left = Math.min(...areas.map((area) => area.x));
  const top = Math.min(...areas.map((area) => area.y));
  return {
    x: left,
    y: top,
    width: Math.max(...areas.map((area) => area.x + area.width)) - left,
    height: Math.max(...areas.map((area) => area.y + area.height)) - top,
  };
}
