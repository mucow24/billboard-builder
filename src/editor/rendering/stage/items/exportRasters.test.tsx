import { render } from '@testing-library/react';
import { Container, Sprite, Texture } from 'pixi.js';
import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { useExportRaster, withRastersDrawnFor, type ExportRaster } from './exportRasters';

/** A canvas of `width` x `height`, standing for a picture drawn for an export. */
function canvasOf(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

/** A sprite 100 x 50 on screen, filled with a 400 x 200 picture (the screen's, at 4x). */
function screenSprite(parent: Container): Sprite {
  const sprite = new Sprite(Texture.from(canvasOf(400, 200)));
  sprite.width = 100;
  sprite.height = 50;
  parent.addChild(sprite);
  return sprite;
}

function Registered({ sprite, drawFor }: { sprite: Sprite | null; drawFor: ExportRaster['drawFor'] }) {
  useExportRaster(sprite, drawFor);
  return null;
}

describe('withRastersDrawnFor', () => {
  it("shows each sprite's export picture at its own size for the extract, then puts its own back and frees the export's", () => {
    const stage = new Container();
    const sprite = screenSprite(stage);
    const own = sprite.texture;
    const exportCanvas = canvasOf(100, 50);
    const drawFor = vi.fn((resolution: number) => (resolution === 4 ? null : exportCanvas));
    const view = render(createElement(Registered, { sprite, drawFor }));

    const during = withRastersDrawnFor(stage, 1, () => ({
      texture: sprite.texture,
      resource: sprite.texture.source.resource,
      width: sprite.width,
      height: sprite.height,
    }));

    expect(drawFor).toHaveBeenCalledWith(1);
    expect(during.texture).not.toBe(own);
    expect(during.resource).toBe(exportCanvas);
    expect([during.width, during.height]).toEqual([100, 50]);
    expect(sprite.texture).toBe(own);
    expect([sprite.width, sprite.height]).toEqual([100, 50]);
    expect(during.texture.destroyed).toBe(true);
    expect([exportCanvas.width, exportCanvas.height]).toEqual([0, 0]);
    view.unmount();
  });

  it('draws nothing again where the screen picture is drawn at the export resolution already', () => {
    const stage = new Container();
    const sprite = screenSprite(stage);
    const own = sprite.texture;
    const view = render(createElement(Registered, { sprite, drawFor: () => null }));

    expect(withRastersDrawnFor(stage, 4, () => sprite.texture)).toBe(own);
    view.unmount();
  });

  it('leaves alone a sprite outside the export, a hidden one, and one no longer shown', () => {
    const stage = new Container();
    const elsewhere = screenSprite(new Container());
    const hiddenParent = new Container();
    hiddenParent.visible = false;
    stage.addChild(hiddenParent);
    const hidden = screenSprite(hiddenParent);
    const gone = screenSprite(stage);
    const drawFor = vi.fn(() => canvasOf(100, 50));
    const views = [elsewhere, hidden, gone].map((sprite) => render(createElement(Registered, { sprite, drawFor })));
    views[2].unmount();

    withRastersDrawnFor(stage, 1, () => undefined);

    expect(drawFor).not.toHaveBeenCalled();
    views[0].unmount();
    views[1].unmount();
  });

  it('puts the screen picture back when the extract throws', () => {
    const stage = new Container();
    const sprite = screenSprite(stage);
    const own = sprite.texture;
    const view = render(createElement(Registered, { sprite, drawFor: () => canvasOf(100, 50) }));

    expect(() =>
      withRastersDrawnFor(stage, 1, () => {
        throw new Error('extract failed');
      }),
    ).toThrow('extract failed');
    expect(sprite.texture).toBe(own);
    expect([sprite.width, sprite.height]).toEqual([100, 50]);
    view.unmount();
  });

  it('registers nothing before its sprite is mounted', () => {
    const stage = new Container();
    const drawFor = vi.fn(() => canvasOf(100, 50));
    const view = render(createElement(Registered, { sprite: null, drawFor }));

    withRastersDrawnFor(stage, 1, () => undefined);

    expect(drawFor).not.toHaveBeenCalled();
    view.unmount();
  });
});
