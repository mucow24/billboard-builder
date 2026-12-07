/**
 * The performance probe's view of the renderer (docs/proof-kit.md,
 * `npm run proof:perf`): what the GPU holds, how long each frame takes with
 * the GPU's work in it, and how large a canvas the GPU still shows.
 *
 * The page offers it as `window.__BB_TEST__.rendererStats`, in the test
 * harness only (`?bb-test=1`), beside the proof kit's capture
 * (`exportCapture`), and registered the same way: by one hook in
 * `SceneProbes`, which only a build that holds the harness has.
 */
import { useEffect } from 'react';
import type { ApplicationRef } from '@pixi/react';
import {
  CanvasPool,
  CanvasSource,
  Sprite,
  Text,
  Texture,
  UPDATE_PRIORITY,
  type Application,
  type Container,
  type TextureSource,
} from 'pixi.js';

import { stageFramesOf } from '../drawOnChange';
import { shownTextPictures } from '../items/combinedTextPicture';
import { followTextCanvases } from '../items/textCanvasCount';

import type { BBTestApi } from './canvasTestApi';

export interface TextureStats {
  /** The textures the renderer holds on the GPU. */
  count: number;
  /** Their texels at full size, and their bytes: four per texel, a third more with mip levels. */
  texels: number;
  bytes: number;
  /** Of those, the ones drawn from a 2D canvas: Pixi's text, the generators, the checkerboard. */
  canvasCount: number;
  canvasTexels: number;
  /**
   * Of those, the mipmapped ones, and their bytes: what text, images and
   * generators take, in use or idle in Pixi's pool (the stage turns mipmaps on
   * for every texture source). Filters' scratch textures have none.
   */
  mipmappedCount: number;
  mipmappedBytes: number;
  /** The largest texture, in texels. */
  largest: { width: number; height: number };
  /**
   * 2D canvases idle in Pixi's pool, and their backing bytes. Pixi's text
   * canvases go back to the pool once their texture is uploaded.
   */
  pooledCanvases: number;
  pooledCanvasBytes: number;
}

/**
 * One tick of the stage's ticker: when it began, when it ended, and whether
 * it drew a frame (the stage draws one only when something changed:
 * `drawOnChange`). A tick that drew ends when the GPU had finished the frame
 * (a 1x1 readPixels returned).
 */
export interface FrameTiming {
  start: number;
  end: number;
  drawn: boolean;
}

/** The frames the stage has drawn to the screen, and whether it draws one at its next tick. */
export interface StageFrameCount {
  drawn: number;
  due: boolean;
}

export interface CanvasLimitResult {
  width: number;
  height: number;
  canvases: number;
  /** Every canvas got a 2D context. */
  allocated: boolean;
  /** The first canvas, uploaded as a texture and drawn, is on the screen. */
  shows: boolean;
  /** Drawing the canvases, and then uploading the first and drawing the frame with it. */
  drawMs: number;
  frameMs: number;
}

export interface RendererStatsApi {
  textureStats(): TextureStats;
  /**
   * The resolution of every Pixi text on the stage, in the order they are
   * drawn, and the texture of every picture of a text's layers shown below
   * 100% (B26): what an export must leave as it found it (B3).
   */
  textObjects(): { textResolutions: number[]; pictureTextures: number[] };
  /** Starts recording the ticker's ticks, drawn or not; `stopFrames` stops and returns them. */
  startFrames(): void;
  stopFrames(): FrameTiming[];
  /** The frames drawn so far, and whether one is due (`drawOnChange`). */
  frames(): StageFrameCount;
  /**
   * Draws a frame now, due or not, and returns what `frames()` said just
   * before. A frame that was not due shows what the screen showed already:
   * if it does not, the stage missed a change (`e2e/support/drawnCanvas.ts`).
   */
  drawFrame(): StageFrameCount;
  /**
   * Draws `canvases` 2D canvases of `width` x `height` texels, all alive at
   * once (a text rasteriser's final canvas and its scratch canvases), uploads
   * the first as a mipmapped texture, draws a frame with it and reads the
   * screen back to see whether it shows. Removes it all again.
   */
  canvasLimit(options: { width: number; height: number; canvases: number }): CanvasLimitResult;
  /**
   * Starts following the memory text takes: after every frame, and whenever
   * Pixi takes a 2D canvas from its pool or gives one back (in the middle of
   * drawing a text). `stopPeak` stops and returns the high-water mark.
   */
  startPeak(): void;
  stopPeak(): MemoryPeak;
}

