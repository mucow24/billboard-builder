import { drawnText } from '../fonts/emojiFallback';
import { graphemes } from './graphemes';
import type { TextCanvasItem } from '../document/documentTypes';
import { parseRichText } from '../document/richText';
import type { RichTextRun } from '../document/richText';
import {
  breakLinesLikePixi,
  pixiTokenKind,
  pixiTokenWidth,
  tokenizeLikePixi,
  withBlankLastParagraph,
} from './textLineBreaking';
import type { PixiWrap, TextWidths } from './textLineBreaking';

/**
 * Width of the ink of a measured text, the way Pixi's
 * `CanvasTextMetrics._measureText` works it out: how far the ink reaches left of
 * the pen (`actualBoundingBoxLeft`, negative when the ink starts right of the
 * pen) plus how far it reaches right of it. A bound the browser does not report
 * counts as 0. Pure so it can be unit-tested without a canvas.
 */
export function inkWidthOf(
  metrics: Pick<TextMetrics, 'actualBoundingBoxLeft' | 'actualBoundingBoxRight'>,
): number {
  const left = inkLeftOf(metrics);
  const right = Number.isFinite(metrics.actualBoundingBoxRight) ? metrics.actualBoundingBoxRight : 0;
  return left + right;
}

/**
 * How far the ink of a measured text reaches left of the pen
 * (`actualBoundingBoxLeft`), negative when it starts right of it; 0 where the
 * browser does not report it, as in `inkWidthOf`.
 */
export function inkLeftOf(metrics: Pick<TextMetrics, 'actualBoundingBoxLeft'>): number {
  return Number.isFinite(metrics.actualBoundingBoxLeft) ? metrics.actualBoundingBoxLeft : 0;
}

/**
 * Break `item.text`, as it is drawn (`drawnText`), into the lines the canvas
 * draws, each a list of tokens: Pixi's tokens (`tokenizeLikePixi`) broken into
 * lines by the port of its `wordWrap` (`breakLinesLikePixi`). The app lays text
 * out with `layoutWrappedText`, which builds on this.
 *
 * `measure` gives the advance and the ink width of a token, letter spacing left
 * out; `pixiTokenWidth` turns them into the room the token takes up.
 */
export function wrapLikePixi(
  item: TextCanvasItem,
  contentWidth: number,
  measure: (text: string) => TextWidths,
): PixiWrap {
  const { letterSpacing } = item;
  // Pixi measures each distinct token once (`CanvasTextMetrics.getFromCache`).
  const tokenWidths = new Map<string, number>();
  const widthOf = (token: string): number => {
    let width = tokenWidths.get(token);
    if (width === undefined) {
      width = pixiTokenWidth(measure(token), graphemes(token).length, letterSpacing);
      tokenWidths.set(token, width);
    }
    return width;
  };
  return breakLinesLikePixi(
    tokenizeLikePixi(drawnText(item.text)),
    contentWidth,
    letterSpacing,
    pixiTokenKind,
    widthOf,
  );
}

/**
 * Break `item.text` into the lines the app lays it out in, each a list of
 * tokens: the lines the canvas draws (`wrapLikePixi`, which see for `measure`),
 * and a blank line after a line break that ends the text
 * (`withBlankLastParagraph`). The canvas (through the height) and SVG export
 * (through these lines) place the text by the same count.
 *
 * Everything that is not Pixi itself, the measured height and SVG export,
 * breaks text without tags into lines through this function; text with tags
 * goes through `layoutRichText`, which breaks lines by the same rule.
 */
export function layoutWrappedText(
  item: TextCanvasItem,
  contentWidth: number,
  measure: (text: string) => TextWidths,
): string[][] {
  return withBlankLastParagraph(wrapLikePixi(item, contentWidth, measure));
}

/** `item` in the style of one of its rich text runs: bold and italic where a tag asks for them. */
export function richTextRunItem(item: TextCanvasItem, run: RichTextRun): TextCanvasItem {
  if (!run.bold && !run.italic) return item;
  return {
    ...item,
    fontWeight: run.bold ? 'bold' : item.fontWeight,
    fontStyle: run.italic ? 'italic' : item.fontStyle,
  };
}

/**
 * A text item as its fonts are resolved for: itself, or for one with tags (see
 * `document/richText`) the item in the style of each of its runs, with that
 * run's text. A bold run needs the family's bold file, and the emoji fallback
 * where its own text calls for it.
 */
export function textItemsOf(item: TextCanvasItem): TextCanvasItem[] {
  const rich = parseRichText(item.text);
  if (!rich.hasMarkup) return [item];
  return rich.runs.map((run) => ({ ...richTextRunItem(item, run), text: run.text }));
}

/**
 * Rich text runs with their text as the canvas is given it (`drawnText`), as
 * plain text is: everything that lays out, measures or draws the runs takes
 * them from here. A run left with no text is dropped.
 */
export function drawnRichTextRuns(runs: RichTextRun[]): RichTextRun[] {
  return runs
    .map((run) => {
      const text = drawnText(run.text);
      return text === run.text ? run : { ...run, text };
    })
    .filter((run) => run.text.length > 0);
}

