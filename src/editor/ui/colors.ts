import {
  hexToHsva,
  hslaToHsva,
  hsvaToHexa,
  hsvaToHsla,
  type HslaColor,
  type HsvaColor,
} from '@uiw/react-color';
import { clampAlpha, normalizeHexColor, toHexColorWithAlpha, toStoredHexColor, withHash } from '../color/hexColor';

/**
 * What the hex box commits: `#rrggbbaa`, the long form, whatever form was
 * typed (with or without `#`, 3, 4, 6 or 8 digits). A colour typed without an
 * alpha keeps `currentAlpha`. Null for anything else.
 */
export function commitHexColorInput(
  value: string,
  currentAlpha: number,
): string | null {
  const hex = normalizeHexColor(withHash(value));
  if (hex === null) return null;
  return hex.length === 7 ? toHexColorWithAlpha(hex, currentAlpha) : hex;
}

export function hexColorToHsva(value: string): HsvaColor {
  return hexToHsva(toStoredHexColor(value));
}

export function hexColorToHsla(value: string): HslaColor {
  return hsvaToHsla(hexColorToHsva(value));
}

export function hsvaToStoredHexColor(value: HsvaColor): string {
  return hsvaToHexa({
    ...value,
    a: clampAlpha(value.a),
  }).toLowerCase();
}

export function hslaToStoredHexColor(value: HslaColor): string {
  return hsvaToStoredHexColor(
    hslaToHsva({
      ...value,
      a: clampAlpha(value.a),
    }),
  );
}