/** The memory text takes at one moment, in bytes. */
export interface MemorySample {
  /** The renderer's textures (as `TextureStats.bytes`). */
  textureBytes: number;
  textureCount: number;
  /** 2D canvases idle in Pixi's pool, and lent out of it (being drawn on). */
  pooledCanvasBytes: number;
  lentCanvasBytes: number;
  /** All of it. */
  totalBytes: number;
}

export interface MemoryPeak {
  start: MemorySample;
  /** The sample with the largest total. */
  peak: MemorySample;
  end: MemorySample;
  samples: number;
  /**
   * The most canvas bytes lent out at once, and how many loans there were. A
   * loan moves a canvas from the pool to drawing and back, so it leaves the
   * total alone unless the pool has no canvas of its size and makes one.
   */
  maxLentCanvasBytes: number;
  loans: number;
  /**
   * The 2D canvases the stage made itself for text while the peak was
   * followed, and their bytes when made: canvases not lent by Pixi's pool,
   * which none of the numbers above see. Counted only through
   * `registerTextCanvas`, which the shadow of tagged text and the outline of
   * faked bold call for every canvas they make.
   */
  ownCanvases: number;
  ownCanvasBytes: number;
}

declare module './canvasTestApi' {
  interface BBTestApi {
    rendererStats?: RendererStatsApi;
  }
}

/** The colour the canvas-limit probe fills its canvases with. */
const PROBE_COLOUR = [255, 0, 255] as const;
/** The probe's sprite on the screen, in CSS px from the top left. */
const PROBE_SPRITE_SIZE = 128;

function missingPixiField(field: string): Error {
  // scripts/check-bundle.mjs looks for a part of this text to prove a build holds this module or does not.
  return new Error(
    `rendererStats: Pixi's ${field} is missing or has changed shape, so the probe cannot count what the renderer holds. Update rendererStats.ts for this version of Pixi.`,
  );
}

/**
 * The textures the renderer holds, from a field Pixi does not type
 * (`managedTextures` of the WebGL and WebGPU texture systems, with a gap,
 * null, where one was removed). Throws if a Pixi upgrade renamed it, rather
 * than reporting no textures.
 */
export function managedTextureSources(textureSystem: object): TextureSource[] {
  const sources: unknown = (textureSystem as { managedTextures?: unknown }).managedTextures;
  if (!Array.isArray(sources)) throw missingPixiField('renderer.texture.managedTextures');
  return (sources as Array<TextureSource | null>).filter((source): source is TextureSource => source !== null);
}

type PooledCanvas = { canvas: { width: number; height: number } };

/**
 * The 2D canvases idle in Pixi's canvas pool, one list per size, from its
 * private map (Pixi keeps no public count). Throws if a Pixi upgrade renamed
 * it, rather than reporting an empty pool.
 */
export function pooledCanvasLists(pool: object = CanvasPool): PooledCanvas[][] {
  const lists: unknown = (pool as { _canvasPool?: unknown })._canvasPool;
  if (typeof lists !== 'object' || lists === null) throw missingPixiField('CanvasPool._canvasPool');
  return Object.values(lists as Record<string, PooledCanvas[]>);
}

function textObjects(app: Application): ReturnType<RendererStatsApi['textObjects']> {
  const textResolutions: number[] = [];
  const walk = (node: Container) => {
    if (node instanceof Text) textResolutions.push(node.resolution);
    for (const child of node.children) walk(child);
  };
  walk(app.stage);
  return { textResolutions, pictureTextures: shownTextPictures().map((picture) => picture.texture.uid) };
}

function textureStats(app: Application): TextureStats {
  const sources = managedTextureSources(app.renderer.texture);
  const stats: TextureStats = {
    count: 0,
    texels: 0,
    bytes: 0,
    canvasCount: 0,
    canvasTexels: 0,
    mipmappedCount: 0,
    mipmappedBytes: 0,
    largest: { width: 0, height: 0 },
    pooledCanvases: 0,
    pooledCanvasBytes: 0,
  };
  for (const source of sources) {
    const texels = source.pixelWidth * source.pixelHeight;
    const mipmapped = source.mipLevelCount > 1 || source.autoGenerateMipmaps;
    const bytes = Math.round(texels * 4 * (mipmapped ? 4 / 3 : 1));
    stats.count += 1;
    stats.texels += texels;
    stats.bytes += bytes;
    if (mipmapped) {
      stats.mipmappedCount += 1;
      stats.mipmappedBytes += bytes;
    }
    if (source.resource instanceof HTMLCanvasElement || source.resource instanceof OffscreenCanvas) {
      stats.canvasCount += 1;
      stats.canvasTexels += texels;
    }
    if (texels > stats.largest.width * stats.largest.height) {
      stats.largest = { width: source.pixelWidth, height: source.pixelHeight };
    }
  }
  for (const entries of pooledCanvasLists()) {
    for (const { canvas } of entries) {
      stats.pooledCanvases += 1;
      stats.pooledCanvasBytes += canvas.width * canvas.height * 4;
    }
  }
  return stats;
}

