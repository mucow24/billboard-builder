import type { CanvasShadow } from '../../../document/documentTypes';
import { clampRasterResolution } from '../../../geometry/rasterCaps';
import { gaussianBlurResolution } from '../filters/blurDownsampling';
import type { FilterTarget } from '../filters/zoomScaledFilters';
import { shadowScreenOffset } from './shadowPaint';

/**
 * The settings of an item's blur and drop shadow filters for one zoom, as
 * data: the item's container builds each filter once and writes these into it
 * whenever the zoom changes (see `registerZoomScaledFilter`), on screen and
 * for the PNG export, which draws at 1:1 with `target` 'export'.
 *
 * Pixi filters work in screen space, so every distance is the item's value
 * times the zoom. The SVG export's fitted blurs rest on these numbers (see
 * `svgPrimitives.ts`): the padding of six strengths, half the shadow blur, the
 * shadow's 32 px margin.
 */
interface FilterScale {
  /** The larger side of the item's box, at least 1. */
  itemMaxDim: number;
  zoom: number;
  /** The resolution of the surface drawn to: the device pixel ratio, or the export's pixel ratio. */
  baseResolution: number;
  target: FilterTarget;
  maxTextureSize: number;
}

export interface BlurSettings {
  strength: number;
  padding: number;
  resolution: number;
  clipToViewport: boolean;
}

export function blurSettings({
  blurRadius,
  itemMaxDim,
  zoom,
  baseResolution,
  target,
  maxTextureSize,
}: FilterScale & { blurRadius: number }): BlurSettings {
  const strength = blurRadius * zoom;
  // With clamping in place (ClampingBlurFilter), padding determines where the
  // visible blur halo ends. Pixi's auto-padding (strength*2) cuts the Gaussian
  // tail off mid-falloff; the optimized 4-pass kernel reaches ~5x strength,
  // so pad to 6x for a smooth fadeout.
  const padding = strength * 6;
  // The padding is in screen px already and is scaled by the zoom again here,
  // as it always was: kept so that no blur's resolution moves.
  const blurRegionPx = (itemMaxDim + padding * 2) * zoom;
  const resolution = clampRasterResolution(baseResolution, blurRegionPx, maxTextureSize);
  return {
    strength,
    padding,
    // On screen the item is drawn and blurred on a smaller texture, which
    // looks the same; a file gets every pass at full size.
    resolution: target === 'screen' ? Math.min(resolution, gaussianBlurResolution(baseResolution, strength)) : resolution,
    clipToViewport: target === 'screen',
  };
}

/** Writes blur settings into a blur filter. */
export function applyBlurSettings(
  filter: { strength: number; padding: number; resolution: number | 'inherit'; clipToViewport: boolean },
  settings: BlurSettings,
): void {
  filter.strength = settings.strength;
  filter.padding = settings.padding;
  filter.resolution = settings.resolution;
  filter.clipToViewport = settings.clipToViewport;
}

export interface ShadowSettings {
  blur: number;
  offset: { x: number; y: number };
  padding: number;
  resolution: number;
  clipToViewport: boolean;
  downsampleBlur: boolean;
}

export function shadowSettings({
  shadow,
  rotation,
  itemMaxDim,
  zoom,
  baseResolution,
  target,
  maxTextureSize,
}: FilterScale & {
  shadow: Pick<CanvasShadow, 'blur' | 'offsetX' | 'offsetY'>;
  /** The item's turn in degrees: the offset is in the item's own axes, the filter's in the screen's. */
  rotation: number;
}): ShadowSettings {
  const blur = (shadow.blur / 2) * zoom;
  const offset = shadowScreenOffset(shadow, rotation, zoom);
  // DropShadowFilter wraps a Kawase blur whose reach scales with blur times
  // quality. Its auto-padding (offset + blur*2 + quality*4) clips the tail;
  // extend it the same way as the blur's.
  const padding = Math.max(Math.abs(offset.x), Math.abs(offset.y)) + blur * 6 + 32;
  const shadowRegionPx = (itemMaxDim + padding * 2) * zoom;
  return {
    blur,
    offset,
    padding,
    resolution: clampRasterResolution(baseResolution, shadowRegionPx, maxTextureSize),
    clipToViewport: target === 'screen',
    // On screen the shadow is blurred on a smaller texture, which looks the
    // same; a file gets every pass at full size.
    downsampleBlur: target === 'screen',
  };
}

/**
 * Writes shadow settings into a drop shadow filter. The padding is written
 * after the blur and the offset, whose setters put it back to Pixi's own.
 */
export function applyShadowSettings(
  filter: {
    blur: number;
    offset: { x: number; y: number };
    padding: number;
    resolution: number | 'inherit';
    clipToViewport: boolean;
    downsampleBlur: boolean;
  },
  settings: ShadowSettings,
): void {
  filter.blur = settings.blur;
  filter.offset = settings.offset;
  filter.padding = settings.padding;
  filter.resolution = settings.resolution;
  filter.clipToViewport = settings.clipToViewport;
  filter.downsampleBlur = settings.downsampleBlur;
}
