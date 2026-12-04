/**
 * Layout of rich text (see `document/richText`): which pieces of which runs go
 * on which line, and where along the line each piece starts.
 *
 * A piece of one run on one line is a fragment. The canvas, auto-height and the
 * SVG export all place fragments by the numbers worked out here. Text without
 * tags is not laid out here: Pixi wraps it.
 *
 * Lines break where they would if the text had no tags, so that tagging a text
 * does not re-wrap it: the text of all the runs together is cut into Pixi's
 * tokens (`tokenizeLikePixi`) and broken into lines by the same port of Pixi's
 * `wordWrap` that breaks plain text (`breakLinesLikePixi`), with the same blank
 * line after a line break that ends the text (`withBlankLastParagraph`). A token
 * that spans runs, such as a word that changes style part-way
 * ("un<b>believable</b>"), stays in one piece, as the word would.
 */
import type { RichTextRun } from '../document/richText';
import { graphemes } from './graphemes';
import {
  breakLinesLikePixi,
  pixiTokenKind,
  pixiTokenWidth,
  tokenizeLikePixi,
  withBlankLastParagraph,
  withoutTrailingSpaces,
} from './textLineBreaking';
import type { TextWidths } from './textLineBreaking';

export interface RichTextFragment {
  text: string;
  /** The run the fragment is a piece of; its style is the run's. */
  run: RichTextRun;
  /** Start of the fragment, from the start of its line. */
  x: number;
  /** Advance width of the fragment, letter spacing between its characters included. */
  width: number;
  /** Measured advance width of `text`: kerning included, letter spacing left out. */
  advance: number;
}

export interface RichTextLine {
  fragments: RichTextFragment[];
  /**
   * The width the line is aligned by, worked out as Pixi works out the width of
   * a line without tags (`CanvasTextMetrics._measureText`): the larger of its
   * advance, from the start of the first fragment to the end of the last, and
   * its ink, from the leftmost ink of any fragment to the rightmost, both
   * without letter spacing; plus the letter spacing between its graphemes.
   */
  width: number;
}

/** The widths of a text that lines are broken and aligned by, letter spacing left out. */
export interface RichTextWidths extends TextWidths {
  /**
   * How far the ink reaches left of the pen (canvas `actualBoundingBoxLeft`),
   * negative where it starts right of it. The ink ends `ink - inkLeft` right of the pen.
   */
  inkLeft: number;
}

/** The widths of `text` set in the style of `run`, letter spacing left out. */
export type RichTextMeasure = (text: string, run: RichTextRun) => RichTextWidths;

/** What a tagged line is aligned by: see `TAGGED_LINE_ALIGNMENT`. */
export type TaggedLineAlignment = 'ink' | 'advance';

/**
 * What a tagged line is aligned by, the one switch for it (step A5).
 *
 * `'ink'`: as Pixi aligns a line without tags, by the larger of its advance and
 * its ink, so a tagged line sits where the same text without tags does.
 * `'advance'`: by its advances alone, the rule before A5, under which centred
 * and right-aligned italic and script text sat up to 37.5 px (Arizonia at 48 px)
 * from its untagged place. The canvas and the SVG export both take line widths
 * from here, and the text rasteriser draws what the layout gives it, so changing
 * this one value changes the placement everywhere.
 */
const TAGGED_LINE_ALIGNMENT: TaggedLineAlignment = 'ink';

/** The width a tagged line is aligned by under `basis`, letter spacing left out. */
export function alignmentWidth(basis: TaggedLineAlignment, advance: number, ink: number): number {
  return basis === 'ink' ? Math.max(advance, ink) : advance;
}

/** Some of the text of one run. */
interface Piece {
  text: string;
  run: RichTextRun;
}

/** One of Pixi's tokens, cut where the runs it spans meet. */
interface Token {
  text: string;
  pieces: Piece[];
}

/**
 * The text of `runs`, cut into the tokens Pixi would cut it into if it had no
 * tags: the tokens of the whole text, each split into the pieces of the runs it
 * spans.
 */
