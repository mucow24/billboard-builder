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
