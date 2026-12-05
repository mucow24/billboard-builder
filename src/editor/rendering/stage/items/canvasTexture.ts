import { CanvasSource, Texture } from 'pixi.js';

/**
 * Textures of the canvases the stage draws itself (an SVG image's raster, a
 * generator's pattern, a tagged text's shadow, a faked-bold outline) have one
 * owner: the component that shows them, through `useCanvasTexture` or
 * `useCanvasImage`. The mask strips of see-through text gradients are owned by
 * `useGradientStrips`, which unloads them rather than destroys them (Pixi's
 * pooled mask filter keeps the last one), and gradients' colour strips by
 * `useColourStrips`. Pixi's texts own theirs, decoded images the image store,
 * the one picture of a text's layers below 100% `showCombined`
 * (`combinedTextPicture.ts`), and the checkerboard tile lives as long as the
 * page. Nothing else destroys a texture.
 *
 * Each canvas gets a texture of its own, not one from `Texture.from`'s global
 * cache, which would keep it alive after its item is gone.
 */
export function canvasTexture(canvas: HTMLCanvasElement): Texture {
  return new Texture({ source: new CanvasSource({ resource: canvas }) });
}
