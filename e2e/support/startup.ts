/** Opening the editor: fresh or onto a saved canvas, waiting for it and its fonts, and the storage it starts from. */
import type { Page } from '@playwright/test';

import { isDefaultFontRequest } from './fonts';
import { expect, test } from './test';
import { isEditorReady } from './harness';

// The e2e build holds the test harness (VITE_BB_TEST=1). ?bb-test=1 offers the
// proof kit's capture on window.__BB_TEST__ too (docs/proof-kit.md), as it did
// before the harness; nothing else reads it.
const EDITOR_TEST_URL = '/?bb-test=1';

/** How long the harness and the renderer may take together, once the stage is visible. */
const EDITOR_READY_TIMEOUT_MS = 30_000;

/** How often the waits for the harness and the renderer check. */
const POLL_INTERVAL_MS = 20;

/** The version the app opens its database at (`indexedDbEditorDatabase.ts`). */
const EDITOR_DATABASE_VERSION = 3;

/**
 * Waits for the editor to be on screen and drawable. The app shows it only once
 * the saved canvas, if there is one, is in place with the fonts it uses, so what
 * a test does after this is never replaced by the saved canvas, and is autosaved.
 * The other bundled fonts may still be loading: see `waitForBundledFonts`.
 */
export async function waitForEditor(page: Page) {
  const started = Date.now();
  try {
    await waitForEditorSteps(page);
  } finally {
    if (Date.now() - started > SLOW_STARTUP_MS) await recordStartupTimings(page);
  }
}

/** A start-up whose waits take longer than this, or run out, records its page's timings (B35). */
const SLOW_STARTUP_MS = 10_000;

/** How long the page may take to give its timings. */
const TIMINGS_TIMEOUT_MS = 5_000;

/**
 * Records on the test, as a `startup-timing` annotation, how far the page has
 * come: its own clock, and when its latest scripts and its fonts were asked for
 * and arrived. Whether a slow start-up waited for the server or for itself
 * (B35 in docs/reviews/bug-followups.md). Read it, with each `open editor`
 * step's timings, in the run's JSON report (test-results/e2e-report.json).
 */
async function recordStartupTimings(page: Page) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<string>((resolve) => {
    timer = setTimeout(() => resolve(`no answer from the page within ${TIMINGS_TIMEOUT_MS} ms`), TIMINGS_TIMEOUT_MS);
  });
  const timings = await Promise.race([page.evaluate(describePageTimings), timeout])
    .catch((error: unknown) => `not read: ${error instanceof Error ? error.message.split('\n')[0] : String(error)}`)
    .finally(() => clearTimeout(timer));
  test.info().annotations.push({ type: 'startup-timing', description: timings });
}

/**
 * Runs in the page: its clock, its latest 3 scripts (asked for / sent on a
 * connection / first byte / last byte, ms; asked for to sent is time queued in
 * the browser) and its fonts.
 */
function describePageTimings() {
  const resources = performance.getEntriesByType('resource') as PerformanceResourceTiming[];
  const fileName = (entry: PerformanceResourceTiming) => new URL(entry.name).pathname.split('/').pop() ?? '';
  const ms = (value: number) => String(Math.round(value));
  const scripts = resources
    .filter((entry) => /\.js$/.test(new URL(entry.name).pathname))
    .sort((a, b) => b.responseEnd - a.responseEnd);
  const fonts = resources.filter((entry) => /\.(?:ttf|otf|woff2?)$/.test(new URL(entry.name).pathname));
  const latest = scripts
    .slice(0, 3)
    .map(
      (entry) =>
        `${fileName(entry)} ${ms(entry.startTime)}/${ms(entry.requestStart)}/${ms(entry.responseStart)}/${ms(entry.responseEnd)}`,
    );
  const lastFont = fonts.reduce((last, entry) => Math.max(last, entry.responseEnd), 0);
  return (
    `page at ${ms(performance.now())} ms; ${scripts.length} scripts, latest: ${latest.join(', ') || 'none'}; ` +
    `${fonts.length} fonts, the last at ${ms(lastFont)} ms`
  );
}

