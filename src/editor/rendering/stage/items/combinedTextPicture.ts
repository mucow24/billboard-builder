/** The one picture of a text item's layers shown below 100% (B26, `CombinedTextLayers`). */
import { Rectangle, Text, Texture, type Container, type Renderer, type Sprite } from 'pixi.js';

import { clampRasterResolution, getMaxTextureSize } from '../../../geometry/rasterCaps';

/** Whether anything in `layers` changed since it was last drawn (it is a render group of its own once drawn). */
function changedSinceDrawn({ renderGroup: group }: Container): boolean {
  return (
    !group ||
    group.structureDidChange ||
    group.childrenRenderablesToUpdate.index > 0 ||
    Object.values(group.childrenToUpdate).some((depth) => depth.index > 0)
  );
}

/** `layers` drawn into one mipmapped texture at `resolution`, on its texel grid, and where it goes. */
function drawCombined(renderer: Renderer, layers: Container, resolution: number) {
  // A Pixi text's bounds leave out the room its texture has around them.
  let room = 0;
  const findRoom = (node: Container) => {
    if (node instanceof Text) room = Math.max(room, Number(node.style.padding));
    node.children.forEach(findRoom);
  };
  findRoom(layers);
  const { minX, minY, maxX, maxY } = layers.getLocalBounds();
  const size = Math.max(maxX - minX, maxY - minY) + 2 * room;
  const scale = clampRasterResolution(resolution, size, getMaxTextureSize());
  const x = Math.floor((minX - room) * scale) / scale;
  const y = Math.floor((minY - room) * scale) / scale;
  const frame = new Rectangle(x, y, Math.max(1, Math.ceil(maxX + room - x)), Math.max(1, Math.ceil(maxY + room - y)));
  const options = { target: layers, frame, resolution: scale, textureSourceOptions: { autoGenerateMipmaps: true } };
  return { texture: renderer.generateTexture(options), x, y };
}

/**
 * Shows `layers` as one picture in `picture` from the next frame on, drawn
 * again after the frame in which anything in them changed, until the returned
 * function is called, which shows the layers again and frees the picture.
 * The picture is drawn between frames, never inside Pixi's render.
 */
export function showCombined(layers: Container, picture: Sprite, resolution: number): () => void {
  let drawn: Texture | null = null;
  let due = false;
  let stopped = false;
  layers.onRender = (renderer) => {
    if (due || (drawn && !changedSinceDrawn(layers))) return;
    due = true;
    queueMicrotask(() => {
      due = false;
      if (stopped) return;
      const previous = drawn;
      const combined = drawCombined(renderer, layers, resolution);
      drawn = combined.texture;
      picture.texture = drawn;
      picture.position.set(combined.x, combined.y);
      layers.renderable = false;
      previous?.destroy(true);
    });
  };
  return () => {
    stopped = true;
    layers.onRender = null;
    layers.renderable = true;
    picture.texture = Texture.EMPTY;
    if (!drawn) return;
    drawn.destroy(true);
    layers.disableRenderGroup();
  };
}