type CanvasAndContext = { canvas: { width: number; height: number } };
interface PoolMethods {
  getOptimalCanvasAndContext(...args: unknown[]): CanvasAndContext;
  returnCanvasAndContext(canvasAndContext: CanvasAndContext): void;
}

/**
 * Follows the high-water mark of the memory text takes. While it runs, Pixi's
 * canvas pool is wrapped so that a canvas lent out for drawing a text counts
 * too, and is sampled at each loan and return: the peak of a re-raster lies
 * inside one frame. Canvases the app makes itself are not counted, except
 * those the stage makes for text (`registerTextCanvas` in
 * `items/textCanvasCount.ts`), which are counted apart (`ownCanvases`): the
 * tracker sees only canvases lent by Pixi's pool, so text drawn on canvases of
 * its own would read as a saving that never happened.
 */
function createPeakTracker(app: Application) {
  const pool = CanvasPool as unknown as PoolMethods;
  let lent = new Map<object, number>();
  let restore: (() => void) | null = null;
  let start: MemorySample | null = null;
  let peak: MemorySample | null = null;
  let samples = 0;
  let maxLent = 0;
  let loans = 0;
  let ownCanvases = 0;
  let ownCanvasBytes = 0;
  const noteOwnCanvas = (canvas: { width: number; height: number }) => {
    ownCanvases += 1;
    ownCanvasBytes += canvas.width * canvas.height * 4;
  };

  const sample = (): MemorySample => {
    const stats = textureStats(app);
    let lentCanvasBytes = 0;
    for (const bytes of lent.values()) lentCanvasBytes += bytes;
    return {
      textureBytes: stats.bytes,
      textureCount: stats.count,
      pooledCanvasBytes: stats.pooledCanvasBytes,
      lentCanvasBytes,
      totalBytes: stats.bytes + stats.pooledCanvasBytes + lentCanvasBytes,
    };
  };
  const record = () => {
    if (!restore) return;
    const now = sample();
    samples += 1;
    maxLent = Math.max(maxLent, now.lentCanvasBytes);
    if (!peak || now.totalBytes > peak.totalBytes) peak = now;
  };

  return {
    record,
    start() {
      if (restore) return;
      lent = new Map();
      const get = pool.getOptimalCanvasAndContext;
      const give = pool.returnCanvasAndContext;
      pool.getOptimalCanvasAndContext = (...args) => {
        const taken = get.apply(pool, args);
        lent.set(taken.canvas, taken.canvas.width * taken.canvas.height * 4);
        loans += 1;
        record();
        return taken;
      };
      pool.returnCanvasAndContext = (canvasAndContext) => {
        record();
        lent.delete(canvasAndContext.canvas);
        give.call(pool, canvasAndContext);
      };
      const unfollow = followTextCanvases(noteOwnCanvas);
      restore = () => {
        pool.getOptimalCanvasAndContext = get;
        pool.returnCanvasAndContext = give;
        unfollow();
      };
      samples = 0;
      maxLent = 0;
      loans = 0;
      ownCanvases = 0;
      ownCanvasBytes = 0;
      start = sample();
      peak = start;
    },
    stop(): MemoryPeak {
      record();
      const end = sample();
      restore?.();
      restore = null;
      const result = { start: start ?? end, peak: peak ?? end, end, samples, maxLentCanvasBytes: maxLent, loans, ownCanvases, ownCanvasBytes };
      start = null;
      peak = null;
      return result;
    },
  };
}

function glOf(app: Application): WebGLRenderingContext | WebGL2RenderingContext {
  const gl = (app.renderer as { gl?: WebGLRenderingContext | WebGL2RenderingContext }).gl;
  if (!gl) throw new Error('rendererStats: the renderer is not WebGL');
  return gl;
}

