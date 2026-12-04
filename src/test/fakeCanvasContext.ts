/**
 * One fake 2D canvas context for every unit test, installed by `setup.ts` as
 * what `HTMLCanvasElement.getContext('2d')` returns. jsdom has no canvas, and
 * without this every text measurement in a test fell back to rough estimates
 * that the browser never uses.
 *
 * Text metrics are deterministic and do not depend on the font family, weight
 * or style. For a font of `S` px (the first `<number>px` in `font`, 10 px when
 * there is none) and a text of `n` code points:
 *
 * - advance (`width`): `n * 0.6 * S`. Letter spacing is not applied.
 * - ink: from the pen to the advance (`actualBoundingBoxLeft` 0,
 *   `actualBoundingBoxRight` the width); 0.7 S above the baseline
 *   (`actualBoundingBoxAscent`, the cap height of `FAKE_CAP_HEIGHT_PER_EM`) and
 *   0.2 S below it (`actualBoundingBoxDescent`). An empty text has no ink.
 * - font box: 0.8 S above the baseline and 0.2 S below it.
 *
 * Drawing does nothing and reads back as transparent black: `getImageData`
 * returns zeros. The transform is tracked (`save`/`restore` included), so
 * `getTransform` reports what was set. Anything else a test needs, it sets up
 * itself; `createRecorder` records the calls.
 *
 * WebGL and other context types stay unavailable (null), so code probing for
 * WebGL takes its no-GPU path.
 */

/** The advance of one code point, as a share of the font size. */
export const FAKE_ADVANCE_PER_EM = 0.6;
/** How far the ink of any text rises above the baseline, as a share of the font size. */
export const FAKE_CAP_HEIGHT_PER_EM = 0.7;
/** How far the ink of any text reaches below the baseline, as a share of the font size. */
export const FAKE_DESCENT_PER_EM = 0.2;
/** The font's ascent (`fontBoundingBoxAscent`), as a share of the font size. */
export const FAKE_FONT_ASCENT_PER_EM = 0.8;

const DEFAULT_FONT = '10px sans-serif';
const FONT_SIZE = /(\d+(?:\.\d+)?|\.\d+)px/;

/** The font size, in px, of a CSS font shorthand: 10 where none is given. */
export function fakeFontSize(font: string): number {
  const match = FONT_SIZE.exec(font);
  return match ? Number(match[1]) : 10;
}

/** What the fake context's `measureText` returns for `text` in `font`. */
export function fakeTextMetrics(text: string, font: string): TextMetrics {
  const size = fakeFontSize(font);
  const width = Array.from(text).length * FAKE_ADVANCE_PER_EM * size;
  const inked = width > 0;
  return {
    width,
    actualBoundingBoxLeft: 0,
    actualBoundingBoxRight: width,
    actualBoundingBoxAscent: inked ? FAKE_CAP_HEIGHT_PER_EM * size : 0,
    actualBoundingBoxDescent: inked ? FAKE_DESCENT_PER_EM * size : 0,
    fontBoundingBoxAscent: FAKE_FONT_ASCENT_PER_EM * size,
    fontBoundingBoxDescent: FAKE_DESCENT_PER_EM * size,
    emHeightAscent: FAKE_FONT_ASCENT_PER_EM * size,
    emHeightDescent: FAKE_DESCENT_PER_EM * size,
    alphabeticBaseline: 0,
    hangingBaseline: FAKE_FONT_ASCENT_PER_EM * size,
    ideographicBaseline: -FAKE_DESCENT_PER_EM * size,
  };
}

interface Matrix {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
}

const IDENTITY: Matrix = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };

/** `m` followed by `n`, as `CanvasRenderingContext2D.transform` composes them. */
function multiply(m: Matrix, n: Matrix): Matrix {
  return {
    a: m.a * n.a + m.c * n.b,
    b: m.b * n.a + m.d * n.b,
    c: m.a * n.c + m.c * n.d,
    d: m.b * n.c + m.d * n.d,
    e: m.a * n.e + m.c * n.f + m.e,
    f: m.b * n.e + m.d * n.f + m.f,
  };
}

