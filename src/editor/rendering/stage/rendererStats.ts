/**
 * The performance probe's view of the renderer (CLAUDE.md "Proof kit",
 * `npm run proof:perf`): what the GPU holds, how long each frame takes with
 * the GPU's work in it, and how large a canvas the GPU still shows.
 *
 * The page offers it as `window.__BB_TEST__.rendererStats`, in the test
 * harness only (`?bb-test=1`), beside the proof kit's capture
 * (`exportCapture`), and registered the same way: by one hook in
 * `PixiCanvasScene`.
 */
import { useEffect } from 'react';
import type { ApplicationRef } from '@pixi/react';
import { CanvasPool, CanvasSource, Sprite, Texture, UPDATE_PRIORITY, type Application, type TextureSource } from 'pixi.js';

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
  /** The largest texture, in texels. */
  largest: { width: number; height: number };
  /**
   * 2D canvases idle in Pixi's pool, and their backing bytes. Pixi's text
   * canvases go back to the pool once their texture is uploaded.
   */
  pooledCanvases: number;
  pooledCanvasBytes: number;
}

/** One frame: when its tick began, and when the GPU had finished it (a 1x1 readPixels returned). */
export interface FrameTiming {
  start: number;
  end: number;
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
  /** Starts recording frames; `stopFrames` stops and returns them. */
  startFrames(): void;
  stopFrames(): FrameTiming[];
  /**
   * Draws `canvases` 2D canvases of `width` x `height` texels, all alive at
   * once (a text rasteriser's final canvas and its scratch canvases), uploads
   * the first as a mipmapped texture, draws a frame with it and reads the
   * screen back to see whether it shows. Removes it all again.
   */
  canvasLimit(options: { width: number; height: number; canvases: number }): CanvasLimitResult;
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

function textureStats(app: Application): TextureStats {
  // The WebGL and WebGPU texture systems both list them, with a gap (null)
  // where one was removed; Pixi's types do not say so.
  const sources = (app.renderer.texture as unknown as { managedTextures: Array<TextureSource | null> }).managedTextures.filter(
    (source): source is TextureSource => source !== null,
  );
  const stats: TextureStats = {
    count: 0,
    texels: 0,
    bytes: 0,
    canvasCount: 0,
    canvasTexels: 0,
    largest: { width: 0, height: 0 },
    pooledCanvases: 0,
    pooledCanvasBytes: 0,
  };
  for (const source of sources) {
    const texels = source.pixelWidth * source.pixelHeight;
    stats.count += 1;
    stats.texels += texels;
    stats.bytes += Math.round(texels * 4 * (source.mipLevelCount > 1 || source.autoGenerateMipmaps ? 4 / 3 : 1));
    if (source.resource instanceof HTMLCanvasElement || source.resource instanceof OffscreenCanvas) {
      stats.canvasCount += 1;
      stats.canvasTexels += texels;
    }
    if (texels > stats.largest.width * stats.largest.height) {
      stats.largest = { width: source.pixelWidth, height: source.pixelHeight };
    }
  }
  // Pixi keeps no public count of its pool.
  const pool = (CanvasPool as unknown as { _canvasPool: Record<string, Array<{ canvas: { width: number; height: number } }>> })._canvasPool;
  for (const entries of Object.values(pool ?? {})) {
    for (const { canvas } of entries) {
      stats.pooledCanvases += 1;
      stats.pooledCanvasBytes += canvas.width * canvas.height * 4;
    }
  }
  return stats;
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
  /** Whether the page offers it: in the test harness only. */
  enabled: boolean;
  appRef: React.RefObject<ApplicationRef | null>;
  /** Set once the Application has initialised: before that there is no ticker. */
  rendererReady: boolean;
}

export function useRendererStats({ enabled, appRef, rendererReady }: UseRendererStatsParams): void {
  useEffect(() => {
    const app = appRef.current?.getApplication();
    if (!enabled || !rendererReady || !app?.renderer) return undefined;
    let frames: FrameTiming[] | null = null;
    let start = 0;
    const pixel = new Uint8Array(4);
    // First in each tick, and last: after the render, a 1x1 read waits for
    // the GPU to finish the frame.
    const onTickStart = () => {
      start = performance.now();
    };
    const onTickEnd = () => {
      if (!frames) return;
      const gl = glOf(app);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      frames.push({ start, end: performance.now() });
    };
    app.ticker.add(onTickStart, undefined, UPDATE_PRIORITY.INTERACTION + 1);
    app.ticker.add(onTickEnd, undefined, UPDATE_PRIORITY.UTILITY - 1);

    const api: RendererStatsApi = {
      textureStats: () => textureStats(app),
      startFrames() {
        frames = [];
      },
      stopFrames() {
        const recorded = frames ?? [];
        frames = null;
        return recorded;
      },
      canvasLimit: (options) => canvasLimit(app, options),
    };
    window.__BB_TEST__ = { ...window.__BB_TEST__, rendererStats: api } satisfies BBTestApi;
    return () => {
      app.ticker?.remove(onTickStart);
      app.ticker?.remove(onTickEnd);
      const current = window.__BB_TEST__;
      if (!current) return;
      delete current.rendererStats;
      if (Object.keys(current).length === 0) delete window.__BB_TEST__;
    };
  }, [enabled, appRef, rendererReady]);
}
