import type { ApplicationRef } from '@pixi/react';
import { Container, EventBoundary, Rectangle } from 'pixi.js';

import { imagesSettled } from './items/pendingImages';
import { showTextLayers } from './items/combinedTextPicture';
import { fontOutlinesSettled } from '../../text/fontOutlines';
import { configureZoomScaledFilters } from './filters/zoomScaledFilters';
import { withRastersDrawnFor } from './items/exportRasters';
import type { StageHandle } from '../interaction/stageTypes';
import { extractStraightAlphaCanvas } from './straightAlphaExtract';
import { exportTextResolutionFor, withTextDrawnAt } from './exportTextRedraw';
import { leavingNoRenderGroup } from './leavingNoRenderGroup';
import { whenDocumentDrawn } from './drawnDocument';
import { useEditorStore } from '../../state/store';

/** A frame takes this long at most, for whoever waits for one: a hidden tab draws none. */
const FRAME_TIMEOUT_MS = 100;

const NOT_READY = 'The canvas is not ready.';
const NOT_DRAWN = 'The canvas has not drawn the latest change yet. Try again in a moment.';

/** Wait for `count` animation frames, or as long as they should take where none come. */
async function nextFrames(count: number): Promise<void> {
  for (let i = 0; i < count; i += 1) {
    await new Promise<void>((resolve) => {
      const timeout = setTimeout(resolve, FRAME_TIMEOUT_MS);
      requestAnimationFrame(() => {
        clearTimeout(timeout);
        resolve();
      });
    });
  }
}

/**
 * The stage's handle, backed by a PixiJS Application.
 *
 * The appRef is read lazily — the Application may still be initializing when
 * this handle is first created, but it will be ready before any user interaction.
 *
 * exportContainerRef points to the Container that wraps only the exportable
 * content (background + items, no overlays/guides).
 */
export function createStageHandle(
  appRef: React.RefObject<ApplicationRef | null>,
  exportContainerRef: React.RefObject<Container | null>,
): StageHandle {
  return {
    getSceneRoot() {
      return appRef.current?.getApplication()?.stage ?? null;
    },

    pickSceneNode({ x, y }) {
      // A boundary of its own, rooted at the stage: the event system's own
      // has no root until Pixi handles its first pointer event, which comes
      // after the harness asks (it listens first), and asking must not
      // change what Pixi does with the event.
      const stage = appRef.current?.getApplication()?.stage;
      return stage ? (new EventBoundary(stage).hitTest(x, y) ?? null) : null;
    },

    getCanvasElement() {
      return appRef.current?.getCanvas() ?? null;
    },

    async exportToCanvas({ x, y, contentWidth, contentHeight, pixelRatio, afterChange, screenPictures }) {
      // The scene may not have drawn a change made just before (B45), or a
      // font registered just before (B47): wait for it first, then for the
      // images and outlines drawing it asked for. Each wait for the scene has
      // its own deadline (B49): images or contours slow to load leave the
      // scene its full time to draw what they brought.
      if (!appRef.current?.getApplication()?.renderer) throw new Error(NOT_READY);
      const editorDocument = () => useEditorStore.getState().editor.document;
      const drawn = () => whenDocumentDrawn(editorDocument(), editorDocument);
      if (!(await drawn())) throw new Error(NOT_DRAWN);

      // The outline of faked bold is drawn from the font's contours once they
      // have been read (`vectorTextOutline`), and by the browser's own stroke
      // until then: an export waits for the reading, and for the scene to
      // have drawn the outlines (B47). An image still loading draws a
      // placeholder box in its place (`imageStore`), so the export waits
      // for those too, and two frames for the canvas to have taken the images
      // in, as it does after images tried again just before (`afterChange`).
      const waitedForImages = await imagesSettled();
      if ((await fontOutlinesSettled()) && !(await drawn())) throw new Error(NOT_DRAWN);
      if (waitedForImages || afterChange) await nextFrames(2);

      const app = appRef.current?.getApplication();
      const exportContainer = exportContainerRef.current;
      if (!app?.renderer || !exportContainer) throw new Error(NOT_READY);

      // The extract draws the export container at 1:1 with no viewport pan or
      // zoom, but Pixi places each filter's working area with the filtered
      // object's on-screen transform, and the item layer scales filter
      // settings (blur strength, shadow offset) by the zoom. Left alone, a
      // blurred or shadowed item comes out cropped to its on-screen size,
      // moved by the pan, and blurred by a zoom-dependent amount. So for the
      // duration of the (synchronous) extract, take the viewport transform off
      // the ancestors and set the filters for a zoom of 1, and for a file: on
      // screen they cover only what is in view. Nothing is drawn to the screen
      // in between. Text is drawn from its own layers, not the one picture
      // of them the screen shows below 100% (B26): a file is the same at every zoom.
      // And the container is left no render group (B67).
      const extract = () => {
        const restoreViewport = neutralizeAncestorTransforms(exportContainer);
        configureZoomScaledFilters(exportContainer, 1, pixelRatio, 'export');
        const restoreTextPictures = showTextLayers();
        try {
          // A canvas of its own, which the caller encodes after the scene is
          // put back: encoding a large picture takes a while (B88).
          const read = () =>
            leavingNoRenderGroup(exportContainer, () =>
              extractStraightAlphaCanvas(app.renderer, {
                target: exportContainer,
                frame: new Rectangle(x, y, contentWidth, contentHeight),
                resolution: pixelRatio,
              }),
            );
          // Generators and SVG images drawn for the export's resolution, not
          // the screen's zoom (B104); a preview takes the screen's.
          return screenPictures ? read() : withRastersDrawnFor(exportContainer, pixelRatio, read);
        } finally {
          restoreTextPictures();
          const zoom = restoreViewport();
          configureZoomScaledFilters(exportContainer, zoom, app.renderer.resolution, 'screen');
        }
      };
      // And its text drawn at the file's resolution, not the screen's (B3),
      // then put back; a preview takes the screen's.
      if (screenPictures) return extract();
      return withTextDrawnAt(app.renderer, exportContainer, app.ticker, exportTextResolutionFor(pixelRatio), extract);
    },
  };
}

/**
 * Reset the position and scale of every ancestor of `container`, so its world
 * transform equals its own. Returns a function that puts them back and reports
 * the zoom (combined ancestor scale) that was in effect.
 */
function neutralizeAncestorTransforms(container: Container): () => number {
  const saved: Array<{ node: Container; x: number; y: number; scaleX: number; scaleY: number }> = [];
  let zoom = 1;
  for (let node = container.parent; node; node = node.parent) {
    saved.push({ node, x: node.x, y: node.y, scaleX: node.scale.x, scaleY: node.scale.y });
    zoom *= node.scale.x;
    node.position.set(0, 0);
    node.scale.set(1, 1);
  }
  return () => {
    for (const { node, x, y, scaleX, scaleY } of saved) {
      node.position.set(x, y);
      node.scale.set(scaleX, scaleY);
    }
    return zoom;
  };
}