function createImageData(width: number, height: number): ImageData {
  const w = Math.max(1, Math.floor(Math.abs(width)));
  const h = Math.max(1, Math.floor(Math.abs(height)));
  return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4), colorSpace: 'srgb' } as ImageData;
}

const noop = () => {};

/** A linear gradient the fake context makes: it keeps its line and its stops, for tests to read. */
export class FakeCanvasGradient implements CanvasGradient {
  readonly stops: [offset: number, color: string][] = [];

  constructor(readonly line: [x0: number, y0: number, x1: number, y1: number]) {}

  addColorStop(offset: number, color: string): void {
    this.stops.push([offset, color]);
  }
}

/** The drawing state `save` and `restore` keep. */
const STATE_DEFAULTS = {
  direction: 'inherit' as CanvasDirection,
  fillStyle: '#000000' as string | CanvasGradient | CanvasPattern,
  filter: 'none',
  font: DEFAULT_FONT,
  fontKerning: 'auto' as CanvasFontKerning,
  globalAlpha: 1,
  globalCompositeOperation: 'source-over' as GlobalCompositeOperation,
  imageSmoothingEnabled: true,
  imageSmoothingQuality: 'low' as ImageSmoothingQuality,
  letterSpacing: '0px',
  lineCap: 'butt' as CanvasLineCap,
  lineDashOffset: 0,
  lineJoin: 'miter' as CanvasLineJoin,
  lineWidth: 1,
  miterLimit: 10,
  shadowBlur: 0,
  shadowColor: 'rgba(0, 0, 0, 0)',
  shadowOffsetX: 0,
  shadowOffsetY: 0,
  strokeStyle: '#000000' as string | CanvasGradient | CanvasPattern,
  textAlign: 'start' as CanvasTextAlign,
  textBaseline: 'alphabetic' as CanvasTextBaseline,
  wordSpacing: '0px',
};

type DrawingState = typeof STATE_DEFAULTS;

/**
 * The fake context's class, which `setup.ts` also installs as the global
 * `CanvasRenderingContext2D` jsdom lacks. Its drawing state is set on each
 * instance, so the prototype has no `letterSpacing`: Pixi then spaces letters
 * itself, as it would in a browser without canvas letter spacing.
 */
