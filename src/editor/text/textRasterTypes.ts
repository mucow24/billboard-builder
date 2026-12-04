/**
 * The text rasteriser's data: what `textRasterInput` makes of a text item and
 * its layout (`TextRasterContent`, which knows nothing of resolution), the
 * settings a raster is drawn at (`TextRasterSettings`), the canvas that
 * follows from both (`TextRasterGeometry`), and the drawing surfaces
 * (`TextRasterContext`, `TextRasterEnv`). See `docs/design/a6-rasteriser-types.md`.
 *
 * Positions are in px of the item (the space of `TextLayout`) unless a field
 * says texels. No Pixi type appears here.
 */
import type { TextDecorationBox } from './textDecoration';
import type { TextOutlineShape } from './types';

/** A box in px of the item. */
export type TextRasterBox = TextDecorationBox;

/** A colour as data, written for the canvas only by `rasterCss`. */
export interface TextRasterColor {
  /** '#rrggbb' (a colour stored in another form is kept as it is). */
  rgb: string;
  /** 0 to 1. */
  alpha: number;
}

export type TextRasterPaint =
  | { kind: 'solid'; color: TextRasterColor }
  | {
      kind: 'linear';
      /** The gradient line in px of the item: across the item's box, a tagged fragment's line box, or a decoration's `paintBox`. */
      from: { x: number; y: number };
      to: { x: number; y: number };
      start: TextRasterColor;
      end: TextRasterColor;
    };

/** Where the glyph part of the outline comes from; decided by the caller in rendering. */
export type TextRasterOutline =
  | { kind: 'browser' }
  | { kind: 'contours'; shapes: readonly [TextOutlineShape, ...TextOutlineShape[]] };

export interface TextRasterStroke {
  /** In px, centred on the glyph edge; joins and caps round (`TEXT_STROKE_JOIN`). */
  width: number;
  /** '#rrggbb', painted opaque. */
  rgb: string;
  /** The stroke layer is composited once with this. */
  alpha: number;
  outline: TextRasterOutline;
}

export interface TextRasterShadow {
  /** Drawn with alpha 1; the shadow layer is composited with `color.alpha`. */
  color: TextRasterColor;
  /** In px of the item; the drawing multiplies offsets and blur by the resolution. */
  offsetX: number;
  offsetY: number;
  blur: number;
}

/** One `fillText` or `strokeText` call. */
export interface TextRasterDraw {
  text: string;
  /** How far the pen moves after it, in px: 0 for a whole line, Pixi's step for one grapheme of a letter-spaced line. */
  advance: number;
}

/** One line of a glyph run, as Pixi places it inside the run's texture. */
export interface TextRasterLine {
  /** The line's index in the run: its baseline is `index` line heights below the first. */
  index: number;
  /** How far right alignment moves the line, in px. */
  offset: number;
  draws: readonly TextRasterDraw[];
}

/**
 * One text as Pixi laid it out and drew it before step A7: all of plain text,
 * or one fragment of tagged text. The drawing puts each such text on the texel
 * grid where Pixi's texture for it started, and computes its pens in that
 * texture's own px in Pixi's order of operations (step 0.11: glyphs drawn from
 * item coordinates under one transform, or anywhere else on the grid, land on
 * other fractions of a texel).
 *
 * The values here do not depend on the resolution; `textRunFrame` turns them
 * into the texture's place at one.
 */
export interface TextRasterGlyphRun {
  /** CSS font declaration of the run's item: families with the emoji fallback, weight, style, size. */
  font: string;
  /** Where the text is placed across, px of the item: the item's left padding, or the fragment's start. */
  left: number;
  /** Whether `left` is put on whole texels first, as a tagged fragment's was in Pixi's texts. */
  snapLeft: boolean;
  /** The top of the run's first line box. */
  top: number;
  /**
   * Our first baseline minus Pixi's (`capCentredBaseline` less
   * `pixiFirstBaseline`), px. The text is moved down by it in whole texels, so
   * the baselines are drawn the remainder lower than the layout's (decision 10
   * removes the remainder in A8).
   */
  baselineShift: number;
  /** The padding today's texture of the run gets, in px before it is put on blocks of texels. */
  room: number;
  /** The same for the texture of the run's outline; null without an outline. */
  strokeRoom: number | null;
  /** Pixi's ascent of the run's font (the ink of "|ÉqÅM"), its line height, and the shift that centres the font in a taller line. */
  ascent: number;
  lineHeight: number;
  lineShift: number;
  lines: readonly TextRasterLine[];
  /**
   * The measured ink of its draws, grown by half the outline where the browser
   * strokes it, in px from where the run is placed: its left, and the top of
   * its line box moved down by the baseline shift. Null where it draws no ink.
   * The canvas grows up and left only as far as this (with the decorations,
   * the contour outline and the shadow), so that text whose ink fits today's
   * texture starts exactly where that texture does.
   */
  ink: TextRasterBox | null;
  paint: TextRasterPaint;
}

