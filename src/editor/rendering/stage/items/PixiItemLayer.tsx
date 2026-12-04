import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  CanvasSource,
  ColorMatrixFilter,
  FillGradient,
  Graphics,
  Matrix,
  Rectangle,
  Texture,
} from 'pixi.js';
import type { FederatedPointerEvent, Filter } from 'pixi.js';

import { gaussianBlurResolution } from '../filters/blurDownsampling';
import { ClampingBlurFilter } from '../filters/clampingBlurFilter';
import { DownsampledDropShadowFilter } from '../filters/downsampledDropShadowFilter';
import { clampRasterResolution, getMaxTextureSize } from '../../../geometry/rasterCaps';

import type {
  CanvasItem,
  EllipseCanvasItem,
  GeneratorCanvasItem,
  GradientFillItem,
  ImageCanvasItem,
  NgonCanvasItem,
  PolygonCanvasItem,
  RectangleCanvasItem,
} from '../../../document/documentTypes';
import { getRenderableImageAdjustments } from '../../../document/renderableImageAdjustments';
import { computeGradientEndpoints, computeGradientTextureMatrix } from '../../../geometry/gradientGeometry';
import { computeNgonPoints } from '../../../geometry/ngonGeometry';
import {
  buildPolygonPathSegments,
  distanceToPolygonEdges,
  pointInPolygonVertices,
} from '../../../geometry/polygonGeometry';
import { brightnessContrastMatrix, tintMatrix } from '../../../color/colorMatrix';
import { getImageNodePresentation } from '../../../geometry/imagePresentation';
import type { Point } from '../../../geometry/transform2d';
import type { RenderableCanvasItem } from '../../interaction/renderAdapter';
import { useGeneratorCanvas } from './useGeneratorCanvas';
import { bakeItemScale } from '../../../document/itemScale';
import { getRenderBox } from '../../../geometry/renderBox';
import { useImageElement } from './useImageElement';
import { useSvgImageCanvas } from './useSvgImageCanvas';
import { computeSvgPixelScale } from './svgRasterScale';
import { shadowPaintOf } from '../../../color/shadowPaint';
import { shadowScreenOffset } from './shadowPaint';
import { PixiTextSprite } from './PixiTextSprite';
import { configureZoomScaledFilter, registerZoomScaledFilter } from '../filters/zoomScaledFilters';
import { pairPress, type ItemPress } from './itemDoubleClick';
import { openChainHitPad } from '../../interaction/interactionHitTesting';

// Stable reference so `pivot` prop doesn't trigger reconciliation every render.
const ZERO_PIVOT = { x: 0, y: 0 } as const;

// ---------------------------------------------------------------------------
// Gradient helper
// ---------------------------------------------------------------------------

type GradientCapable =
  | RectangleCanvasItem
  | EllipseCanvasItem
  | NgonCanvasItem
  | PolygonCanvasItem;

/** Length in texels of the colour strip a gradient is sampled from (Pixi's default). */
const GRADIENT_TEXTURE_SIZE = 256;

/** The gradient of a shape drawn from (0, 0), `width` by `height`. */
function buildPixiGradient(item: GradientFillItem, width: number, height: number): FillGradient | null {
  const line = computeGradientEndpoints(item, width, height);
  if (!line) return null;
  // Pixi mirrors a gradient whose line runs right-and-up or left-and-down
  // when it builds the texture that shapes are filled with. So the texture is
  // built from a plain left-to-right line, which Pixi gets right, and then
  // laid along the real line with our own matrix.
  const grad = new FillGradient({
    type: 'linear',
    start: { x: 0, y: 0 },
    end: { x: 1, y: 0 },
    colorStops: [
      { offset: 0, color: item.fill },
      { offset: 1, color: item.secondaryFill },
    ],
    textureSpace: 'global',
    textureSize: GRADIENT_TEXTURE_SIZE,
  });
  grad.buildGradient();
  const m = computeGradientTextureMatrix(line, GRADIENT_TEXTURE_SIZE);
  grad.transform = new Matrix(m.a, m.b, m.c, m.d, m.tx, m.ty);
  return grad;
}

// ---------------------------------------------------------------------------
// Individual item drawers
// ---------------------------------------------------------------------------

