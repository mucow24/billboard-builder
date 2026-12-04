import { describe, expect, it } from 'vitest';

import { beginImageLoad } from '../pendingImages';
import { createPixiRendererHandle } from './pixiRendererHandle';

describe('createPixiRendererHandle', () => {
  it('picks nothing, and throws nothing, before the renderer has started', () => {
    const handle = createPixiRendererHandle({ current: null }, { current: null });
    expect(handle.getSceneRoot()).toBeNull();
    expect(handle.pickSceneNode({ x: 20, y: 20 })).toBeNull();
  });

  it('reads the canvas for an export only once no image is loading', async () => {
    // With no application to read, the export rejects ("The canvas is not
    // ready.") as soon as it gets past its waits: when it settles says whether
    // it waited.
    const handle = createPixiRendererHandle({ current: null }, { current: null });
    const settleLoad = beginImageLoad();

    let exported = false;
    const exporting = handle
      .exportToDataURL({ contentWidth: 10, contentHeight: 10, pixelRatio: 1 })
      .finally(() => {
        exported = true;
      });

    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(exported).toBe(false);

    settleLoad();
    await expect(exporting).rejects.toThrow('The canvas is not ready.');
  });
});