export interface TextRasterRect extends TextRasterBox {
  paint: TextRasterPaint;
}

export interface TextRasterContent {
  /** In layout order: the lines of plain text as one run, or the fragments of tagged text. The first places the canvas. */
  runs: readonly TextRasterGlyphRun[];
  /** Underlines and strikethroughs, at the layout's coordinates. */
  decorations: readonly TextRasterRect[];
  stroke: TextRasterStroke | null;
  shadow: TextRasterShadow | null;
  /**
   * Where a blurred shadow is cast from: 'glyphs', one cast per draw as Pixi
   * casts the shadow of plain text, opaque, faded once; 'silhouette', once
   * from an image of all of the ink, as the shadow of tagged and decorated
   * text was before A7 (`richTextShadow`). Set from the layout's rule.
   */
  shadowCast: 'glyphs' | 'silhouette';
  /**
   * All glyph, stroke, bold and decoration ink with today's margin
   * (`INK_MARGIN_PX` and `INK_MARGIN_PER_FONT_SIZE`), px of the item, before
   * the snaps. The canvas reaches right and down at least this far. Null:
   * nothing to draw.
   */
  ink: TextRasterBox | null;
  /**
   * The size today's texture of plain text has before its padding (Pixi's
   * measured width and height), px; null for tagged text. The geometry keeps
   * that texture's texels inside the canvas, so that a sprite can show exactly
   * today's quad (`TextRasterGeometry.todayQuad`).
   */
  texture: { width: number; height: number } | null;
}

export interface TextRasterSettings {
  /** max(1, settled zoom) x device pixel ratio. */
  requestedResolution: number;
  /** The GPU's MAX_TEXTURE_SIZE. */
  maxSide: number;
  /** The most texels one canvas may have (`TEXT_RASTER_MAX_TEXELS`, decision 11). */
  maxTexels: number;
}

/** A rectangle of texels. */
export interface TexelRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface TextRasterGeometry {
  /** Canvas texels, a multiple of 16. */
  width: number;
  height: number;
  /** Px of the item at texel (0, 0). */
  origin: { x: number; y: number };
  /** Texels per px used. */
  resolution: number;
  /** Which cap lowered the resolution below the request, if one did. */
  capped: null | 'side' | 'area';
  /** The texel where the first run's texture starts: whole blocks of 16 from (0, 0). */
  anchor: { x: number; y: number };
  /** snap(shift) - shift of the first run, px: how much lower its glyphs are drawn than the layout's baselines. */
  glyphBaselineOffset: number;
  /** `content.ink` grown by the shadow's reach. */
  inkBounds: TextRasterBox;
  /** Today's texture of plain text in this canvas's texels (`TextRasterContent.texture`); null for tagged text. */
  todayQuad: TexelRect | null;
}

/** The 2D context the rasteriser draws with. A real `CanvasRenderingContext2D` is one. */
export interface TextRasterContext {
  readonly canvas: HTMLCanvasElement;
  save(): void;
  restore(): void;
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void;
  clearRect(x: number, y: number, width: number, height: number): void;
  fillRect(x: number, y: number, width: number, height: number): void;
  strokeRect(x: number, y: number, width: number, height: number): void;
  fillText(text: string, x: number, y: number): void;
  strokeText(text: string, x: number, y: number): void;
  fill(path: Path2D): void;
  stroke(path: Path2D): void;
  drawImage(image: HTMLCanvasElement, dx: number, dy: number): void;
  createLinearGradient(x0: number, y0: number, x1: number, y1: number): CanvasGradient;
  font: string;
  letterSpacing: string;
  textBaseline: CanvasTextBaseline;
  fillStyle: string | CanvasGradient | CanvasPattern;
  strokeStyle: string | CanvasGradient | CanvasPattern;
  lineWidth: number;
  lineJoin: CanvasLineJoin;
  lineCap: CanvasLineCap;
  miterLimit: number;
  globalAlpha: number;
  globalCompositeOperation: GlobalCompositeOperation;
  shadowColor: string;
  shadowBlur: number;
  shadowOffsetX: number;
  shadowOffsetY: number;
}

export interface TextRasterEnv {
  /** A cleared working canvas, created exactly as the main one. Never null: throws where none can be had. */
  scratch(width: number, height: number): TextRasterContext;
  /** `new Path2D(d)` in the app; a recorded token in tests. */
  path(d: string): Path2D;
}

/** Which layers to draw (`rasteriseTextLayers`); the shadow is always cast from all of the ink. */
export interface TextRasterLayers {
  shadow: boolean;
  stroke: boolean;
  fill: boolean;
}
