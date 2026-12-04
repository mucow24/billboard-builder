/**
 * The outline of a text whose bold the browser fakes, drawn from the glyphs'
 * own contours (`TextOutlineShape`, from `outlineText`), on 2D canvases.
 *
 * Where a family has no bold file the browser fakes one, and what its
 * `strokeText` then strokes is not the edge of the bold shape: Chromium and
 * WebKit grow the glyphs and stroke the regular outline and both edges of the
 * growth (rings inside every stem), Firefox smears the glyph sideways and
 * strokes every copy. Drawn from the contours instead, the outline takes two
 * steps, as in the SVG export:
 *
 * 1. Stroke the contours wide enough to reach the outer edge of the outline.
 * 2. Take away the inside of the bold shape, made smaller by half the
 *    outline's width.
 *
 * Today's stage draws it into a sprite of its own
 * (`rendering/stage/vectorTextOutline`); the text rasteriser
 * (`textRaster`) draws it into its stroke layer. Both draw it with
 * `drawContourOutline`.
 */
import type { TextOutlineShape } from './types';

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * A box around the outline of `shape`, `strokeWidth` px wide: the box of the
 * contours' points, control points included, grown by what the outline and
 * the faked bold add. Tighter than the shape's `area`, which allows a whole
 * font size around the lines. The `area` itself where the path data is not
 * the absolute moves, lines and curves that glyph contours are written in.
 */
export function outlineBox(shape: TextOutlineShape, strokeWidth: number): Box {
  const { area } = shape;
  const whole = { left: area.x, top: area.y, right: area.x + area.width, bottom: area.y + area.height };
  if (/[^MLQCZ\d\s.,eE+-]/.test(shape.d)) return whole;
  const numbers = shape.d.match(/-?\d*\.?\d+(?:[eE][-+]?\d+)?/g)?.map(Number) ?? [];
  if (numbers.length < 2 || numbers.length % 2 !== 0 || numbers.some((value) => !Number.isFinite(value))) return whole;
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (let i = 0; i < numbers.length; i += 2) {
    left = Math.min(left, numbers[i]);
    right = Math.max(right, numbers[i]);
    top = Math.min(top, numbers[i + 1]);
    bottom = Math.max(bottom, numbers[i + 1]);
  }
  // Half the outline, and for grown bold half the growth, which a mitered
  // corner carries up to four times as far; a px for the soft edge.
  const growth = shape.bold?.kind === 'stroke' ? shape.bold.width : 0;
  const room = strokeWidth / 2 + growth * 2 + 1;
  return {
    left: Math.max(whole.left, left - room),
    top: Math.max(whole.top, top - room),
    right: Math.min(whole.right, right + room),
    bottom: Math.min(whole.bottom, bottom + room),
  };
}

/** What `drawContourOutline` draws with: the part of a 2D context it uses. */
export interface ContourContext {
  readonly canvas: { width: number; height: number };
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void;
  clearRect(x: number, y: number, width: number, height: number): void;
  drawImage(image: HTMLCanvasElement, dx: number, dy: number): void;
  fill(path: Path2D): void;
  stroke(path: Path2D): void;
  globalCompositeOperation: GlobalCompositeOperation;
  fillStyle: string | CanvasGradient | CanvasPattern;
  strokeStyle: string | CanvasGradient | CanvasPattern;
  lineWidth: number;
  lineJoin: CanvasLineJoin;
  lineCap: CanvasLineCap;
  miterLimit: number;
}

/** Where px of the item go on the canvases: `resolution` texels per px, and px (`x`, `y`) of the item at texel (0, 0). */
export interface ContourPlacement {
  resolution: number;
  /** The item's px at the canvases' left and top edges, times `resolution`: in texels. */
  x: number;
  y: number;
}

/**
 * Add the outline of `shapes`, `strokeWidth` px wide, to `image`, in `color`.
 * `piece` and `inside` are working canvases of `image`'s size; what is on them
 * is lost. `path` makes a `Path2D` of path data.
 *
 * Every shape is drawn and cut on its own, then added to the image: what is
 * taken out of one piece's outline stays in its neighbours'.
 */
export function drawContourOutline(
  image: ContourContext,
  piece: ContourContext & { readonly canvas: HTMLCanvasElement },
  inside: ContourContext & { readonly canvas: HTMLCanvasElement },
  shapes: readonly TextOutlineShape[],
  strokeWidth: number,
  placement: ContourPlacement,
  color: string,
  path: (d: string) => Path2D,
): void {
  const { resolution } = placement;
  /** Ready `context` to draw anew, in px of the item. */
  const start = (context: ContourContext) => {
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.globalCompositeOperation = 'source-over';
    context.clearRect(0, 0, context.canvas.width, context.canvas.height);
    context.setTransform(resolution, 0, 0, resolution, -placement.x, -placement.y);
    context.fillStyle = color;
    context.strokeStyle = color;
  };
  const stroke = (context: ContourContext, shape: Path2D, lineWidth: number, join: CanvasLineJoin) => {
    if (!(lineWidth > 0)) return;
    context.lineWidth = lineWidth;
    context.lineJoin = join;
    context.lineCap = join === 'round' ? 'round' : 'butt';
    context.miterLimit = 4;
    context.stroke(shape);
  };
  /** Take what is drawn on `inside` out of `piece`, moved `dx` px to the right. */
  const takeOut = (dx = 0) => {
    piece.setTransform(1, 0, 0, 1, 0, 0);
    piece.globalCompositeOperation = 'destination-out';
    piece.drawImage(inside.canvas, dx * resolution, 0);
  };

  for (const shape of shapes) {
    const contours = path(shape.d);
    start(piece);

    if (!shape.bold) {
      // Glyphs whose bold is real, or that are not bold: their outline as it is.
      stroke(piece, contours, strokeWidth, 'round');
    } else if (shape.bold.kind === 'stroke') {
      // Grown bold: its edge lies half the growth outside the contours, and the
      // outline reaches half its own width to either side of that.
      const growth = shape.bold.width;
      stroke(piece, contours, strokeWidth + growth, 'round');
      start(inside);
      inside.fill(contours);
      if (growth >= strokeWidth) {
        // The inside of the outline is the glyphs grown short of the bold, as
        // the bold itself is grown: mitered.
        stroke(inside, contours, growth - strokeWidth, 'miter');
      } else {
        // It lies inside the contours: the glyphs less a rim of them.
        inside.globalCompositeOperation = 'destination-out';
        stroke(inside, contours, strokeWidth - growth, 'round');
      }
      takeOut();
    } else {
      // Smeared bold: the outline of every copy, less the inside of the smear,
      // which is one copy made smaller by half the outline, at every place the
      // glyph is smeared to. (In a stem thinner than the outline is wide, a
      // sliver narrower than the smear stays.)
      stroke(piece, contours, strokeWidth, 'round');
      const unsmeared = path(shape.unsmearedD);
      start(inside);
      inside.fill(unsmeared);
      inside.globalCompositeOperation = 'destination-out';
      stroke(inside, unsmeared, strokeWidth, 'round');
      for (const offset of shape.bold.offsets) takeOut(offset);
    }

    image.drawImage(piece.canvas, 0, 0);
  }
}
