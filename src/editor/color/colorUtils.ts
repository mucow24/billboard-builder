import { hexColorChannels, withHash } from './hexColor';

interface ColorChannels {
  a: number;
  b: number;
  g: number;
  r: number;
}

/** A hex colour's channels, with or without its `#`; white where it is none. */
function parseColorChannels(hex: string): ColorChannels {
  const channels = hexColorChannels(withHash(String(hex || '')));
  return channels ? { a: channels.alpha, r: channels.r, g: channels.g, b: channels.b } : { a: 1, r: 255, g: 255, b: 255 };
}

function clampUnit(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function formatAlpha(alpha: number): string {
  return Number(alpha.toFixed(3)).toString();
}

/**
 * Splits a stored hex color into its opaque `#rrggbb` part and its alpha
 * (0 to 1). A color with no alpha digits has alpha 1.
 */
export function splitColorAlpha(hex: string): { alpha: number; color: string } {
  const { a, r, g, b } = parseColorChannels(hex);
  const channel = (value: number) => value.toString(16).padStart(2, '0');
  return { alpha: a, color: `#${channel(r)}${channel(g)}${channel(b)}` };
}

export function rgba(hex: string, alpha = 1): string {
  const { a, r, g, b } = parseColorChannels(hex);
  const effectiveAlpha = clampUnit(a * alpha);
  return `rgba(${r}, ${g}, ${b}, ${formatAlpha(effectiveAlpha)})`;
}

export function mixColor(hexA: string, hexB: string, t: number): string {
  const a = parseColorChannels(hexA);
  const b = parseColorChannels(hexB);
  const clampedT = clampUnit(t);
  const mix = (x: number, y: number) => Math.round(x + (y - x) * clampedT);
  const mixAlpha = (x: number, y: number) => x + (y - x) * clampedT;
  return `rgba(${mix(a.r, b.r)}, ${mix(a.g, b.g)}, ${mix(a.b, b.b)}, ${formatAlpha(mixAlpha(a.a, b.a))})`;
}
