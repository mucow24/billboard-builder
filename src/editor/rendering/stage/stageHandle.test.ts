import type { ApplicationRef } from '@pixi/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useEditorStore } from '../../state/store';
import { DOCUMENT_DRAWN_WAIT_MS, noteDrawnDocument } from './drawnDocument';
import { beginImageLoad } from './items/pendingImages';
import { createStageHandle } from './stageHandle';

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
});
