import { promises as fs } from 'node:fs';
import path from 'node:path';

import type { Page } from '@playwright/test';
import { expect, test } from './support/test';

import {
  createGroupedProjectDocument,
  createGroupNodeFixture,
  createProjectDocument,
  createRectangleFixture,
  createSimpleGroupFixture,
  createTextFixture,
} from './support/fixtures';
import {
  holdBundledFonts,
  openEditorWithSavedCanvas,
  openFreshEditor,
  waitForBundledFonts,
  waitForEditor,
} from './support/startup';
import { clickItem } from './support/canvas';
import {
  addGenerator,
  clickCanvasSaveItem,
  clickLayerRow,
  clickToolbarPopoverItem,
  openLayersTab,
  openPropertiesTab,
  statusBubblePlacement,
  waitForLibraryIdle,
} from './support/panels';
import {
  captureDownload,
  dropFileOnCanvas,
  pasteImageClipboardFile,
  readDownloadedJson,
  readDownloadedPngSize,
  readDownloadedSvg,
  saveAndReadProject,
  startProjectFileChooser,
  uploadFont,
  uploadProject,
  uploadSvgImage,
} from './support/files';
import { readState } from './support/harness';
import {
  expectPersistedCanvasFontFiles,
  expectPersistedCanvasToReferenceFontFamily,
  readPersistedCanvasDocument,
  readSetAsideRecords,
  uploadNamedFontFromPath,
} from './support/persistence';

/** The keys of the stored uploaded font files (`uploaded:<file name>`), sorted. */
async function readUploadedFontKeys(page: Page) {
  return page.evaluate(async () => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('billboard-builder', 3);
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
    });

    try {
      return await new Promise<string[]>((resolve, reject) => {
        const transaction = database.transaction('uploaded-fonts', 'readonly');
        const store = transaction.objectStore('uploaded-fonts');
        const request = store.getAllKeys();
        request.onerror = () => reject(request.error);
        request.onsuccess = () => resolve(request.result.map(String));
      });
    } finally {
      database.close();
    }
  });
}

async function countUploadedFontRecords(page: Page) {
  return (await readUploadedFontKeys(page)).length;
}

async function expectUploadedFontRecordCount(page: Page, expectedCount: number) {
  await expect
    .poll(async () => countUploadedFontRecords(page), {
      message: `Expected uploaded font store count to become ${expectedCount}.`,
    })
    .toBe(expectedCount);
}

function bundledFontPath(fileName: string) {
  return path.join(process.cwd(), 'src/assets/fonts', fileName);
}

async function selectTextLayerInProperties(page: Page) {
  await openLayersTab(page);
  await page.getByRole('button', { name: 'Text', exact: true }).click();
  await openPropertiesTab(page);
}

/** Picks `family`'s regular weight, from its submenu where it has other weights (its Bold, say). */
async function chooseFontFamily(page: Page, family: string) {
  await page.getByTestId('font-family-picker-trigger').click();
  const row = page.getByRole('option', { name: family, exact: true });
  const hasWeights = (await row.getAttribute('aria-expanded')) !== null;
  await row.click();
  if (hasWeights) {
    await page
      .getByTestId('font-family-picker-submenu')
      .getByRole('option', { name: `${family} Regular` })
      .click();
  }
  await expect(page.getByTestId('font-family-picker-trigger')).toHaveText(family);
}

/**
 * How wide the browser draws a sample in the regular and in the bold weight of a
 * family. Each value depends on which font file the browser picks for that
 * weight, so it changes if one of the family's files is missing.
 */
async function measureRegularAndBoldText(page: Page, family: string) {
  return page.evaluate((fontFamily) => {
    const context = document.createElement('canvas').getContext('2d');
    if (!context) {
      throw new Error('2D canvas is unavailable.');
    }
    const widthAt = (weight: number) => {
      context.font = `${weight} 200px ${JSON.stringify(fontFamily)}`;
      return context.measureText('Hamburgefonstiv').width;
    };
    return { regular: widthAt(400), bold: widthAt(700) };
  }, family);
}

const PERSIST_PROBE_FONT_KEYS = [
  'uploaded:PersistProbe-Bold.otf',
  'uploaded:PersistProbe-Regular.otf',
];

/**
 * Imports a font the canvas never uses. The startup clean-up deletes it, so its
 * absence after a reload shows that the clean-up has run.
 */
async function importUnusedFont(page: Page) {
  await uploadNamedFontFromPath(
    page,
    bundledFontPath('CalSans-Regular.ttf'),
    'Unused-Upload-Regular.ttf',
  );
}