export class FakeCanvasRenderingContext2D {
  readonly canvas: HTMLCanvasElement;
  private matrix: Matrix = IDENTITY;
  private lineDash: number[] = [];
  private stack: Array<{ state: DrawingState; matrix: Matrix; lineDash: number[] }> = [];

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    Object.assign(this, STATE_DEFAULTS);
  }

  // Text.
  measureText(text: string): TextMetrics {
    return fakeTextMetrics(String(text), (this as unknown as DrawingState).font);
  }

  fillText = noop;
  strokeText = noop;

  // State.
  save(): void {
    const state = {} as Record<string, unknown>;
    for (const key of Object.keys(STATE_DEFAULTS)) state[key] = (this as unknown as Record<string, unknown>)[key];
    this.stack.push({ state: state as DrawingState, matrix: this.matrix, lineDash: this.lineDash });
  }

  restore(): void {
    const saved = this.stack.pop();
    if (!saved) return;
    Object.assign(this, saved.state);
    this.matrix = saved.matrix;
    this.lineDash = saved.lineDash;
  }

  reset(): void {
    Object.assign(this, STATE_DEFAULTS);
    this.matrix = IDENTITY;
    this.lineDash = [];
    this.stack = [];
  }

  // Transform.
  getTransform(): DOMMatrix {
    const { a, b, c, d, e, f } = this.matrix;
    const isIdentity = a === 1 && b === 0 && c === 0 && d === 1 && e === 0 && f === 0;
    return { a, b, c, d, e, f, is2D: true, isIdentity } as DOMMatrix;
  }

  setTransform(a?: number | DOMMatrix2DInit, b = 0, c = 0, d = 1, e = 0, f = 0): void {
    if (a === undefined) {
      this.matrix = IDENTITY;
    } else if (typeof a === 'object') {
      this.matrix = { a: a.a ?? 1, b: a.b ?? 0, c: a.c ?? 0, d: a.d ?? 1, e: a.e ?? 0, f: a.f ?? 0 };
    } else {
      this.matrix = { a, b, c, d, e, f };
    }
  }

  resetTransform(): void {
    this.matrix = IDENTITY;
  }

  transform(a: number, b: number, c: number, d: number, e: number, f: number): void {
    this.matrix = multiply(this.matrix, { a, b, c, d, e, f });
  }

  translate(x: number, y: number): void {
    this.transform(1, 0, 0, 1, x, y);
  }

  scale(x: number, y: number): void {
    this.transform(x, 0, 0, y, 0, 0);
  }

  rotate(angle: number): void {
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    this.transform(cos, sin, -sin, cos, 0, 0);
  }

  // Line dash.
  setLineDash(segments: number[]): void {
    this.lineDash = [...segments];
  }

  getLineDash(): number[] {
    return [...this.lineDash];
  }

  // Paint sources.
  createLinearGradient(x0: number, y0: number, x1: number, y1: number): CanvasGradient {
    return new FakeCanvasGradient([x0, y0, x1, y1]);
  }

  createRadialGradient(): CanvasGradient {
    return { addColorStop: noop };
  }

  createConicGradient(): CanvasGradient {
    return { addColorStop: noop };
  }

  createPattern(): CanvasPattern {
    return { setTransform: noop };
  }

  // Pixels.
  createImageData(width: number | ImageData, height?: number): ImageData {
    return typeof width === 'number'
      ? createImageData(width, height ?? width)
      : createImageData(width.width, width.height);
  }

  getImageData(_x: number, _y: number, width: number, height: number): ImageData {
    return createImageData(width, height);
  }

  putImageData = noop;
  drawImage = noop;

  // Paths and drawing.
  beginPath = noop;
  closePath = noop;
  moveTo = noop;
  lineTo = noop;
  bezierCurveTo = noop;
  quadraticCurveTo = noop;
  arc = noop;
  arcTo = noop;
  ellipse = noop;
  rect = noop;
  roundRect = noop;
  fill = noop;
  stroke = noop;
  clip = noop;
  clearRect = noop;
  fillRect = noop;
  strokeRect = noop;
  drawFocusIfNeeded = noop;

  isPointInPath(): boolean {
    return false;
  }

  isPointInStroke(): boolean {
    return false;
  }

  isContextLost(): boolean {
    return false;
  }

  getContextAttributes(): CanvasRenderingContext2DSettings {
    return { alpha: true, colorSpace: 'srgb', desynchronized: false, willReadFrequently: false };
  }
}

/** A fresh fake 2D context (see the top of this file) drawing on `canvas`. */
export function createFakeContext2D(
  canvas: HTMLCanvasElement = { width: 300, height: 150 } as HTMLCanvasElement,
): CanvasRenderingContext2D {
  return new FakeCanvasRenderingContext2D(canvas) as unknown as CanvasRenderingContext2D;
}

const contexts = new WeakMap<HTMLCanvasElement, CanvasRenderingContext2D>();

/**
 * `HTMLCanvasElement.prototype.getContext` as `setup.ts` installs it: the same
 * fake 2D context for a canvas every time it is asked, null for any other type.
 */
export function fakeGetContext(this: HTMLCanvasElement, type: string): CanvasRenderingContext2D | null {
  if (type !== '2d') return null;
  let context = contexts.get(this);
  if (!context) {
    context = createFakeContext2D(this);
    contexts.set(this, context);
  }
  return context;
}

/**
 * Runs `run` as on a canvas with no 2D context, for a test of the code that
 * copes with one missing, and puts the fake back afterwards.
 */
export function withoutCanvasContext<T>(run: () => T): T {
  const descriptor = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'getContext');
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', { configurable: true, value: () => null });
  try {
    return run();
  } finally {
    if (descriptor) Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', descriptor);
  }
}
