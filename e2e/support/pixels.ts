/**
 * The one image decoder the specs use in the page: installed into every page
 * of every test by `support/test.ts`, called from inside `page.evaluate` as
 * `window.__bbDecodeImage(src)` or `window.__bbLoadImage(src)`.
 *
 * It does what the specs' own decode blocks did, call for call (an Image
 * decoded, drawn at (0, 0) onto a canvas of its size, or of the size asked
 * for), so the pixels a spec reads are the ones it read before.
 */

export interface DecodeOptions {
  /** The canvas size to draw the image at; its natural size when left out. */
  width?: number;
  height?: number;
  /** Passed to getContext, for specs that read many pixels. */
  willReadFrequently?: boolean;
}

declare global {
  interface Window {
    /** An image element with `src` loaded and decoded. */
    __bbLoadImage?: (src: string) => Promise<HTMLImageElement>;
    /** A 2D context whose canvas holds `src` drawn at (0, 0), at its natural size or the size given. */
    __bbDecodeImage?: (src: string, options?: DecodeOptions) => Promise<CanvasRenderingContext2D>;
  }
}

/** Runs in the page (an init script): it must not use anything from this module. */
export function installImageDecoder() {
  async function loadImage(src: string): Promise<HTMLImageElement> {
    const image = new Image();
    image.src = src;
    try {
      await image.decode();
    } catch {
      throw new Error(`The image could not be decoded: ${src.slice(0, 60)}…`);
    }
    return image;
  }
  window.__bbLoadImage = loadImage;
  window.__bbDecodeImage = async (src, options = {}) => {
    const image = await loadImage(src);
    const canvas = document.createElement('canvas');
    canvas.width = options.width ?? image.naturalWidth;
    canvas.height = options.height ?? image.naturalHeight;
    const context = options.willReadFrequently
      ? canvas.getContext('2d', { willReadFrequently: true })
      : canvas.getContext('2d');
    if (!context) throw new Error('No 2D context for decoding an image.');
    if (options.width === undefined && options.height === undefined) {
      context.drawImage(image, 0, 0);
    } else {
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
    }
    return context;
  };
}
