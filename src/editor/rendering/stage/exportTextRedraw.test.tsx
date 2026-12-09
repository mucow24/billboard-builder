import { render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Container, TexturePool, type RenderTexture, type Renderer, type Texture } from 'pixi.js';

import { createTextItem } from '../../document/documentDefaults';
import { PixiTextContent } from './items/PixiTextContent';
import { noteTextDrawn, TextRedrawTimeout } from './items/exportTextResolution';
import { exportTextResolutionFor, withTextDrawnAt } from './exportTextRedraw';

/**
 * B3: an export draws the screen's own text again at its resolution and puts
 * it back, whatever happens in between. That the file and the screen come out
 * right is proven in a browser (`e2e/editor.export-text-resolution.spec.ts`);
 * these tests pin the order of things, the deadline and the putting back.
 */

const item = createTextItem({ text: 'Hello', fontFamily: 'Content Sans', fill: '#112233' });

/** The resolution of every Pixi text shown in `root`. */
const resolutions = (root: HTMLElement) =>
  [...root.querySelectorAll('pixitext')].map(
    (element) =>
      (Object.entries(element).find(([key]) => key.startsWith('__reactProps'))?.[1] as { resolution: number }).resolution,
  );

/** The resolution a text shown now is drawn at, on a 1.75x display at 100%: 1.75 unless an export's is still set. */
const freshTextResolutions = () =>
  resolutions(render(<PixiTextContent item={item} zoom={1} devicePixelRatio={1.75} />).container);

/** A renderer that records what it draws. */
function fakeRenderer() {
  const render = vi.fn();
  return { renderer: { render } as unknown as Renderer, render };
}

/** The application's ticker, running, as on the screen. */
function fakeTicker() {
  const ticker = {
    started: true,
    stop: vi.fn(() => void (ticker.started = false)),
    start: vi.fn(() => void (ticker.started = true)),
  };
  return ticker;
}

const stuck = {};
// React schedules the texts' renders as it does in the browser: an export
// waits for them itself, as it does there, with no act() around it (act holds
// back the render that puts the text back when the export fails).
const actEnvironment = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let wasActEnvironment: boolean | undefined;
beforeEach(() => {
  wasActEnvironment = actEnvironment.IS_REACT_ACT_ENVIRONMENT;
  actEnvironment.IS_REACT_ACT_ENVIRONMENT = false;
});
afterEach(() => {
  noteTextDrawn(stuck);
  actEnvironment.IS_REACT_ACT_ENVIRONMENT = wasActEnvironment;
});

