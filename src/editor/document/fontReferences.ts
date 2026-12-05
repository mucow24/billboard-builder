import { drawnFontFamiliesOf } from './boldWeight';
import type { DocumentFontReference, ProjectDocument, UploadedFont } from './documentTypes';
import { collectLeafItems } from './sceneGraph';

export function isFontReferenced(
  fonts: readonly DocumentFontReference[],
  font: DocumentFontReference
): boolean {
  return fonts.some(
    (entry) =>
      entry.family === font.family &&
      entry.sourceName === font.sourceName &&
      entry.kind === font.kind
  );
}

function toFontReference({ family, sourceName, kind }: UploadedFont): DocumentFontReference {
  return { family, sourceName, kind };
}

/**
 * `document` with its font references in step with the fonts its text is set
 * in, given the fonts the session has (`availableFonts`); `document` itself
 * when they already are. The editor runs it after every action, and on the
 * saved version before comparing the two (`hasUnsavedChanges`), so a
 * correction is no change of the user's.
 *
 * The references decide what happens to a font outside the canvas: at startup
 * only the uploaded files the document or a favorite references are restored and
 * the rest are deleted from storage, and SVG export treats a family without a
 * reference as a system font it cannot outline. So text whose family has no
 * reference loses an uploaded font on the next reload, and cannot be exported.
 *
 * 1. A family that text is drawn with gets a reference to the first file the
 *    session has for it, unless it already has one. That is the family the text
 *    is set in and, for bold text, the heavier weight of its typeface that the
 *    bold is drawn in (`drawnFontFamiliesOf`): without a reference an uploaded
 *    heavier weight would be gone after a reload, and the bold faked from then on. Text reaches the document in many
 *    ways (font picker, paste, favorite, text tool, opened project, undo/redo),
 *    and a reference is dropped as soon as no text uses its family, so a cut
 *    followed by a paste has to put it back.
 * 2. A referenced family gets a reference to every uploaded file it has. A
 *    family can be uploaded as several files (regular, bold, …) which the browser
 *    picks between by weight and style, and a file left out would be deleted on
 *    the next reload. Bundled files load at every start, so one reference is
 *    enough for them.
 *
 * 3. A reference to a bundled heavier weight that bold text is no longer drawn
 *    in goes once the weight it is drawn in has loaded
 *    (`withoutUndrawnBundledWeights`), so the references do not depend on the
 *    order the bundled fonts load in.
 *
 * Running after every action also covers a font that is uploaded while text
 * already uses its family.
 */
export function reconcileFontReferences(
  document: ProjectDocument,
  availableFonts: readonly UploadedFont[],
): ProjectDocument {
  if (availableFonts.length === 0) {
    return document;
  }
  const drawnFamilies = new Set<string>();
  for (const item of document.nodes.flatMap(collectLeafItems)) {
    if (item.kind === 'text') {
      for (const family of drawnFontFamiliesOf(item, availableFonts)) {
        drawnFamilies.add(family);
      }
    }
  }

  const fonts = withoutUndrawnBundledWeights(document.fonts, drawnFamilies, availableFonts);
  const referencedFamilies = new Set(fonts.map((font) => font.family));
  const added: DocumentFontReference[] = [];

  for (const family of drawnFamilies) {
    if (referencedFamilies.has(family)) {
      continue;
    }
    const firstFile = availableFonts.find((font) => font.family === family);
    if (firstFile) {
      referencedFamilies.add(firstFile.family);
      added.push(toFontReference(firstFile));
    }
  }

  for (const font of availableFonts) {
    if (font.kind !== 'uploaded' || !referencedFamilies.has(font.family)) {
      continue;
    }
    const reference = toFontReference(font);
    if (!isFontReferenced(fonts, reference) && !isFontReferenced(added, reference)) {
      added.push(reference);
    }
  }

  if (added.length === 0 && fonts === document.fonts) {
    return document;
  }
  return { ...document, fonts: [...fonts, ...added] };
}

/**
 * `fonts` without the references to bundled families that have loaded and that
 * no text is drawn with (`fonts` itself where there are none).
 *
 * Such a reference is one to a heavier weight that bold text was drawn in
 * while it was the nearest weight of its typeface in, until the weight it is
 * drawn in now loaded: bold Barlow is drawn in Barlow Black only until
 * Barlow's own Bold is in. The document no longer needs it, and keeping it
 * would make what a document saves depend on the order its fonts loaded in.
 * (Every other reference to a family no text uses is gone already: the
 * document normalizer drops them, by name, see `fontFamilyUseOf`.)
 *
 * A weight that has not loaded yet keeps its reference: it may be the one the
 * bold is drawn in once it is in, and dropping it until then would change the
 * document back and forth while the fonts load. An uploaded file keeps its
 * reference too: it is the user's own file, which storage keeps only while
 * something references it, and loading fonts is no edit of theirs.
 */
function withoutUndrawnBundledWeights(
  fonts: DocumentFontReference[],
  drawnFamilies: ReadonlySet<string>,
  availableFonts: readonly UploadedFont[],
): DocumentFontReference[] {
  const isUndrawn = (font: DocumentFontReference) =>
    font.kind === 'bundled' &&
    !drawnFamilies.has(font.family) &&
    availableFonts.some((available) => available.family === font.family);
  // After every action: only a reference to a family no text is drawn with costs a look at the list.
  return fonts.some(isUndrawn) ? fonts.filter((font) => !isUndrawn(font)) : fonts;
}
