import { fontFamilyGroupKey, usesBold } from '../document/boldWeight';
import type { CanvasNode, ProjectDocument, TextCanvasItem } from '../document/documentTypes';
import { isEmojiFallbackFamily } from '../document/emojiFallbackFamily';
import { isGroupNode } from '../document/sceneGraph';
import { mayUseEmojiFallback } from '../fonts/emojiFallback';
import { isSameFontFamily, loadingBundledFamilies, whenBundledFamiliesSettled } from '../fonts/fontRegistry';
import { textItemsOf } from '../text/textMeasurement';
import { useAppStatus } from './appStatus';

/**
 * How long an export waits for the bundled fonts of the document that are
 * still loading (B43), as long as the canvas waits for an image to load.
 */
export const EXPORT_FONT_WAIT_MS = 10_000;

/**
 * The bundled families still loading that the text of `document` an export
 * draws may be drawn with: the ones it is set in, every weight of a bold
 * text's typeface (its bold is drawn in one of them), and the emoji fallback
 * for text that may use it. Hidden layers are left out: no export draws them.
 *
 * This differs on purpose from start-up's rule (`collectTextFontFamilies` in
 * `editorStartup.ts`), which picks the families to load first: that one goes
 * by the document's references and by `hasEmojiCharacter`, before any font is
 * known; this one, by what the canvas may draw each run with.
 */
export function documentFontsLoading(document: ProjectDocument): string[] {
  const loading = loadingBundledFamilies();
  if (loading.length === 0) return [];
  const needed = new Set<string>();
  const visit = (nodes: readonly CanvasNode[]) => {
    for (const node of nodes) {
      if (node.hidden) continue;
      if (isGroupNode(node)) visit(node.children);
      else if (node.kind === 'text') for (const run of textItemsOf(node)) addFamiliesOf(run);
    }
  };
  const addFamiliesOf = (run: TextCanvasItem) => {
    const typeface = fontFamilyGroupKey(run.fontFamily);
    for (const family of loading) {
      const drawsRun =
        isSameFontFamily(family, run.fontFamily) ||
        (usesBold(run) && fontFamilyGroupKey(family) === typeface) ||
        (isEmojiFallbackFamily(family) && mayUseEmojiFallback(run.text));
      if (drawsRun) needed.add(family);
    }
  };
  visit(document.nodes);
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
  const count = (step: number) =>
    useAppStatus.setState((state) => ({ exportsWaitingForFonts: state.exportsWaitingForFonts + step }));
  count(1);
  try {
    await Promise.race([
      whenBundledFamiliesSettled(families),
      new Promise((resolve) => {
        deadline = setTimeout(resolve, EXPORT_FONT_WAIT_MS);
      }),
    ]);
  } finally {
    clearTimeout(deadline);
    count(-1);
  }
  return { waited: true, loading: documentFontsLoading(document) };
}

/** Why `what` (an export) did not happen: fonts of the document still loading. */
export function fontsStillLoadingMessage(what: string, families: readonly string[]): string {
  const fonts = families.length === 1 ? `the font ${families[0]} is` : `the fonts ${families.join(', ')} are`;
  return `Can't ${what} yet: ${fonts} still loading. Try again in a moment.`;
}
