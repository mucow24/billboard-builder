import { fontFamilyGroupKey, usesBold } from '../document/boldWeight';
import type { ProjectDocument } from '../document/documentTypes';
import { EMOJI_FALLBACK_FAMILY } from '../document/emojiFallbackFamily';
import { isCanvasItemNode, visitNodes } from '../document/sceneGraph';
import { mayUseEmojiFallback } from '../fonts/emojiFallback';
import { loadingBundledFamilies, whenBundledFamiliesSettled } from '../fonts/fontRegistry';
import { textItemsOf } from '../text/textMeasurement';
import { useAppStatus } from './appStatus';

/**
 * How long an export waits for the bundled fonts of the document that are
 * still loading (B43), as long as the canvas waits for an image to load.
 */
export const EXPORT_FONT_WAIT_MS = 10_000;

/**
 * The bundled families still loading that the text of `document` may be drawn
 * with: the ones it is set in, every weight of a bold text's typeface (its bold
 * is drawn in one of them), and the emoji fallback for text that may use it.
 */
export function documentFontsLoading(document: ProjectDocument): string[] {
  const loading = loadingBundledFamilies();
  if (loading.length === 0) return [];
  const needed = new Set<string>();
  visitNodes(document.nodes, (node) => {
    if (!isCanvasItemNode(node) || node.kind !== 'text') return;
    for (const run of textItemsOf(node)) {
      const typeface = fontFamilyGroupKey(run.fontFamily);
      for (const family of loading) {
        const drawsRun =
          family === run.fontFamily ||
          (usesBold(run) && fontFamilyGroupKey(family) === typeface) ||
          (family === EMOJI_FALLBACK_FAMILY && mayUseEmojiFallback(run.text));
        if (drawsRun) needed.add(family);
      }
    }
  });
  return [...needed];
}

/**
 * Waits, `EXPORT_FONT_WAIT_MS` at most, for the fonts of `documentFontsLoading`.
 * `waited`: there were some, so the canvas has to draw them before it is read;
 * `loading`: the ones still loading when the wait ended.
 */
export async function waitForDocumentFonts(
  document: ProjectDocument,
): Promise<{ waited: boolean; loading: string[] }> {
  const families = documentFontsLoading(document);
  if (families.length === 0) return { waited: false, loading: [] };
  let deadline: ReturnType<typeof setTimeout> | undefined;
  useAppStatus.setState({ exportWaitingForFonts: true });
  try {
    await Promise.race([
      whenBundledFamiliesSettled(families),
      new Promise((resolve) => {
        deadline = setTimeout(resolve, EXPORT_FONT_WAIT_MS);
      }),
    ]);
  } finally {
    clearTimeout(deadline);
    useAppStatus.setState({ exportWaitingForFonts: false });
  }
  return { waited: true, loading: documentFontsLoading(document) };
}

/** Why `what` (an export) did not happen: fonts of the document still loading. */
export function fontsStillLoadingMessage(what: string, families: readonly string[]): string {
  const fonts = families.length === 1 ? `the font ${families[0]} is` : `the fonts ${families.join(', ')} are`;
  return `Can't ${what} yet: ${fonts} still loading. Try again in a moment.`;
}
