import { promises as fs } from 'node:fs';

import type { Page } from '@playwright/test';
import { expect, test } from './support/test';

import {
  createEllipseFixture,
  createGroupedProjectDocument,
  createProjectDocument,
  createRectangleFixture,
  createTextFixture,
} from './support/fixtures';
import {
  BUNDLED_FONT_REQUEST,
  gotoEditor,
  holdBundledFonts,
  openFreshEditor,
  waitForBundledFonts,
  waitForEditor,
} from './support/startup';
import { clickItem } from './support/canvas';
import { clickToolbarPopoverItem, openFavoritesTab, openLayersTab } from './support/panels';
import { captureDownload, uploadProject } from './support/files';
import { DEFAULT_FONT_FAMILY, DEFAULT_FONT_FILES, isDefaultFontRequest } from './support/fonts';
import { readPersistedCanvasDocument } from './support/persistence';

/** Waits until the autosaved canvas holds exactly the layers with these names. */
async function expectSavedCanvasLayers(page: Page, names: string[]) {
  await expect
    .poll(
      async () => {
        const saved = await readPersistedCanvasDocument(page);
        const nodes = Array.isArray(saved?.nodes) ? (saved.nodes as Array<{ name?: string }>) : null;
        return nodes?.map((node) => node.name) ?? null;
      },
      { message: `waiting for the autosaved canvas to hold the layers ${names.join(', ')}` },
    )
    .toEqual(names);
}

/**
 * The Web Locks client id of the page that holds the editor's lock
 * (`EDITOR_TAB_LOCK_NAME` in src/app/editorTabLock.ts), or null while none does.
 */
async function editorLockHolder(page: Page): Promise<string | null> {
  return page.evaluate(async () => {
    const { held = [] } = await navigator.locks.query();
    return held.find((lock) => lock.name === 'billboard-builder-editor')?.clientId ?? null;
  });
}

/** A row of the Layers tab, which labels a shape by its kind. */
function layerRow(page: Page, name: string) {
  return page.getByRole('button', { name, exact: true });
}