/**
 * After a reload: both "Persist Probe" files are still stored and regular and
 * bold text are drawn exactly as before it.
 */
async function expectPersistProbeFamilyRestored(
  page: Page,
  widthsBeforeReload: Awaited<ReturnType<typeof measureRegularAndBoldText>>,
) {
  await selectTextLayerInProperties(page);
  await expect(page.getByTestId('font-family-picker-trigger')).toContainText('Persist Probe');
  await expect
    .poll(async () => readUploadedFontKeys(page), {
      message: 'Expected only the two Persist Probe files to remain stored after the reload.',
    })
    .toEqual(PERSIST_PROBE_FONT_KEYS);
  await expect
    .poll(async () => measureRegularAndBoldText(page, 'Persist Probe'), {
      message: 'Expected regular and bold text to be drawn with the same files as before the reload.',
    })
    .toEqual(widthsBeforeReload);
  await expect(page.getByText('Missing fonts')).toHaveCount(0);
  // Still both, now that the start-up work has long finished.
  expect(await readUploadedFontKeys(page)).toEqual(PERSIST_PROBE_FONT_KEYS);
}

test.describe('editor file and persistence flows', () => {
  test('FL-05 uploads images and fonts through the real hidden file inputs', async ({ page }) => {
    await openFreshEditor(page);

    await uploadSvgImage(page);
    await openLayersTab(page);
    await expect(page.getByRole('button', { name: 'Image', exact: true })).toBeVisible();

    await uploadProject(page, createProjectDocument([createTextFixture({ id: 'text-upload' })]), 'text-project.json');
    await openLayersTab(page);
    await page.getByRole('button', { name: 'Text', exact: true }).click();
    await openPropertiesTab(page);

    const fontPath = path.join(process.cwd(), 'src/assets/fonts/CalSans-Regular.ttf');
    await uploadFont(page, fontPath);
    await page.getByTestId('font-family-picker-trigger').click();
    const uploadedFontOption = page.getByRole('option', { name: 'Cal Sans' }).first();
    await expect(uploadedFontOption).toBeVisible();
    await uploadedFontOption.click();
    await expect(page.getByTestId('font-family-picker-trigger')).toContainText('Cal Sans');
  });

  // The images added, as the harness reads the selection after each: where
  // each one's corner is.
  async function addedImageCorner(page: Page) {
    let corner: { x: number; y: number } | null = null;
    await expect
      .poll(async () => {
        const [item] = (await readState(page)).selectedItems ?? [];
        corner = item?.kind === 'image' ? { x: Number(item.x), y: Number(item.y) } : null;
        return corner;
      })
      .not.toBeNull();
    return corner!;
  }

  test('FL-24 UI-12 an image added twice with Add image lands a step down and right, and the button is not left looking pressed (B79, B82)', async ({ page }) => {
    await openFreshEditor(page);
    const addImage = page.getByRole('button', { name: 'Add image', exact: true });

    await uploadSvgImage(page, 'first.svg');
    const first = await addedImageCorner(page);
    await expect(addImage).not.toBeFocused();
    expect(await addImage.evaluate((button) => button.matches(':focus-visible'))).toBe(false);

    await uploadSvgImage(page, 'second.svg');
    await expect.poll(async () => (await readState(page)).renderedItemCount).toBe(2);
    expect(await addedImageCorner(page)).toEqual({ x: first.x + 24, y: first.y + 24 });
  });

  test('CB-15 an image pasted twice lands a step down and right the second time (B82)', async ({ page }) => {
    await openFreshEditor(page);
    expect((await pasteImageClipboardFile(page)).defaultPrevented).toBe(true);
    const first = await addedImageCorner(page);
    await pasteImageClipboardFile(page);
    await expect.poll(async () => (await readState(page)).renderedItemCount).toBe(2);
    expect(await addedImageCorner(page)).toEqual({ x: first.x + 24, y: first.y + 24 });
  });

  test('FL-25 an image file dropped on the canvas is added to it, another file is refused with a message, and the tab stays on the editor (B83)', async ({ page }) => {
    await openFreshEditor(page);
    const editorUrl = page.url();

    const project = { name: 'project.json', type: 'application/json', content: '{}' };
    expect(await dropFileOnCanvas(page, project)).toEqual({ dragoverTaken: true, dropTaken: true });
    await expect(page.getByRole('alert').getByRole('paragraph')).toHaveText(
      'Only image files can be dropped on the canvas.',
    );
    expect((await readState(page)).renderedItemCount).toBe(0);

    expect(await dropFileOnCanvas(page)).toEqual({ dragoverTaken: true, dropTaken: true });
    await addedImageCorner(page);
    await expect.poll(async () => (await readState(page)).renderedItemCount).toBe(1);
    await openLayersTab(page);
    await expect(page.getByRole('button', { name: 'Reorder dropped-image.svg', exact: true })).toBeVisible();
    expect(page.url()).toBe(editorUrl);
  });

  test('sizes uploaded SVGs from their viewBox when explicit dimensions are missing', async ({ page }) => {
    await openFreshEditor(page);

    await uploadSvgImage(
      page,
      'viewbox-only.svg',
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180"><rect width="320" height="180" fill="#22d3ee"/></svg>',
    );

    // Newly added images are auto-selected; sizing must come from the parsed
    // viewBox rather than the browser-dependent natural size.
    await expect
      .poll(async () => {
        const debug = await readState(page);
        return (debug.selectedItems ?? []).map((item) => ({
          kind: item.kind,
          width: item.width,
          height: item.height,
        }));
      })
      .toEqual([{ kind: 'image', width: 320, height: 180 }]);
  });

  test('FL-06 FL-08 reload restores uploaded fonts used by the persisted canvas without showing a missing-font warning', async ({ page }) => {
    await openFreshEditor(page);
    await uploadProject(
      page,
      createProjectDocument([createTextFixture({ id: 'persisted-font-text' })]),
      'persisted-font-project.json',
    );
    await openLayersTab(page);
    await page.getByRole('button', { name: 'Text', exact: true }).click();
    await openPropertiesTab(page);

    const fontPath = path.join(process.cwd(), 'src/assets/fonts/CalSans-Regular.ttf');
    await uploadNamedFontFromPath(page, fontPath, 'Uploaded-Only-Regular.ttf');
    await page.getByTestId('font-family-picker-trigger').click();
    const uploadedFontOption = page.getByRole('option', { name: 'Uploaded Only' }).first();
    await expect(uploadedFontOption).toBeVisible();
    await uploadedFontOption.click();
    await expect(page.getByTestId('font-family-picker-trigger')).toContainText('Uploaded Only');

    await expectUploadedFontRecordCount(page, 1);
    await expectPersistedCanvasToReferenceFontFamily(page, 'Uploaded Only', ['Uploaded Only']);

    await page.reload();
    await waitForEditor(page);
    await openLayersTab(page);
    await page.getByRole('button', { name: 'Text', exact: true }).click();
    await openPropertiesTab(page);
    await expect(page.getByText('Missing fonts')).toHaveCount(0);
    await expect(page.getByTestId('font-family-picker-trigger')).toContainText('Uploaded Only');
    await expectUploadedFontRecordCount(page, 1);
  });

  test('FL-08 reload purges persisted uploaded fonts once neither canvas nor favorites reference them', async ({ page }) => {
    await openFreshEditor(page);
    await uploadProject(
      page,
      createProjectDocument([createTextFixture({ id: 'purged-font-text' })]),
      'purged-font-project.json',
    );
    await openLayersTab(page);
    await page.getByRole('button', { name: 'Text', exact: true }).click();
    await openPropertiesTab(page);

    const fontPath = path.join(process.cwd(), 'src/assets/fonts/CalSans-Regular.ttf');
    await uploadNamedFontFromPath(page, fontPath, 'Uploaded-Only-Regular.ttf');
    await page.getByTestId('font-family-picker-trigger').click();
    await page.getByRole('option', { name: 'Uploaded Only' }).first().click();
    await expect(page.getByTestId('font-family-picker-trigger')).toContainText('Uploaded Only');
    await expectUploadedFontRecordCount(page, 1);
    await expectPersistedCanvasToReferenceFontFamily(page, 'Uploaded Only', ['Uploaded Only']);

    await page.getByTestId('font-family-picker-trigger').click();
    await page.getByRole('option', { name: 'Arial' }).first().click();
    await expect(page.getByTestId('font-family-picker-trigger')).toContainText('Arial');
    await expectPersistedCanvasToReferenceFontFamily(page, 'Arial', []);

    await page.reload();
    await waitForEditor(page);
    await openLayersTab(page);
    await page.getByRole('button', { name: 'Text', exact: true }).click();
    await openPropertiesTab(page);
    await expect(page.getByText('Missing fonts')).toHaveCount(0);
    await expect(page.getByTestId('font-family-picker-trigger')).toContainText('Arial');
    await expectUploadedFontRecordCount(page, 0);

    await page.getByTestId('font-family-picker-trigger').click();
    await expect(page.getByRole('option', { name: 'Uploaded Only' })).toHaveCount(0);
  });

  // Regression: the canvas referenced only the first file of an uploaded family,
  // so a reload restored that one and deleted the others. Text in a lost weight
  // was then drawn with the remaining file, without any missing-font warning.
  test('FL-12 reload keeps every file of an uploaded font family that the canvas uses', async ({ page }) => {
    await openFreshEditor(page);
    await uploadProject(
      page,
      createProjectDocument([createTextFixture({ id: 'font-family-text' })]),
      'font-family-project.json',
    );
    await selectTextLayerInProperties(page);

    // The family name, weight and style of an imported font come from its file name.
    await uploadNamedFontFromPath(page, bundledFontPath('Barlow-Bold.ttf'), 'PersistProbe-Bold.otf');
    await uploadNamedFontFromPath(page, bundledFontPath('Barlow-Regular.ttf'), 'PersistProbe-Regular.otf');
    await importUnusedFont(page);
    await expectUploadedFontRecordCount(page, 3);

    await chooseFontFamily(page, 'Persist Probe');
    await expectPersistedCanvasFontFiles(page, ['PersistProbe-Bold.otf', 'PersistProbe-Regular.otf']);
    const widthsBeforeReload = await measureRegularAndBoldText(page, 'Persist Probe');
    expect(widthsBeforeReload.bold).not.toBe(widthsBeforeReload.regular);

    await page.reload();
    await waitForEditor(page);
    await expectPersistProbeFamilyRestored(page, widthsBeforeReload);
  });

  test('FL-13 reload keeps a font file imported after its family was already in use', async ({ page }) => {
    await openFreshEditor(page);
    await uploadProject(
      page,
      createProjectDocument([createTextFixture({ id: 'late-font-text' })]),
      'late-font-project.json',
    );
    await selectTextLayerInProperties(page);

    await uploadNamedFontFromPath(page, bundledFontPath('Barlow-Regular.ttf'), 'PersistProbe-Regular.otf');
    await chooseFontFamily(page, 'Persist Probe');
    await expectPersistedCanvasFontFiles(page, ['PersistProbe-Regular.otf']);
    // The family has no bold file yet. Bold is offered all the same: the browser
    // fakes it from the regular file, which leaves the text as wide as it is.
    await expect(page.getByRole('button', { name: 'Bold', exact: true })).toBeEnabled();
    const widthsBeforeBoldFile = await measureRegularAndBoldText(page, 'Persist Probe');
    expect(widthsBeforeBoldFile.bold).toBe(widthsBeforeBoldFile.regular);

    await uploadNamedFontFromPath(page, bundledFontPath('Barlow-Bold.ttf'), 'PersistProbe-Bold.otf');
    await importUnusedFont(page);
    await expectUploadedFontRecordCount(page, 3);
    await expectPersistedCanvasFontFiles(page, ['PersistProbe-Regular.otf', 'PersistProbe-Bold.otf']);
    const widthsBeforeReload = await measureRegularAndBoldText(page, 'Persist Probe');
    expect(widthsBeforeReload.bold).not.toBe(widthsBeforeReload.regular);

    await page.reload();
    await waitForEditor(page);
    await expectPersistProbeFamilyRestored(page, widthsBeforeReload);
  });

  // Regression: unused uploaded fonts are deleted at startup. That used to wait
  // for the bundled fonts while the editor was already usable, and a font
  // imported in the meantime was deleted as unused: it was missing after the next
  // reload.
  test('FL-14 reload keeps a font that was imported while the bundled fonts were still loading', async ({ page }) => {
    const project = createProjectDocument([createTextFixture({ id: 'early-import-text' })]);
    await openFreshEditor(page);
    await uploadProject(page, project, 'early-import-project.json');
    await selectTextLayerInProperties(page);
    await importUnusedFont(page);
    await expectUploadedFontRecordCount(page, 1);
    await expectPersistedCanvasToReferenceFontFamily(page, 'Arial', []);

    const bundledFonts = await holdBundledFonts(page);
    await page.reload();
    await waitForEditor(page);

    await selectTextLayerInProperties(page);
    await uploadNamedFontFromPath(page, bundledFontPath('Barlow-Bold.ttf'), 'Early-Import-Regular.otf');
    await expect
      .poll(async () => readUploadedFontKeys(page), {
        message: 'Expected the startup clean-up to delete the unused font and keep the one just imported.',
      })
      .toEqual(['uploaded:Early-Import-Regular.otf']);

    bundledFonts.release();
    await waitForBundledFonts(page);
    expect(await readUploadedFontKeys(page)).toEqual(['uploaded:Early-Import-Regular.otf']);

    await selectTextLayerInProperties(page);
    await chooseFontFamily(page, 'Early Import');
    await expectPersistedCanvasFontFiles(page, ['Early-Import-Regular.otf']);
    const widthsBeforeReload = await measureRegularAndBoldText(page, 'Early Import');

    await page.reload();
    await waitForEditor(page);
    await selectTextLayerInProperties(page);
    await expect(page.getByTestId('font-family-picker-trigger')).toContainText('Early Import');
    await expect
      .poll(async () => measureRegularAndBoldText(page, 'Early Import'), {
        message: 'Expected the imported font to be restored after the reload.',
      })
      .toEqual(widthsBeforeReload);
    await expect(page.getByText('Missing fonts')).toHaveCount(0);
    expect(await readUploadedFontKeys(page)).toEqual(['uploaded:Early-Import-Regular.otf']);
  });

  test('FL-01 FL-02 FL-04 round-trips project save/open and exports a PNG with the canvas dimensions', async ({ page }) => {
    const document = createProjectDocument([
      createRectangleFixture({ id: 'roundtrip-rect', x: 120, y: 140, width: 240, height: 140 }),
      createTextFixture({ id: 'roundtrip-text', x: 460, y: 160, text: 'Round trip' }),
    ]);

    await openFreshEditor(page);
    await uploadProject(page, document, 'roundtrip.json');

    const projectDownload = await captureDownload(page, async () => {
      await clickCanvasSaveItem(page, 'To JSON');
    });
    const savedDocument = await readDownloadedJson(projectDownload);

    expect(savedDocument.version).toBe(2);
    expect(savedDocument.nodes).toEqual([
      expect.objectContaining({ id: 'roundtrip-rect', x: 120, y: 140, width: 240, height: 140 }),
      expect.objectContaining({ id: 'roundtrip-text', x: 460, y: 160, text: 'Round trip' }),
    ]);
    expect(savedDocument.canvas).toEqual(document.canvas);

    await clickToolbarPopoverItem(page, 'Canvas', 'New');
    await openLayersTab(page);
    await expect(page.locator('.layer-row')).toHaveCount(0);

    const savedPath = await projectDownload.path();
    if (!savedPath) {
      throw new Error('Saved project download did not produce a local file.');
    }
    const chooser = await startProjectFileChooser(page);
    await chooser.setFiles(savedPath);
    await waitForLibraryIdle(page);
    await openLayersTab(page);
    await expect(page.locator('.layer-row')).toHaveCount(2);
    // EA/E2E-11: what was opened is what was saved, every field of it.
    expect(await saveAndReadProject(page)).toEqual(savedDocument);

    const pngSize = await readDownloadedPngSize(
      await captureDownload(page, async () => {
        await clickToolbarPopoverItem(page, 'Export', 'PNG');
      })
    );
    expect(pngSize).toEqual({ width: 1024, height: 1024 });
  });

  test('FL-11 writes the canvas to the system clipboard as image/png from the Export menu', async ({ page }) => {
    await openFreshEditor(page);
    await uploadProject(
      page,
      createProjectDocument([
        createRectangleFixture({ id: 'clipboard-rect', x: 200, y: 200, width: 240, height: 160 }),
      ]),
      'clipboard-fixture.json',
    );

    // Stub the clipboard API before any user-script can call it. We can't rely
    // on real clipboard permissions in headless Chromium, so we observe the
    // call instead and recover the captured Blob via a base64 round-trip
    // (Blob isn't serializable across the page<->test boundary).
    await page.evaluate(() => {
      const captured: Array<{ types: string[]; payloads: Record<string, string> }> = [];
      const originalClipboardItem = window.ClipboardItem;
      // A value may be a promise of the Blob, as the copy hands over (B46).
      const PatchedClipboardItem = function (this: object, data: Record<string, Blob | Promise<Blob>>) {
        Object.defineProperty(this, '__bbData', { value: data, enumerable: false });
        Object.defineProperty(this, 'types', { value: Object.keys(data), enumerable: true });
      } as unknown as typeof ClipboardItem;
      PatchedClipboardItem.supports = originalClipboardItem?.supports ?? (() => true);
      window.ClipboardItem = PatchedClipboardItem;

      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          write: async (items: Array<{ __bbData: Record<string, Blob | Promise<Blob>> }>) => {
            const result: Array<{ types: string[]; payloads: Record<string, string> }> = [];
            for (const item of items) {
              const types = Object.keys(item.__bbData);
              const payloads: Record<string, string> = {};
              for (const type of types) {
                const blob = await item.__bbData[type];
                const buffer = await blob.arrayBuffer();
                payloads[type] = btoa(String.fromCharCode(...new Uint8Array(buffer.slice(0, 8))));
              }
              result.push({ types, payloads });
            }
            captured.push(...result);
            (window as unknown as { __clipboardCaptures: typeof captured }).__clipboardCaptures = captured;
          },
        },
      });
      (window as unknown as { __clipboardCaptures: typeof captured }).__clipboardCaptures = captured;
    });

    await clickToolbarPopoverItem(page, 'Export', 'To clipboard');

    await expect(page.getByRole('status', { name: '' })).toHaveText('Copied to clipboard');
    // Under the Export button, on the page, clear of the Canvas menu beside it (B75).
    expect(await statusBubblePlacement(page)).toEqual({ onPage: true, covered: [] });

    const captures = await page.evaluate(
      () => (window as unknown as { __clipboardCaptures: Array<{ types: string[]; payloads: Record<string, string> }> }).__clipboardCaptures,
    );
    expect(captures).toHaveLength(1);
    expect(captures[0].types).toEqual(['image/png']);
    // The first 8 bytes of any PNG blob are the PNG signature: 89 50 4E 47 0D 0A 1A 0A.
    // Base64 of that signature is 'iVBORw0KGgo='.
    expect(captures[0].payloads['image/png']).toBe('iVBORw0KGgo=');
  });

  test('FL-03 resets to a new empty project through the real toolbar flow', async ({ page }) => {
    const document = createProjectDocument([
      createRectangleFixture({ id: 'new-project-rect', x: 140, y: 140, width: 180, height: 120 }),
    ]);

    await openFreshEditor(page);
    await uploadProject(page, document, 'new-project-fixture.json');

    await clickToolbarPopoverItem(page, 'Canvas', 'New');
    await openLayersTab(page);
    await expect(page.locator('.layer-row')).toHaveCount(0);
    await openPropertiesTab(page);
    await expect(page.getByText('Nothing selected')).toBeVisible();

    const savedProject = await readDownloadedJson(
      await captureDownload(page, async () => {
        await clickCanvasSaveItem(page, 'To JSON');
      }),
    );
    expect(savedProject.nodes).toEqual([]);
  });

  test('FL-08 FL-09 restores valid persisted state, and sets aside a saved canvas it cannot read until it is discarded', async ({ page }) => {
    const persistedDocument = createProjectDocument([
      createRectangleFixture({ id: 'persisted-rect', x: 200, y: 220, width: 180, height: 120 }),
    ]);

    await openFreshEditor(page);
    await openEditorWithSavedCanvas(page, persistedDocument);
    await expect
      .poll(async () => (await readState(page)).renderedItemCount, {
        message: 'waiting for persisted item to render after reload',
        timeout: 30_000,
      })
      .toBeGreaterThanOrEqual(1);
    await openLayersTab(page);
    await expect(page.locator('.layer-row')).toHaveCount(1);

    await openEditorWithSavedCanvas(page, '{not-valid-json');
    await openLayersTab(page);
    await expect(page.locator('.layer-row')).toHaveCount(0);

    // Set aside under a key of its own, never deleted, and offered in a banner.
    const banner = page.getByRole('region', { name: 'Data that could not be read' });
    await expect(banner).toContainText('The canvas stored in this browser could not be read');
    expect(await readSetAsideRecords(page)).toEqual([
      expect.objectContaining({ source: 'working-copy', raw: '{not-valid-json' }),
    ]);
    expect(await readPersistedCanvasDocument(page)).toBeNull();

    const download = await captureDownload(page, async () => {
      await banner.getByRole('button', { name: 'Download the canvas' }).click();
    });
    expect(download.suggestedFilename()).toMatch(/^unreadable-canvas-.+\.txt$/);
    expect(await readDownloadedSvg(download)).toBe('{not-valid-json');

    // Still there at the next start, until it is discarded.
    await page.reload();
    await waitForEditor(page);
    await expect(banner).toBeVisible();
    await banner.getByRole('button', { name: 'Discard the canvas' }).click();
    await expect(banner).toHaveCount(0);
    expect(await readSetAsideRecords(page)).toEqual([]);
  });

  // A decimal typed into a count box used to be stored as typed, and a canvas
  // holding one was then refused, and the saved canvas cleared.
  test('FL-20 opens a saved canvas and a project file that hold a decimal in a whole-number generator setting', async ({ page }) => {
    await openFreshEditor(page);
    await addGenerator(page, 'Diagonal Bands');
    const project = await saveAndReadProject(page);
    const [bands] = project.nodes as Array<{ generatorParams: Record<string, unknown> }>;
    bands.generatorParams.stripeCount = 5.5;

    const expectBandsWithSixBands = async () => {
      await openLayersTab(page);
      await clickLayerRow(page, 'Diagonal Bands');
      await openPropertiesTab(page);
      await expect(page.getByLabel('Band Count value')).toHaveValue('6');
    };

    await openEditorWithSavedCanvas(page, project);
    await expectBandsWithSixBands();

    await clickToolbarPopoverItem(page, 'Canvas', 'New');
    await openLayersTab(page);
    await expect(page.locator('.layer-row')).toHaveCount(0);
    await uploadProject(page, project, 'decimal-band-count.json');
    await expectBandsWithSixBands();
  });

  test('FL-21 a locked, hidden group stays locked and hidden through a reload and a saved file', async ({ page }) => {
    await openFreshEditor(page);
    await uploadProject(page, createSimpleGroupFixture(), 'locked-hidden-group.json');

    await openLayersTab(page);
    const groupRow = page.getByTestId('layers-row-simple-group');
    await groupRow.getByRole('button', { name: 'Lock layer' }).click();
    await groupRow.getByRole('button', { name: 'Hide layer' }).click();
    const expectGroupLockedAndHidden = async () => {
      await openLayersTab(page);
      await expect(groupRow.getByRole('button', { name: 'Unlock layer' })).toBeVisible();
      await expect(groupRow.getByRole('button', { name: 'Show layer' })).toBeVisible();
      // A hidden group draws none of its items.
      await expect.poll(async () => (await readState(page)).renderedItemCount).toBe(0);
    };
    await expectGroupLockedAndHidden();

    await expect
      .poll(async () => (await readPersistedCanvasDocument(page))?.nodes, {
        message: 'waiting for the locked, hidden group to be autosaved',
      })
      .toEqual([expect.objectContaining({ id: 'simple-group', locked: true, hidden: true })]);
    await page.reload();
    await waitForEditor(page);
    await expectGroupLockedAndHidden();

    const savedProject = await saveAndReadProject(page);
    expect(savedProject.nodes).toEqual([
      expect.objectContaining({ id: 'simple-group', locked: true, hidden: true }),
    ]);
    await clickToolbarPopoverItem(page, 'Canvas', 'New');
    await openLayersTab(page);
    await expect(page.locator('.layer-row')).toHaveCount(0);
    await uploadProject(page, savedProject, 'locked-hidden-group-roundtrip.json');
    await expectGroupLockedAndHidden();
  });

  test('canvas name defaults to "Untitled canvas", is editable, drives the save filename, and persists across reload', async ({ page }) => {
    await openFreshEditor(page);

    const display = page.getByTestId('canvas-name-display');
    await expect(display).toHaveText('Untitled canvas');

    await display.click();
    const input = page.getByTestId('canvas-name-input');
    await expect(input).toBeVisible();
    await expect(input).toHaveValue('Untitled canvas');
    await input.fill('My Banner');
    await input.press('Enter');

    await expect(display).toHaveText('My Banner');

    const projectDownload = await captureDownload(page, async () => {
      await clickCanvasSaveItem(page, 'To JSON');
    });
    expect(projectDownload.suggestedFilename()).toBe('My Banner.json');

    const savedDocument = await readDownloadedJson(projectDownload);
    expect(savedDocument.name).toBe('My Banner');

    // The rename is autosaved a moment after it is made: reload once it is stored.
    await expect
      .poll(async () => (await readPersistedCanvasDocument(page))?.name, {
        message: 'waiting for the renamed canvas to be autosaved',
      })
      .toBe('My Banner');
    await page.reload();
    await waitForEditor(page);
    await expect(page.getByTestId('canvas-name-display')).toHaveText('My Banner');

    await clickToolbarPopoverItem(page, 'Canvas', 'New');
    await expect(page.getByTestId('canvas-name-display')).toHaveText('Untitled canvas');

    const renamedFixture = createProjectDocument([]);
    (renamedFixture as Record<string, unknown>).name = 'Loaded Project';
    await uploadProject(page, renamedFixture, 'loaded-project.json');
    await expect(page.getByTestId('canvas-name-display')).toHaveText('Loaded Project');

    const renamedDownload = await captureDownload(page, async () => {
      await clickToolbarPopoverItem(page, 'Export', 'PNG');
    });
    expect(renamedDownload.suggestedFilename()).toBe('Loaded Project.png');
  });

  test('FL-07 round-trips grouped documents through save/open and restores grouped persistence on reload', async ({ page }) => {
    const groupedDocument = createGroupedProjectDocument([
      createGroupNodeFixture(
        [
          createRectangleFixture({
            id: 'persisted-group-rect',
            name: 'Persisted Group Rect',
            x: 180,
            y: 220,
            width: 180,
            height: 120,
          }),
          createTextFixture({
            id: 'persisted-group-text',
            name: 'Persisted Group Text',
            x: 230,
            y: 250,
            width: 220,
            height: 80,
            text: 'Persisted group',
          }),
        ],
        {
          id: 'persisted-group',
          name: 'Persisted Group',
          opacity: 0.72,
        },
      ),
    ]);

    await openFreshEditor(page);
    await uploadProject(page, groupedDocument, 'persisted-group.json');

    const savedGroupedDocument = await readDownloadedJson(
      await captureDownload(page, async () => {
        await clickCanvasSaveItem(page, 'To JSON');
      }),
    );

    expect(savedGroupedDocument.version).toBe(2);
    expect(savedGroupedDocument.nodes).toEqual([
      expect.objectContaining({
        id: 'persisted-group',
        kind: 'group',
        opacity: 0.72,
        children: [
          expect.objectContaining({ id: 'persisted-group-rect' }),
          expect.objectContaining({ id: 'persisted-group-text' }),
        ],
      }),
    ]);

    await clickToolbarPopoverItem(page, 'Canvas', 'New');
    await uploadProject(page, savedGroupedDocument, 'persisted-group-roundtrip.json');

    await openLayersTab(page);
    await expect(page.getByRole('button', { name: 'Persisted Group', exact: true })).toBeVisible();
    const persistedChevron = page.getByRole('button', { name: /^(Expand|Collapse) Persisted Group$/ });
    const persistedChevronLabel = await persistedChevron.getAttribute('aria-label');
    if (persistedChevronLabel?.startsWith('Expand')) {
      await persistedChevron.click();
    }
    await expect(page.getByRole('button', { name: 'Rectangle', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Text', exact: true })).toBeVisible();

    await clickItem(page, 'persisted-group-rect');
    await openPropertiesTab(page);
    await expect(page.getByRole('spinbutton', { name: 'Group Opacity value' })).toHaveValue('0.72');

    await openEditorWithSavedCanvas(page, savedGroupedDocument);
    await openLayersTab(page);
    await expect(page.getByRole('button', { name: 'Persisted Group', exact: true })).toBeVisible();
    await clickItem(page, 'persisted-group-rect');
    await openPropertiesTab(page);
    await expect(page.getByRole('spinbutton', { name: 'Group Opacity value' })).toHaveValue('0.72');
  });
});

// A dark-mode viewer: colorScheme is set at context creation (its own,
// non-serial context) so the SVG's prefers-color-scheme media query resolves
// against a genuine dark preference — exactly like a user whose OS is in dark
// mode. (page.emulateMedia is avoided: it force-pins the media feature and
// ignores the color-scheme override the fix relies on, which real Chromium
// honours.)
test.describe('imported SVGs under a dark-mode viewer', () => {
  test.use({ colorScheme: 'dark' });

  test('render their light appearance instead of a black rectangle', async ({ page }) => {
    await openFreshEditor(page);

    // An SVG rendered through <img> evaluates prefers-color-scheme against the
    // viewer's theme, so an import with dark-mode style rules would otherwise
    // paint its dark variant — here a solid black fill. Imports must rasterize
    // deterministically at their default (light) look.
    await uploadSvgImage(
      page,
      'dark-media.svg',
      '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200" viewBox="0 0 200 200">' +
        '<style>.p{fill:#ff00ff}@media (prefers-color-scheme: dark){.p{fill:#000}}</style>' +
        '<rect class="p" width="200" height="200"/></svg>',
    );
    await expect
      .poll(async () => (await readState(page)).renderedItemCount)
      .toBeGreaterThanOrEqual(1);

    const download = await captureDownload(page, async () => {
      await clickToolbarPopoverItem(page, 'Export', 'PNG');
    });
    const buffer = await fs.readFile(await download.path());
    const dataUrl = `data:image/png;base64,${buffer.toString('base64')}`;

    // The exported item pixels must be the light magenta, not the dark black.
    const scan = await page.evaluate(async (url) => {
      const ctx = await window.__bbDecodeImage!(url);
      const canvas = ctx.canvas;
      const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
      let magenta = 0;
      let opaqueBlack = 0;
      for (let i = 0; i < data.length; i += 4) {
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        const a = data[i + 3];
        if (a > 200 && r > 200 && b > 200 && g < 80) magenta++;
        if (a > 200 && r < 40 && g < 40 && b < 40) opaqueBlack++;
      }
      return { magenta, opaqueBlack };
    }, dataUrl);

    expect(scan.magenta).toBeGreaterThan(0);
    expect(scan.opaqueBlack).toBe(0);
  });
});
