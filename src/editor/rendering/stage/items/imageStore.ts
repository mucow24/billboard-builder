import { useCallback, useSyncExternalStore } from 'react';
import { Texture } from 'pixi.js';

import { setImageBroken, setImageRetry } from '../../../state/imageLoadStatus';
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
  /** Why the last load failed: the browser fired an error, or nothing came within the deadline. */
  failure: 'error' | 'timeout' | null;
  /** Whether the console has said why the image is broken: drawn, or (`checkWarned`) only checked. */
  warned: boolean;
  checkWarned: boolean;
  /** How many of its users are `retryImages` checking it, not items showing it. */
  checks: number;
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

/**
 * A source for a console line: whether it is a data URL, of what type and
 * how many bytes, and its start (data URLs run to megabytes).
 */
function describeSource(src: string): string {
  const start = src.length > 64 ? `${src.slice(0, 64)}...` : src;
  const comma = src.indexOf(',');
  if (!src.startsWith('data:') || comma < 0) return `a URL of ${src.length} characters: ${start}`;
  const header = src.slice(5, comma);
  const payload = src.length - comma - 1;
  const bytes = header.endsWith(';base64')
    ? Math.floor((payload * 3) / 4) - (src.endsWith('==') ? 2 : src.endsWith('=') ? 1 : 0)
    : payload;
  return `a data URL (${header || 'no type'}) of ${bytes} bytes: ${start}`;
}

function settle(entry: Entry): void {
  entry.settleLoad?.();
  entry.settleLoad = null;
}

function publish(entry: Entry, snapshot: LoadedImage): void {
  entry.snapshot = snapshot;
  setImageBroken(entry.src, snapshot.status === 'error');
  settle(entry);
  for (const listener of [...entry.listeners]) listener();
}

/**
 * The image is broken. The first time, the console says why, with what the
 * source is: an image that cannot be had is our failure or a damaged file,
 * since an image file the browser cannot open is refused when it is added
 * (`io/images.ts`).
 */
function fail(entry: Entry, failure: 'error' | 'timeout'): void {
  entry.failure = failure;
  warnBroken(entry);
  publish(entry, ERROR);
}

/**
 * Says once why a broken image is broken: drawn as one when an item shows
 * it, else loaded only to check it (a hidden layer's, before an export). An
 * image checked first says so again once an item shows it.
 */
function warnBroken(entry: Entry): void {
  const shown = entry.users > entry.checks;
  if (shown ? entry.warned : entry.checkWarned) return;
  if (shown) entry.warned = true;
  else entry.checkWarned = true;
  const reason =
    entry.failure === 'timeout'
      ? `did not load within ${IMAGE_LOAD_DEADLINE_MS / 1000} s (the browser fired neither load nor error)`
      : 'could not be loaded (the browser fired an error)';
  const what = shown
    ? `An image ${reason}, so it is drawn as a broken image.`
    : `An image of a hidden layer, loaded only to check it before an export, ${reason}.`;
  console.warn(`${what} Its source is ${describeSource(entry.src)}`);
}

function clearDeadline(entry: Entry): void {
  if (entry.deadline) clearTimeout(entry.deadline);
  entry.deadline = null;
}

/** Fails a load that has fired neither load nor error within the deadline; a later load still shows. */
function armDeadline(entry: Entry): void {
  entry.deadline = setTimeout(() => {
    entry.deadline = null;
    if (entry.snapshot.status !== 'ready') fail(entry, 'timeout');
  }, IMAGE_LOAD_DEADLINE_MS);
}

/** Loads the entry's source into `element`, which becomes the entry's. */
function startLoad(entry: Entry, element: HTMLImageElement): void {
  entry.element = element;
  // SVGs must rasterize under a forced-light color scheme; assigning `src`
  // while attached to the light host is what captures that scheme.
  if (isSvgDataUrl(entry.src)) getLightRasterHost()?.appendChild(element);
  element.onload = () => {
    clearDeadline(entry);
    publish(entry, { status: 'ready', element });
  };
  element.onerror = () => {
    clearDeadline(entry);
    // A failed SVG is never drawn; it leaves the host now.
    element.remove();
    fail(entry, 'error');
  };
  armDeadline(entry);
  element.src = entry.src;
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
    failure: null,
    warned: false,
    checkWarned: false,
    checks: 0,
  };
  entries.set(src, entry);
  startLoad(entry, element);
  return entry;
}

function drop(entry: Entry): void {
  entries.delete(entry.src);
  setImageBroken(entry.src, false);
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

/** `check`: the caller is `retryImages`, which shows nothing. */
function subscribe(src: string, listener: () => void, check = false): () => void {
  if (!src) return () => {};
  const entry = entries.get(src) ?? createEntry(src);
  entry.listeners.add(listener);
  if (check) entry.checks += 1;
  acquire(entry);
  if (entry.snapshot.status === 'error') warnBroken(entry);
  return () => {
    entry.listeners.delete(listener);
    if (check) entry.checks -= 1;
    release(entry);
  };
}

function snapshotOf(src: string): LoadedImage {
  if (!src) return ERROR;
  return entries.get(src)?.snapshot ?? LOADING;
}

/** The image at `src`, loading, ready or in error; its caller counts as a user of it while mounted. */
export function useLoadedImage(src: string): LoadedImage {
  const subscribeToSource = useCallback((listener: () => void) => subscribe(src, listener), [src]);
  return useSyncExternalStore(subscribeToSource, () => snapshotOf(src));
}

/**
 * Whether the image at `src` is broken: false while it loads, once it is
 * ready, and for null (an item that is not an image). Its caller counts as a
 * user of the image while mounted.
 */
export function useImageBroken(src: string | null): boolean {
  const subscribeToSource = useCallback(
    (listener: () => void) => (src === null ? () => {} : subscribe(src, listener)),
    [src],
  );
  return useSyncExternalStore(subscribeToSource, () => src !== null && snapshotOf(src).status === 'error');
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

/**
 * Tries each image at `sources` once more, and resolves when each has loaded
 * or failed again: what an export does before it refuses a broken image. One
 * that failed is loaded anew; one that fired nothing in time is given the
 * deadline again, as its first load may still come; one no item has shown (a
 * hidden layer's) is loaded once, so that the export knows whether it is
 * broken. One ready is left alone, and one loading is waited for.
 */
function retryImages(sources: readonly string[]): Promise<void> {
  const waits = [...new Set(sources)].filter(Boolean).map(
    (src) =>
      new Promise<void>((resolve) => {
        if (entries.get(src)?.snapshot.status === 'ready') {
          resolve();
          return;
        }
        // A user while it waits: the entry is not dropped in between.
        const unsubscribe = subscribe(
          src,
          () => {
            unsubscribe();
            resolve();
          },
          true,
        );
        const entry = entries.get(src);
        // An entry with a deadline running is being tried already.
        if (entry?.snapshot.status !== 'error' || entry.deadline) return;
        if (entry.failure === 'timeout') {
          armDeadline(entry);
          return;
        }
        entry.element.remove();
        startLoad(entry, new Image());
      }),
  );
  return Promise.all(waits).then(() => undefined);
}

setImageRetry(retryImages);
