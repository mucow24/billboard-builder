/**
 * The sources of the images the canvas could not load: each failed, or fired
 * nothing within the image store's deadline (`stage/items/imageStore.ts`,
 * which is the only writer). An empty source counts as one too. The exports
 * read it to refuse a document that shows such an image
 * (`actions/brokenImages.ts`); the canvas draws each with the broken-image
 * marker.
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

type ImageRetry = (sources: readonly string[]) => Promise<void>;

let imageRetry: ImageRetry = () => Promise.resolve();

/** Sets what `retryImages` does. Only the image store calls it, once, as it loads. */
export function setImageRetry(retry: ImageRetry): void {
  imageRetry = retry;
}

/**
 * Tries the images at `sources` once more, through the image store, and
 * resolves when each has loaded or failed again; one no item has shown is
 * loaded once. Afterwards `isImageBroken` says how each went.
 */
export function retryImages(sources: readonly string[]): Promise<void> {
  return imageRetry(sources);
}
