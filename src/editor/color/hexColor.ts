/**
 * The one hex colour parser. `#rgb`, `#rgba`, `#rrggbb` and `#rrggbbaa`, in
 * any case and with spaces around, give the colour in the long form,
 * `#rrggbb` or `#rrggbbaa`, in lower case; anything else gives null. The `#`
 * is required: a rich-text tag's `<color=bad>` is a word, not a colour. Each
 * caller picks its own fallback for null, and none writes a short form into a
 * document.
 */
export function normalizeHexColor(value: string): string | null {
  const text = value.trim().toLowerCase();
  if (!/^#[0-9a-f]+$/.test(text)) return null;
  const digits = text.slice(1);
  if (digits.length === 3 || digits.length === 4) {
    return `#${[...digits].map((digit) => digit + digit).join('')}`;
  }
  return digits.length === 6 || digits.length === 8 ? text : null;
}

interface HexColorChannels {
  /** Red, green and blue, from 0 to 255. */
  r: number;
  g: number;
  b: number;
  /** From 0 to 1; 1 where the colour gives no alpha. */
  alpha: number;
}

/** The channels of a hex colour (see `normalizeHexColor`), or null. */
export function hexColorChannels(value: string): HexColorChannels | null {
  const hex = normalizeHexColor(value);
  if (hex === null) return null;
  const channel = (index: number) => Number.parseInt(hex.slice(1 + index * 2, 3 + index * 2), 16);
  return { r: channel(0), g: channel(1), b: channel(2), alpha: hex.length === 9 ? channel(3) / 255 : 1 };
}

/** `value` with a `#` in front when it has none, for the places that take a colour without one. */
export function withHash(value: string): string {
  const text = value.trim();
  return text.startsWith('#') ? text : `#${text}`;
}

export interface ParsedColor {
  hex: string;
  alpha: number;
}

export function clampAlpha(alpha: number): number {
  return Math.max(0, Math.min(1, alpha));
}

/** A colour as `#rrggbb` and its alpha; black where `value` is not a hex colour. */
export function parseHexColor(value: string): ParsedColor {
  const hex = normalizeHexColor(value);
  if (hex === null) return { hex: '#000000', alpha: 1 };
  return { hex: hex.slice(0, 7), alpha: hex.length === 9 ? Number.parseInt(hex.slice(7, 9), 16) / 255 : 1 };
}

export function toHexColorWithAlpha(hex: string, alpha: number): string {
  const parsed = parseHexColor(hex);
  const clampedAlpha = clampAlpha(alpha);
  const alphaChannel = Math.round(clampedAlpha * 255)
    .toString(16)
    .padStart(2, '0');
  return `${parsed.hex}${alphaChannel}`;
}

export function toStoredHexColor(value: string): string {
  const parsed = parseHexColor(value);
  return toHexColorWithAlpha(parsed.hex, parsed.alpha);
}
