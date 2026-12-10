import { mixColor, rgba } from '../color/colorUtils';
import { mulberry32 } from './random';
import { MAX_GENERATOR_COUNT } from './generatorLimits';
import type { GeneratorSpec } from './index';
import { offsetXBounds, offsetYBounds } from './offsetBounds';

export type BandsGeneratorParams = {
  generatorType: 'bands';
  bandColorA: string;
  bandColorB: string;
  shadowColor: string;
  stripeCount: number;
  stripeAngle: number;
  stripeThickness: number;
  stripeSpacingJitter: number;
  stripeOffset: number;
  stripeSkew: number;
  stripeContrast: number;
  stripeGlow: number;
  offsetX: number;
  offsetY: number;
  seedOverride: number | null;
  /**
   * False only for layers saved before the bands were centered on the item.
   * Those keep their old layout, so they look the same. Not a setting.
   */
  stripeCentered: boolean;
};

/** The narrowest band drawn, and so the smallest Band Thickness accepted. */
const MIN_BAND_THICKNESS = 4;

function drawBands(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  params: BandsGeneratorParams,
  rng: () => number,
): void {
  ctx.save();
  ctx.translate(w / 2 + params.offsetX, h / 2 + params.offsetY);
  ctx.rotate((params.stripeAngle * Math.PI) / 180);
  // `span` lays the bands out (Band Offset and old layers' start are shares
  // of it). The bands are drawn longer by the distance they were moved, so a
  // band's end never comes into view: each still slants by its skew over
  // `span`, so an unmoved layer draws exactly as before.
  const span = Math.hypot(w, h) * 1.6;
  const moved = Math.hypot(params.offsetX, params.offsetY);
  const startY = -span / 2 - moved;
  const endY = span / 2 + moved;
  const startShare = -moved / span;
  const endShare = (span + moved) / span;
  const nominal = params.stripeThickness;
  // Every band's width and slant come first, in the order they always have,
  // so a layer's bands keep their shapes whichever way they are laid out.
  const bands: { thickness: number; skew: number }[] = [];
  for (let i = 0; i < params.stripeCount; i++) {
    const jitter = (rng() - 0.5) * nominal * params.stripeSpacingJitter * 2;
    const thickness = Math.max(MIN_BAND_THICKNESS, nominal + jitter);
    const skew = (rng() - 0.5) * span * params.stripeSkew;
    bands.push({ thickness, skew });
  }
  // Each band slants about one point along its length, where `cursor` is its
  // left edge and its shadow sits. Centered bands slant about the item's
  // center line, where they lie side by side with the set centered on the
  // item, so neither a size nor a skew can move them off it. Layers saved
  // before that start at the far edge of an area 1.6 times the item's
  // diagonal and slant about their top ends; they still do, so they look the
  // same.
  const pivot = params.stripeCentered ? 0.5 : 0;
  const start = params.stripeCentered
    ? -bands.reduce((sum, band) => sum + band.thickness, 0) / 2
    : -span / 2;
  let cursor = start - span * params.stripeOffset;
  for (let i = 0; i < bands.length; i++) {
    const { thickness, skew } = bands[i];
    const top = cursor - skew * pivot;
    const t = i / Math.max(1, params.stripeCount - 1);
    const color = mixColor(
      params.bandColorA,
      params.bandColorB,
      Math.pow(t, Math.max(0.01, params.stripeContrast)),
    );
    if (params.stripeGlow > 0) {
      ctx.save();
      ctx.fillStyle = color;
      ctx.globalAlpha = params.stripeGlow;
      // ctx.filter blur is in physical pixels and ignores ctx transforms,
      // so multiply by the current x-scale to keep the glow consistent in
      // logical units when the surface is rendered at a higher pixel scale.
      const physicalScale = ctx.getTransform().a;
      ctx.filter = `blur(${Math.max(1, thickness * 0.35) * physicalScale}px)`;
      ctx.beginPath();
      ctx.moveTo(top + skew * startShare, startY);
      ctx.lineTo(top + thickness + skew * startShare, startY);
      ctx.lineTo(top + thickness + skew * endShare, endY);
      ctx.lineTo(top + skew * endShare, endY);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(top + skew * startShare, startY);
    ctx.lineTo(top + thickness + skew * startShare, startY);
    ctx.lineTo(top + thickness + skew * endShare, endY);
    ctx.lineTo(top + skew * endShare, endY);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = rgba(params.shadowColor, 0.18);
    ctx.fillRect(cursor + thickness - 4, startY, 6, endY - startY);
    cursor += thickness;
  }
  ctx.restore();
}

export const bandsGeneratorSpec: GeneratorSpec<BandsGeneratorParams> = {
  type: 'bands',
  label: 'Diagonal Bands',
  fields: [
    { key: 'bandColorA', label: 'Band Color A', tooltip: 'Color of the first band. Bands blend from this color to Band Color B.', type: 'color' },
    { key: 'bandColorB', label: 'Band Color B', tooltip: 'Color of the last band.', type: 'color' },
    { key: 'shadowColor', label: 'Shadow Color', tooltip: 'Color of the thin shadow along the edge of each band.', type: 'color' },
    { key: 'stripeCount', label: 'Band Count', tooltip: 'Number of bands drawn.', type: 'range', min: 2, max: 64, step: 1, integer: true, textMin: 1, textMax: MAX_GENERATOR_COUNT, fileMin: 1, fileMax: MAX_GENERATOR_COUNT },
    { key: 'stripeAngle', label: 'Band Angle', tooltip: 'Tilt of the bands in degrees. 0 is vertical.', type: 'range', min: -90, max: 90, step: 1, textMin: -Infinity, textMax: Infinity },
    { key: 'stripeThickness', label: 'Band Thickness', tooltip: 'Typical width of a band, in pixels.', type: 'range', min: 8, max: 220, step: 1, textMin: MIN_BAND_THICKNESS, textMax: Infinity, fileMin: 1 },
    { key: 'stripeSpacingJitter', label: 'Band Width Jitter', tooltip: 'How much band widths vary at random. 0 makes every band the same width.', type: 'range', min: 0, max: 5, step: 0.01, textMin: 0, textMax: Infinity, fileMin: 0 },
    { key: 'stripeOffset', label: 'Band Offset', tooltip: 'Slide the whole set of bands sideways, across the bands.', type: 'range', min: -1, max: 1, step: 0.001, textMin: -Infinity, textMax: Infinity },
    { key: 'stripeSkew', label: 'Skew Intensity', tooltip: 'How much each band slants at random, making it wedge-shaped. 0 keeps bands parallel.', type: 'range', min: 0, max: 3, step: 0.01, textMin: 0, textMax: Infinity, fileMin: 0 },
    { key: 'stripeContrast', label: 'Color Contrast', tooltip: 'How evenly the bands blend from Band Color A to Band Color B. Lower values reach Band Color B sooner.', type: 'range', min: 0, max: 1, step: 0.01, textMin: 0, textMax: 1, fileMin: 0, fileMax: 1 },
    { key: 'stripeGlow', label: 'Glow', tooltip: 'Strength of the soft glow around each band. 0 turns it off.', type: 'range', min: 0, max: 1, step: 0.01, textMin: 0, textMax: 1, fileMin: 0, fileMax: 1 },
    { key: 'offsetX', label: 'Offset X', tooltip: 'Move the bands left or right, in pixels.', type: 'range', min: -512, max: 512, step: 1, textMin: -Infinity, textMax: Infinity, getBounds: offsetXBounds, detent: { value: 0, threshold: 4 } },
    { key: 'offsetY', label: 'Offset Y', tooltip: 'Move the bands up or down, in pixels.', type: 'range', min: -512, max: 512, step: 1, textMin: -Infinity, textMax: Infinity, getBounds: offsetYBounds, detent: { value: 0, threshold: 4 } },
    { key: 'seedOverride', label: 'Seed Override', tooltip: "Fix the random pattern to a number of your choice. Leave at 0 to use the item's own random pattern.", type: 'optionalNumber', min: 0 },
  ],
  createDefaultParams(): BandsGeneratorParams {
    return {
      generatorType: 'bands',
      bandColorA: '#8d1fff',
      bandColorB: '#30f2ff',
      shadowColor: '#000000',
      stripeCount: 24,
      stripeAngle: -20,
      stripeThickness: 56,
      stripeSpacingJitter: 0.32,
      stripeOffset: 0,
      stripeSkew: 0.28,
      stripeContrast: 0.92,
      stripeGlow: 0.14,
      offsetX: 0,
      offsetY: 0,
      seedOverride: null,
      stripeCentered: true,
    };
  },
  draw(ctx, w, h, params, seed) {
    const rng = mulberry32(params.seedOverride ?? seed);
    drawBands(ctx, w, h, params, rng);
  },
};
