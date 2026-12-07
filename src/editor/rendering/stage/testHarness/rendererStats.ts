/**
 * The browser tests' view of the renderer: what the GPU holds, the text
 * objects on the stage, and the frames the stage draws.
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
  Text,
  UPDATE_PRIORITY,
  type Application,
  type Container,
  type TextureSource,
} from 'pixi.js';

import { stageFramesOf } from '../drawOnChange';
import { shownTextPictures } from '../items/combinedTextPicture';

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
}

declare module './canvasTestApi' {
  interface BBTestApi {
    rendererStats?: RendererStatsApi;
  }
}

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

function glOf(app: Application): WebGLRenderingContext | WebGL2RenderingContext {
  const gl = (app.renderer as { gl?: WebGLRenderingContext | WebGL2RenderingContext }).gl;
  if (!gl) throw new Error('rendererStats: the renderer is not WebGL');
  return gl;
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
    const onTickEnd = () => {
      if (frames) {
        const drawn = stageFrames.drawn !== drawnAtStart;
        if (drawn) {
          const gl = glOf(app);
          gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
        }
        frames.push({ start, end: performance.now(), drawn });
      }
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
  }, [appRef, rendererReady]);
}
