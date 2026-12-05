import type { UploadedFont } from '../document/documentTypes';
import { isEmojiFallbackFamily } from '../document/emojiFallbackFamily';
import { fontEntriesForFile, type ParsedFontMetadata } from '../document/fontEntries';
import { EMOJI_FALLBACK_UNICODE_RANGE } from './emojiFallback';
import {
  addFailedFont,
  addRegisteredFont,
  findRegisteredFile,
  noteBundledFontLoad,
  type FontSource,
} from './fontRegistry';
import { parseFontSourceName, type PersistedUploadedFont } from './fontModel';

const bundledFontUrls = import.meta.glob('../../assets/fonts/*.{ttf,otf,woff,woff2}', {
  query: '?url',
  import: 'default',
  eager: true,
}) as Record<string, string>;

/**
 * Serialize a font URL as a quoted CSS `url("…")` for use as a `FontFace` source.
 *
 * The unquoted `url(…)` form cannot contain parentheses, quotes or whitespace: a file
 * such as `Elite Hacker (Corroded).ttf` would make the whole source unparseable, and
 * the font would be skipped. Inside the quotes only `"`, `\` and line breaks need
 * escaping.
 */
function toCssUrl(url: string): string {
  const escaped = url
    .replace(/["\\]/g, '\\$&')
    .replace(/[\n\r\f]/g, (lineBreak) => `\\${lineBreak.charCodeAt(0).toString(16)} `);
  return `url("${escaped}")`;
}

/**
 * How long a bundled file whose request failed waits before each new try: two
 * more tries, the second after a longer wait.
 */
const FONT_RETRY_DELAYS_MS = [250, 1000];

/**
 * Whether `error`, a rejected `FontFace.load`, may be a dropped request rather
 * than a file the browser cannot use. Browsers report both as a NetworkError.
 */
const mayBeTransient = (error: unknown) => error instanceof DOMException && error.name === 'NetworkError';

/**
 * Create the `FontFace` for a font source and wait for it to load. The browser cannot render with it yet.
 * A face of the emoji fallback's family, bundled or uploaded, is used only for the characters the
 * fallback is meant for (`EMOJI_FALLBACK_UNICODE_RANGE`).
 *
 * A request for a bundled file can fail once and succeed the next time (a reset connection). Left
 * out, the file would be missing for the rest of the page, and the browser would draw its variant
 * with the family's nearest other face (regular text in the Bold file's 700). So a load of a served
 * file that fails with a NetworkError is tried again with a new `FontFace`, a face being loaded once.
 */
async function loadFontFace(
  metadata: ParsedFontMetadata,
  source: ArrayBuffer | string
): Promise<FontFace> {
  const descriptors = {
    weight: metadata.weight,
    style: metadata.style,
    ...(isEmojiFallbackFamily(metadata.family) ? { unicodeRange: EMOJI_FALLBACK_UNICODE_RANGE } : {}),
  };
  for (let attempt = 0; ; attempt += 1) {
    const fontFace = new FontFace(metadata.family, typeof source === 'string' ? toCssUrl(source) : source, descriptors);
    try {
      await fontFace.load();
      return fontFace;
    } catch (error) {
      const delay = FONT_RETRY_DELAYS_MS[attempt];
      if (typeof source !== 'string' || delay === undefined || !mayBeTransient(error)) throw error;
      await new Promise((retry) => setTimeout(retry, delay));
    }
  }
}

/**
 * Add a loaded face to `document.fonts`, which is what lets text render with it,
 * and its file to the registry (`fontRegistry`). The order of these calls
 * matters: among faces with the same family, weight and style, text renders
 * with the one added last.
 */
function registerFontFace(
  fontFace: FontFace,
  metadata: ParsedFontMetadata,
  kind: UploadedFont['kind'],
  source: FontSource
): UploadedFont {
  const font: UploadedFont = {
    family: metadata.family,
    sourceName: metadata.sourceName,
    weight: metadata.weight,
    style: metadata.style,
    kind,
  };
  // Registered already, from the same file: one face and one entry per file.
  const registered = findRegisteredFile(font, source);
  if (registered) {
    return registered;
  }
  document.fonts.add(fontFace);
  // Text already on the canvas in this family was drawn without this face.
  addRegisteredFont(font, source);
  return font;
}

/**
 * Load the faces of every font-list entry a font file stands for
 * (`fontEntriesForFile`), the file's own entry first. None is registered: a
 * file the browser cannot use adds nothing.
 */
function loadFontFaces(
  metadata: ParsedFontMetadata,
  source: ArrayBuffer | string
): Promise<FontFace[]> {
  return Promise.all(fontEntriesForFile(metadata).map((entry) => loadFontFace(entry, source)));
}

/**
 * The file's own entry, if every entry the file from `source` stands for is
 * registered already: it need not be loaded again.
 */
function registeredFile(
  metadata: ParsedFontMetadata,
  kind: UploadedFont['kind'],
  source: ArrayBuffer | string
): UploadedFont | undefined {
  const fileSource: FontSource = typeof source === 'string' ? { url: source } : { bytes: source };
  const entries = fontEntriesForFile(metadata).map((entry) => findRegisteredFile({ ...entry, kind }, fileSource));
  return entries.every((entry) => entry !== undefined) ? entries[0] : undefined;
}

/**
 * Register the faces `loadFontFaces` loaded for a file from `source`, and
 * return the file's own entry. The others need no return of their own: the
 * font list derives them from it, as this does. Every entry is registered with
 * one source object, so the file is read for its outlines once.
 */
function registerFontFaces(
  fontFaces: readonly FontFace[],
  metadata: ParsedFontMetadata,
  kind: UploadedFont['kind'],
  source: ArrayBuffer | string
): UploadedFont {
  const fileSource: FontSource = typeof source === 'string' ? { url: source } : { bytes: source };
  const [font] = fontEntriesForFile(metadata).map((entry, index) =>
    registerFontFace(fontFaces[index], entry, kind, fileSource)
  );
  return font;
}

export async function registerFontFile(file: File): Promise<UploadedFont> {
  const metadata = parseFontSourceName(file.name);
  const bytes = await file.arrayBuffer();
  const registered = registeredFile(metadata, 'uploaded', bytes);
  if (registered) {
    return registered;
  }
  const fontFaces = await loadFontFaces(metadata, bytes);
  return registerFontFaces(fontFaces, metadata, 'uploaded', bytes);
}

export async function registerUploadedFontBytes(
  record: PersistedUploadedFont,
): Promise<UploadedFont> {
  const registered = registeredFile(record, 'uploaded', record.bytes);
  if (registered) {
    return registered;
  }
  return registerFontFaces(await loadFontFaces(record, record.bytes), record, 'uploaded', record.bytes);
}

export interface FontLoadOptions {
  /**
   * Families whose files load before any other: the rest are not requested until
   * these have been registered or have failed. Used for the families the saved
   * canvas draws with and the default family of new text, so that the editor
   * waits for a handful of files and not for all.
   */
  first?: Iterable<string>;
  /**
   * Called once the `first` families have been registered or have failed; the
   * other files are not requested until what it returns settles. Startup holds
   * them back this way until the renderer has started (`runEditorStartup`).
   */
  othersAfter?: () => Promise<unknown>;
  /**
   * Called once per family, when all of its files have been registered or have
   * failed, with the ones that loaded, in entry order.
   */
  onFamilyLoaded?: (fonts: UploadedFont[]) => void;
}

export interface FontLoad {
  /**
   * Settles once every file of the `first` families has been registered or has
   * failed, and `onFamilyLoaded` has been called for them. Never rejects.
   */
  first: Promise<void>;
  /**
   * Every font that loaded, in entry order, once all files have been registered
   * or have failed. Never rejects.
   */
  all: Promise<UploadedFont[]>;
}

export function loadFontEntriesInStages(
  fontEntries: Array<[string, string]>,
  options: FontLoadOptions = {}
): FontLoad {
  const firstFamilies = new Set(options.first ?? []);
  const entries = fontEntries.map(([path, url], index) => {
    const sourceName = path.split('/').at(-1) ?? 'Bundled Font';
    return { index, url, metadata: parseFontSourceName(sourceName) };
  });
  const loadedFonts: Array<UploadedFont | undefined> = [];
  const registrationsByVariant = new Map<string, Array<Promise<UploadedFont>>>();
  // Every file is loading from now on, as exports see it (`noteBundledFontLoad`),
  // the ones held back until the renderer has started too.
  const entrySettled = entries.map(({ metadata }) => {
    let settle!: () => void;
    const families = fontEntriesForFile(metadata).map((font) => font.family);
    noteBundledFontLoad(families, new Promise<void>((resolve) => (settle = resolve)));
    return () => settle();
  });

  // The fonts of a stage load in parallel and each is registered as soon as it
  // is ready, so a slow font never keeps the others from being used. The loads
  // finish in a different order on every page load, though, and where several
  // files share a family, weight and style, text renders with the one registered
  // last. Those files therefore wait for each other: each is registered only
  // after the entries before it for the same variant have been registered or
  // have failed, which makes the last such entry the one in use every time.
  const loadStage = async (stageEntries: typeof entries): Promise<void> => {
    const registrationsByFamily = new Map<string, Array<Promise<void>>>();
    for (const entry of stageEntries) {
      const { metadata } = entry;
      const variant = JSON.stringify([metadata.family, metadata.weight, metadata.style]);
      const earlierRegistrations = registrationsByVariant.get(variant) ?? [];
      const registration = (async () => {
        const registered = registeredFile(metadata, 'bundled', entry.url);
        if (registered) {
          return registered;
        }
        const fontFaces = await loadFontFaces(metadata, entry.url);
        await Promise.allSettled(earlierRegistrations);
        return registerFontFaces(fontFaces, metadata, 'bundled', entry.url);
      })();
      registrationsByVariant.set(variant, [...earlierRegistrations, registration]);
      const settled = registration.then(
        (font) => {
          loadedFonts[entry.index] = font;
        },
        (reason) => {
          console.warn('Skipping bundled font that failed to load.', reason);
          // Text in its weight and style is drawn with another face of the family
          // now: the SVG export is told (`isVariantMissing`).
          for (const font of fontEntriesForFile(metadata)) addFailedFont({ ...font, kind: 'bundled' });
        }
      );
      settled.then(entrySettled[entry.index], entrySettled[entry.index]);
      registrationsByFamily.set(metadata.family, [
        ...(registrationsByFamily.get(metadata.family) ?? []),
        settled,
      ]);
    }

    await Promise.all(
      [...registrationsByFamily].map(async ([family, registrations]) => {
        await Promise.all(registrations);
        try {
          options.onFamilyLoaded?.(
            stageEntries.flatMap((entry) => {
              const font = entry.metadata.family === family ? loadedFonts[entry.index] : undefined;
              return font ? [font] : [];
            })
          );
        } catch (error) {
          console.warn('A listener for loaded fonts failed.', error);
        }
      })
    );
  };

  // A Bold file is needed first for its "<Family> Bold" entry as much as for its family's.
  const isNeededFirst = (entry: (typeof entries)[number]) =>
    fontEntriesForFile(entry.metadata).some((font) => firstFamilies.has(font.family));
  const firstEntries = entries.filter(isNeededFirst);
  const otherEntries = entries.filter((entry) => !isNeededFirst(entry));
  // With nothing to load first or wait for, the others start at once rather than a tick later.
  const first = firstEntries.length > 0 ? loadStage(firstEntries) : undefined;
  const { othersAfter } = options;
  const afterFirst = othersAfter
    ? (first ?? Promise.resolve()).then(othersAfter).catch(() => {})
    : first;
  const others = afterFirst ? afterFirst.then(() => loadStage(otherEntries)) : loadStage(otherEntries);
  return {
    first: first ?? Promise.resolve(),
    all: others.then(() => loadedFonts.flatMap((font) => (font ? [font] : []))),
  };
}

export function loadBundledFonts(options?: FontLoadOptions): FontLoad {
  // Vite emits the glob's files sorted by path, so entry order is filename order:
  // of several files for one family, weight and style, the last by name is used.
  return loadFontEntriesInStages(Object.entries(bundledFontUrls), options);
}