function applyFillAndStroke(
  g: Graphics,
  item: GradientCapable & { stroke: string; strokeWidth: number },
  width: number,
  height: number,
  join: 'miter' | 'round' = 'miter',
) {
  const grad = buildPixiGradient(item, width, height);
  g.fill(grad ?? item.fill);
  if (item.strokeWidth > 0 && item.stroke && item.stroke !== 'transparent') {
    g.stroke({ color: item.stroke, width: item.strokeWidth, join });
  }
}

function drawRectangle(g: Graphics, item: RectangleCanvasItem) {
  g.clear();
  if (item.cornerRadius > 0) {
    g.roundRect(0, 0, item.width, item.height, item.cornerRadius);
  } else {
    g.rect(0, 0, item.width, item.height);
  }
  applyFillAndStroke(g, item, item.width, item.height);
}

function drawEllipse(g: Graphics, item: EllipseCanvasItem) {
  g.clear();
  const rx = item.width / 2;
  const ry = item.height / 2;
  g.ellipse(rx, ry, rx, ry);
  // Pixi draws the ellipse as a polygon with the same number of corners per
  // quarter turn whatever its proportions, so the corners at the two ends of a
  // flat ellipse are sharp. Mitred, a wide stroke would stick out past the
  // ellipse there (4 px for 200x8 with a 24 px stroke); rounded, it stays
  // half a stroke width from the outline, as in the SVG export.
  applyFillAndStroke(g, item, item.width, item.height, 'round');
}

function drawNgon(g: Graphics, item: NgonCanvasItem) {
  g.clear();
  const pts = computeNgonPoints(item.width, item.height, item.sides);
  if (pts.length === 0) return;
  g.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) {
    g.lineTo(pts[i].x, pts[i].y);
  }
  g.closePath();
  applyFillAndStroke(g, item, item.width, item.height);
}

function drawPolygon(g: Graphics, item: PolygonCanvasItem) {
  g.clear();
  // Vertices are absolute; the container sits at the derived AABB origin, so
  // draw in local space to keep gradients and filters box-relative.
  const local = item.vertices.map((v) => ({ x: v.x - item.x, y: v.y - item.y }));
  const segments = buildPolygonPathSegments(local, item.curveRadius, item.closed);
  if (segments.length === 0) return;
  for (const segment of segments) {
    switch (segment.type) {
      case 'move':
        g.moveTo(segment.x, segment.y);
        break;
      case 'line':
        g.lineTo(segment.x, segment.y);
        break;
      case 'quad':
        g.quadraticCurveTo(segment.cx, segment.cy, segment.x, segment.y);
        break;
      case 'close':
        g.closePath();
        break;
    }
  }
  if (item.closed) {
    const grad = buildPixiGradient(item, item.width, item.height);
    g.fill(grad ?? item.fill);
  }
  if (item.strokeWidth > 0 && item.stroke && item.stroke !== 'transparent') {
    // Round joins keep thin corners clean. A line's ends stay square-cut
    // (the default butt cap), stopping exactly at its first and last vertex.
    g.stroke({
      color: item.stroke,
      width: item.strokeWidth,
      join: 'round',
    });
  }
}

// ---------------------------------------------------------------------------
// Image adjustment filters (brightness, contrast, tint)
// ---------------------------------------------------------------------------

function buildImageAdjustmentFilters(
  adjustments: ImageCanvasItem['adjustments'],
): Filter[] | undefined {
  const adj = getRenderableImageAdjustments(adjustments);
  if (!adj.isActive) return undefined;

  const filters: Filter[] = [];

  // Matrix math lives in ../../color/colorMatrix so the SVG exporter
  // emits the identical adjustment via <feColorMatrix>.
  const brightnessContrast = brightnessContrastMatrix(adj.brightness, adj.contrast);
  if (brightnessContrast) {
    const cm = new ColorMatrixFilter();
    cm.matrix = brightnessContrast as typeof cm.matrix;
    filters.push(cm);
  }

  const tint = tintMatrix(adj.tintRed, adj.tintGreen, adj.tintBlue, adj.tintAlpha);
  if (tint) {
    const cm = new ColorMatrixFilter();
    cm.matrix = tint as typeof cm.matrix;
    filters.push(cm);
  }

  return filters.length > 0 ? filters : undefined;
}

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

