/**
 * The proof kit's capture (docs/proof-kit.md): exports any rectangle of
 * the canvas at any pixel ratio through the export path Export > PNG takes
 * (`CanvasRendererHandle.exportToDataURL`), without the download; reads the
 * stage canvas as the screen shows it, overlays and all.
 *
 * The page offers it as `window.__BB_TEST__.proof`, in the test harness only
 * (`?bb-test=1`). It is a module of its own, registered by one hook in
 * `PixiCanvasScene`, so that the rest of the harness can change around it.
 */
import { useEffect } from 'react';
import type { ApplicationRef } from '@pixi/react';
import { Rectangle, type Container } from 'pixi.js';

import { parseFontSourceName } from '../../fonts/fontModel';
import { createPixiRendererHandle } from '../renderer/pixiRendererHandle';
import { extractStraightAlphaCanvas } from '../renderer/straightAlphaExtract';
import { getMaxTextureSize } from '../../geometry/rasterCaps';
import type { BBTestApi } from './canvasTestApi';
import { fontOutlinesSettled } from '../../text/fontOutlines';

/** An area of the canvas, in canvas px. */
export interface CaptureRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ExportCaptureApi {
  /**
   * `rect` exported at `pixelRatio` as a PNG data URL: what Export > PNG
   * writes for that area of the canvas. Refuses an area the GPU cannot hold.
   */
  capture(options: { rect: CaptureRect; pixelRatio: number }): Promise<string>;
  /**
   * What the screen shows, as a PNG data URL of the whole stage at the device
   * pixel ratio: the viewport's pan and zoom, the filters' on-screen branches
   * (clipped to the viewport, blur and shadow downsampled for the zoom) and
   * the editing overlays, none of which an export draws. Drawn into a texture
   * without multisampling, so edges the screen antialiases are hard here.
   */
  screen(): Promise<string>;
  /** The largest texture side the GPU takes. */
  maxTextureSize(): number;
  /**
   * The face a font file stands for, as the page lists it (`family weight
   * style`, such as `Barlow 400 normal`): what a capture requires to be loaded
   * for each bundled font a document names.
   */
  fontFaceOf(sourceName: string): string;
}

declare module './canvasTestApi' {
  interface BBTestApi {
    proof?: ExportCaptureApi;
  }
}

interface UseExportCaptureParams {
  /** Whether the page offers the capture: in the test harness only. */
  enabled: boolean;
  appRef: React.RefObject<ApplicationRef | null>;
  exportContainerRef: React.RefObject<Container | null>;
}

export function useExportCapture({ enabled, appRef, exportContainerRef }: UseExportCaptureParams): void {
  useEffect(() => {
    if (!enabled) return undefined;
    const handle = createPixiRendererHandle(appRef, exportContainerRef);

    const api: ExportCaptureApi = {
      async capture({ rect, pixelRatio }) {
        if (!(pixelRatio > 0) || !(rect.width > 0) || !(rect.height > 0)) {
          throw new Error(`proof kit: nothing to capture in ${JSON.stringify({ rect, pixelRatio })}`);
        }
        const largest = Math.ceil(Math.max(rect.width, rect.height) * pixelRatio);
        if (largest > getMaxTextureSize()) {
          throw new Error(`proof kit: ${largest} texels is more than the GPU's ${getMaxTextureSize()}`);
        }
        const dataUrl = await handle.exportToDataURL({
          x: rect.x,
          y: rect.y,
          contentWidth: rect.width,
          contentHeight: rect.height,
          pixelRatio,
          mimeType: 'image/png',
        });
        if (!dataUrl) throw new Error('proof kit: the renderer is not ready');
        return dataUrl;
      },
      async screen() {
        // As an export does: faked bold's outlines read from the font first.
        await fontOutlinesSettled();
        const app = appRef.current?.getApplication();
        if (!app?.renderer) throw new Error('proof kit: the renderer is not ready');
        // The whole stage, as it stands on the screen, into a texture of the
        // screen's size. Not the canvas itself: its drawing buffer is
        // multisampled, and there a filtered item's quad loses a few pixels
        // along its diagonal on some frames and not on others.
        const { width, height } = app.screen;
        return extractStraightAlphaCanvas(app.renderer, {
          target: app.stage,
          frame: new Rectangle(0, 0, width, height),
          resolution: app.renderer.resolution,
        }).toDataURL('image/png');
      },
      maxTextureSize: getMaxTextureSize,
      fontFaceOf(sourceName) {
        const { family, weight, style } = parseFontSourceName(sourceName);
        return `${family} ${weight} ${style}`;
      },
    };

    window.__BB_TEST__ = { ...window.__BB_TEST__, proof: api } satisfies BBTestApi;
    return () => {
      const current = window.__BB_TEST__;
      if (!current) return;
      delete current.proof;
      if (Object.keys(current).length === 0) delete window.__BB_TEST__;
    };
  }, [enabled, appRef, exportContainerRef]);
}