function tokenizeRuns(runs: RichTextRun[]): Token[] {
  const tokens: Token[] = [];
  let runIndex = 0;
  let offsetInRun = 0;
  for (const text of tokenizeLikePixi(runs.map((run) => run.text).join(''))) {
    const pieces: Piece[] = [];
    let rest = text.length;
    while (rest > 0) {
      const run = runs[runIndex];
      const take = Math.min(rest, run.text.length - offsetInRun);
      if (take > 0) pieces.push({ text: run.text.slice(offsetInRun, offsetInRun + take), run });
      rest -= take;
      offsetInRun += take;
      if (offsetInRun === run.text.length) {
        runIndex += 1;
        offsetInRun = 0;
      }
    }
    tokens.push({ text, pieces });
  }
  return tokens;
}

/**
 * Whether two runs are set in the same font. Only bold and italic pick a run's
 * font (`richTextRunItem` in `textMeasurement`); colours and gradients do not.
 */
function sameFont(a: RichTextRun, b: RichTextRun): boolean {
  return a.bold === b.bold && a.italic === b.italic;
}

/** Neighbouring pieces of one run, or of runs in one font, joined. */
function joinPieces(pieces: Piece[], belongTogether: (a: RichTextRun, b: RichTextRun) => boolean): Piece[] {
  const joined: Piece[] = [];
  for (const piece of pieces) {
    const last = joined[joined.length - 1];
    if (last && belongTogether(last.run, piece.run)) last.text += piece.text;
    else joined.push({ ...piece });
  }
  return joined;
}

export function layoutRichText(
  runs: RichTextRun[],
  contentWidth: number,
  letterSpacing: number,
  measure: RichTextMeasure,
): RichTextLine[] {
  // How much of a line a token takes up. A token in one font is measured as a
  // whole, exactly as Pixi measures it in text without tags, so tags that change
  // only the colour move no line break. One that changes font part-way is drawn
  // as several texts: each but the last takes up its advance, letter spacing
  // after each grapheme included, and the last what Pixi gives a token.
  const widthOf = (token: Token): number => {
    const parts = joinPieces(token.pieces, sameFont);
    return parts.reduce((total, { text, run }, index) => {
      const widths = measure(text, run);
      const count = graphemes(text).length;
      return (
        total +
        (index === parts.length - 1
          ? pixiTokenWidth(widths, count, letterSpacing)
          : widths.advance + count * letterSpacing)
      );
    }, 0);
  };

  const toLine = (tokens: Token[]): RichTextLine => {
    // Neighbouring pieces of one run become one fragment, measured as a whole,
    // so letters kern inside it as they do when it is drawn.
    const merged = joinPieces(
      tokens.flatMap((token) => token.pieces),
      (a, b) => a === b,
    );
    // The spaces a line ends in are not part of it.
    while (merged.length > 0) {
      const last = merged[merged.length - 1];
      last.text = withoutTrailingSpaces(last.text);
      if (last.text.length > 0) break;
      merged.pop();
    }

    const fragments: RichTextFragment[] = [];
    let x = 0;
    // Along the line without letter spacing: the pen, and the ends of the ink.
    let pen = 0;
    let inkStart = Infinity;
    let inkEnd = -Infinity;
    let graphemeCount = 0;
    for (const { text, run } of merged) {
      const widths = measure(text, run);
      const count = graphemes(text).length;
      const width = widths.advance + Math.max(count - 1, 0) * letterSpacing;
      fragments.push({ text, run, x, width, advance: widths.advance });
      // A fragment without ink, such as spaces, has no ends to give.
      if (widths.ink > 0) {
        inkStart = Math.min(inkStart, pen - widths.inkLeft);
        inkEnd = Math.max(inkEnd, pen + widths.ink - widths.inkLeft);
      }
      x += width + letterSpacing;
      pen += widths.advance;
      graphemeCount += count;
    }
    if (fragments.length === 0) return { fragments, width: 0 };
    const ink = inkEnd > inkStart ? inkEnd - inkStart : 0;
    return {
      fragments,
      width: alignmentWidth(TAGGED_LINE_ALIGNMENT, pen, ink) + (graphemeCount - 1) * letterSpacing,
    };
  };

  const wrap = breakLinesLikePixi(
    tokenizeRuns(runs),
    contentWidth,
    letterSpacing,
    (token) => pixiTokenKind(token.text),
    widthOf,
  );
  return withBlankLastParagraph(wrap).map(toLine);
}
