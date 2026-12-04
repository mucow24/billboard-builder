/**
 * Split a text the way the canvas does before it draws character by character:
 * into what a reader sees as one character, where the browser can tell, into
 * code points otherwise.
 *
 * Letter spacing is added once per grapheme, both when a text is measured and
 * when it is drawn, so anything that reproduces the layout counts graphemes with this, not UTF-16 units or code points. An emoji
 * with a skin tone, or a family of joined emoji, is one grapheme.
 */
export function graphemes(text: string): string[] {
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    return [...new Intl.Segmenter().segment(text)].map((part) => part.segment);
  }
  return [...text];
}

/**
 * For each code point of `text`, the index of the grapheme it belongs to (see
 * `graphemes`): how many letter spacings come before it on the canvas.
 */
export function graphemeIndexOfCodePoints(text: string): number[] {
  return graphemes(text).flatMap((piece, index) => [...piece].map(() => index));
}

/** One `fillText` or `strokeText` of a letter-spaced line: a grapheme, and how far the pen moves after it. */
export interface GraphemePen {
  text: string;
  /** In px: the width the rest of the line loses without it, plus the letter spacing. */
  advance: number;
}

/**
 * The graphemes of `text` as the canvas draws a letter-spaced line, one at a
 * time (`CanvasTextGenerator._drawLetterSpacing`): each one moves the pen by
 * how much narrower the rest of the line measures once it is taken off, which
 * keeps the kerning, plus the spacing. `widthOf` measures a text in the line's
 * font, letter spacing left out (`TextMeasure.measureWidth`).
 *
 * The drawing adds the advances to the pen one by one, in this order, so that
 * every grapheme lands on the same fraction of a texel as it always has. The SVG export places glyphs per code point
 * instead (`outlineText`); at the start of every grapheme the two agree.
 */
export function graphemePenOffsets(
  text: string,
  letterSpacing: number,
  widthOf: (text: string) => number,
): GraphemePen[] {
  const parts = graphemes(text);
  const pens: GraphemePen[] = [];
  let previousWidth = widthOf(text);
  for (let index = 0; index < parts.length; index += 1) {
    const currentWidth = widthOf(parts.slice(index + 1).join(''));
    pens.push({ text: parts[index], advance: previousWidth - currentWidth + letterSpacing });
    previousWidth = currentWidth;
  }
  return pens;
}
