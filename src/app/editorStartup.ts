import { collectLeafItems } from '../editor/document/sceneGraph';
import type {
  DocumentFontReference,
  ProjectDocument,
  UploadedFont,
} from '../editor/document/documentTypes';
import type { FontLoad, FontLoadOptions } from '../editor/fonts/browserFontLoader';
import { EMOJI_FALLBACK_FAMILY } from '../editor/document/emojiFallbackFamily';
import { hasEmojiCharacter } from '../editor/fonts/emojiFallback';

export interface EditorStartupDeps {
  /** Reads the autosaved canvas; null when there is none. */
  loadSavedCanvas: () => Promise<ProjectDocument | null>;
  loadBundledFonts: (options: FontLoadOptions) => FontLoad;
  /** Registers the stored uploaded fonts behind these references. */
  restoreUploadedFonts: (references: DocumentFontReference[]) => Promise<unknown>;
  /**
   * Reads the document library, and which of its documents the saved canvas is
   * a working copy of. `hasSavedCanvas` says whether there is a saved canvas.
   */
  loadLibrarySession: (hasSavedCanvas: boolean) => Promise<unknown>;
  registerAvailableFont: (font: UploadedFont) => void;
  loadDocument: (document: ProjectDocument) => void;
  /** The saved canvas, if any, is in the editor: it can be shown, edited and autosaved. */
  onCanvasReady: () => void;
  /** Every bundled font has been registered or has failed to load. */
  onFontsReady: () => void;
  /** True once this run has been abandoned; it then leaves the editor alone. */
  isCancelled: () => boolean;
}

/**
 * The font families the text of a document is drawn with: the ones it is set
 * in, the others it references, and the emoji fallback when any of it has emoji.
 */
function collectTextFontFamilies(document: ProjectDocument): string[] {
  const textItems = document.nodes
    .flatMap(collectLeafItems)
    .flatMap((item) => (item.kind === 'text' ? [item] : []));
  const families = new Set(textItems.map((item) => item.fontFamily));
  // Bold text is drawn in a heavier weight of its typeface, which the document
  // references like the families its text is set in (see `boldWeight`). Its
  // uploaded fonts are restored by their references as it is.
  for (const font of document.fonts) {
    if (font.kind === 'bundled') {
      families.add(font.family);
    }
  }
  if (textItems.some((item) => hasEmojiCharacter(item.text))) {
    families.add(EMOJI_FALLBACK_FAMILY);
  }
  return [...families];
}

/**
 * Brings the editor up, in an order that never puts the user's work at risk.
 *
 * 1. Read the saved canvas.
 * 2. At the same time:
 *    - Register the fonts it is drawn with: the bundled files of its text's
 *      families (the emoji fallback's too, where the text has emoji), loaded
 *      before any other bundled font, and its uploaded fonts
 *      from storage. Text drawn before its font is registered keeps its fallback
 *      look, so the canvas waits for these fonts, and only for these.
 *    - Read the document library and which of its documents the saved canvas
 *      is a working copy of. The editor needs this from its first render: it
 *      decides what Save and Revert do, and which stored fonts are still in use.
 * 3. Put the saved canvas in the editor and report `onCanvasReady`. The editor
 *    must not be usable before this: the saved canvas would replace whatever had
 *    been done, and autosaving any earlier would overwrite the saved canvas.
 * 4. Load the remaining bundled fonts in the background, each family becoming
 *    available as its files arrive, and report `onFontsReady`. Only then is it
 *    known which fonts are missing.
 *
 * A step that fails is logged and skipped: the editor still starts, without
 * whatever could not be read.
 */
export async function runEditorStartup(deps: EditorStartupDeps): Promise<void> {
  let savedCanvas: ProjectDocument | null = null;
  try {
    savedCanvas = await deps.loadSavedCanvas();
  } catch (error) {
    console.warn('Starting without the saved canvas, which could not be read.', error);
  }
  if (deps.isCancelled()) {
    return;
  }

  const bundledFonts = deps.loadBundledFonts({
    first: savedCanvas ? collectTextFontFamilies(savedCanvas) : [],
    onFamilyLoaded: (fonts) => {
      if (deps.isCancelled()) {
        return;
      }
      for (const font of fonts) {
        deps.registerAvailableFont(font);
      }
    },
  });

  const uploadedFonts = savedCanvas
    ? deps.restoreUploadedFonts(savedCanvas.fonts).catch((error: unknown) => {
        console.warn('Uploaded fonts of the saved canvas could not be restored.', error);
      })
    : undefined;
  const librarySession = deps.loadLibrarySession(savedCanvas !== null).catch((error: unknown) => {
    console.warn('Starting without the document library, which could not be read.', error);
  });
  await Promise.all([bundledFonts.first, uploadedFonts, librarySession]);
  if (deps.isCancelled()) {
    return;
  }

  if (savedCanvas) {
    deps.loadDocument(savedCanvas);
  }
  deps.onCanvasReady();

  await bundledFonts.all;
  if (deps.isCancelled()) {
    return;
  }
  deps.onFontsReady();
}
