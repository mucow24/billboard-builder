import { parseOutlineFont } from '../editor/text/glyphOutline';
import { loadShaper } from '../editor/text/shaper';
import type { OutlineFont } from '../editor/text/types';
import { loadBundledFontBytes } from './bundledFonts';

/**
 * The bundled font `file` as SVG export reads it: contours and
 * the glyphs drawn in place of the characters' own from HarfBuzz.
 */
export async function shapedBundledFont(file: string): Promise<OutlineFont> {
  const hb = await loadShaper();
  const bytes = loadBundledFontBytes(file);
  const font = parseOutlineFont(hb, bytes);
  if (!font) throw new Error(`could not parse ${file}`);
  return font;
}
