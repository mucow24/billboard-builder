import { describe, expect, it, vi } from 'vitest';
import { Container, Graphics, RenderTexture, Sprite, Text, Texture, type GenerateTextureOptions, type Renderer } from 'pixi.js';

import { showCombined } from './combinedTextPicture';

/**
 * A renderer whose `generateTexture` makes a texture of the frame asked for
 * and, as Pixi's render does, makes the layers a render group and takes in
 * their changes.
 */
function fakeRenderer() {
  const generateTexture = vi.fn((options: GenerateTextureOptions) => {
    const layers = options.target;
    layers.enableRenderGroup();
    const group = layers.renderGroup;
    group.structureDidChange = false;
    group.childrenRenderablesToUpdate.index = 0;
    for (const depth of Object.values(group.childrenToUpdate)) depth.index = 0;
    for (const child of layers.children) Object.assign(child, { didViewUpdate: false, didChange: false });
    const frame = options.frame!;
    return RenderTexture.create({ width: frame.width, height: frame.height, resolution: options.resolution });
  });
  return { renderer: { generateTexture } as unknown as Renderer, generateTexture };
}

/** A frame of Pixi's: the layers' `onRender`, then what it queued between frames. */
async function frame(layers: Container, renderer: Renderer) {
  layers.onRender?.(renderer);
  await Promise.resolve();
}

function textLayers() {
  const layers = new Container();
  const shadow = new Graphics().rect(10, 10, 50, 20).fill('#000000');
  const fill = new Text({ text: 'Hi', style: { fontSize: 10, padding: 8 }, x: 3, y: 2 });
  layers.addChild(shadow, fill);
  return { layers, fill };
}

describe('showCombined', () => {
  it('draws the layers into one mipmapped picture between frames, on their texel grid with their texts room', async () => {
    const { layers } = textLayers();
    const picture = new Sprite();
    const { renderer, generateTexture } = fakeRenderer();
    showCombined(layers, picture, 1.25);
    expect(generateTexture).not.toHaveBeenCalled();

    await frame(layers, renderer);
    expect(generateTexture).toHaveBeenCalledTimes(1);
    const [{ frame: drawn, resolution, textureSourceOptions }] = generateTexture.mock.calls[0];
    expect(resolution).toBe(1.25);
    expect(textureSourceOptions).toEqual({ autoGenerateMipmaps: true });
    // The text's 8 px of room reach past its corner at 3, 2: to -5, -6 px, then down to the grid of 0.8 px.
    expect(drawn?.x).toBeCloseTo(-5.6);
    expect(drawn?.y).toBeCloseTo(-6.4);
    expect(picture.texture).toBe(generateTexture.mock.results[0].value);
    expect([picture.x, picture.y]).toEqual([drawn?.x, drawn?.y]);
    expect(layers.renderable).toBe(false);
  });

  it('draws again only after something in the layers changed, and frees the picture it replaced', async () => {
    const { layers, fill } = textLayers();
    const picture = new Sprite();
    const { renderer, generateTexture } = fakeRenderer();
    showCombined(layers, picture, 1);
    await frame(layers, renderer);
    await frame(layers, renderer);
    expect(generateTexture).toHaveBeenCalledTimes(1);

    const first = picture.texture;
    fill.text = 'Hello';
    await frame(layers, renderer);
    expect(generateTexture).toHaveBeenCalledTimes(2);
    expect(first.destroyed).toBe(true);
    expect(picture.texture.destroyed).toBe(false);
  });

  it('shows the layers again and frees the picture when stopped, and draws nothing queued after', async () => {
    const { layers } = textLayers();
    const picture = new Sprite();
    const { renderer, generateTexture } = fakeRenderer();
    const stop = showCombined(layers, picture, 1);
    await frame(layers, renderer);
    const drawn = picture.texture;

    layers.addChild(new Container());
    layers.onRender?.(renderer);
    stop();
    await Promise.resolve();
    expect(generateTexture).toHaveBeenCalledTimes(1);
    expect(drawn.destroyed).toBe(true);
    expect(picture.texture).toBe(Texture.EMPTY);
    expect(layers.renderable).toBe(true);
    expect(layers.isRenderGroup).toBe(false);
    expect(layers.onRender).toBeNull();
  });

  it('frees nothing when stopped before its first picture', () => {
    const { layers } = textLayers();
    const stop = showCombined(layers, new Sprite(), 1);
    stop();
    expect(layers.renderable).toBe(true);
  });
});
