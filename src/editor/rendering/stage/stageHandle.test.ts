import type { ApplicationRef } from '@pixi/react';
import { render } from '@testing-library/react';
import { Container, RendererType } from 'pixi.js';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createTextItem } from '../../document/documentDefaults';
import { useEditorStore } from '../../state/store';
import { DOCUMENT_DRAWN_WAIT_MS, noteDrawnDocument } from './drawnDocument';
import { beginImageLoad } from './items/pendingImages';
import { PixiTextContent } from './items/PixiTextContent';
import { createStageHandle } from './stageHandle';

/**
 * Contour reads, as the export sees them: `read` under way, if any, and the
 * contours' version, which a read that finishes moves on (B49).
 */
const outlines = vi.hoisted(() => ({ read: null as Promise<void> | null, version: 0 }));
vi.mock(import('../../text/fontOutlines'), async (importOriginal) => ({
  ...(await importOriginal()),
  fontOutlinesVersion: () => outlines.version,
  fontOutlinesSettled: async () => {
    if (!outlines.read) return false;
    await outlines.read;
    return true;
  },
}));

/** The swap of generators' and SVG images' pictures for an export's (B104), watched. */
const rasters = vi.hoisted(() => ({ calls: [] as number[] }));
vi.mock(import('./items/exportRasters'), async (importOriginal) => {
  const original = await importOriginal();
  return {
    ...original,
    withRastersDrawnFor: (container, resolution, extract) => {
      rasters.calls.push(resolution);
      return original.withRastersDrawnFor(container, resolution, extract);
    },
  };
});

/** A contour read under way, until `finish` (which `drawnMeanwhile` has the scene draw before the export hears of it). */
function contourRead() {
  let finish!: (drawnMeanwhile?: object) => void;
  outlines.read = new Promise<void>((resolve) => {
    finish = (drawnMeanwhile) => {
      outlines.version += 1;
      if (drawnMeanwhile) noteDrawnDocument(drawnMeanwhile);
      outlines.read = null;
      resolve();
    };
  });
  return finish;
}

/**
 * A handle whose renderer has started but which has no export container: an
 * export rejects ("The canvas is not ready.") as soon as it gets past its
 * waits, so when it settles says whether it waited.
 */
function startedHandle() {
  const app = { getApplication: () => ({ renderer: {} }), getCanvas: () => null } as unknown as ApplicationRef;
  return createStageHandle({ current: app }, { current: null });
}

/**
 * A renderer that does to what it is asked to draw what Pixi's does
 * (`AbstractRenderer.render`): makes it a render group, and leaves it one.
 */
function pixiLikeRenderer() {
  const render = vi.fn(({ container }: { container: Container }) => container.enableRenderGroup());
  const pixels = vi.fn(({ target }: { target: Container }) => {
    target.enableRenderGroup();
    return { pixels: new Uint8ClampedArray(4), width: 1, height: 1 };
  });
  return { type: RendererType.WEBGL, resolution: 1, render, extract: { pixels } };
}

/**
 * A handle on a stage as the scene builds it: the stage, a render group as
 * Pixi's own is from its first frame, the viewport in it, and in that the
 * export container, which is none.
 */
function sceneHandle(renderer = pixiLikeRenderer()) {
  const stage = new Container();
  stage.enableRenderGroup();
  const exportContainer = stage.addChild(new Container()).addChild(new Container());
  const ticker = {
    started: true,
    stop: () => void (ticker.started = false),
    start: () => void (ticker.started = true),
  };
  const app = { getApplication: () => ({ renderer, ticker, stage }), getCanvas: () => null } as unknown as ApplicationRef;
  return { handle: createStageHandle({ current: app }, { current: exportContainer }), exportContainer, renderer };
}

function exportOf(handle: ReturnType<typeof createStageHandle>, { screenPictures = false } = {}) {
  let settled = false;
  const exporting = handle
    .exportToCanvas({
      x: 0,
      y: 0,
      contentWidth: 10,
      contentHeight: 10,
      pixelRatio: 1,
      afterChange: false,
      screenPictures,
    })
    .finally(() => {
      settled = true;
    });
  return { exporting, settled: () => settled };
}

const editorDocument = () => useEditorStore.getState().editor.document;