// ---------------------------------------------------------------------------
// Generator content component (renders full-canvas pattern via Canvas2D texture)
// ---------------------------------------------------------------------------

// Quantize the zoom-driven pixel scale to powers of two so we don't
// re-rasterize the generator on every zoom tick. Caps at 4× to bound
// memory (a 2048² canvas at 4× is 8192² — ~256 MB at RGBA8).
function quantizeGeneratorPixelScale(zoom: number): number {
  if (zoom <= 1) return 1;
  if (zoom <= 2) return 2;
  return 4;
}

const PixiGeneratorContent = memo(function PixiGeneratorContent({
  item,
  canvasWidth,
  canvasHeight,
  zoom,
}: {
  item: GeneratorCanvasItem;
  canvasWidth: number;
  canvasHeight: number;
  /** The zoom the pattern is rasterised for (see `useSettledZoom`). */
  zoom: number;
}) {
  const pixelScale = quantizeGeneratorPixelScale(zoom);
  const generatorCanvas = useGeneratorCanvas(item, canvasWidth, canvasHeight, pixelScale);

  // useGeneratorCanvas hands back a new canvas whenever its pixel size
  // changes, so the texture changes with it and the sprite below re-derives
  // its scale. Each canvas is private, so build its texture directly instead
  // of going through Texture.from's global cache.
  const texture = useMemo(
    () =>
      generatorCanvas
        ? new Texture({ source: new CanvasSource({ resource: generatorCanvas }) })
        : Texture.EMPTY,
    [generatorCanvas],
  );

  // Destroy superseded textures or their GPU memory accumulates.
  useEffect(() => {
    if (texture === Texture.EMPTY) return;
    return () => {
      texture.destroy(true);
    };
  }, [texture]);

  // Between size changes the canvas element is reused — tell PixiJS to
  // re-upload its pixels when the pattern changes.
  useEffect(() => {
    if (texture !== Texture.EMPTY) {
      texture.source.update();
    }
  }, [texture, item.generatorParams, item.seed]);

  if (!generatorCanvas) return null;

  // Keyed by texture: a sprite that outlives its texture would keep the scale
  // it derived from the old one for a frame.
  return (
    <pixiSprite
      key={texture.uid}
      texture={texture}
      width={canvasWidth}
      height={canvasHeight}
      eventMode="none"
    />
  );
});

// ---------------------------------------------------------------------------
// PixiItemLayer component
// ---------------------------------------------------------------------------

/**
 * What a press on an item is for, decided when the press comes: an item that
 * is not locked takes presses under every tool. `item`: select or drag it.
 * `pan`: the pan key is held. `canvas`: another tool is on, and the press is
 * the canvas's, as if the item were not there.
 */
export type ItemPressMode = 'item' | 'pan' | 'canvas';

interface PixiItemLayerProps {
  canvasWidth: number;
  canvasHeight: number;
  items: RenderableCanvasItem[];
  onItemPointerDown: (
    item: CanvasItem,
    selectionNodeId: string,
    pointer: Point,
    shiftKey: boolean,
    nativeEvent?: MouseEvent,
  ) => void;
  onItemDoubleClick: (item: CanvasItem) => void;
  /** Takes a press on an item whose press mode is `canvas`, as a press on the canvas. */
  onCanvasPress: (event: FederatedPointerEvent) => void;
  /**
   * The press mode of the editor as it is now, not as the scene last
   * rendered it: @pixi/react commits the scene after the DOM tree (see
   * useLatestCallbacks), and a press right after a tool change or a press of
   * the pan key comes in between.
   */
  readItemPressMode: () => ItemPressMode;
  /**
   * The pointer came over an item a click would land on, or left it. Leaving
   * is also reported when the item stops taking clicks or goes away.
   *
   * Coming over carries the element the browser aimed the pointer event at.
   * Pixi hit-tests pointer moves anywhere on the page, so an item is "under"
   * a pointer that is over a panel or the toolbar laid over the canvas.
   */
  onItemHoverChange: (itemId: string, hovering: boolean, pointerTarget?: EventTarget | null) => void;
  startPanDrag: (pointer: Point) => void;
  toCanvasPointer: (pointer: Point) => Point;
  zoom: number;
  /**
   * The zoom that text, SVG images and generators are rasterised for: `zoom`
   * once it has held still (`useSettledZoom`), so that a run of zoom steps
   * scales the textures that are there instead of drawing each anew.
   */
  rasterZoom: number;
  /**
   * The window's current device pixel ratio (see `useDevicePixelRatio`): the
   * text, SVG images and filters are rasterised for it, and anew when it
   * changes (a browser zoom, a move to a monitor with another pixel density).
   */
  devicePixelRatio: number;
  /**
   * The last press on an item or the image being cropped that may still be
   * the first half of a double-click, and how many presses the page has seen
   * (see PixiCanvasScene).
   */
  lastClickRef: { current: ItemPress | null };
  pressSerialRef: { readonly current: number };
}

