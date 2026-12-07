import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { AlphaFilter, Rectangle } from 'pixi.js';
import type { FederatedPointerEvent, Filter } from 'pixi.js';

import { ClampingBlurFilter } from '../filters/clampingBlurFilter';
import { DownsampledDropShadowFilter } from '../filters/downsampledDropShadowFilter';
import { visibleShadowOf } from '../../../color/shadowPaint';
import { getMaxTextureSize } from '../../../geometry/rasterCaps';
import type { GeneratorCanvasItem, ImageCanvasItem } from '../../../document/documentTypes';
import type { RenderableCanvasItem } from '../../interaction/renderAdapter';
import { getRenderBox } from '../../../geometry/renderBox';
import {
  applyBlurSettings,
  applyShadowSettings,
  blurSettings,
  shadowSettings,
} from './itemFilterSettings';
import { fadesAsOne } from './itemFade';
import { PixiTextContent } from './PixiTextContent';
import { textContentKey } from './textContentKey';
import { CombinedTextLayers } from './CombinedTextLayers';
import { hasOutlineOrShadow } from './pixiTextLayers';
import { configureZoomScaledFilter, registerZoomScaledFilter } from '../filters/zoomScaledFilters';
import { requestFrame, useFrameFor } from '../drawOnChange';
import { ellipseArcHitTest } from '../../../geometry/ellipseArcGeometry';
import { openChainHitPad } from '../../interaction/interactionHitTesting';
import { polygonHitTest } from './itemHitArea';
import { generatorShowsAt } from '../../interaction/generatorHitMap';
import type { LazyGeneratorAlphaMap } from './generatorAlphaMap';
import { textItemHitTest } from '../../interaction/textHitArea';
import { canvasTextMeasure } from '../../../text/canvasTextMeasurer';
import { subscribeToFonts } from '../../../fonts/fontRegistry';
import { getTextFontRegistrationCount, mayUseEmojiFallback } from '../../../fonts/emojiFallback';
import { usesBold } from '../../../document/boldWeight';
import { buildImageAdjustmentFilters } from './imageAdjustmentFilters';
import { PixiGeneratorContent } from './PixiGeneratorContent';
import { PixiImageContent } from './PixiImageContent';
import { useImageBroken } from './imageStore';
import type { PixiItemLayerProps } from './PixiItemLayer';
import { PixiShapeContent } from './PixiShapeContent';

// Stable reference so `pivot` prop doesn't trigger reconciliation every render.
const ZERO_PIVOT = { x: 0, y: 0 } as const;

interface PixiItemViewProps {
  canvasWidth: number;
  canvasHeight: number;
  devicePixelRatio: PixiItemLayerProps['devicePixelRatio'];
  item: RenderableCanvasItem;
  onPress: PixiItemLayerProps['onPress'];
  onItemHoverChange: PixiItemLayerProps['onItemHoverChange'];
  /** The zoom the item's content is rasterised for: `zoom`, once it has settled. */
  rasterZoom: number;
  /** The zoom on screen, which the item's filters follow step by step. */
  zoom: number;
}