// The editor used to be usable while startup was still waiting for the bundled
// fonts (about 38 MB). When they were in, startup replaced the canvas with the
// saved one, and nothing was autosaved before that. These tests keep the bundled
// fonts from arriving for as long as they need, all but the default font's,
// which the editor waits for (`holdBundledFonts`).
test.describe('editor startup', () => {
  test('SU-01 keeps a favorite inserted while the bundled fonts are still loading', async ({ page }) => {
    await openFreshEditor(page);
    await uploadProject(
      page,
      createGroupedProjectDocument([createRectangleFixture({ id: 'saved-rect', name: 'Saved Rect' })]),
      'saved-canvas.json',
    );
    await clickItem(page, 'saved-rect');
    await page.getByRole('button', { name: 'Save as favorite' }).click();
    await expect(page.getByRole('status')).toHaveText('Added to favorites');
    await expectSavedCanvasLayers(page, ['Saved Rect']);

    const bundledFonts = await holdBundledFonts(page);
    await page.reload();
    await waitForEditor(page);

    await openFavoritesTab(page);
    await page.getByRole('button', { name: /^Insert / }).click();
    await openLayersTab(page);
    // The saved layer and the inserted one.
    await expect(page.locator('.layer-row')).toHaveCount(2);

    bundledFonts.release();
    await waitForBundledFonts(page);
    await expect(page.locator('.layer-row')).toHaveCount(2);
    await expectSavedCanvasLayers(page, ['Saved Rect', 'Saved Rect']);

    await page.reload();
    await waitForEditor(page);
    await openLayersTab(page);
    await expect(page.locator('.layer-row')).toHaveCount(2);
  });

  test('SU-02 keeps a project opened while the bundled fonts are still loading', async ({ page }) => {
    await openFreshEditor(page);
    await uploadProject(
      page,
      createProjectDocument([createRectangleFixture({ id: 'saved-rect', name: 'Saved Rect' })]),
      'saved-canvas.json',
    );
    await expectSavedCanvasLayers(page, ['Saved Rect']);

    const bundledFonts = await holdBundledFonts(page);
    await page.reload();
    await waitForEditor(page);

    // The saved canvas is there as soon as the editor is.
    await openLayersTab(page);
    await expect(layerRow(page, 'Rectangle')).toBeVisible();

    await uploadProject(
      page,
      createProjectDocument([createEllipseFixture({ id: 'opened-ellipse', name: 'Opened Ellipse' })]),
      'opened-project.json',
    );
    await expect(layerRow(page, 'Ellipse')).toBeVisible();

    bundledFonts.release();
    await waitForBundledFonts(page);
    await expect(layerRow(page, 'Ellipse')).toBeVisible();
    await expect(layerRow(page, 'Rectangle')).toHaveCount(0);
    await expectSavedCanvasLayers(page, ['Opened Ellipse']);

    await page.reload();
    await waitForEditor(page);
    await openLayersTab(page);
    await expect(layerRow(page, 'Ellipse')).toBeVisible();
    await expect(layerRow(page, 'Rectangle')).toHaveCount(0);
  });

  test('SU-03 saves a canvas renamed while the bundled fonts are still loading', async ({ page }) => {
    const bundledFonts = await holdBundledFonts(page);
    await openFreshEditor(page);

    await page.getByTestId('canvas-name-display').click();
    await page.getByTestId('canvas-name-input').fill('Early Rename');
    await page.getByTestId('canvas-name-input').press('Enter');
    await expect(page.getByTestId('canvas-name-display')).toHaveText('Early Rename');
    await expect
      .poll(async () => (await readPersistedCanvasDocument(page))?.name, {
        message: 'waiting for the renamed canvas to be autosaved',
      })
      .toBe('Early Rename');

    // Still without the bundled fonts.
    await page.reload();
    await waitForEditor(page);
    await expect(page.getByTestId('canvas-name-display')).toHaveText('Early Rename');

    bundledFonts.release();
    await waitForBundledFonts(page);
    await expect(page.getByTestId('canvas-name-display')).toHaveText('Early Rename');
  });

  // The saved canvas goes on screen with its fonts already registered, because
  // text drawn before its font is registered keeps its fallback look. Its fonts
  // load first, with only the default font for new text, so it does not wait
  // for the other 190-odd files.
  test('SU-04 shows the saved canvas once its own fonts are in, before the other bundled fonts', async ({ page }) => {
    const text = 'Hamburgefonstiv';
    const fontSize = 96;
    await openFreshEditor(page);
    await waitForBundledFonts(page);
    await uploadProject(
      page,
      {
        ...createProjectDocument([
          createTextFixture({
            id: 'saved-text',
            text,
            fontFamily: 'Cal Sans',
            fontSize,
            x: 60,
            y: 100,
            width: 900,
            height: 140,
          }),
        ]),
        fonts: [{ family: 'Cal Sans', sourceName: 'CalSans-Regular.ttf', kind: 'bundled' }],
      },
      'saved-text.json',
    );
    await expectSavedCanvasLayers(page, ['Text']);

    // The default font for new text loads with the canvas font, saved canvas or not.
    const isFirstFont = (file: string) => file.startsWith('CalSans-') || isDefaultFontRequest(file);
    const requested: string[] = [];
    let releaseFirstFonts = () => {};
    let releaseOtherFonts = () => {};
    const firstFontsReleased = new Promise<void>((resolve) => {
      releaseFirstFonts = resolve;
    });
    const otherFontsReleased = new Promise<void>((resolve) => {
      releaseOtherFonts = resolve;
    });
    await page.route(BUNDLED_FONT_REQUEST, async (route) => {
      const file = decodeURIComponent(new URL(route.request().url()).pathname.split('/').at(-1) ?? '');
      requested.push(file);
      await (isFirstFont(file) ? firstFontsReleased : otherFontsReleased);
      await route.continue();
    });
    await page.reload();

    // While the canvas font and the default font are on their way: nothing else
    // has been asked for, and the editor is not there to be used yet.
    await expect
      .poll(() => requested.filter(isFirstFont).length, { timeout: 30_000 })
      .toBe(DEFAULT_FONT_FILES.length + 1);
    // Room for anything else that is going to be requested or shown to do so.
    await page.waitForTimeout(500);
    expect(requested.filter((file) => !isFirstFont(file))).toEqual([]);
    await expect(page.getByTestId('canvas-stage-root')).toHaveCount(0);
    await expect(page.locator('#boot-shell')).toBeVisible();

    releaseFirstFonts();
    await waitForEditor(page);
    await expect(page.locator('#boot-shell')).toHaveCount(0);
    await openLayersTab(page);
    await expect(layerRow(page, 'Text')).toBeVisible();
    // The other fonts are being fetched now, and are still held back.
    await expect.poll(() => requested.filter((file) => !isFirstFont(file)).length).toBeGreaterThan(0);
    expect(
      await page.evaluate(() => [
        ...new Set(
          [...document.fonts]
            .filter((face) => face.status === 'loaded')
            .map((face) => face.family.replace(/^["']|["']$/g, '')),
        ),
      ].sort()),
      // A Bold file is also the face of its own "<Family> Bold" entry.
    ).toEqual([DEFAULT_FONT_FAMILY, `${DEFAULT_FONT_FAMILY} Bold`, 'Cal Sans']);

    // The canvas drew the text with that font: the ink is as wide as the font
    // makes it, which no fallback font matches.
    const download = await captureDownload(page, async () => {
      await clickToolbarPopoverItem(page, 'Export', 'PNG');
    });
    const png = await fs.readFile(await download.path());
    const widths = await page.evaluate(
      async ({ pngBase64, sample, size }) => {
        const context = await window.__bbDecodeImage!(`data:image/png;base64,${pngBase64}`, { willReadFrequently: true });
        const canvas = context.canvas;
        const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
        let left = Infinity;
        let right = -Infinity;
        for (let y = 0; y < canvas.height; y += 1) {
          for (let x = 0; x < canvas.width; x += 1) {
            if (data[(y * canvas.width + x) * 4 + 3] > 128) {
              left = Math.min(left, x);
              right = Math.max(right, x);
            }
          }
        }
        const inkWidth = (family: string) => {
          context.font = `${size}px ${JSON.stringify(family)}`;
          const metrics = context.measureText(sample);
          return metrics.actualBoundingBoxLeft + metrics.actualBoundingBoxRight;
        };
        return {
          drawn: right - left + 1,
          canvasFont: inkWidth('Cal Sans'),
          fallbackFont: inkWidth('No Such Font'),
        };
      },
      { pngBase64: png.toString('base64'), sample: text, size: fontSize },
    );
    expect(Math.abs(widths.canvasFont - widths.fallbackFont)).toBeGreaterThan(20);
    expect(Math.abs(widths.drawn - widths.canvasFont)).toBeLessThanOrEqual(3);

    releaseOtherFonts();
    await waitForBundledFonts(page);
    await expect(page.getByText('Missing fonts')).toHaveCount(0);
  });

  // Two tabs would autosave over each other's working copy. Pages of one
  // browser context share storage and Web Locks, as two tabs do.
  test('SU-07 the page names its icon, and the server has it (B81)', async ({ page }) => {
    await openFreshEditor(page);
    // Without a named icon the browser asks for /favicon.ico, which the app
    // does not have, on every load.
    const href = await page.locator('link[rel="icon"]').evaluate((link) => (link as HTMLLinkElement).href);
    const response = await page.request.get(href);
    expect(response.status()).toBe(200);
    expect(response.headers()['content-type']).toContain('image/svg+xml');
    expect(await response.text()).toContain('<svg');
  });

  test('SU-05 opens the editor in one tab at a time, and in the second once the first closes', async ({ page }) => {
    await openFreshEditor(page);

    const secondTab = await page.context().newPage();
    await gotoEditor(secondTab);
    await expect(
      secondTab.getByRole('heading', { name: 'Billboard Builder is open in another tab' }),
    ).toBeVisible();
    await expect(secondTab.getByTestId('canvas-stage-root')).toHaveCount(0);

    await page.close();

    await waitForEditor(secondTab);
    await expect(secondTab.getByTestId('startup-notice')).toHaveCount(0);
  });

  test('SU-06 never shows the other-tab notice on a reload', async ({ page }) => {
    // Records, across reloads, whether the notice was ever put on the page.
    await page.addInitScript(() => {
      new MutationObserver(() => {
        if (document.querySelector('[data-testid="startup-notice"]')) {
          sessionStorage.setItem('bb-e2e-startup-notice-seen', 'true');
        }
      }).observe(document, { childList: true, subtree: true });
    });
    await openFreshEditor(page);
    let holder = await editorLockHolder(page);
    expect(holder).not.toBeNull();

    // The notice is shown only if the lock is not the page's within the delay
    // after the app mounts, so a reload has had its chance to show it once the
    // reloaded page holds the lock, which it takes before it reads anything.
    // Each reload waits for that, and no longer: waiting for the whole editor
    // (its fonts, the canvas renderer) after each one made this eleven full
    // startups, one of which outlasted the wait on a busy machine.
    for (let reload = 0; reload < 10; reload += 1) {
      await page.reload();
      const previous = holder;
      await expect
        .poll(async () => {
          holder = await editorLockHolder(page);
          return holder !== null && holder !== previous;
        }, { message: 'waiting for the reloaded page to hold the editor lock' })
        .toBe(true);
    }
    await waitForEditor(page);

    expect(await page.evaluate(() => sessionStorage.getItem('bb-e2e-startup-notice-seen'))).toBeNull();
  });
});
