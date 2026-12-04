/**
 * The characters the canvas draws as U+0020: the ASCII whitespace that
 * `fillText` replaces with spaces before it shapes (tab, line feed, form
 * feed, carriage return), and the line tabulation U+000B, which that rule
 * does not name but Chromium, Firefox and WebKit all draw as the space too.
 * Measured in Libre Barcode 128 Text, whose space draws a bar
 * (e2e/shaper/probes.shaper.ts).
 */
const DRAWN_AS_SPACE = /[\t\n\v\f\r]/g;

/** `text` as the canvas shapes it: every character it draws as a space replaced by U+0020. */
export function asCanvasShapes(text: string): string {
  return text.replace(DRAWN_AS_SPACE, ' ');
}