describe('withTextDrawnAt', () => {
  it('draws at least at 1: the screen draws no text below it', () => {
    expect([0.25, 1, 2].map(exportTextResolutionFor)).toEqual([1, 1, 2]);
  });

  it('draws every text at the export resolution for the extract, and at the screen resolution again after', async () => {
    const { container } = render(<PixiTextContent item={item} zoom={2} devicePixelRatio={1.25} />);
    expect(resolutions(container)).toEqual([2.5]);
    const { renderer, render: drawn } = fakeRenderer();
    const stage = new Container();
    const ticker = fakeTicker();

    let during: number[] = [];
    let tickingDuring = true;
    const file = await withTextDrawnAt(renderer, stage, ticker, 1, () => {
      during = resolutions(container);
      tickingDuring = ticker.started;
      expect(drawn).not.toHaveBeenCalled();
      return 'file';
    });

    expect(file).toBe('file');
    expect(during).toEqual([1]);
    // No frame is drawn while the text is at the export resolution (review 1 of #289, finding 1).
    expect(tickingDuring).toBe(false);
    expect(ticker.started).toBe(true);
    expect(resolutions(container)).toEqual([2.5]);
    expect(freshTextResolutions()).toEqual([1.75]);
    // The text drawn once back at the screen resolution, before the next frame.
    expect(drawn).toHaveBeenCalledTimes(1);
    const [{ container: target, target: into }] = drawn.mock.calls[0] as unknown as [
      { container: Container; target: RenderTexture },
    ];
    expect(target).toBe(stage);
    expect([into.width, into.height, into.destroyed]).toEqual([1, 1, true]);
  });

  it('draws nothing again where every text is drawn at the export resolution already', async () => {
    const { container } = render(<PixiTextContent item={item} zoom={1} devicePixelRatio={1} />);
    const { renderer, render: drawn } = fakeRenderer();
    const extract = vi.fn(() => resolutions(container));
    const ticker = fakeTicker();
    expect(await withTextDrawnAt(renderer, new Container(), ticker, 1, extract)).toEqual([1]);
    expect(extract).toHaveBeenCalledTimes(1);
    expect(drawn).not.toHaveBeenCalled();
    expect(ticker.stop).not.toHaveBeenCalled();
  });

  // B99: on screen a text is placed on the grid of 100% (the device pixel
  // ratio), in an export on the export's. At 200% on a 1x display it is drawn
  // at 2, but placed on the grid of 1: an export at 2 draws it again, so the
  // file is the one an export at 2 makes from any other zoom.
  it('draws the text again where it is at the export resolution but placed on another grid', async () => {
    const { container } = render(<PixiTextContent item={item} zoom={2} devicePixelRatio={1} />);
    const { renderer, render: drawn } = fakeRenderer();
    const extract = vi.fn(() => resolutions(container));
    expect(await withTextDrawnAt(renderer, new Container(), fakeTicker(), 2, extract)).toEqual([2]);
    expect(drawn).toHaveBeenCalledTimes(1);
  });

  it('starts a ticker that was stopped before the export only when it was running', async () => {
    render(<PixiTextContent item={item} zoom={1} devicePixelRatio={1.5} />);
    const ticker = { ...fakeTicker(), started: false };
    await withTextDrawnAt(fakeRenderer().renderer, new Container(), ticker, 1, () => 'file');
    expect(ticker.start).not.toHaveBeenCalled();
  });

  // B48: Export > PNG, then Copy to clipboard during its round trip. The
  // second starts as the first puts its text back, here at a resolution of
  // its own, and finds the ticker already stopped.
  it('draws no frame until the last of two overlapping exports has put its text back', async () => {
    const { container } = render(<PixiTextContent item={item} zoom={1} devicePixelRatio={1.5} />);
    const ticker = fakeTicker();
    const renderer = fakeRenderer().renderer;
    const seen: Array<{ resolutions: number[]; ticking: boolean }> = [];
    const see = () => void seen.push({ resolutions: resolutions(container), ticking: ticker.started });
    let second: Promise<void> | undefined;

    await withTextDrawnAt(renderer, new Container(), ticker, 1, () => {
      see();
      second = Promise.resolve().then(() => withTextDrawnAt(renderer, new Container(), ticker, 2, see));
    });
    await second;

    // Each file drawn at its own resolution, with no frame drawn meanwhile.
    expect(seen).toEqual([
      { resolutions: [1], ticking: false },
      { resolutions: [2], ticking: false },
    ]);
    expect(ticker.started).toBe(true);
    expect(resolutions(container)).toEqual([1.5]);
  });

  it('puts the text back when the extract fails', async () => {
    const { container } = render(<PixiTextContent item={item} zoom={1} devicePixelRatio={1.5} />);
    const { renderer, render: drawn } = fakeRenderer();
    const ticker = fakeTicker();
    const failing = withTextDrawnAt(renderer, new Container(), ticker, 1, () => {
      throw new Error('extract failed');
    });
    await expect(failing).rejects.toThrow('extract failed');
    expect(resolutions(container)).toEqual([1.5]);
    expect(freshTextResolutions()).toEqual([1.75]);
    expect(drawn).toHaveBeenCalledTimes(1);
    expect(ticker.started).toBe(true);
  });

  it('fails the export, extracting nothing, when a text is not drawn in time, and puts the text back', async () => {
    const { container } = render(<PixiTextContent item={item} zoom={1} devicePixelRatio={1.5} />);
    // A text that never gets drawn at the export resolution.
    noteTextDrawn(stuck, { drawn: 1.5, grid: 1.5, screen: 1.5, screenGrid: 1.5 });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const extract = vi.fn(() => 'file');
    const ticker = fakeTicker();
    const exporting = withTextDrawnAt(fakeRenderer().renderer, new Container(), ticker, 1, extract, 50);

    await expect(exporting).rejects.toThrow(TextRedrawTimeout);
    await expect(exporting).rejects.toThrow(
      "Some text could not be drawn at the export's resolution within 0.05 s, so nothing was exported. Try again.",
    );
    expect(extract).not.toHaveBeenCalled();
    expect(resolutions(container)).toEqual([1.5]);
    expect(freshTextResolutions()).toEqual([1.75]);
    expect(ticker.started).toBe(true);
    warn.mockRestore();
  });

  // Review 1 of #289, suggestion 5: a Pixi upgrade that renames a pool's
  // field fails the export, before anything is changed, rather than freeing
  // nothing unseen.
  it("fails the export, changing nothing, when a Pixi pool's field it reads is missing", async () => {
    const { container } = render(<PixiTextContent item={item} zoom={1} devicePixelRatio={1.5} />);
    const pool = TexturePool as unknown as Record<string, unknown>;
    const lists = pool._texturePool;
    pool._texturePool = undefined;
    const ticker = fakeTicker();
    const extract = vi.fn(() => 'file');
    try {
      await expect(withTextDrawnAt(fakeRenderer().renderer, new Container(), ticker, 1, extract)).rejects.toThrow(
        "Pixi's _texturePool is missing or has changed shape",
      );
    } finally {
      pool._texturePool = lists;
    }
    expect(extract).not.toHaveBeenCalled();
    expect(ticker.stop).not.toHaveBeenCalled();
    expect(resolutions(container)).toEqual([1.5]);
  });

  it("frees the text textures Pixi's pool gained while the text was drawn for the export, and nothing else", async () => {
    render(<PixiTextContent item={item} zoom={1} devicePixelRatio={1.5} />);
    // Pixi's text textures are mipmapped (the stage's default); filters' scratch textures are not.
    const before = TexturePool.getOptimalTexture(16, 16, 1, false, true);
    TexturePool.returnTexture(before);
    const made: Texture[] = [];
    await withTextDrawnAt(fakeRenderer().renderer, new Container(), fakeTicker(), 1, () => {
      // As a text drawn for the export gives its texture back when it is drawn again,
      // and a filter its scratch texture, which it keeps listening to.
      for (const mipmapped of [true, false]) {
        const texture = TexturePool.getOptimalTexture(64, 64, 1, false, mipmapped);
        TexturePool.returnTexture(texture);
        made.push(texture);
      }
    });
    const [text, scratch] = made;
    expect(text.destroyed).toBe(true);
    expect(scratch.destroyed).toBe(false);
    expect(before.destroyed).toBe(false);
    expect(TexturePool.getOptimalTexture(16, 16, 1, false, true)).toBe(before);
    expect(TexturePool.getOptimalTexture(64, 64, 1, false, true)).not.toBe(text);
    expect(TexturePool.getOptimalTexture(64, 64, 1, false, false)).toBe(scratch);
  });
});
