/**
 * The font files registered with the browser, and the one place that knows of
 * them.
 *
 * Whatever is drawn or measured through a canvas font declaration uses what
 * the browser has for the family at that moment: a fallback font, if the
 * family's own file has not been registered yet. The browser sends no event
 * when a face that is already loaded joins `document.fonts`, which is how this
 * app adds all of its fonts, so the font loader (`registerFontFace` in
 * `browserFontLoader`) adds each file here, after its face.
 *
 * What changed is told three ways, each for its own kind of user:
 * - A version, which changes with every registration: for caches of cheap
 *   answers, which rebuild when it has moved (`perFontsVersion`). No cache
 *   subscribes.
 * - `getFontRegistrationCount` and `getTypefaceRegistrationCount`, which
 *   change only for their own family or typeface: what a text's drawing is
 *   keyed on. A text is rasterised anew for its own fonts, not for each of the
 *   two hundred bundled files that register after the canvas is shown.
 * - `subscribeToFonts`, for React's `useSyncExternalStore` and for the few that
 *   must act at the moment of a registration (Pixi's text metrics).
 */
import { fontFamilyGroupKey } from '../document/boldWeight';
import type { DocumentFontReference, UploadedFont } from '../document/documentTypes';
import { fontEntriesForFile } from '../document/fontEntries';
import { parseFontSourceName } from './fontModel';

/**
 * Where a registered file's bytes are: the bytes of an uploaded file, or the
 * address a bundled one is served at. One object per file, shared by every
 * entry the file registers (a Bold file registers two), so whatever is kept
 * by source is kept once per file.
 */
export type FontSource = { readonly bytes: ArrayBuffer } | { readonly url: string };

/** Every registered file, in registration order. Replaced on each registration, never changed. */
let fonts: readonly UploadedFont[] = [];
let sources = new WeakMap<UploadedFont, FontSource>();
/** Every bundled file that failed to load, one entry per font-list entry it stands for. */
let failed: readonly UploadedFont[] = [];
let version = 0;
const registrationsByFamily = new Map<string, number>();
const registrationsByTypeface = new Map<string, number>();
const listeners = new Set<() => void>();
/** The font list: see `fontList`. Replaced on each change, never changed. */
let listedFonts: UploadedFont[] = [];
const fontListListeners = new Set<() => void>();

/** The browser matches family names without regard to case. */
function familyKey(family: string): string {
  return family.trim().toLowerCase();
}

/**
 * Every bundled and uploaded font file registered so far, in the order their
 * faces joined `document.fonts`. That is the order the browser matches faces
 * in: among faces with the same family, weight and style, the last one added
 * is the one text renders with.
 *
 * It is not filename order. Bundled fonts load in parallel and register as
 * each finishes, so the order differs from one page load to the next, except
 * among files with the same family, weight and style, which the loader
 * registers in filename order (`loadFontEntriesInStages`). Resolve against this
 * list, not a sorted one, to get the file the canvas is actually using.
 */
export function registeredFonts(): readonly UploadedFont[] {
  return fonts;
}

/**
 * How many faces have been registered for `family` since the page loaded. The
 * number changes exactly when what the browser can draw that family with may
 * have changed, and never because of another family.
 */
export function getFontRegistrationCount(family: string): number {
  return registrationsByFamily.get(familyKey(family)) ?? 0;
}

/**
 * How many faces have been registered for every weight of `family`'s typeface
 * (see `fontFamilyGroupKey`) since the page loaded. Bold text is drawn in a
 * heavier weight of its typeface where one is registered (`boldWeight`), so
 * this is the number that changes when what text set in `family` is drawn with
 * may have changed.
 *
 * Kept as counters rather than counted from `registeredFonts`: it is asked for
 * by every text item on every registration and every render.
 */
export function getTypefaceRegistrationCount(family: string): number {
  return registrationsByTypeface.get(fontFamilyGroupKey(family)) ?? 0;
}

/** A number that grows with every registration, of any family (B47: what the canvas has drawn with). */
export function fontRegistryVersion(): number {
  return version;
}

