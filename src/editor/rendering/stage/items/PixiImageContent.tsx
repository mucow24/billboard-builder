import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { CanvasSource, Graphics, Texture } from 'pixi.js';

import { getMaxTextureSize } from '../../../geometry/rasterCaps';
import type { ImageCanvasItem } from '../../../document/documentTypes';
import { getImageNodePresentation } from '../../../geometry/imagePresentation';
import { getRenderBox } from '../../../geometry/renderBox';
import { buildImageAdjustmentFilters } from './imageAdjustmentFilters';
import { useImageElement } from './useImageElement';
import { useSvgImageCanvas } from './useSvgImageCanvas';
import { computeSvgPixelScale } from './svgRasterScale';

// ---------------------------------------------------------------------------
// Image content component (uses hooks for async image loading + masking)
// ---------------------------------------------------------------------------

export const PixiImageContent = memo(function PixiImageContent({
  item,
  zoom,
  devicePixelRatio,
  adjustmentsOnItem = false,
}: {
  item: ImageCanvasItem;
  /** The zoom an SVG source is rasterised for (see `useSettledZoom`). */
  zoom: number;
  /**
   * The window's current device pixel ratio (see `useDevicePixelRatio`), which
   * an SVG source and the colour adjustments are rasterised for too.
   */
  devicePixelRatio: number;
  /**
   * The item's container applies the colour adjustments, ahead of its blur
   * and shadow filters (see `itemFilters`): the sprite gets none here.
   */
  adjustmentsOnItem?: boolean;
}) {
  const imageElement = useImageElement(item.src);
  const [maskNode, setMaskNode] = useState<Graphics | null>(null);

  const renderBox = useMemo(
    () => getRenderBox(item),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on the specific fields getRenderBox reads
    [item.x, item.y, item.width, item.height, item.scaleX, item.scaleY],
  );

  const presentation = useMemo(
    () => getImageNodePresentation(item.sourceTransform, item.mirrorHorizontal),
    [item.sourceTransform, item.mirrorHorizontal],
  );

  // SVG sources are vector data: instead of sampling the natural-size <img>
  // raster (blurry once stretched or zoomed), redraw them onto a canvas at the
  // resolution the current presentation needs.
  const isSvgSource = item.mimeType === 'image/svg+xml';
  const svgPixelScale = useMemo(
    () =>
      isSvgSource
        ? computeSvgPixelScale({
            originalWidth: item.originalWidth,
            originalHeight: item.originalHeight,
            presentationWidth: presentation.width,
            presentationHeight: presentation.height,
            zoom,
            devicePixelRatio,
            maxTextureSize: getMaxTextureSize(),
          })
        : 0,
    [isSvgSource, item.originalWidth, item.originalHeight, presentation.width, presentation.height, zoom, devicePixelRatio],
  );
  const svgCanvas = useSvgImageCanvas(
    isSvgSource ? imageElement : null,
    item.originalWidth * svgPixelScale,
    item.originalHeight * svgPixelScale,
  );

  const texture = useMemo(() => {
    // Each SVG raster is a fresh private canvas, so build its texture
    // directly instead of going through Texture.from's global cache.
    if (svgCanvas) return new Texture({ source: new CanvasSource({ resource: svgCanvas }) });
    return imageElement ? Texture.from(imageElement) : Texture.EMPTY;
  }, [svgCanvas, imageElement]);

  // SVG raster textures are replaced wholesale on every scale change —
  // destroy the superseded ones or their GPU memory accumulates. (The
  // imageElement fallback textures come from Texture.from's shared cache and
  // must NOT be destroyed here.)
  useEffect(() => {
    if (!svgCanvas || texture === Texture.EMPTY) return;
    return () => {
      texture.destroy(true);
    };
  }, [texture, svgCanvas]);

  const adjustmentFilters = useMemo(() => {
    if (adjustmentsOnItem) return undefined;
    const filters = buildImageAdjustmentFilters(item.adjustments);
    if (!filters) return undefined;
    // Match filter resolution to displayed size so color-corrected pixels
    // stay sharp on zoom-in. Cap at 2× so the FBO doesn't exceed the GPU's
    // max texture size on large items at extreme zoom (clipping shows up as
    // rectangular edges on filtered output).
    const filterResolution = Math.min(2, Math.max(1, zoom)) * devicePixelRatio;
    for (const f of filters) f.resolution = filterResolution;
    return filters;
  }, [adjustmentsOnItem, item.adjustments, zoom, devicePixelRatio]);

  const drawClipMask = useCallback(
    (g: Graphics) => {
      g.clear();
      g.rect(0, 0, renderBox.width, renderBox.height);
      g.fill(0xffffff);
    },
    [renderBox.width, renderBox.height],
  );

  if (!imageElement) {
    // Placeholder while loading.
    const drawPlaceholder = (g: Graphics) => {
      g.clear();
      g.rect(0, 0, renderBox.width, renderBox.height);
      g.fill({ color: 0x334455, alpha: 0.3 });
      g.stroke({ color: 0x5588aa, alpha: 0.5, width: 1 });
    };
    return <pixiGraphics draw={drawPlaceholder} eventMode="none" />;
  }

  return (
    <>
      <pixiGraphics ref={setMaskNode} draw={drawClipMask} eventMode="none" />
      {/* The mirror flip lives on a wrapper's scale, never in a negative sprite
          width: Pixi's width setter keeps the sign the scale already has, so a
          sprite that was once given a negative width stays flipped when the
          width turns positive again, and lands outside the clip mask. */}
      <pixiContainer
        x={presentation.x}
        y={presentation.y}
        rotation={(presentation.rotation * Math.PI) / 180}
        scale={{ x: presentation.scaleX, y: 1 }}
        eventMode="none"
      >
        <pixiSprite
          texture={texture}
          width={presentation.width}
          height={presentation.height}
          filters={adjustmentFilters}
          mask={maskNode}
          eventMode="none"
        />
      </pixiContainer>
    </>
  );
});
