import type { ApplicationRef } from '@pixi/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useEditorStore } from '../../state/store';
import { DOCUMENT_DRAWN_WAIT_MS, noteDrawnDocument } from './drawnDocument';
import { beginImageLoad } from './items/pendingImages';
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

function exportOf(handle: ReturnType<typeof createStageHandle>) {
  let settled = false;
  const exporting = handle
    .exportToDataURL({
      x: 0,
      y: 0,
      contentWidth: 10,
      contentHeight: 10,
      pixelRatio: 1,
      mimeType: 'image/png',
      afterChange: false,
      screenText: false,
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
});