async function waitForEditorSteps(page: Page) {
  // Each wait is a step of its own, so the report shows where a slow start
  // spent its time (stage, harness chunk, or renderer).
  await test.step('stage visible', async () => {
    await expect(page.getByTestId('canvas-stage-root')).toBeVisible();
    await expect(page.getByRole('toolbar', { name: 'Tools' })).toBeVisible();
  });
  // The test harness's chunk loads after the editor, and the Pixi
  // <Application> must finish initializing: until the canvas is attached, any
  // press or drag would throw. Both waits share one budget, generous since
  // under workers=8 Pixi init has been seen to take well past 10 s on a
  // contended box. Each check is 20 ms after the last: with Playwright's
  // default intervals (100, 250, 500, then 1000 ms) a wait ends on the next of
  // those checks, up to a second after its condition holds.
  const deadline = Date.now() + EDITOR_READY_TIMEOUT_MS;
  const remaining = () => Math.max(deadline - Date.now(), 1);
  await test.step('harness chunk', async () => {
    await expect
      .poll(() => page.evaluate(() => typeof window.__BB_TEST__?.state === 'function'), {
        message: 'waiting for the test harness chunk',
        timeout: remaining(),
        intervals: [POLL_INTERVAL_MS],
      })
      .toBe(true);
  });
  await test.step('renderer ready', async () => {
    await expect
      .poll(() => isEditorReady(page), {
        message: 'waiting for the Pixi renderer',
        timeout: remaining(),
        intervals: [POLL_INTERVAL_MS],
      })
      .toBe(true);
  });
}

const STORAGE_PAGE_PATH = '/__bb-e2e-storage__';

const storagePageRouted = new WeakSet<Page>();

/**
 * Leaves the app for an empty page on the app's origin, served by the test.
 *
 * The app autosaves on a timer, so storage that a test edits while the app is
 * open can be overwritten a moment later. On this page no app code is running:
 * the timers of the page before it are gone, and a write it had already started
 * is finished or abandoned before a storage request made from here runs.
 */
async function gotoStoragePage(page: Page) {
  if (!storagePageRouted.has(page)) {
    storagePageRouted.add(page);
    await page.route(`**${STORAGE_PAGE_PATH}`, (route) =>
      route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>e2e storage</title>' }),
    );
  }
  await page.goto(STORAGE_PAGE_PATH);
}

/** Opens the editor with nothing stored: no saved canvas, favorites or uploaded fonts. */
export async function openFreshEditor(page: Page) {
  // A step of its own, so the report shows how much of each test is startup.
  await test.step('open editor', async () => {
    await gotoStoragePage(page);
    await clearPersistence(page);
    await test.step('page load', () => page.goto(EDITOR_TEST_URL));
    await waitForEditor(page);
  });
}

/**
 * Opens the editor with `payload` stored as the saved canvas: a document, or a
 * raw string to store something the app cannot parse. Other stored data is kept.
 */
export async function openEditorWithSavedCanvas(page: Page, payload: string | Record<string, unknown>) {
  await test.step('open editor', async () => {
    await gotoStoragePage(page);
    await writeSavedCanvas(page, payload);
    await test.step('page load', () => page.goto(EDITOR_TEST_URL));
    await waitForEditor(page);
  });
}

/**
 * Waits until every bundled font has been registered or has failed to load,
 * which is also when the missing-font check first runs.
 *
 * The editor appears as soon as the saved canvas and the fonts it uses are in
 * place (`waitForEditor`); the other bundled fonts keep arriving after that. Wait
 * for this before using a bundled font the saved canvas does not use: text drawn
 * before its font is registered keeps its fallback look.
 */
export async function waitForBundledFonts(page: Page) {
  await expect(page.locator('.app-shell')).toHaveAttribute('data-fonts-ready', 'true', {
    timeout: 30_000,
  });
}

