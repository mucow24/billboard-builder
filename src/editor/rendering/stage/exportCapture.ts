/**
 * The proof kit's capture (docs/proof-kit.md): exports any rectangle of
 * the canvas at any pixel ratio through the export path Export > PNG takes
 * (`CanvasRendererHandle.exportToDataURL`), without the download; reads the
 * stage canvas as the screen shows it, overlays and all; and draws a
 * text item's Pixi texts with Pixi's generator for the third command
 * (`textCellRaster`).
 *
 * The page offers it as `window.__BB_TEST__.proof`, in the test harness only
 * (`?bb-test=1`). It is a module of its own, registered by one hook in
 * `PixiCanvasScene`, so that the rest of the harness can change around it.
 */
import { useEffect, useRef } from 'react';
import type { ApplicationRef } from '@pixi/react';
import { Graphics, Rectangle, Sprite, Text, type Container } from 'pixi.js';

import type { CanvasItem, TextCanvasItem } from '../../document/documentTypes';
import { parseFontSourceName } from '../../fonts/fontModel';
import { createPixiRendererHandle } from '../renderer/pixiRendererHandle';
import { extractStraightAlphaCanvas } from '../renderer/straightAlphaExtract';
import { getMaxTextureSize } from '../../geometry/rasterCaps';
import type { BBTestApi } from './canvasTestApi';
import { plugInName, rasteriseTextCell } from './proofPlugIn';
import { fontOutlinesSettled } from '../../text/fontOutlines';
import { RICH_TEXT_SHADOW_LABEL } from './richTextShadow';
import { pairOnOneGrid, pixiGeneratorRasteriser, type TextCellPair, type TextCellInput } from './textCellRaster';

/** An area of the canvas, in canvas px. */
export interface CaptureRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** One text item, drawn by Pixi's generator and by the plug-in, ready to compare. */
export interface TextCellCapture extends TextCellPair {
  /** Which rasteriser drew `ours`: the plug-in's name, or Pixi's generator. */
  oursName: string;
  /** The resolution the stage asked for, and the one each Pixi text has after the clamp. */
  requestedResolution: number;
  textResolutions: number[];
  /** What else the item draws, which neither side has: sprites and graphics. */
  notCompared: string[];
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
  /** The text item `itemId` drawn by both rasterisers (see `textCellRaster`). */
  textCell(itemId: string): Promise<TextCellCapture>;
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
  items: readonly CanvasItem[];
  /** The zoom text is rasterised for (`useSettledZoom`), and the device pixel ratio. */
  rasterZoom: number;
  devicePixelRatio: number;
}

function textCellInput(
  container: Container | null,
  items: readonly CanvasItem[],
  itemId: string,
  requestedResolution: number,
): { input: TextCellInput; notCompared: string[] } {
  const item = items.find((candidate): candidate is TextCanvasItem => candidate.id === itemId && candidate.kind === 'text');
  const itemContainer = container?.getChildByLabel(itemId, true);
  if (!item || !itemContainer) throw new Error(`proof kit: no text item "${itemId}" on the stage`);
  const texts = itemContainer.children.filter((child): child is Text => child instanceof Text);
  // Tagged text's shadow is a sprite of its own, under every fragment: part of the text.
  const images = itemContainer.children.filter(
    (child): child is Sprite => child instanceof Sprite && child.label === RICH_TEXT_SHADOW_LABEL,
  );
  return {
    input: {
      item,
      requestedResolution,
      pixiTexts: texts.map((text) => ({
        text: text.text,
        style: text.style,
        x: text.x,
        y: text.y,
        alpha: text.alpha,
        resolution: text.resolution,
      })),
      pixiImages: images.map((sprite) => ({
        canvas: sprite.texture.source.resource as HTMLCanvasElement,
        x: sprite.x,
        y: sprite.y,
        alpha: sprite.alpha,
        resolution: sprite.texture.source.resolution,
      })),
    },
    notCompared: itemContainer.children
      .filter((child) => !(child instanceof Text) && !images.includes(child as Sprite))
      .map((child) => (child instanceof Sprite ? 'sprite' : child instanceof Graphics ? 'graphics' : 'container')),
  };
}

export function useExportCapture({
  enabled,
  appRef,
  exportContainerRef,
  items,
  rasterZoom,
  devicePixelRatio,
}: UseExportCaptureParams): void {
  const latest = useRef({ items, rasterZoom, devicePixelRatio });
  latest.current = { items, rasterZoom, devicePixelRatio };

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
      async textCell(itemId) {
        const { items: current, rasterZoom: zoom, devicePixelRatio: ratio } = latest.current;
        const requestedResolution = Math.max(1, zoom) * ratio;
        const { input, notCompared } = textCellInput(exportContainerRef.current, current, itemId, requestedResolution);
        const pixi = pixiGeneratorRasteriser(input);
        const ours = await (rasteriseTextCell ?? pixiGeneratorRasteriser)(input);
        return {
          ...pairOnOneGrid(pixi, ours),
          oursName: rasteriseTextCell ? (plugInName ?? 'plug-in') : 'pixi-generator',
          requestedResolution,
          textResolutions: input.pixiTexts.map((text) => text.resolution),
          notCompared,
        };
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