export function PixiItemLayer({
  canvasWidth,
  canvasHeight,
  items,
  onItemPointerDown,
  onItemDoubleClick,
  onCanvasPress,
  readItemPressMode,
  onItemHoverChange,
  startPanDrag,
  toCanvasPointer,
  zoom,
  rasterZoom,
  devicePixelRatio,
  lastClickRef,
  pressSerialRef,
}: PixiItemLayerProps) {
  return (
    <>
      {items.map((item) => {
        if (item.hidden) return null;
        return (
          <PixiItemView
            key={item.id}
            canvasWidth={canvasWidth}
            canvasHeight={canvasHeight}
            devicePixelRatio={devicePixelRatio}
            item={item}
            lastClickRef={lastClickRef}
            pressSerialRef={pressSerialRef}
            onItemPointerDown={onItemPointerDown}
            onItemDoubleClick={onItemDoubleClick}
            onCanvasPress={onCanvasPress}
            readItemPressMode={readItemPressMode}
            onItemHoverChange={onItemHoverChange}
            rasterZoom={rasterZoom}
            startPanDrag={startPanDrag}
            toCanvasPointer={toCanvasPointer}
            zoom={zoom}
          />
        );
      })}
    </>
  );
}

interface PixiItemViewProps {
  canvasWidth: number;
  canvasHeight: number;
  devicePixelRatio: PixiItemLayerProps['devicePixelRatio'];
  item: RenderableCanvasItem;
  /** Shared by the layer's items and the crop overlay; see PixiCanvasScene. */
  lastClickRef: { current: ItemPress | null };
  /** How many presses the page has seen, this one included while it is handled. */
  pressSerialRef: { readonly current: number };
  onItemPointerDown: PixiItemLayerProps['onItemPointerDown'];
  onItemDoubleClick: PixiItemLayerProps['onItemDoubleClick'];
  onCanvasPress: PixiItemLayerProps['onCanvasPress'];
  readItemPressMode: PixiItemLayerProps['readItemPressMode'];
  onItemHoverChange: PixiItemLayerProps['onItemHoverChange'];
  /** The zoom the item's content is rasterised for: `zoom`, once it has settled. */
  rasterZoom: number;
  startPanDrag: (pointer: Point) => void;
  toCanvasPointer: (pointer: Point) => Point;
  /** The zoom on screen, which the item's filters follow step by step. */
  zoom: number;
}