function canvasLimit(app: Application, { width, height, canvases }: { width: number; height: number; canvases: number }): CanvasLimitResult {
  const gl = glOf(app);
  const began = performance.now();
  const made: HTMLCanvasElement[] = [];
  let allocated = true;
  for (let i = 0; i < canvases; i += 1) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) {
      allocated = false;
      break;
    }
    context.fillStyle = `rgb(${PROBE_COLOUR.join(',')})`;
    context.fillRect(0, 0, width, height);
    context.fillStyle = '#000000';
    context.font = `${Math.floor(height / 2)}px sans-serif`;
    context.fillText('Mg', 0, height * 0.9);
    made.push(canvas);
  }
  const drawn = performance.now();
  let shows = false;
  let frameMs = 0;
  if (allocated) {
    const texture = new Texture({ source: new CanvasSource({ resource: made[0], autoGenerateMipmaps: true }) });
    const sprite = new Sprite(texture);
    sprite.width = PROBE_SPRITE_SIZE;
    sprite.height = PROBE_SPRITE_SIZE;
    app.stage.addChild(sprite);
    app.render();
    // A quarter in from the sprite's top right is magenta: the text's ink is
    // at its bottom left. WebGL counts rows from the bottom.
    const resolution = app.renderer.resolution;
    const pixel = new Uint8Array(4);
    gl.readPixels(
      Math.round(PROBE_SPRITE_SIZE * 0.75 * resolution),
      gl.drawingBufferHeight - 1 - Math.round(PROBE_SPRITE_SIZE * 0.25 * resolution),
      1,
      1,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      pixel,
    );
    frameMs = performance.now() - drawn;
    shows = PROBE_COLOUR.every((value, channel) => Math.abs(pixel[channel] - value) <= 2) && pixel[3] === 255;
    app.stage.removeChild(sprite);
    sprite.destroy();
    texture.destroy(true);
    app.render();
  }
  for (const canvas of made) {
    canvas.width = 0;
    canvas.height = 0;
  }
  return { width, height, canvases, allocated, shows, drawMs: drawn - began, frameMs };
}

interface UseRendererStatsParams {
  appRef: React.RefObject<ApplicationRef | null>;
  /** Set once the Application has initialised: before that there is no ticker. */
  rendererReady: boolean;
}

export function useRendererStats({ appRef, rendererReady }: UseRendererStatsParams): void {
  useEffect(() => {
    const app = appRef.current?.getApplication();
    if (!rendererReady || !app?.renderer) return undefined;
    const stageFrames = stageFramesOf(app);
    if (!stageFrames) throw new Error('rendererStats: the stage is not drawn on change (drawOnChange)');
    const frameCount = (): StageFrameCount => ({ drawn: stageFrames.drawn, due: stageFrames.due() });
    let frames: FrameTiming[] | null = null;
    let start = 0;
    let drawnAtStart = 0;
    const pixel = new Uint8Array(4);
    // First in each tick, and last: after a render, a 1x1 read waits for
    // the GPU to finish the frame.
    const onTickStart = () => {
      start = performance.now();
      drawnAtStart = stageFrames.drawn;
    };
    const peak = createPeakTracker(app);
    const onTickEnd = () => {
      if (frames) {
        const drawn = stageFrames.drawn !== drawnAtStart;
        if (drawn) {
          const gl = glOf(app);
          gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
        }
        frames.push({ start, end: performance.now(), drawn });
      }
      peak.record();
    };
    app.ticker.add(onTickStart, undefined, UPDATE_PRIORITY.INTERACTION + 1);
    app.ticker.add(onTickEnd, undefined, UPDATE_PRIORITY.UTILITY - 1);

    const api: RendererStatsApi = {
      textureStats: () => textureStats(app),
      textObjects: () => textObjects(app),
      startFrames() {
        frames = [];
      },
      stopFrames() {
        const recorded = frames ?? [];
        frames = null;
        return recorded;
      },
      frames: frameCount,
      drawFrame() {
        const before = frameCount();
        stageFrames.draw();
        return before;
      },
      canvasLimit: (options) => canvasLimit(app, options),
      startPeak: () => peak.start(),
      stopPeak: () => peak.stop(),
    };
    window.__BB_TEST__ = { ...window.__BB_TEST__, rendererStats: api } satisfies BBTestApi;
    return () => {
      app.ticker?.remove(onTickStart);
      app.ticker?.remove(onTickEnd);
      peak.stop();
      const current = window.__BB_TEST__;
      if (!current) return;
      delete current.rendererStats;
      if (Object.keys(current).length === 0) delete window.__BB_TEST__;
    };
  }, [appRef, rendererReady]);
}
