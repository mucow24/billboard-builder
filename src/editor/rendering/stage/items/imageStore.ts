import { useCallback, useSyncExternalStore } from 'react';
import { Texture } from 'pixi.js';

import { beginImageLoad } from './pendingImages';

/**
 * The images the canvas shows, one entry per source, whoever shows them: twenty
 * copies of an image decode once and share one texture.
 *
 * An entry is loading, ready or in error. A load that fails is an error, and
 * so is one that has fired neither load nor error after `IMAGE_LOAD_DEADLINE_MS`
 * (it still becomes ready if it loads later): an image that cannot be had
 * looks broken, not loading for ever, and an export stops waiting for it.
 * Either warns once on the console.
 *
 * Whoever shows an image counts as its user while mounted (`useLoadedImage`).
 * An entry with no user for `IMAGE_IDLE_MS` is dropped with its texture and,
 * for an SVG, its hidden element: hiding and showing an image again, crop
 * mode's hand-over and a quick undo do not flash the loading placeholder, and
 * the images of a closed document do not stay decoded.
 */

/** How long a load may fire neither load nor error before the image counts as broken. */
export const IMAGE_LOAD_DEADLINE_MS = 10_000;

/** How long an image nothing shows is kept, decoded, for whatever shows it again. */
export const IMAGE_IDLE_MS = 30_000;

export type LoadedImage =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; element: HTMLImageElement };

const LOADING: LoadedImage = { status: 'loading' };
const ERROR: LoadedImage = { status: 'error' };

interface Entry {
  src: string;
  element: HTMLImageElement;
  snapshot: LoadedImage;
  /** The decoded image's texture, made on first use, for raster sources only. */
  texture: Texture | null;
  users: number;
  listeners: Set<() => void>;
  /** Ends the export's wait for this load; set while it loads and is shown. */
  settleLoad: (() => void) | null;
  deadline: ReturnType<typeof setTimeout> | null;
  idle: ReturnType<typeof setTimeout> | null;
  warned: boolean;
}

const entries = new Map<string, Entry>();

// An SVG rendered through an `<img>` evaluates `prefers-color-scheme` against
// its rendering context: for a detached image, the user's OS/browser dark-mode
// setting. So an imported SVG carrying `@media (prefers-color-scheme: dark)`
// rules (common in design-tool and logo exports) paints its dark variant when
// the user is in dark mode, frequently a solid black fill. Setting
// `color-scheme` on the SVG root does NOT help: that property controls
// UA-styled colors, not what the media query evaluates to. Attaching the
// element under an explicitly light-schemed ancestor DOES override the
// evaluation, so SVG <img> elements load inside a hidden light-schemed host,
// rasterizing imports deterministically at their default (light) appearance
// regardless of the viewer's theme. The scheme is captured when `src` is
// assigned and reused when the browser re-rasterizes on redraw, so the element
// must both load and stay attached here, until its entry is dropped.
let lightRasterHost: HTMLElement | null = null;
function getLightRasterHost(): HTMLElement | null {
  if (typeof document === 'undefined' || !document.body) return null;
  if (lightRasterHost?.isConnected) return lightRasterHost;
  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText =
    'color-scheme:light;position:absolute;left:-99999px;top:0;width:0;height:0;overflow:hidden;pointer-events:none';
  document.body.appendChild(host);
  lightRasterHost = host;
  return host;
}

function isSvgDataUrl(src: string): boolean {
  return src.startsWith('data:image/svg+xml');
}

/** A source short enough for a console line: data URLs run to megabytes. */
function describeSource(src: string): string {
  return src.length > 64 ? `${src.slice(0, 64)}...` : src;
}

function settle(entry: Entry): void {
  entry.settleLoad?.();
  entry.settleLoad = null;
}

function publish(entry: Entry, snapshot: LoadedImage): void {
  entry.snapshot = snapshot;
  settle(entry);
  for (const listener of [...entry.listeners]) listener();
}

