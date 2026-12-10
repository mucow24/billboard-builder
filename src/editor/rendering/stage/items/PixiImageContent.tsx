import { memo, useCallback, useMemo, useState } from 'react';
import { Graphics, Texture, type Sprite } from 'pixi.js';

import { getMaxTextureSize } from '../../../geometry/rasterCaps';
import type { ImageCanvasItem } from '../../../document/documentTypes';
import { getImageNodePresentation } from '../../../geometry/imagePresentation';
import { getRenderBox } from '../../../geometry/renderBox';
import { useFrameFor } from '../drawOnChange';
import { buildImageAdjustmentFilters } from './imageAdjustmentFilters';
import { imageTextureOf, useLoadedImage } from './imageStore';
import { drawImagePlaceholder } from './imagePlaceholder';
import { rasteriseSvgImage } from './svgRaster';
import { useCanvasTexture } from './useCanvasTexture';
import { computeSvgPixelScale } from './svgRasterScale';
import { useExportRaster } from './exportRasters';

/** An image item's picture, clipped to its box, or a placeholder while it loads or once it has failed. */

export const PixiImageContent = memo(function PixiImageContent({
  item,
  zoom,
  devicePixelRatio,
  adjustmentsOnItem = false,
}: {
  item: ImageCanvasItem;
  /** The zoom an SVG source is rasterised for, and the broken-image marker drawn for (see `useSettledZoom`). */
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
  const image = useLoadedImage(item.src);
  const imageElement = image.status === 'ready' ? image.element : null;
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
  // Each raster is a new canvas, with a texture of its own (`useCanvasTexture`).
  const svgPixelWidth = item.originalWidth * svgPixelScale;
  const svgPixelHeight = item.originalHeight * svgPixelScale;
  const svgTexture = useCanvasTexture(
    () => (isSvgSource && imageElement ? rasteriseSvgImage(imageElement, svgPixelWidth, svgPixelHeight) : null),
    [isSvgSource, imageElement, svgPixelWidth, svgPixelHeight],
  );

  // A raster image's texture is the image store's, shared by every item that shows it.
  const rasterTexture = useMemo(
    () => (!isSvgSource && imageElement ? imageTextureOf(item.src) : null),
    [isSvgSource, imageElement, item.src],
  );
  const texture = svgTexture ?? rasterTexture ?? Texture.EMPTY;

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
  // Pixi does not record one list of filters given in place of another.
  useFrameFor(adjustmentFilters);

  // An export draws an SVG source again for its own resolution (B104), as a
  // screen at 100% with that pixel ratio would, unless the raster shown
  // already is that size.
  const [sprite, setSprite] = useState<Sprite | null>(null);
  useExportRaster(isSvgSource ? sprite : null, (resolution) => {
    if (!imageElement) return null;
    const exportScale = computeSvgPixelScale({
      originalWidth: item.originalWidth,
      originalHeight: item.originalHeight,
      presentationWidth: presentation.width,
      presentationHeight: presentation.height,
      zoom: 1,
      devicePixelRatio: resolution,
      maxTextureSize: getMaxTextureSize(),
    });
    if (exportScale === svgPixelScale) return null;
    return rasteriseSvgImage(imageElement, item.originalWidth * exportScale, item.originalHeight * exportScale);
  });

  const drawClipMask = useCallback(
    (g: Graphics) => {
      g.clear();
      g.rect(0, 0, renderBox.width, renderBox.height);
      g.fill(0xffffff);
    },
    [renderBox.width, renderBox.height],
  );

  if (image.status !== 'ready') {
    const { status } = image;
    const drawPlaceholder = (g: Graphics) => drawImagePlaceholder(g, status, renderBox.width, renderBox.height, zoom);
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
          ref={setSprite}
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
