import { describe, expect, it, vi } from 'vitest';
import { Container, Graphics, Sprite, Text, Texture, type RenderOptions, type Renderer } from 'pixi.js';

import { showCombined } from './combinedTextPicture';

/**
 * A renderer whose `render` records what it was asked to draw and, as Pixi's
 * does, makes the layers a render group and takes in their changes.
 */
function fakeRenderer() {
  const render = vi.fn((options: RenderOptions) => {
    const layers = options.container;
    layers.enableRenderGroup();
    const group = layers.renderGroup;
    group.structureDidChange = false;
    group.childrenRenderablesToUpdate.index = 0;
    for (const depth of Object.values(group.childrenToUpdate)) depth.index = 0;
    for (const child of layers.children) Object.assign(child, { didViewUpdate: false, didChange: false });
  });
  return { renderer: { render, view: { antialias: true } } as unknown as Renderer, render };
}

/** A frame of Pixi's: the layers' `onRender`, then what it queued between frames. */
async function frame(layers: Container, renderer: Renderer) {
  layers.onRender?.(renderer);
  await Promise.resolve();
}

function textLayers() {
  const layers = new Container();
  const shadow = new Graphics().rect(-10, -10, 50, 20).fill('#000000');
  const fill = new Text({ text: 'Hi', style: { fontSize: 10, padding: 8 }, x: 3, y: 2 });
  layers.addChild(shadow, fill);
  return { layers, fill };
}

describe('showCombined', () => {
  it('draws the layers into one mipmapped picture between frames, in whole blocks of texels from their text', async () => {
    const { layers } = textLayers();
    const picture = new Sprite();
    const { renderer, render } = fakeRenderer();
    showCombined(layers, picture, 1.25);
    expect(render).not.toHaveBeenCalled();

    await frame(layers, renderer);
    expect(render).toHaveBeenCalledTimes(1);
    const [{ container, target, transform, clearColor }] = render.mock.calls[0];
    expect(container).toBe(layers);
    expect(clearColor).toEqual([0, 0, 0, 0]);
    expect(picture.texture).toBe(target);
    const { source } = picture.texture;
    expect([source.resolution, source.autoGenerateMipmaps, source.antialias]).toEqual([1.25, true, true]);
    // The text's texture starts at -5, -6 px (8 px of room around it at 3, 2), the shadow
    // at -10, -10 with that room: whole blocks of 16 texels (12.8 px) out from the text's corner.
    expect(picture.x).toBeCloseTo(-5 - 2 * 12.8);
    expect(picture.y).toBeCloseTo(-6 - 12.8);
    expect([transform?.tx, transform?.ty]).toEqual([-picture.x, -picture.y]);
    expect([source.pixelWidth % 16, source.pixelHeight % 16]).toEqual([0, 0]);
    // To the shadow's right edge at 40 px, and its room.
    expect(source.pixelWidth / 1.25).toBeGreaterThanOrEqual(40 + 8 - picture.x);
    expect(layers.renderable).toBe(false);
  });

  it('draws again only after something in the layers changed, and frees the picture it replaced', async () => {
    const { layers, fill } = textLayers();
    const picture = new Sprite();
    const { renderer, render } = fakeRenderer();
    showCombined(layers, picture, 1);
    await frame(layers, renderer);
    await frame(layers, renderer);
    expect(render).toHaveBeenCalledTimes(1);

    const first = picture.texture;
    fill.text = 'Hello';
    await frame(layers, renderer);
    expect(render).toHaveBeenCalledTimes(2);
    expect(first.destroyed).toBe(true);
    expect(picture.texture.destroyed).toBe(false);
  });

  it('shows the layers again and frees the picture when stopped, and draws nothing queued after', async () => {
    const { layers } = textLayers();
    const picture = new Sprite();
    const { renderer, render } = fakeRenderer();
    const stop = showCombined(layers, picture, 1);
    await frame(layers, renderer);
    const drawn = picture.texture;

    layers.addChild(new Container());
    layers.onRender?.(renderer);
    stop();
    await Promise.resolve();
    expect(render).toHaveBeenCalledTimes(1);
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