function fail(entry: Entry, reason: string): void {
  if (!entry.warned) {
    entry.warned = true;
    console.warn(`An image ${reason}, so it is drawn as a broken image: ${describeSource(entry.src)}`);
  }
  publish(entry, ERROR);
}

function createEntry(src: string): Entry {
  const element = new Image();
  const entry: Entry = {
    src,
    element,
    snapshot: LOADING,
    texture: null,
    users: 0,
    listeners: new Set(),
    settleLoad: null,
    deadline: null,
    idle: null,
    warned: false,
  };
  // SVGs must rasterize under a forced-light color scheme; assigning `src`
  // while attached to the light host is what captures that scheme.
  if (isSvgDataUrl(src)) getLightRasterHost()?.appendChild(element);
  element.onload = () => {
    if (entry.deadline) clearTimeout(entry.deadline);
    entry.deadline = null;
    publish(entry, { status: 'ready', element });
  };
  element.onerror = () => {
    if (entry.deadline) clearTimeout(entry.deadline);
    entry.deadline = null;
    // A failed SVG is never drawn; it leaves the host now.
    element.remove();
    fail(entry, 'could not be loaded');
  };
  entry.deadline = setTimeout(() => {
    entry.deadline = null;
    if (entry.snapshot === LOADING) fail(entry, `did not load within ${IMAGE_LOAD_DEADLINE_MS / 1000} s`);
  }, IMAGE_LOAD_DEADLINE_MS);
  entries.set(src, entry);
  element.src = src;
  return entry;
}

function drop(entry: Entry): void {
  entries.delete(entry.src);
  if (entry.deadline) clearTimeout(entry.deadline);
  entry.element.onload = null;
  entry.element.onerror = null;
  entry.element.remove();
  entry.texture?.destroy(true);
  entry.texture = null;
  settle(entry);
}

function acquire(entry: Entry): void {
  entry.users += 1;
  if (entry.idle) clearTimeout(entry.idle);
  entry.idle = null;
  if (entry.snapshot === LOADING && !entry.settleLoad) entry.settleLoad = beginImageLoad();
}

function release(entry: Entry): void {
  entry.users -= 1;
  if (entry.users > 0) return;
  // An export never waits for a load nothing shows.
  settle(entry);
  entry.idle = setTimeout(() => drop(entry), IMAGE_IDLE_MS);
}

function subscribe(src: string, listener: () => void): () => void {
  if (!src) return () => {};
  const entry = entries.get(src) ?? createEntry(src);
  entry.listeners.add(listener);
  acquire(entry);
  return () => {
    entry.listeners.delete(listener);
    release(entry);
  };
}

function snapshotOf(src: string): LoadedImage {
  if (!src) return ERROR;
  return entries.get(src)?.snapshot ?? LOADING;
}

/**
 * Whether the image at `src` is broken: it failed to load, fired nothing
 * within `IMAGE_LOAD_DEADLINE_MS`, or has no source. The canvas draws such an
 * image as a red crossed box, and the exports refuse to write one
 * (`brokenImageNames` in src/app). An image no item has shown yet is not.
 */
export function isImageBroken(src: string): boolean {
  return snapshotOf(src).status === 'error';
}
/** The image at `src`, loading, ready or in error; its caller counts as a user of it while mounted. */
export function useLoadedImage(src: string): LoadedImage {
  const subscribeToSource = useCallback((listener: () => void) => subscribe(src, listener), [src]);
  return useSyncExternalStore(subscribeToSource, () => snapshotOf(src));
}

/**
 * The texture of a ready raster image (not an SVG, which is drawn from a
 * raster of its own), made on first use and owned by the store: nothing else
 * destroys it. Null where `src` is not ready.
 */
export function imageTextureOf(src: string): Texture | null {
  const entry = entries.get(src);
  if (!entry || entry.snapshot.status !== 'ready') return null;
  // Texture.from's own cache is skipped: it would outlive the entry.
  entry.texture ??= Texture.from(entry.element, true);
  return entry.texture;
}