const PixiItemView = memo(function PixiItemView({
  canvasWidth,
  canvasHeight,
  devicePixelRatio,
  item,
  lastClickRef,
  pressSerialRef,
  onItemPointerDown,
  onItemDoubleClick,
  onCanvasPress,
  readItemPressMode,
  onItemHoverChange,
  rasterZoom,
  startPanDrag,
  toCanvasPointer,
  zoom,
}: PixiItemViewProps) {
  const draw = useCallback(
    (g: Graphics) => {
      // The draw functions work from width and height, so they get the item
      // with its scale folded in: the box the frame and the hit area have.
      const drawn = bakeItemScale(item);
      switch (drawn.kind) {
        case 'rectangle':
          drawRectangle(g, drawn);
          break;
        case 'ellipse':
          drawEllipse(g, drawn);
          break;
        case 'ngon':
          drawNgon(g, drawn);
          break;
        case 'polygon':
          drawPolygon(g, drawn);
          break;
        case 'text':
        case 'image':
          // Handled by dedicated components below, not via Graphics draw.
          break;
        case 'generator':
          // Handled by dedicated component below, not via Graphics draw.
          break;
      }
    },
    [item], // Intentionally keyed on whole item — shape drawers read many variant-specific fields.
    // Redrawing Graphics is cheap (a single clear+path+fill); the perf-critical memos are
    // itemFilters (expensive filter construction) and hitArea (triggers PixiJS prop diffs).
  );

  const handleMouseDown = useCallback(
    (e: FederatedPointerEvent) => {
      if (item.locked) return;
      const pressMode = readItemPressMode();
      if (pressMode === 'canvas') {
        e.stopPropagation();
        onCanvasPress(e);
        return;
      }
      const viewportPointer = { x: e.global.x, y: e.global.y };
      const nativeEvent = e.nativeEvent as MouseEvent;

      // Pan gesture: middle-click or spacebar held
      if (nativeEvent.button === 1 || pressMode === 'pan') {
        e.stopPropagation();
        startPanDrag(viewportPointer);
        return;
      }

      if (nativeEvent.altKey) {
        // Alt-clicks cycle the selection through the items under the pointer.
        // Rapid ones must each count, never pair up into a double-click.
        lastClickRef.current = null;
      } else {
        const press: ItemPress = {
          itemId: item.id,
          at: Date.now(),
          clientX: nativeEvent.clientX,
          clientY: nativeEvent.clientY,
          pressSerial: pressSerialRef.current,
        };
        const { last, isDouble } = pairPress(lastClickRef.current, press);
        lastClickRef.current = last;
        if (isDouble) {
          e.stopPropagation();
          onItemDoubleClick(item);
          return;
        }
      }

      e.stopPropagation();
      onItemPointerDown(
        item,
        item.selectableNodeId,
        toCanvasPointer(viewportPointer),
        nativeEvent.shiftKey,
        nativeEvent,
      );
    },
    [
      item,
      lastClickRef,
      onCanvasPress,
      onItemDoubleClick,
      onItemPointerDown,
      pressSerialRef,
      readItemPressMode,
      startPanDrag,
      toCanvasPointer,
    ],
  );

  // Under every tool, not only Select: whether a press is the item's is
  // decided when it comes (see ItemPressMode). An eventMode that followed the
  // tool would lag behind it by the scene's late commit, and a press on an
  // item right after a drawing would miss the item.
  const eventMode = item.locked ? 'none' as const : 'static' as const;

  // Hover follows the item a press would land on: Pixi reports over and out
  // for the topmost item that takes events, by the same hit areas as a press.
  const itemId = item.id;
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
        registerZoomScaledFilter(blurFilter, (filterZoom, baseResolution, target) => {
          const strength = blurRadius * filterZoom;
          blurFilter.strength = strength;
          // With clamping in place, padding determines where the visible blur
          // halo ends. Pixi's auto-padding (strength*2) cuts the Gaussian tail
          // off mid-falloff; the optimized 4-pass kernel reaches ~5× strength,
          // so pad to 6× for a smooth fadeout.
          blurFilter.padding = strength * 6;
          const blurRegionPx = (itemMaxDim + blurFilter.padding * 2) * filterZoom;
          const resolution = clampRasterResolution(baseResolution, blurRegionPx, maxTextureSize);
          // On screen the item is drawn and blurred on a smaller texture,
          // which looks the same; a file gets every pass at full size.
          blurFilter.resolution =
            target === 'screen'
              ? Math.min(resolution, gaussianBlurResolution(baseResolution, strength))
              : resolution;
          blurFilter.clipToViewport = target === 'screen';
        }),
      );
    }
    if (item.kind !== 'text') {
      const s = item.shadow;
      // The filter draws with `alpha` and the colour's red, green and blue
      // alone: the colour's own alpha goes into `alpha`.
      const paint = s ? shadowPaintOf(s) : null;
      const hasShadow = s && paint && (s.blur > 0 || s.offsetX !== 0 || s.offsetY !== 0) && paint.alpha > 0;
      if (hasShadow) {
        const shadowFilter = new DownsampledDropShadowFilter({
          color: paint.color,
          alpha: paint.alpha,
          quality: 8,
        });
        filters.push(
          registerZoomScaledFilter(shadowFilter, (filterZoom, baseResolution, target) => {
            const shadowBlur = (s.blur / 2) * filterZoom;
            // The offset is in the item's own axes, the filter's in the
            // screen's: turned with the item (see shadowRotationRef).
            const offset = shadowScreenOffset(s, shadowRotationRef.current, filterZoom);
            const shadowOffsetX = offset.x;
            const shadowOffsetY = offset.y;
            shadowFilter.blur = shadowBlur;
            shadowFilter.offset = offset;
            // DropShadowFilter wraps a Kawase blur whose reach scales with
            // blur × quality. Auto-padding (offset + blur*2 + quality*4) clips
            // the tail; extend it the same way as BlurFilter. Set last: the
            // blur and offset setters reset the padding to the auto value.
            shadowFilter.padding =
              Math.max(Math.abs(shadowOffsetX), Math.abs(shadowOffsetY)) +
              shadowBlur * 6 +
              32;
            const shadowRegionPx = (itemMaxDim + shadowFilter.padding * 2) * filterZoom;
            shadowFilter.resolution = clampRasterResolution(baseResolution, shadowRegionPx, maxTextureSize);
            shadowFilter.clipToViewport = target === 'screen';
            // On screen the shadow is blurred on a smaller texture, which
            // looks the same; a file gets every pass at full size.
            shadowFilter.downsampleBlur = target === 'screen';
          }),
        );
      }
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

  const shapeHitArea = useMemo(
    () => new Rectangle(0, 0, renderBox.width, renderBox.height),
    [renderBox.width, renderBox.height],
  );

  const genHitArea = useMemo(
    () => new Rectangle(0, 0, canvasWidth, canvasHeight),
    [canvasWidth, canvasHeight],
  );

  // Exact hit testing in local space against the straight-edged vertex ring:
  // closed polygons hit on the fill plus the stroke band, open chains hit on a
  // padded corridor along the stroke, as wide on screen at any zoom.
  const openChainPad =
    item.kind === 'polygon' && !item.closed ? openChainHitPad(item.strokeWidth, zoom) : null;
  const polygonHitArea = useMemo(() => {
    if (item.kind !== 'polygon') return null;
    const polygon = item as RenderableCanvasItem & { kind: 'polygon' };
    const local = polygon.vertices.map((v) => ({
      x: v.x - polygon.x,
      y: v.y - polygon.y,
    }));
    if (polygon.closed) {
      const rim = polygon.strokeWidth / 2;
      return {
        contains: (x: number, y: number) =>
          pointInPolygonVertices({ x, y }, local) ||
          (rim > 0 && distanceToPolygonEdges({ x, y }, local, true) <= rim),
      };
    }
    const pad = openChainPad ?? 0;
    return {
      contains: (x: number, y: number) =>
        distanceToPolygonEdges({ x, y }, local, false) <= pad,
    };
  }, [item, openChainPad]);

  // Generators render a full-canvas pattern at origin (different layout from other items).
  if (item.kind === 'generator') {
    return (
      <pixiContainer
        label={item.id}
        x={0}
        y={0}
        alpha={item.opacity}
        filters={itemFilters}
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
        />
      </pixiContainer>
    );
  }

  // All other items share the same container layout (position, rotation, hitArea).
  let children: React.ReactNode;
  if (item.kind === 'text') {
    // Text is rasterised the same at every zoom up to 100%: one value for all
    // of them, so that zooming there renders nothing anew.
    children = (
      <PixiTextSprite item={item} zoom={Math.max(1, rasterZoom)} devicePixelRatio={devicePixelRatio} />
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
    children = <pixiGraphics draw={draw} eventMode="none" />;
  }

  return (
    <pixiContainer
      label={item.id}
      x={renderBox.x}
      y={renderBox.y}
      rotation={(item.rotation * Math.PI) / 180}
      alpha={item.opacity}
      filters={itemFilters}
      pivot={ZERO_PIVOT}
      eventMode={eventMode}
      hitArea={polygonHitArea ?? shapeHitArea}
      onMouseDown={handleMouseDown}
      onMouseOver={handleMouseOver}
      onMouseMove={handleMouseOver}
      onMouseOut={handleMouseOut}
    >
      {children}
    </pixiContainer>
  );
});
