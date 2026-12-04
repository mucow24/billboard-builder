import type { ProjectDocument } from '../editor/document/documentTypes';
import { flattenVisibleLeafNodes } from '../editor/document/sceneGraph';
import { isImageBroken } from '../editor/rendering/stage/items/imageStore';

/**
 * The names of the shown image layers of `document` that could not be loaded
 * (`isImageBroken`), in layer order. The canvas draws each as a red crossed
 * box; an export refuses rather than write that box into a PNG, or a broken
 * image into an SVG.
 */
export function brokenImageNames(document: ProjectDocument): string[] {
  return flattenVisibleLeafNodes(document.nodes)
    .map(({ item }) => item)
    .filter((item) => item.kind === 'image' && isImageBroken(item.src))
    .map((item) => item.name);
}

/**
 * Throws, with a reason a user can act on, when `document` shows an image
 * that could not be loaded: what an export says instead of writing it.
 */
export function refuseBrokenImages(document: ProjectDocument): void {
  const names = brokenImageNames(document);
  if (names.length === 0) return;
  const quoted = names.map((name) => `“${name}”`).join(', ');
  throw new Error(
    `${names.length === 1 ? 'An image' : 'Some images'} could not be loaded: ${quoted}. Replace or delete ${
      names.length === 1 ? 'it' : 'them'
    }, then export again.`,
  );
}