describe('createStageHandle', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('picks nothing, and throws nothing, before the renderer has started', async () => {
    const handle = createStageHandle({ current: null }, { current: null });
    expect(handle.getSceneRoot()).toBeNull();
    expect(handle.pickSceneNode({ x: 20, y: 20 })).toBeNull();
    // An export says so at once, without waiting for the canvas to draw.
    await expect(exportOf(handle).exporting).rejects.toThrow('The canvas is not ready.');
  });

  it('reads the canvas for an export only once no image is loading', async () => {
    noteDrawnDocument(editorDocument());
    const settleLoad = beginImageLoad();
    const { exporting, settled } = exportOf(startedHandle());

    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(settled()).toBe(false);

    settleLoad();
    await expect(exporting).rejects.toThrow('The canvas is not ready.');
  });

  it('reads the canvas only once the scene has drawn the document the editor held when the export started (B45)', async () => {
    const before = editorDocument();
    noteDrawnDocument(before);
    useEditorStore.setState((state) => ({ editor: { ...state.editor, document: { ...before, name: 'Changed' } } }));
    const changed = editorDocument();
    const { exporting, settled } = exportOf(startedHandle());

    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(settled()).toBe(false);

    noteDrawnDocument(changed);
    await expect(exporting).rejects.toThrow('The canvas is not ready.');
  });

  it('refuses the export, with why, when the scene has not drawn the document within 10 s (B45)', async () => {
    vi.useFakeTimers();
    noteDrawnDocument({});
    const { exporting, settled } = exportOf(startedHandle());
    const refused = expect(exporting).rejects.toThrow('The canvas has not drawn the latest change yet. Try again in a moment.');

    await vi.advanceTimersByTimeAsync(DOCUMENT_DRAWN_WAIT_MS - 1);
    expect(settled()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await refused;
  });

  // B49: contour reads that take the whole 10 s leave the scene its own time
  // to draw what they read, and the export is not refused when it has.
  it('goes through when the scene had drawn the contours read by the time a slow read ends (B49 a)', async () => {
    vi.useFakeTimers();
    const shown = editorDocument();
    noteDrawnDocument(shown);
    const finishRead = contourRead();
    const { exporting } = exportOf(startedHandle());
    const answered = expect(exporting).rejects.toThrow('The canvas is not ready.');

    await vi.advanceTimersByTimeAsync(DOCUMENT_DRAWN_WAIT_MS);
    finishRead(shown);
    await vi.advanceTimersByTimeAsync(1);
    await answered;
  });

  it('goes through when the scene draws the contours read just after a slow read ends (B49 b)', async () => {
    vi.useFakeTimers();
    const shown = editorDocument();
    noteDrawnDocument(shown);
    const finishRead = contourRead();
    const { exporting, settled } = exportOf(startedHandle());
    const answered = expect(exporting).rejects.toThrow('The canvas is not ready.');

    await vi.advanceTimersByTimeAsync(DOCUMENT_DRAWN_WAIT_MS);
    finishRead();
    await vi.advanceTimersByTimeAsync(5);
    expect(settled()).toBe(false);
    noteDrawnDocument(shown);
    await answered;
  });

  it('refuses the export 10 s after a slow read ends when the scene never draws what it read (B49)', async () => {
    vi.useFakeTimers();
    noteDrawnDocument(editorDocument());
    const finishRead = contourRead();
    const { exporting, settled } = exportOf(startedHandle());
    const refused = expect(exporting).rejects.toThrow('The canvas has not drawn the latest change yet. Try again in a moment.');

    await vi.advanceTimersByTimeAsync(DOCUMENT_DRAWN_WAIT_MS);
    finishRead();
    await vi.advanceTimersByTimeAsync(DOCUMENT_DRAWN_WAIT_MS - 1);
    expect(settled()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await refused;
  });

  // B67: Pixi makes a render group of whatever it is asked to draw, and leaves
  // it one. The screen draws a render group another way (its transform applied
  // by the GPU, not worked into the vertices), which a software renderer shows:
  // the edges of text a level or two off from the first export on.
  describe('the export container after an export (B67)', () => {
    // React schedules a text's renders as in the browser, and the export waits
    // for them itself (`exportTextRedraw.test.tsx`).
    const actEnvironment = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    let wasActEnvironment: boolean | undefined;
    beforeEach(() => {
      wasActEnvironment = actEnvironment.IS_REACT_ACT_ENVIRONMENT;
      actEnvironment.IS_REACT_ACT_ENVIRONMENT = false;
      noteDrawnDocument(editorDocument());
    });
    afterEach(() => {
      actEnvironment.IS_REACT_ACT_ENVIRONMENT = wasActEnvironment;
      vi.restoreAllMocks();
    });

    it('is no render group, the file drawn from the text the screen shows', async () => {
      const { handle, exportContainer, renderer } = sceneHandle();

      expect(await exportOf(handle, { screenPictures: true }).exporting).toBeInstanceOf(HTMLCanvasElement);

      expect(renderer.extract.pixels).toHaveBeenCalledTimes(1);
      expect(exportContainer.isRenderGroup).toBe(false);
    });

    it('is no render group, its text drawn again for the file and back for the screen', async () => {
      // A text the screen draws at 1.5, which the file wants at 1.
      const item = createTextItem({ text: 'Hello', fontFamily: 'Content Sans', fill: '#112233' });
      render(createElement(PixiTextContent, { item, zoom: 1, devicePixelRatio: 1.5 }));
      const { handle, exportContainer, renderer } = sceneHandle();

      expect(await exportOf(handle).exporting).toBeInstanceOf(HTMLCanvasElement);

      // The put-back draws the container once more, after the file was read.
      expect(renderer.render).toHaveBeenCalledTimes(1);
      expect(renderer.render.mock.calls[0][0].container).toBe(exportContainer);
      expect(exportContainer.isRenderGroup).toBe(false);
    });

    it('draws generators and SVG images again for a file, and takes the screen\'s for a preview (B104)', async () => {
      const { handle } = sceneHandle();
      rasters.calls = [];

      await exportOf(handle, { screenPictures: true }).exporting;
      expect(rasters.calls, 'a preview').toEqual([]);

      await exportOf(handle).exporting;
      expect(rasters.calls, 'a file').toEqual([1]);
    });

    it('is no render group when the canvas could not be read', async () => {
      const renderer = pixiLikeRenderer();
      renderer.extract.pixels.mockImplementationOnce(({ target }) => {
        target.enableRenderGroup();
        throw new Error('The graphics context was lost.');
      });
      const { handle, exportContainer } = sceneHandle(renderer);

      await expect(exportOf(handle, { screenPictures: true }).exporting).rejects.toThrow('The graphics context was lost.');

      expect(exportContainer.isRenderGroup).toBe(false);
    });

    it('is the render group it was before', async () => {
      const { handle, exportContainer } = sceneHandle();
      exportContainer.enableRenderGroup();

      await exportOf(handle, { screenPictures: true }).exporting;

      expect(exportContainer.isRenderGroup).toBe(true);
    });
  });
});