/** Matches the request for any bundled font file. */
export const BUNDLED_FONT_REQUEST = /\.(?:ttf|otf|woff2?)(?:\?.*)?$/;

/**
 * Matches the request for any bundled font file but those of the default font
 * for new text, which the editor waits for at every start (`DEFAULT_FONT_FILES`).
 */
export function isNonDefaultBundledFontRequest(url: URL): boolean {
  return BUNDLED_FONT_REQUEST.test(url.href) && !isDefaultFontRequest(url.href);
}

/**
 * Holds back the requests for bundled font files matching `pattern` until the
 * returned `release` is called, and reports which files have been asked for.
 * Routing also disables the HTTP cache, so a reload asks for the files again.
 *
 * By default it holds every bundled font but the default font's: the editor
 * waits for that one, and would not appear while it was held.
 */
export async function holdBundledFonts(
  page: Page,
  pattern: RegExp | ((url: URL) => boolean) = isNonDefaultBundledFontRequest,
) {
  let release = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  const requested: string[] = [];
  await page.route(pattern, async (route) => {
    requested.push(decodeURIComponent(new URL(route.request().url()).pathname.split('/').at(-1) ?? ''));
    await released;
    await route.continue();
  });
  return { release, requested };
}

export async function gotoEditor(page: Page) {
  await page.goto(EDITOR_TEST_URL);
}

async function writeSavedCanvas(page: Page, payload: string | Record<string, unknown>) {
  const serialized = typeof payload === 'string' ? payload : JSON.stringify(payload);
  await page.evaluate(async ({ value, version }) => {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('billboard-builder', version);
      request.onerror = () => reject(request.error);
      // Create every store the app's database has: the app creates its stores
      // only when it upgrades the database, so a store missing here stays
      // missing for the whole test.
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains('canvas')) {
          database.createObjectStore('canvas');
        }
        if (!database.objectStoreNames.contains('uploaded-fonts')) {
          database.createObjectStore('uploaded-fonts');
        }
      };
      request.onsuccess = () => {
        const database = request.result;
        const transaction = database.transaction('canvas', 'readwrite');
        const store = transaction.objectStore('canvas');
        store.put(value, 'current');
        transaction.onerror = () => reject(transaction.error);
        transaction.onabort = () => reject(transaction.error);
        transaction.oncomplete = () => {
          database.close();
          resolve();
        };
      };
    });
  }, { value: serialized, version: EDITOR_DATABASE_VERSION });
}

async function clearPersistence(page: Page) {
  await page.evaluate(async (version) => {
    // Where older builds kept the favorites and favorite fonts: a page that
    // finds them copies them into IndexedDB.
    window.localStorage.removeItem('billboard-builder:favorites:v1');
    window.localStorage.removeItem('billboard-builder:templates:v1');
    window.localStorage.removeItem('billboard-builder:favorite-fonts:v1');
    window.localStorage.removeItem('billboard-builder:library-sort:v1');
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('billboard-builder', version);
      request.onerror = () => reject(request.error);
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains('canvas')) {
          database.createObjectStore('canvas');
        }
        if (!database.objectStoreNames.contains('uploaded-fonts')) {
          database.createObjectStore('uploaded-fonts');
        }
      };
      request.onsuccess = () => {
        const database = request.result;
        const transaction = database.transaction(['canvas', 'uploaded-fonts'], 'readwrite');
        // Every key of the store: the saved canvas, the document library, the
        // favorites (`favorite:<id>`, `favorite-order`), the favorite fonts
        // (`favorite-font:<name>`) and what is set aside (`unreadable:<id>`).
        transaction.objectStore('canvas').clear();
        transaction.objectStore('uploaded-fonts').clear();
        transaction.onerror = () => reject(transaction.error);
        transaction.onabort = () => reject(transaction.error);
        transaction.oncomplete = () => {
          database.close();
          resolve();
        };
      };
    });
  }, EDITOR_DATABASE_VERSION);
}
