import { hexColorChannels } from '../color/hexColor';
import type { ImageAdjustments } from './documentTypes';
import { normalizeImageAdjustments } from './imageAdjustments';

export interface RenderableImageAdjustments {
  brightness: number;
  contrast: number;
  tintRed: number;
  tintGreen: number;
  tintBlue: number;
  tintAlpha: number;
  /** A fraction: 1 changes nothing. */
  saturation: number;
  isActive: boolean;
}

/** The tint's red, green and blue; black where it is not a hex colour. */
function hexToRgb(hex: string) {
  const { r, g, b } = hexColorChannels(hex) ?? { r: 0, g: 0, b: 0 };
  return { red: r, green: g, blue: b };
}

export function getRenderableImageAdjustments(
  adjustments: Partial<ImageAdjustments> | undefined,
): RenderableImageAdjustments {
  const normalized = normalizeImageAdjustments(adjustments);
  const tint = hexToRgb(normalized.tintColor);
  const brightness = (normalized.brightness - 100) / 100;
  const contrast = (normalized.contrast - 50) * 2;
  const tintAlpha = normalized.tintStrength / 100;
  const saturation = normalized.saturation / 100;
  const isActive = brightness !== 0 || contrast !== 0 || tintAlpha > 0 || saturation !== 1;

  return {
    brightness,
    contrast,
    tintRed: tint.red,
    tintGreen: tint.green,
    tintBlue: tint.blue,
    tintAlpha,
    saturation,
    isActive,
  };
}