export const PixiItemView = memo(function PixiItemView({
  canvasWidth,
  canvasHeight,
  devicePixelRatio,
  item,
  onPress,
  onItemHoverChange,
  rasterZoom,
  zoom,
}: PixiItemViewProps) {
  // Every press, whatever the tool or button: the gesture machine decides what
  // it is for (gesturePress.ts), as the editor is now.
  const itemId = item.id;
  const nodeId = item.selectableNodeId;
  const handleMouseDown = useCallback(
    (e: FederatedPointerEvent) => {
      e.stopPropagation();
      onPress({ kind: 'item', itemId, nodeId }, e.nativeEvent as MouseEvent, { x: e.global.x, y: e.global.y });
    },
    [itemId, nodeId, onPress],
  );

  // Under every tool, not only Select: whether a press is the item's is
  // decided when it comes. An eventMode that followed the tool would lag
  // behind it by the scene's late commit, and a press on an item right after
  // a drawing would miss the item.
  const eventMode = item.locked ? 'none' as const : 'static' as const;

  // Hover follows the item a press would land on: Pixi reports over and out
  // for the topmost item that takes events, by the same hit areas as a press.
  // Bound to both "over" and "move" on purpose. A move counts as coming over
  // too: Pixi sends "over" once per item, and not again for an item that the
  // pointer never left while it took no events.
  const handleMouseOver = useCallback(
    (event: FederatedPointerEvent) => onItemHoverChange(itemId, true, event.nativeEvent?.target),
    [itemId, onItemHoverChange],
  );
  const handleMouseOut = useCallback(() => onItemHoverChange(itemId, false), [itemId, onItemHoverChange]);
  // Pixi sends no "out" to an item that stops taking events (a lock) or is
  // removed while the pointer is on it.
  useEffect(() => {
    if (eventMode !== 'static') return;
    return () => onItemHoverChange(itemId, false);
  }, [eventMode, itemId, onItemHoverChange]);

  const renderBox = useMemo(
    () => getRenderBox(item),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on the specific fields getRenderBox reads
    [item.kind, item.x, item.y, item.width, item.height, item.scaleX, item.scaleY],
  );

  const imageAdjustments = item.kind === 'image' ? (item as ImageCanvasItem).adjustments : undefined;
  // A broken image shows the broken-image marker at full strength: its
  // container takes neither the item's opacity nor its filters (so no blur
  // and no shadow), until the image loads after all.
  const imageBroken = useImageBroken(item.kind === 'image' ? (item as ImageCanvasItem).src : null);

  /** The turn, in degrees, the shadow filter's offset is turned by; kept current by the layout effect below. */
  const shadowRotationRef = useRef(0);

  // Build combined filters: blur + shadow (text draws its own shadow into its raster).
  // DropShadowFilter is a post-processing effect that operates in screen space,
  // so offset and blur must be scaled by the current zoom to match item-space values.
  //
  // The filters are built once per item, not once per zoom: every
  // zoom-dependent setting is written by the function registered with the
  // filter, which runs before the filter is first drawn and whenever the zoom
  // changes (the layout effect below), and which the PNG export calls for its
  // own 1:1 scale and to put the filters back (see zoomScaledFilters.ts).
  //
  // On screen a filter covers only the part of the item that is in view
  // (`clipToViewport`), plus its padding. The padding is as far as the blur
  // reaches, so everything a pixel in view is blurred from is still drawn,
  // and what is in view comes out the same as from the whole item. The whole
  // item, with a wide blur around it, is several times the screen once it is
  // zoomed in on: every pass over it costs that much more, and so do the
  // textures it is drawn into. An export covers the whole item.
  const itemFilters = useMemo(() => {
    const filters: Filter[] = [];
    const maxTextureSize = getMaxTextureSize();
    const itemMaxDim = Math.max(renderBox.width, renderBox.height, 1);
    if (item.blurRadius > 0) {
      const blurRadius = item.blurRadius;
      // ClampingBlurFilter is a Gaussian BlurFilter with shaders that clamp
      // sample UVs to the input texture's active frame (uInputClamp).
      // Pixi's stock BlurFilter samples raw UVs; TexturePool reuses power-
      // of-two textures whose pixels between the frame and po2 boundary
      // keep stale data from previous use, and the blur kernel pulls those
      // bright values into the result. Clamping eliminates that read.
      const blurFilter = new ClampingBlurFilter({ strength: blurRadius });
      filters.push(
        registerZoomScaledFilter(blurFilter, (filterZoom, baseResolution, target) =>
          applyBlurSettings(
            blurFilter,
            blurSettings({ blurRadius, itemMaxDim, zoom: filterZoom, baseResolution, target, maxTextureSize }),
          ),
        ),
      );
    }
    const shadow = item.kind === 'text' ? undefined : item.shadow;
    const paint = visibleShadowOf(shadow);
    if (shadow && paint) {
      const shadowFilter = new DownsampledDropShadowFilter({ color: paint.color, alpha: paint.alpha, quality: 8 });
      filters.push(
        registerZoomScaledFilter(shadowFilter, (filterZoom, baseResolution, target) =>
          applyShadowSettings(
            shadowFilter,
            shadowSettings({
              shadow,
              // Read when the filter is configured: see shadowRotationRef.
              rotation: shadowRotationRef.current,
              itemMaxDim,
              zoom: filterZoom,
              baseResolution,
              target,
              maxTextureSize,
            }),
          ),
        ),
      );
    }
    if (filters.length === 0) return undefined;
    // An image's colour adjustments go first in the same list, not onto the
    // sprite inside (where PixiImageContent puts them for an image with
    // neither blur nor shadow). Pixi draws a filter only where its object is
    // in view, a nested one too, while the blur and the shadow read past the
    // view by their padding: nested, the adjusted image ended at the edge of
    // the view for them, so the shadow of a part out of view was missing and
    // a blur faded out towards the edge. In one list all the filters work on
    // one area. The container holds nothing but the image, and the
    // adjustments leave alpha alone, so the result is the same otherwise.
    const adjustmentFilters = imageAdjustments ? buildImageAdjustmentFilters(imageAdjustments) : undefined;
    if (adjustmentFilters) {
      // Pixi runs a list at the lowest resolution of its filters: these take
      // whatever the blur and the shadow are set to.
      for (const f of adjustmentFilters) f.resolution = Number.POSITIVE_INFINITY;
      filters.unshift(...adjustmentFilters);
    }
    return filters;
  }, [item.blurRadius, item.shadow, item.kind, imageAdjustments, renderBox.width, renderBox.height]);

  // A layout effect: it runs in the commit that gives the container its
  // filters or the viewport its zoom, so no frame is drawn with one and not
  // the other.
  //
  // The item's turn is read through a ref, not built into the filters, so a
  // rotate gesture reconfigures them instead of building new ones each frame;
  // the PNG export reconfigures them with the turn the item has then. (A
  // generator's turn is pinned at 0, as it is drawn.)
  const shadowRotation = item.rotation;
  useLayoutEffect(() => {
    shadowRotationRef.current = shadowRotation;
    if (!itemFilters) return;
    for (const filter of itemFilters) configureZoomScaledFilter(filter, zoom, devicePixelRatio);
  }, [itemFilters, zoom, devicePixelRatio, shadowRotation]);

  // Opacity below 1 fades an item of more than one layer as one picture
  // (fadesAsOne): a filter after the others, its alpha written in place as
  // the value moves.
  const fadedAsOne = fadesAsOne(item);
  const fade = useMemo(() => (fadedAsOne ? new AlphaFilter({ alpha: 1, antialias: 'inherit' }) : null), [fadedAsOne]);
  const filters = useMemo(() => {
    if (!fade) return itemFilters;
    // Pixi runs a list at the lowest resolution of its filters: alone, the
    // fade takes the surface's; after a blur or a shadow, theirs.
    fade.resolution = itemFilters ? Number.POSITIVE_INFINITY : 'inherit';
    return [...(itemFilters ?? []), fade];
  }, [fade, itemFilters]);
  const opacity = item.opacity;
  useLayoutEffect(() => {
    if (!fade || fade.alpha === opacity) return;
    fade.alpha = opacity;
    // Pixi does not record a filter's settings.
    requestFrame();
  }, [fade, opacity]);
  // Pixi records a container's first filter and its last one gone, not one
  // list given in place of another (a blur with another radius is a new list).
  useFrameFor(filters);

  const shapeHitArea = useMemo(
    () => new Rectangle(0, 0, renderBox.width, renderBox.height),
    [renderBox.width, renderBox.height],
  );

  // A generator takes the pointer only where it shows (generatorShowsAt), by
  // the alpha map its content keeps of what it last drew, read on the first
  // hit test after a change; before its first drawing, on its whole box. Where it shows too little, a press goes to what
  // is under it, or, with nothing there, back to it (withBareGenerator).
  const generatorAlphaMapRef = useRef<LazyGeneratorAlphaMap | null>(null);
  // What the user sees: the item's opacity times its groups', a group that fades as one too.
  const visibleOpacity = item.visibleOpacity;
  const genHitArea = useMemo(() => {
    const canvas = { width: canvasWidth, height: canvasHeight };
    return {
      contains: (x: number, y: number) => {
        const map = generatorAlphaMapRef.current?.get();
        return map ? generatorShowsAt(map, canvas, { x, y }, visibleOpacity) : true;
      },
    };
  }, [canvasWidth, canvasHeight, visibleOpacity]);

  // Polygons, wedges and arcs are hit tested exactly (`polygonHitTest`,
  // `ellipseArcHitTest`), in their own box.
  const openChainPad =
    (item.kind === 'polygon' && !item.closed) || (item.kind === 'ellipse' && !item.arcClosed)
      ? openChainHitPad(item.strokeWidth, zoom)
      : null;
  const polygonHitArea = useMemo(() => {
    if (item.kind === 'ellipse') {
      const contains = ellipseArcHitTest({
        width: renderBox.width,
        height: renderBox.height,
        arcLength: item.arcLength,
        arcClosed: item.arcClosed,
        strokeWidth: item.strokeWidth,
        openChainPad: openChainPad ?? 0,
      });
      return contains ? { contains } : null;
    }
    if (item.kind !== 'polygon') return null;
    const polygon = item as RenderableCanvasItem & { kind: 'polygon' };
    const localVertices = polygon.vertices.map((v) => ({
      x: v.x - polygon.x,
      y: v.y - polygon.y,
    }));
    return {
      contains: polygonHitTest({
        localVertices,
        closed: polygon.closed,
        strokeWidth: polygon.strokeWidth,
        openChainPad: openChainPad ?? 0,
      }),
    };
  }, [item, openChainPad, renderBox.width, renderBox.height]);

  // A text is hit on its box and on the lines it draws outside it, measured
  // anew once a font comes in (a line's width changes with its font).
  const fontRegistrations = useSyncExternalStore(subscribeToFonts, () =>
    item.kind === 'text'
      ? getTextFontRegistrationCount(item.fontFamily, usesBold(item), mayUseEmojiFallback(item.text))
      : 0,
  );
  // Keyed on what the text draws, not where: a drag lays it out no more.
  const textKey = item.kind === 'text' ? textContentKey(item) : null;
  const textHitArea = useMemo(
    () => (item.kind === 'text' ? { contains: textItemHitTest(item, canvasTextMeasure()) } : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- textKey stands for item, in the item's own frame; fontRegistrations: the same item measures differently once its fonts are in.
    [textKey, fontRegistrations],
  );

  // Generators render a full-canvas pattern at origin (different layout from other items).
  if (item.kind === 'generator') {
    return (
      <pixiContainer
        label={item.id}
        x={0}
        y={0}
        alpha={fade ? 1 : item.opacity}
        filters={filters}
        eventMode={eventMode}
        hitArea={genHitArea}
        onMouseDown={handleMouseDown}
        onMouseOver={handleMouseOver}
        onMouseMove={handleMouseOver}
        onMouseOut={handleMouseOut}
      >
        <PixiGeneratorContent
          item={item as GeneratorCanvasItem}
          canvasWidth={canvasWidth}
          canvasHeight={canvasHeight}
          zoom={rasterZoom}
          alphaMapRef={generatorAlphaMapRef}
        />
      </pixiContainer>
    );
  }

  // All other items share the same container layout (position, rotation, hitArea).
  let children: React.ReactNode;
  if (item.kind === 'text') {
    // Text is rasterised the same at every zoom up to 100%: one value for all
    // of them, so that zooming there renders nothing anew. Below 100% an
    // outlined or shadowed text is shown as one picture of its layers (B26).
    children = (
      <CombinedTextLayers combined={rasterZoom < 1 && hasOutlineOrShadow(item)} resolution={devicePixelRatio}>
        <PixiTextContent item={item} zoom={Math.max(1, rasterZoom)} devicePixelRatio={devicePixelRatio} />
      </CombinedTextLayers>
    );
  } else if (item.kind === 'image') {
    children = (
      <PixiImageContent
        item={item as ImageCanvasItem}
        zoom={rasterZoom}
        devicePixelRatio={devicePixelRatio}
        adjustmentsOnItem={Boolean(itemFilters)}
      />
    );
  } else {
    children = <PixiShapeContent item={item} />;
  }

  return (
    <pixiContainer
      label={item.id}
      x={renderBox.x}
      y={renderBox.y}
      rotation={(item.rotation * Math.PI) / 180}
      alpha={imageBroken || fade ? 1 : item.opacity}
      filters={imageBroken ? undefined : filters}
      pivot={ZERO_PIVOT}
      eventMode={eventMode}
      hitArea={polygonHitArea ?? textHitArea ?? shapeHitArea}
      onMouseDown={handleMouseDown}
      onMouseOver={handleMouseOver}
      onMouseMove={handleMouseOver}
      onMouseOut={handleMouseOut}
    >
      {children}
    </pixiContainer>
  );
});
