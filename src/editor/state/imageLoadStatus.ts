/**
 * The sources of the images the canvas could not load: each failed, or fired
 * nothing within the image store's deadline (`stage/items/imageStore.ts`,
 * which is the only writer). An empty source counts as one too. The exports
 * read it to refuse a document that shows such an image
 * (`actions/brokenImages.ts`); the canvas draws each as a red crossed box.
 */
const brokenSources = new Set<string>();

/** Records whether the image at `src` is broken. Only the image store calls it. */
export function setImageBroken(src: string, broken: boolean): void {
  if (broken) brokenSources.add(src);
  else brokenSources.delete(src);
}

/** Whether the image at `src` is broken. An image no item has shown yet is not. */
export function isImageBroken(src: string): boolean {
  return src === '' || brokenSources.has(src);
}
