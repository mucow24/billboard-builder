/**
 * Records what the text rasteriser (`src/editor/text/textRaster.ts`) does to
 * its canvases: every method call and property set on each 2D context, with
 * the transform active at it, and every size given to each canvas, the frees
 * to 0 included. Drawing itself is the test setup's fake (`fakeCanvasContext`),
 * whose gradients keep their stops. A context throws on `measureText`: the
 * rasteriser must never measure.
 */
import type { TextRasterContext, TextRasterEnv } from '../editor/text/textRasterTypes';
import { createFakeContext2D } from './fakeCanvasContext';

/** One call or property set on a canvas's context, or a size given to the canvas. */
export interface RasterEvent {
  /** Which canvas: 0 for the main one, then the working canvases in the order they were asked for. */
  canvas: number;
  name: string;
  args: unknown[];
  /** The transform active at the call, [a, b, c, d, e, f]. */
  transform: [number, number, number, number, number, number];
}

export interface RasterRecording {
  /** The main context, to draw into. */
  context: TextRasterContext;
  env: TextRasterEnv;
  events: RasterEvent[];
  /** How many working canvases are alive (asked for and not yet freed), at most, so far. */
  peakScratch(): number;
  /** Working canvases not yet freed. */
  liveScratch(): number;
  /** The size each working canvas was asked for at, in order. */
  scratchSizes: { width: number; height: number }[];
}

/** A canvas object that records the sizes it is given. */
function recordedCanvas(index: number, width: number, height: number, events: RasterEvent[], transform: () => RasterEvent['transform']) {
  let w = width;
  let h = height;
  return {
    get width() {
      return w;
    },
    set width(value: number) {
      w = value;
      events.push({ canvas: index, name: 'canvas.width', args: [value], transform: transform() });
    },
    get height() {
      return h;
    },
    set height(value: number) {
      h = value;
      events.push({ canvas: index, name: 'canvas.height', args: [value], transform: transform() });
    },
  } as HTMLCanvasElement;
}

function recordedContext(index: number, width: number, height: number, events: RasterEvent[]): TextRasterContext {
  let base: CanvasRenderingContext2D | null = null;
  const transform = (): RasterEvent['transform'] => {
    const m = base?.getTransform();
    return m ? [m.a, m.b, m.c, m.d, m.e, m.f] : [1, 0, 0, 1, 0, 0];
  };
  const canvas = recordedCanvas(index, width, height, events, transform);
  base = createFakeContext2D(canvas);
  const target = base;
  return new Proxy(target, {
    get(object, key) {
      const value = Reflect.get(object, key, object) as unknown;
      if (typeof key === 'symbol' || typeof value !== 'function') return value;
      return (...args: unknown[]) => {
        if (key === 'measureText') throw new Error('The rasteriser measured text.');
        // The transform the call draws under: before it, except for a transform set, which is recorded after.
        const before = transform();
        const result = (value as (...a: unknown[]) => unknown).apply(object, args);
        events.push({ canvas: index, name: key, args, transform: key === 'setTransform' ? transform() : before });
        return result;
      };
    },
    set(object, key, value) {
      if (typeof key !== 'symbol') events.push({ canvas: index, name: key, args: [value], transform: transform() });
      return Reflect.set(object, key, value, object);
    },
  }) as unknown as TextRasterContext;
}

/** A recorded main context of `width` by `height` (sized as a fresh canvas is), and an env whose working canvases are recorded too. */
export function createRasterRecording(width = 300, height = 150): RasterRecording {
  const events: RasterEvent[] = [];
  const scratches: TextRasterContext[] = [];
  const scratchSizes: { width: number; height: number }[] = [];
  let peak = 0;
  const live = () => scratches.filter((context) => context.canvas.width > 0 || context.canvas.height > 0).length;
  return {
    context: recordedContext(0, width, height, events),
    env: {
      scratch(w, h) {
        const context = recordedContext(scratches.length + 1, w, h, events);
        scratches.push(context);
        scratchSizes.push({ width: w, height: h });
        peak = Math.max(peak, live());
        return context;
      },
      path: (d) => ({ d }) as unknown as Path2D,
    },
    events,
    peakScratch: () => peak,
    liveScratch: live,
    scratchSizes,
  };
}

/** The events named `name`. */
export function eventsNamed(events: readonly RasterEvent[], name: string): RasterEvent[] {
  return events.filter((event) => event.name === name);
}
