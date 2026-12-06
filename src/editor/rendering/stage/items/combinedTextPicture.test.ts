import { describe, expect, it, vi } from 'vitest';
import { Container, Graphics, Sprite, Text, Texture, type RenderOptions, type Renderer } from 'pixi.js';

import { watchFrameRequests } from '../../../../test/frameRequests';
import { holdTextPictures, markPictureContentChanged, showCombined, showTextLayers } from './combinedTextPicture';

/**
 * A renderer whose `render` records what it was asked to draw and, as Pixi's
 * does, makes the layers a render group, calls their `onRender` before it has
 * taken in their changes, and then takes them in.
 */
function fakeRenderer() {
  const render = vi.fn((options: RenderOptions) => {
    const layers = options.container;
    layers.enableRenderGroup();
    layers.onRender?.(renderer);
    const group = layers.renderGroup;
    group.structureDidChange = false;
    group.childrenRenderablesToUpdate.index = 0;
    for (const depth of Object.values(group.childrenToUpdate)) depth.index = 0;
    for (const child of layers.children) Object.assign(child, { didViewUpdate: false, didChange: false });
  });
  const renderer = { render, view: { antialias: true } } as unknown as Renderer;
  return { renderer, render };
}

/** A frame of Pixi's: the layers' `onRender`, then all it queued between frames. */
async function frame(layers: Container, renderer: Renderer) {
  layers.onRender?.(renderer);
  await new Promise((resolve) => setTimeout(resolve, 0));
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
    showCombined(layers, picture, 1.25, { changed: true });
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
    showCombined(layers, picture, 1, { changed: true });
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
    const stop = showCombined(layers, picture, 1, { changed: true });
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

  it('shows the layers of every text shown as a picture for an export, and the pictures again after, drawing nothing', async () => {
    const { renderer, render } = fakeRenderer();
    const [shown, notYetDrawn, stopped] = [textLayers().layers, textLayers().layers, textLayers().layers];
    const [picture, waiting, gone] = [new Sprite(), new Sprite(), new Sprite()];
    showCombined(shown, picture, 1, { changed: true });
    showCombined(notYetDrawn, waiting, 1, { changed: true });
    const stop = showCombined(stopped, gone, 1, { changed: true });
    await frame(shown, renderer);
    await frame(stopped, renderer);
    stop();
    const drawn = picture.texture;

    const restore = showTextLayers();
    expect([shown.renderable, picture.visible]).toEqual([true, false]);
    expect([notYetDrawn.renderable, waiting.visible, stopped.renderable, gone.visible]).toEqual([true, true, true, true]);
    restore();
    expect([shown.renderable, picture.visible, picture.texture]).toEqual([false, true, drawn]);
    expect([notYetDrawn.renderable, waiting.visible, stopped.renderable, gone.visible]).toEqual([true, true, true, true]);
    expect(render).toHaveBeenCalledTimes(2);
  });

  // B3: an export draws the text in the layers again at its resolution and
  // back. The picture is neither drawn from the text drawn for the export nor
  // drawn again for the round trip: the export takes the change in (it draws
  // the layers) before it lets go.
  it('keeps the picture as it is while held, and after, once the change is taken in', async () => {
    const { layers, fill } = textLayers();
    const picture = new Sprite();
    const { renderer, render } = fakeRenderer();
    showCombined(layers, picture, 1, { changed: true });
    await frame(layers, renderer);
    const drawn = picture.texture;

    const release = holdTextPictures();
    fill.resolution = 2;
    await frame(layers, renderer);
    fill.resolution = 1;
    await frame(layers, renderer);
    expect(render).toHaveBeenCalledTimes(1);
    // The export draws the layers, back at the screen's resolution, and lets go.
    const restore = showTextLayers();
    renderer.render({ container: layers });
    restore();
    release();
    release();
    await frame(layers, renderer);

    expect(render).toHaveBeenCalledTimes(2);
    expect(picture.texture).toBe(drawn);
    expect(drawn.destroyed).toBe(false);
    // Holds are counted: another change after the release draws again.
    fill.text = 'Hello';
    await frame(layers, renderer);
    expect(render).toHaveBeenCalledTimes(3);
  });

  // Review 1 of #289, finding 2: a change to the text made while an export
  // holds the picture, which the export's put-back takes in (it clears the
  // layers' change flags), still draws the picture again once it lets go.
  it('draws the picture again after a hold in which the text itself changed', async () => {
    const { layers, fill } = textLayers();
    const picture = new Sprite();
    const { renderer, render } = fakeRenderer();
    const content = { changed: true };
    showCombined(layers, picture, 1, content);
    await frame(layers, renderer);
    expect(content.changed).toBe(false);
    const drawn = picture.texture;

    const release = holdTextPictures();
    // The text made bold during the export, as `PixiTextContent` reports it.
    fill.text = 'Hi!';
    content.changed = true;
    await frame(layers, renderer);
    const restore = showTextLayers();
    renderer.render({ container: layers });
    restore();
    release();
    await frame(layers, renderer);

    expect(render).toHaveBeenCalledTimes(3);
    expect(picture.texture).not.toBe(drawn);
    expect(drawn.destroyed).toBe(true);
    expect(content.changed).toBe(false);
  });

  // The picture is drawn after a frame, and Pixi records neither `onRender`
  // being set nor what a text says of its content (`drawOnChange`).
  it('asks the stage for the frame its first picture is drawn after, and for one when the text says its content changed', () => {
    const { layers } = textLayers();
    const frameAsked = watchFrameRequests();
    const content = { changed: false };
    showCombined(layers, new Sprite(), 1, content);
    expect(frameAsked()).toBe(true);

    markPictureContentChanged(content);
    expect(content.changed).toBe(true);
    expect(frameAsked()).toBe(true);
    expect(frameAsked()).toBe(false);
  });

  it('frees nothing when stopped before its first picture', () => {
    const { layers } = textLayers();
    const stop = showCombined(layers, new Sprite(), 1, { changed: true });
    stop();
    expect(layers.renderable).toBe(true);
  });
});
