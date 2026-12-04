import { drawnFontOf } from '../document/boldWeight';
import type { TextCanvasItem, UploadedFont } from '../document/documentTypes';
import { EMOJI_FALLBACK_FAMILY } from '../document/emojiFallbackFamily';
import { findFontForVariant } from '../fonts/fontRegistry';
import { getRenderableCombinedFontStyle } from '../fonts/fontStyles';
import type { SyntheticFontStyle } from './types';

/** A registered font file a text is drawn with, and what the browser fakes when it draws the text with it. */
export interface DrawnFontFile {
  file: UploadedFont;
  synthetic?: SyntheticFontStyle;
}

/**
 * The file of `fonts` (in registration order, as `registeredFonts` has them)
 * the canvas draws `run` with: from its own family (`'own'`), or from the
 * emoji fallback for the characters its own font lacks (`'fallback'`). Null
 * where the family has no registered file: the browser then draws from a font
 * of the system's.
 *
 * Bold text is drawn in a heavier weight of its typeface where one is
 * registered (`drawnFontOf`), and that weight's file is the one. Otherwise the
 * file is the one matching the run's weight and style, or the nearest the
 * family has (`findFontForVariant`), as the browser's font matching chooses.
 * The fallback is asked for in the weight the run is drawn in: regular where a
 * heavier weight draws its bold.
 */
export function drawnFontFile(
  run: TextCanvasItem,
  which: 'own' | 'fallback',
  fonts: readonly UploadedFont[],
): DrawnFontFile | null {
  const drawn = drawnFontOf(run, fonts);
  const file = findFontForVariant(
    fonts,
    which === 'own' ? drawn.fontFamily : EMOJI_FALLBACK_FAMILY,
    drawn.fontWeight === 'bold' ? '700' : '400',
    drawn.fontStyle,
  );
  if (!file) return null;
  const synthetic = syntheticStyle(drawn, file);
  return synthetic ? { file, synthetic } : { file };
}

/**
 * What the browser fakes when it draws `item` with `font`, the file resolved for
 * it: whatever the canvas asks the browser for that the file is not registered
 * as. For bold that is what the browser may fake, told without reading the file
 * or drawing anything: Chromium leaves the bold of a file that is itself heavy
 * unfaked, and `syntheticBoldFor` settles that when the text is laid out.
 */
function syntheticStyle(item: TextCanvasItem, font: UploadedFont): SyntheticFontStyle | undefined {
  const drawn = getRenderableCombinedFontStyle(item);
  const bold = drawn.includes('bold') && font.weight !== '700';
  const italic = drawn.includes('italic') && font.style !== 'italic';
  return bold || italic ? { bold, italic } : undefined;
}