/** Calls `listener` after every registration, of any family. Returns the unsubscribe function. */
export function subscribeToFonts(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Where the bytes of `font`, an entry of `registeredFonts`, are. The bytes of
 * an uploaded file are held here for the session, beside the browser's own
 * copy, so that its outlines never need IndexedDB.
 */
export function fontSourceOf(font: UploadedFont): FontSource | undefined {
  return sources.get(font);
}

/**
 * For the font loader alone: call once `font`'s face has joined
 * `document.fonts`, with the source the face was made from.
 */
export function addRegisteredFont(font: UploadedFont, source: FontSource): void {
  sources.set(font, source);
  fonts = [...fonts, font];
  version += 1;
  const key = familyKey(font.family);
  registrationsByFamily.set(key, (registrationsByFamily.get(key) ?? 0) + 1);
  const typeface = fontFamilyGroupKey(font.family);
  registrationsByTypeface.set(typeface, (registrationsByTypeface.get(typeface) ?? 0) + 1);
  for (const listener of [...listeners]) {
    listener();
  }
}

/**
 * The registered file `font` stands for, if the loader has already registered
 * it from `source`: the same entry (family, file, weight, style and kind) from
 * the same address, or from the same bytes. Registering a file again (startup
 * runs twice under StrictMode, an imported file is restored again) adds no
 * second entry and no second face.
 */
export function findRegisteredFile(font: UploadedFont, source: FontSource): UploadedFont | undefined {
  return fonts.find((registered) => {
    if (
      registered.family !== font.family ||
      registered.sourceName !== font.sourceName ||
      registered.weight !== font.weight ||
      registered.style !== font.style ||
      registered.kind !== font.kind
    ) {
      return false;
    }
    const known = sources.get(registered);
    if (!known) return false;
    if ('url' in source) return 'url' in known && known.url === source.url;
    return 'bytes' in known && sameBytes(known.bytes, source.bytes);
  });
}

function sameBytes(left: ArrayBuffer, right: ArrayBuffer): boolean {
  if (left === right) return true;
  if (left.byteLength !== right.byteLength) return false;
  const a = new Uint8Array(left);
  const b = new Uint8Array(right);
  return a.every((byte, index) => byte === b[index]);
}

/**
 * The font list: the registered files the editor offers and resolves text
 * against (the store's `session.availableFonts` is this array, kept in step by
 * `subscribeToFontList`). A file joins it when it is listed
 * (`listAvailableFont`), which for a bundled file is once every file of its
 * family has loaded, so a family appears whole, and for an imported file once
 * it is registered. In the order the files were listed: the first file of a
 * family here is the one a document's reference to that family names
 * (`reconcileFontReferences`).
 */
export function fontList(): UploadedFont[] {
  return listedFonts;
}

/**
 * Lists `font`, a registered file's own entry, with every entry the file
 * stands for (`fontEntriesForFile`: a Bold file is its family's
 * "<Family> Bold" too). An entry already listed (the same family and file)
 * is not listed again.
 */
export function listAvailableFont(font: UploadedFont): void {
  const added = fontEntriesForFile(font).filter(
    (entry) =>
      !listedFonts.some((listed) => listed.family === entry.family && listed.sourceName === entry.sourceName),
  );
  if (added.length === 0) {
    return;
  }
  listedFonts = [...listedFonts, ...added];
  for (const listener of [...fontListListeners]) {
    listener();
  }
}

/** Calls `listener` after every change of the font list. Returns the unsubscribe function. */
export function subscribeToFontList(listener: () => void): () => void {
  fontListListeners.add(listener);
  return () => {
    fontListListeners.delete(listener);
  };
}

/**
 * Every bundled file that failed to load in this session, after its retries,
 * one entry for each font-list entry it would have registered.
 */
export function failedFonts(): readonly UploadedFont[] {
  return failed;
}

/** For the font loader alone: call when a bundled file has failed to load for good. */
export function addFailedFont(font: UploadedFont): void {
  failed = [...failed, font];
}

/**
 * A getter for a value made by `create` that is made anew once a font has
 * been registered since: for caches of answers that a new file may change.
 */
export function perFontsVersion<T>(create: () => T): () => T {
  let made: { value: T; version: number } | null = null;
  return () => {
    if (made?.version !== version) made = { value: create(), version };
    return made.value;
  };
}

/**
 * The loads of bundled files that have not settled, by every family their file
 * stands for (`familyKey`), with the family as the file names it.
 */
const bundledLoads = new Map<string, { family: string; loads: Set<Promise<unknown>> }>();

/** Whether two family names name one family, as the browser matches them. */
export function isSameFontFamily(left: string, right: string): boolean {
  return familyKey(left) === familyKey(right);
}

/**
 * Notes a bundled file that start-up has asked for, or will ask for, under the
 * families it stands for, until `settled` (registered or failed).
 */
export function noteBundledFontLoad(families: Iterable<string>, settled: Promise<unknown>): void {
  for (const family of families) {
    const key = familyKey(family);
    const entry = bundledLoads.get(key) ?? { family, loads: new Set() };
    entry.loads.add(settled);
    bundledLoads.set(key, entry);
    const forget = () => {
      entry.loads.delete(settled);
      if (entry.loads.size === 0 && bundledLoads.get(key) === entry) bundledLoads.delete(key);
    };
    settled.then(forget, forget);
  }
}

/** The families a bundled file is still loading for, as their files name them. */
export function loadingBundledFamilies(): string[] {
  return [...bundledLoads.values()].map((entry) => entry.family);
}

/** Settles once no bundled file of `families` is loading. */
export async function whenBundledFamiliesSettled(families: Iterable<string>): Promise<void> {
  const loads = [...families].flatMap((family) => [...(bundledLoads.get(familyKey(family))?.loads ?? [])]);
  await Promise.allSettled(loads);
}

/**
 * Visible for tests: forget every registration. Every cache built with
 * `perFontsVersion` is made anew after it. `src/test/setup.ts` calls it after
 * each test.
 * @internal
 */
export function resetFontRegistry(): void {
  fonts = [];
  sources = new WeakMap();
  failed = [];
  listedFonts = [];
  version += 1;
  registrationsByFamily.clear();
  registrationsByTypeface.clear();
  bundledLoads.clear();
}

/**
 * The font file a family renders with at the given weight and style — the choice
 * the browser's CSS font matching makes among the family's registered faces, so
 * callers that need the file itself (SVG export) agree with what is on the canvas.
 *
 * Preference order: the exact variant; then the requested style at the other
 * weight; then the other style, requested weight first. Style outranks weight, so
 * bold italic falls back italic → bold → regular, the same order as
 * `getRenderableCombinedFontStyle`. A family is never left without a file while
 * it has one.
 *
 * `fonts` must be in registration order: when several files share a weight and
 * style, the one registered last wins, as it does in the browser.
 */
export function findFontForVariant(
  fonts: readonly UploadedFont[],
  family: string,
  weight: UploadedFont['weight'],
  style: UploadedFont['style']
): UploadedFont | undefined {
  const otherWeight = weight === '700' ? '400' : '700';
  const otherStyle = style === 'italic' ? 'normal' : 'italic';
  const preferences = [
    [weight, style],
    [otherWeight, style],
    [weight, otherStyle],
    [otherWeight, otherStyle],
  ] as const;

  for (const [candidateWeight, candidateStyle] of preferences) {
    for (let index = fonts.length - 1; index >= 0; index -= 1) {
      const font = fonts[index];
      if (
        font.family === family &&
        font.weight === candidateWeight &&
        font.style === candidateStyle
      ) {
        return font;
      }
    }
  }
  return undefined;
}

/** A family's weight and style. */
interface FontVariant {
  family: string;
  weight: UploadedFont['weight'];
  style: UploadedFont['style'];
}

const isVariant = (font: FontVariant, variant: FontVariant) =>
  font.family === variant.family && font.weight === variant.weight && font.style === variant.style;

/**
 * The weight and style of the file `reference` names, as its name tells them
 * (`parseFontSourceName`, and the entry of `fontEntriesForFile` that is the
 * reference's family); null where the name does not tell them for the family.
 * Names are compared without spaces or case: a file name has none of the
 * family's spaces ("PTSans-Light.ttf" for "PT Sans Light"), and a Google
 * import's weight word is Google's ("ExtraLight", which parses back as
 * "Extra Light"), B58.
 */
function referencedVariant(reference: DocumentFontReference): FontVariant | null {
  const key = (family: string) => family.replace(/\s+/g, '').toLowerCase();
  const entry = fontEntriesForFile(parseFontSourceName(reference.sourceName)).find(
    (candidate) => key(candidate.family) === key(reference.family),
  );
  return entry ? { family: reference.family, weight: entry.weight, style: entry.style } : null;
}

/**
 * Whether text in `variant` is drawn with another file of its family, or by
 * the system, because its own file did not load: no file of `availableFonts`
 * has the variant, and a bundled file of it failed to load in this session
 * (`failedFonts`) or the document stores one (`references`). The browser then
 * draws the text with the family's nearest other face (regular text in a Bold
 * file's 700), with nothing to tell it apart on screen.
 */
export function isVariantMissing(
  variant: FontVariant,
  references: readonly DocumentFontReference[],
  availableFonts: readonly UploadedFont[],
  failed: readonly UploadedFont[] = failedFonts(),
): boolean {
  if (availableFonts.some((font) => isVariant(font, variant))) return false;
  if (failed.some((font) => isVariant(font, variant))) return true;
  return references.some((reference) => {
    if (reference.kind === 'system') return false;
    const referenced = referencedVariant(reference);
    return referenced !== null && isVariant(referenced, variant);
  });
}

/**
 * The families a document references that the session has no font for, or not
 * every font it references. A reference is to a font of its own kind, with one
 * exception: a bundled font that is no longer shipped is supplied by an
 * imported font of its family. A family also counts as missing where the
 * variant a reference names, by its file's weight and style, is missing
 * (`isVariantMissing`) although another file of the family is available.
 *
 * Only the variants the document references count. A bundled file of another
 * variant that failed to load does not: the list feeds the import of missing
 * fonts from Google Fonts (`useMissingGoogleFonts`), which would download the
 * family's referenced files, register them over the bundled faces that loaded
 * and store them. SVG export still checks each variant it draws
 * (`isVariantMissing` with `failedFonts`).
 */
export function findMissingFonts(
  fonts: DocumentFontReference[],
  availableFonts: UploadedFont[],
): string[] {
  const referencedVariantMissing = (reference: DocumentFontReference) => {
    if (availableFonts.some((font) => font.family === reference.family && font.sourceName === reference.sourceName)) {
      return false;
    }
    const referenced = referencedVariant(reference);
    return referenced !== null && isVariantMissing(referenced, [reference], availableFonts, []);
  };
  return fonts
    .filter((font) => font.kind !== 'system')
    .filter(
      (font) =>
        !availableFonts.some(
          (availableFont) =>
            availableFont.family === font.family &&
            (availableFont.kind === font.kind || font.kind === 'bundled')
        ) ||
        referencedVariantMissing(font)
    )
    .map((font) => font.family)
    .filter((family, index, list) => list.indexOf(family) === index);
}
