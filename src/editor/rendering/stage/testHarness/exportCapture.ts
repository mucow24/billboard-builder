/**
 * The proof kit's capture (docs/proof-kit.md): exports any rectangle of
 * the canvas at any pixel ratio through the export path Export > PNG takes
 * (`StageHandle.exportToDataURL`), without the download; reads the
 * stage canvas as the screen shows it, overlays and all.
 *
 * The page offers it as `window.__BB_TEST__.proof`, in the test harness only
 * (`?bb-test=1`). It is a module of its own, registered by one hook in
 * `SceneProbes`, so that the rest of the harness can change around it; only
 * a build that holds the harness has it.
 */
import { useEffect } from 'react';
import type { ApplicationRef } from '@pixi/react';
import { Rectangle, type Container } from 'pixi.js';

import { parseFontSourceName } from '../../../fonts/fontModel';
import { createStageHandle } from '../stageHandle';
import { extractStraightAlphaCanvas } from '../straightAlphaExtract';
import { getMaxTextureSize } from '../../../geometry/rasterCaps';
import type { BBTestApi } from './canvasTestApi';
import { fontOutlinesSettled } from '../../../text/fontOutlines';
import { whenDocumentDrawn } from '../drawnDocument';
import { useEditorStore } from '../../../state/store';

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
   * with the canvas's own multisampling (Pixi's extract takes the view's
   * antialiasing). On the NVIDIA card it therefore flickers along quad
   * diagonals on its own, by amounts that differ from the screen's
   * (docs/reviews/b6-shimmer-measurement.md).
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
  appRef: React.RefObject<ApplicationRef | null>;
  exportContainerRef: React.RefObject<Container | null>;
}

export function useExportCapture({ appRef, exportContainerRef }: UseExportCaptureParams): void {
  useEffect(() => {
    const handle = createStageHandle(appRef, exportContainerRef);

    const api: ExportCaptureApi = {
      async capture({ rect, pixelRatio }) {
        if (!(pixelRatio > 0) || !(rect.width > 0) || !(rect.height > 0)) {
          // scripts/check-bundle.mjs looks for a part of this text to prove a build holds this module or does not.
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
          afterChange: false,
          screenText: false,
        });
        if (!dataUrl) throw new Error('proof kit: the renderer is not ready');
        return dataUrl;
      },
      async screen() {
        // As an export does: the scene drawn with the document, then faked
        // bold's outlines read from the font and drawn too (B47, B51).
        const editorDocument = () => useEditorStore.getState().editor.document;
        const drawn = () => whenDocumentDrawn(editorDocument(), editorDocument);
        if (!(await drawn()) || ((await fontOutlinesSettled()) && !(await drawn()))) {
          throw new Error('proof kit: the scene has not drawn the document');
        }
        const app = appRef.current?.getApplication();
        if (!app?.renderer) throw new Error('proof kit: the renderer is not ready');
        // The whole stage, as it stands on the screen, into a texture of the
        // screen's size. The texture is multisampled like the canvas, so on
        // the NVIDIA card the diagonals of textured quads differ from one
        // readback to the next here too (docs/reviews/b6-shimmer-measurement.md).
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
  }, [appRef, exportContainerRef]);
}
