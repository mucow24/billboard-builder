/** The one picture of a text item's layers shown below 100% (B26, `CombinedTextLayers`). */
import { createContext } from 'react';
import { Matrix, RenderTexture, Text, Texture, type Container, type Renderer, type Sprite } from 'pixi.js';

import { clampRasterResolution, getMaxTextureSize } from '../../../geometry/rasterCaps';
import { TEXEL_BLOCK } from '../../../text/textInkOverhang';
import { changedSinceDrawn, requestFrame } from '../drawOnChange';

/**
 * `layers` drawn into one mipmapped texture at `resolution`, and where it goes:
 * a whole number of blocks of 16 texels from the corner of its first text's
 * texture, and whole blocks wide and high, so that each of its mip levels
 * averages the texels the texts' own levels do (`snapPaddingToTexels`).
 */
function drawCombined(renderer: Renderer, layers: Container, resolution: number) {
  // A Pixi text's bounds leave out the room its texture has around them.
  let room = 0;
  const corners: Array<{ x: number; y: number }> = [];
  const findTexts = (node: Container, x: number, y: number) => {
    if (node instanceof Text) {
      const padding = Number(node.style.padding);
      room = Math.max(room, padding);
      corners.push({ x: x - padding, y: y - padding });
    }
    for (const child of node.children) findTexts(child, x + child.x, y + child.y);
  };
  findTexts(layers, 0, 0);
  const { minX, minY, maxX, maxY } = layers.getLocalBounds();
  const size = Math.max(maxX - minX, maxY - minY) + 2 * (room + TEXEL_BLOCK);
  const scale = clampRasterResolution(resolution, size, getMaxTextureSize());
  const block = TEXEL_BLOCK / scale;
  const [grid = { x: 0, y: 0 }] = corners;
  const x = grid.x - Math.ceil((grid.x - minX + room) / block) * block;
  const y = grid.y - Math.ceil((grid.y - minY + room) / block) * block;
  const width = Math.max(1, Math.ceil((maxX + room - x) / block)) * block;
  const height = Math.max(1, Math.ceil((maxY + room - y) / block)) * block;
  const texture = RenderTexture.create({ width, height, resolution: scale, antialias: renderer.view.antialias, autoGenerateMipmaps: true });
  // Whole texels: the size in px times the resolution can miss them by a rounding error.
  texture.source.resize(width, height, scale);
  renderer.render({ container: layers, target: texture, clearColor: [0, 0, 0, 0], transform: new Matrix().translate(-x, -y) });
  texture.source.updateMipmaps();
  return { texture, x, y };
}

/** The texts shown as one picture now, with their layers. */
const shownCombined = new Set<{ layers: Container; picture: Sprite }>();

/** The pictures shown now, for the test harness (`rendererStats`). */
export const shownTextPictures = (): Sprite[] => [...shownCombined].map(({ picture }) => picture);

/** How many holds are on the pictures (`holdTextPictures`). */
let holds = 0;

/**
 * Keeps every picture as it is, whatever its layers do, until the returned
 * function is called: for Export > PNG, which draws the screen's own text
 * again at its resolution and back (B3). The picture is never drawn from
 * the text drawn for the export, and none is drawn again for the round
 * trip. The export takes the changes in before it lets go (it draws the
 * layers once, back at the screen's resolution), so the next frame finds
 * nothing to draw again, unless the text itself changed meanwhile
 * (`PictureContent`): that picture is drawn again.
 */
export function holdTextPictures(): () => void {
  holds += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    holds -= 1;
  };
}

/**
 * Shows every text's own layers in place of its picture until the returned
 * function is called: for Export > PNG, whose file must be the same at every
 * zoom. Draws nothing and makes nothing, so the screen's next frame shows the
 * pictures again as they were.
 */
export function showTextLayers(): () => void {
  const hidden = [...shownCombined].filter(({ layers }) => !layers.renderable);
  const showLayers = (shown: boolean) => {
    for (const { layers, picture } of hidden) {
      layers.renderable = shown;
      picture.visible = !shown;
    }
  };
  showLayers(true);
  return () => showLayers(false);
}

/**
 * Whether what a text's layers draw changed for a reason other than the
 * resolution they are drawn at, since its picture was last drawn: set by the
 * text (`TextPictureContent`), cleared when the picture is drawn.
 */
export interface PictureContent {
  changed: boolean;
}

/**
 * What `content`'s text draws has changed. Its picture is drawn again after
 * the next frame (`showCombined`), which this asks for: Pixi may have
 * recorded nothing of the change, or an export may have taken it in.
 */
export function markPictureContentChanged(content: PictureContent): void {
  content.changed = true;
  requestFrame();
}

/**
 * The `PictureContent` of the text inside a `CombinedTextLayers`, which
 * `PixiTextContent` sets: the one picture of its layers is drawn again, even
 * where an export took the change in (review 1 of #289, finding 2). Null
 * outside one.
 */
export const TextPictureContent = createContext<PictureContent | null>(null);

/**
 * Shows `layers` as one picture in `picture` from the next frame on, drawn
 * again after the frame in which anything in them changed, or `content`
 * says what they draw did, until the returned function is called, which shows
 * the layers again and frees the picture. The picture is drawn between
 * frames, never inside Pixi's render. While an export holds the pictures, a
 * change is not drawn; the export takes the layers' changes in, so after it
 * only `content` tells a change to the text from the export's round trip.
 */
export function showCombined(layers: Container, picture: Sprite, resolution: number, content: PictureContent): () => void {
  let drawn: Texture | null = null;
  let due = false;
  let stopped = false;
  const shown = { layers, picture };
  shownCombined.add(shown);
  layers.onRender = (renderer) => {
    if (holds > 0 || due || (drawn && !changedSinceDrawn(layers) && !content.changed)) return;
    due = true;
    queueMicrotask(() => {
      if (stopped) return;
      content.changed = false;
      const previous = drawn;
      // Due until drawn: Pixi calls `onRender` inside the render that draws the
      // picture, before it takes in the change, which would queue it again.
      const combined = drawCombined(renderer, layers, resolution);
      due = false;
      drawn = combined.texture;
      picture.texture = drawn;
      picture.position.set(combined.x, combined.y);
      layers.renderable = false;
      previous?.destroy(true);
    });
  };
  // The picture is first drawn after a frame, and Pixi records nothing when
  // `onRender` is set: without this it would wait for something else to change.
  requestFrame();
  return () => {
    stopped = true;
    shownCombined.delete(shown);
    layers.onRender = null;
    layers.renderable = true;
    picture.texture = Texture.EMPTY;
    if (!drawn) return;
    drawn.destroy(true);
    layers.disableRenderGroup();
  };
}
