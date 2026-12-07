import type { Locator, Page } from '@playwright/test';
import { expect, test } from './support/test';

import { createProjectDocument, createTextFixture } from './support/fixtures';
import { openFreshEditor, waitForBundledFonts, waitForEditor } from './support/startup';
import { openLayersTab, openPropertiesTab } from './support/panels';
import { uploadProject } from './support/files';
import { clickItem } from './support/canvas';
import { mockGoogleFonts, type GoogleFontFixture } from './support/googleFonts';
import {
  collectPersistedTextFontFamilies,
  expectPersistedCanvasFontFiles,
  expectPersistedCanvasToReferenceFontFamily,
  expectStoredUploadedFontFiles,
  readPersistedCanvasDocument,
} from './support/persistence';

// The stand-in Google Fonts. Each style of the family under test is served as
// a different bundled file, so a mix-up between styles shows.
const GOOGLE_FONTS: GoogleFontFixture[] = [
  {
    family: 'Testfont Display',
    category: 'display',
    files: { regular: 'Righteous-Regular.ttf' },
  },
  {
    family: 'Testfont Grotesk',
    category: 'sans-serif',
    files: {
      '300': 'Barlow-Light.ttf',
      regular: 'Barlow-Regular.ttf',
      italic: 'Barlow-Italic.ttf',
      '700': 'Barlow-Bold.ttf',
      '900': 'Barlow-Black.ttf',
    },
  },
  {
    family: 'Other Sans',
    category: 'sans-serif',
    files: { regular: 'Aldrich-Regular.ttf' },
  },
];

const trigger = (page: Page) => page.getByTestId('font-family-picker-trigger');
const menu = (page: Page) => page.getByTestId('font-family-picker-scroller');
/** A section of the menu: 'import', 'canvas', 'favorites' or 'all'. */
const section = (page: Page, id: string) => page.getByTestId(`font-menu-section-${id}`);
/** The full list. A font is also a row of each other section it belongs to. */
const allFonts = (page: Page) => section(page, 'all');
const submenu = (page: Page) => page.getByTestId('font-family-picker-submenu');
/** The star on a font's row in a part of the menu. It is no control inside the row: the menu takes its clicks. */
const star = (scope: Locator, name: string) =>
  scope.getByRole('option', { name, exact: true }).locator('[data-favorite-toggle]');
/** The stars on a font's rows, wherever it is listed, that are lit (or not). */
const stars = (page: Page, name: string, lit: boolean) =>
  page.getByRole('option', { name, exact: true }).locator(`[data-favorite="${lit}"]`);

async function openEditorWithSelectedText(page: Page) {
  await openFreshEditor(page);
  await uploadProject(page, createProjectDocument([createTextFixture({ id: 'font-menu-text' })]));
  await selectTextLayer(page);
}

async function selectTextLayer(page: Page) {
  await openLayersTab(page);
  await page.getByRole('button', { name: 'Text', exact: true }).click();
  await openPropertiesTab(page);
}

/** How wide the browser draws a sample in `family`: it differs between the font files used here. */
async function measureSample(page: Page, family: string, weight = 'normal') {
  return page.evaluate(([fontFamily, fontWeight]) => {
    const context = document.createElement('canvas').getContext('2d');
    if (!context) {
      throw new Error('2D canvas is unavailable.');
    }
    context.font = `${fontWeight} 48px "${fontFamily}"`;
    return context.measureText('Hamburgefonstiv 0123').width;
  }, [family, weight] as const);
}

test.describe('font menu', () => {
  test('gathers the weights of a bundled typeface under one row with a submenu', async ({ page }) => {
    await openEditorWithSelectedText(page);
    await waitForBundledFonts(page);

    await trigger(page).click();

    // One row for the family, and none for its weights.
    const family = allFonts(page).getByRole('option', { name: 'Barlow', exact: true });
    await expect(family).toHaveAttribute('aria-expanded', 'false');
    await expect(allFonts(page).getByRole('option', { name: /^Barlow / })).toHaveCount(0);
    await expect(submenu(page)).toHaveCount(0);

    await family.scrollIntoViewIfNeeded();
    await family.hover();

    await expect(submenu(page).getByRole('option')).toHaveText([
      'Thin',
      'Extra Light',
      'Light',
      'Regular',
      'Medium',
      'Semibold',
      'Bold',
      'Extrabold',
      'Black',
    ]);
    // The submenu is beside the menu, to its left, and wholly on the page.
    const menuBox = await page.locator('.font-family-picker-popover').boundingBox();
    const submenuBox = await submenu(page).boundingBox();
    const viewport = page.viewportSize();
    expect(menuBox && submenuBox && viewport).toBeTruthy();
    expect(submenuBox!.x + submenuBox!.width).toBeLessThanOrEqual(menuBox!.x);
    expect(submenuBox!.y).toBeGreaterThanOrEqual(0);
    expect(submenuBox!.y + submenuBox!.height).toBeLessThanOrEqual(viewport!.height);
    // Each weight is shown in its own face.
    await expect(submenu(page).getByRole('option', { name: 'Barlow Black' })).toHaveCSS(
      'font-family',
      /^"Barlow Black"/,
    );

    await submenu(page).getByRole('option', { name: 'Barlow Thin' }).click();

    await expect(trigger(page)).toHaveText('Barlow Thin');
    await expect(menu(page)).toHaveCount(0);
    await expect(submenu(page)).toHaveCount(0);
    await expectPersistedCanvasToReferenceFontFamily(page, 'Barlow Thin', ['Barlow Thin']);

    // Reopened, the menu is on the family, now one of the canvas's fonts, and
    // its submenu on the weight in use.
    await trigger(page).click();
    const familyInCanvas = section(page, 'canvas').getByRole('option', { name: 'Barlow', exact: true });
    await expect(familyInCanvas).toHaveAttribute('aria-selected', 'true');
    await expect(familyInCanvas).toBeInViewport();
    await expect(family).toHaveAttribute('aria-selected', 'true');
    // From the search field, which has the focus: Enter opens the family's weights.
    await page.keyboard.press('Enter');
    await expect(submenu(page).getByRole('option', { name: 'Barlow Thin' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(trigger(page)).toHaveText('Barlow Extra Light');
  });

  test('FL-28 narrows every section to the fonts a search matches, and picks from them by keyboard', async ({ page }) => {
    await openFreshEditor(page);
    await uploadProject(page, createProjectDocument([createTextFixture({ id: 'search-text' })]));
    await waitForBundledFonts(page);
    await clickItem(page, 'search-text');
    await trigger(page).click();

    // The search field has the focus as the menu opens; what is typed there is
    // no tool's hotkey (B, A, R and L would pick the Rectangle and Line tools).
    const searchField = page.getByRole('textbox', { name: 'Search fonts' });
    await expect(searchField).toBeFocused();
    await page.keyboard.type('bARl');
    await expect(page.getByRole('button', { name: 'Select (V)' })).toHaveAttribute('aria-pressed', 'true');

    // Every section is narrowed: Arial, the canvas's font, matches nothing, so its section goes.
    await expect(section(page, 'canvas')).toHaveCount(0);
    const rows = allFonts(page).getByRole('option');
    await expect(rows.first()).toHaveText('Barlow');
    for (const name of await rows.allTextContents()) {
      expect(name.toLowerCase()).toContain('barl');
    }

    // The keyboard is on the first match: Enter opens Barlow's weights, Down and Enter pick one.
    await page.keyboard.press('Enter');
    await expect(submenu(page)).toBeVisible();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(trigger(page)).toHaveText('Barlow Medium');
    await expect(menu(page)).toHaveCount(0);

    // Nothing matches: the menu says so. Escape clears the search, then closes the menu.
    await trigger(page).click();
    await page.keyboard.type('zzqq');
    await expect(page.locator('.font-menu-no-match')).toHaveText('No fonts match “zzqq”.');
    await expect(page.getByRole('option')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(searchField).toHaveValue('');
    await expect(section(page, 'canvas').getByRole('option', { name: 'Barlow', exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menu(page)).toHaveCount(0);
    await expect(trigger(page)).toBeFocused();
  });

  test('steps through the weights one by one with the arrow buttons', async ({ page }) => {
    await openEditorWithSelectedText(page);
    await waitForBundledFonts(page);
    await trigger(page).click();
    await allFonts(page).getByRole('option', { name: 'Barlow', exact: true }).click();
    await submenu(page).getByRole('option', { name: 'Barlow Regular' }).click();
    await expect(trigger(page)).toHaveText('Barlow');

    // The flat list is in name order, as before the menu had families.
    const next = page.getByRole('button', { name: 'Next font' });
    for (const family of ['Barlow Black', 'Barlow Bold', 'Barlow Extra Light', 'Barlow Extrabold']) {
      await next.click();
      await expect(trigger(page)).toHaveText(family);
    }
    await page.getByRole('button', { name: 'Previous font' }).click();
    await expect(trigger(page)).toHaveText('Barlow Extra Light');
  });

  test('offers Bold as a weight, and a family with only Bold files only as its Bold', async ({ page }) => {
    await openEditorWithSelectedText(page);
    await waitForBundledFonts(page);

    await trigger(page).click();
    const family = allFonts(page).getByRole('option', { name: 'Barlow', exact: true });
    await family.scrollIntoViewIfNeeded();
    await family.hover();
    await submenu(page).getByRole('option', { name: 'Barlow Bold' }).click();

    // The weight is the text's font, with Bold off, and draws with the Bold file.
    await expect(trigger(page)).toHaveText('Barlow Bold');
    await expect(page.getByRole('button', { name: 'Bold', exact: true })).toHaveAttribute('aria-pressed', 'false');
    await expectPersistedCanvasToReferenceFontFamily(page, 'Barlow Bold', ['Barlow Bold']);
    expect(await measureSample(page, 'Barlow Bold')).toBe(await measureSample(page, 'Barlow', 'bold'));
    expect(await measureSample(page, 'Barlow Bold')).not.toBe(await measureSample(page, 'Barlow'));

    // Super16Bit is published in Bold and Bold Oblique only: one row, named for what it draws.
    await trigger(page).click();
    await expect(allFonts(page).getByRole('option', { name: /^Super16Bit/ })).toHaveText(['Super16Bit Bold']);
  });

  test('imports a family from Google Fonts into the menu', async ({ page }) => {
    const google = await mockGoogleFonts(page, GOOGLE_FONTS);
    await openEditorWithSelectedText(page);
    await waitForBundledFonts(page);

    await trigger(page).click();
    await expect(page.getByRole('button', { name: 'Import font from file…' })).toBeVisible();
    // Nothing is asked of Google before its dialog is opened.
    expect(google.requests).toEqual([]);
    await page.getByRole('button', { name: 'Import font from Google…' }).click();

    const dialog = page.getByRole('dialog', { name: 'Import font from Google' });
    const nameBox = dialog.getByRole('combobox', { name: 'Font name' });
    await expect(nameBox).toBeFocused();
    await expect(menu(page)).toHaveCount(0);
    await expect(dialog.getByRole('button', { name: 'Add font' })).toBeDisabled();

    // The matches are listed while typing, each in its own typeface.
    await nameBox.pressSequentially('testf');
    const suggestions = dialog.getByRole('option');
    await expect(suggestions.locator('.google-font-suggestion-name')).toHaveText([
      'Testfont Display',
      'Testfont Grotesk',
    ]);
    await expect(suggestions.nth(0)).toContainText('Display');
    await expect(suggestions.nth(1)).toContainText('Sans serif · 5 styles');
    for (const [index, fileFamily] of [
      [0, 'Righteous'],
      [1, 'Barlow'],
    ] as const) {
      const name = suggestions.nth(index).locator('.google-font-suggestion-name');
      await expect(suggestions.nth(index)).toHaveAttribute('data-preview-ready', 'true');
      await expect(name).toHaveCSS('font-family', /^"gf-preview-name:Testfont /);
      // The name is drawn with the family's own file: as wide as in the bundled font it stands in for.
      const previewFamily = `gf-preview-name:${await name.textContent()}`;
      expect(await measureSample(page, previewFamily)).toBe(await measureSample(page, fileFamily));
    }

    // Picking a family shows a line in each of its styles.
    await nameBox.press('ArrowDown');
    await nameBox.press('Enter');
    await expect(nameBox).toHaveValue('Testfont Grotesk');
    await expect(suggestions).toHaveCount(0);
    const specimen = dialog.getByTestId('google-font-specimen');
    await expect(specimen).toHaveAttribute('data-preview-ready', 'true');
    await expect(specimen.locator('.google-font-specimen-label')).toHaveText([
      'Light',
      'Regular',
      'Italic',
      'Bold',
      'Black',
    ]);
    const blackSample = specimen
      .locator('label')
      .filter({ has: page.locator('.google-font-specimen-label', { hasText: /^Black$/ }) })
      .locator('.google-font-specimen-sample');
    await expect(blackSample).toHaveCSS('font-weight', '900');
    await expect(blackSample).toHaveCSS('font-family', /^"gf-preview-specimen:Testfont Grotesk"/);

    // A style can be left out.
    await specimen.getByRole('checkbox', { name: /Italic/ }).uncheck();
    await dialog.getByRole('button', { name: 'Add 4 fonts' }).click();

    await expect(dialog).toHaveCount(0);
    await expect(trigger(page)).toBeFocused();
    await expectStoredUploadedFontFiles(page, [
      'TestfontGrotesk-Black.ttf',
      'TestfontGrotesk-Bold.ttf',
      'TestfontGrotesk-Light.ttf',
      'TestfontGrotesk-Regular.ttf',
    ]);
    // The previews were for the dialog only.
    expect(
      await page.evaluate(() =>
        [...document.fonts].filter((face) => face.family.includes('gf-preview')).length,
      ),
    ).toBe(0);
    // The key the build was given went to the API, and only there.
    const apiRequests = google.requests.filter((url) => url.includes('www.googleapis.com'));
    expect(apiRequests.length).toBe(2);
    expect(apiRequests.map((url) => new URL(url).searchParams.get('key'))).toEqual([
      'e2e-placeholder-key',
      'e2e-placeholder-key',
    ]);
    expect(
      google.requests.filter(
        (url) => !url.includes('www.googleapis.com') && url.includes('e2e-placeholder-key'),
      ),
    ).toEqual([]);

    // The family is one row of the menu, its weights in the submenu, Bold among them.
    await trigger(page).click();
    const family = allFonts(page).getByRole('option', { name: 'Testfont Grotesk', exact: true });
    await family.scrollIntoViewIfNeeded();
    await family.click();
    await expect(submenu(page).getByRole('option')).toHaveText(['Light', 'Regular', 'Bold', 'Black']);
    await submenu(page).getByRole('option', { name: 'Testfont Grotesk Black' }).click();
    await expect(trigger(page)).toHaveText('Testfont Grotesk Black');

    // Each entry draws with the file of its own style.
    expect(await measureSample(page, 'Testfont Grotesk Black')).toBe(
      await measureSample(page, 'Barlow Black'),
    );
    expect(await measureSample(page, 'Testfont Grotesk Light')).toBe(
      await measureSample(page, 'Barlow Light'),
    );
    expect(await measureSample(page, 'Testfont Grotesk')).toBe(await measureSample(page, 'Barlow'));
    expect(await measureSample(page, 'Testfont Grotesk Black')).not.toBe(
      await measureSample(page, 'Testfont Grotesk'),
    );
    await expectPersistedCanvasFontFiles(page, ['TestfontGrotesk-Black.ttf']);

    // What the canvas uses survives a reload, like any imported font; the
    // styles nothing uses are dropped.
    await page.reload();
    await waitForEditor(page);
    await selectTextLayer(page);
    await expect(page.getByText('Missing fonts')).toHaveCount(0);
    await expect(trigger(page)).toHaveText('Testfont Grotesk Black');
    await expectStoredUploadedFontFiles(page, ['TestfontGrotesk-Black.ttf']);
    await waitForBundledFonts(page);
    expect(await measureSample(page, 'Testfont Grotesk Black')).toBe(
      await measureSample(page, 'Barlow Black'),
    );
  });

  test('gets the fonts a canvas is missing from Google Fonts, and names the ones that are not there', async ({ page }) => {
    const google = await mockGoogleFonts(page, GOOGLE_FONTS);
    await openFreshEditor(page);
    await waitForBundledFonts(page);
    expect(google.requests).toEqual([]);

    // A canvas from another computer: its fonts are not in this browser.
    await uploadProject(page, {
      ...createProjectDocument([
        createTextFixture({ id: 'google-text', fontFamily: 'Testfont Grotesk Black' }),
        createTextFixture({ id: 'ghost-text', name: 'Ghost', y: 300, fontFamily: 'Ghost Font' }),
      ]),
      fonts: [
        { family: 'Testfont Grotesk Black', sourceName: 'TestfontGrotesk-Black.ttf', kind: 'uploaded' },
        { family: 'Ghost Font', sourceName: 'GhostFont-Regular.ttf', kind: 'uploaded' },
      ],
    });

    // The Google font is fetched, stored and drawn with; the other stays missing.
    await expectStoredUploadedFontFiles(page, ['TestfontGrotesk-Black.ttf']);
    const warning = page.locator('.panel-section-banner.warning');
    await expect(warning).toContainText('Missing fonts');
    await expect(warning.locator('p')).toHaveText('Ghost Font');
    expect(await measureSample(page, 'Testfont Grotesk Black')).toBe(
      await measureSample(page, 'Barlow Black'),
    );
    // Only the file the canvas names was fetched, so the canvas is as it was saved.
    expect(google.requests.filter((url) => url.includes('fonts.gstatic.com'))).toEqual([
      'https://fonts.gstatic.com/s/testfontgrotesk/v1/900.ttf',
    ]);
    await expectPersistedCanvasFontFiles(page, ['TestfontGrotesk-Black.ttf', 'GhostFont-Regular.ttf']);

    // After a reload the font comes from storage: Google is not asked for it again.
    const fontFileRequests = google.requests.filter((url) => url.includes('fonts.gstatic.com')).length;
    await page.reload();
    await waitForEditor(page);
    await waitForBundledFonts(page);
    await expect(warning.locator('p')).toHaveText('Ghost Font');
    expect(await measureSample(page, 'Testfont Grotesk Black')).toBe(
      await measureSample(page, 'Barlow Black'),
    );
    expect(google.requests.filter((url) => url.includes('fonts.gstatic.com')).length).toBe(
      fontFileRequests,
    );
  });

  test('says so in the dialog when Google Fonts cannot be reached, and tries again on request', async ({ page }) => {
    let reachable = false;
    await mockGoogleFonts(page, GOOGLE_FONTS);
    // Registered last, so asked first: the list of fonts fails until `reachable`.
    await page.route('https://www.googleapis.com/webfonts/v1/webfonts**', async (route) => {
      if (reachable) {
        await route.fallback();
      } else {
        await route.abort('internetdisconnected');
      }
    });
    await openEditorWithSelectedText(page);

    await trigger(page).click();
    await page.getByRole('button', { name: 'Import font from Google…' }).click();

    const dialog = page.getByRole('dialog', { name: 'Import font from Google' });
    await expect(dialog.getByRole('alert')).toContainText('Could not reach Google Fonts.');

    reachable = true;
    await dialog.getByRole('button', { name: 'Try again' }).click();
    await expect(dialog.getByRole('alert')).toHaveCount(0);
    await dialog.getByRole('combobox', { name: 'Font name' }).fill('other');
    await expect(dialog.getByRole('option').locator('.google-font-suggestion-name')).toHaveText([
      'Other Sans',
    ]);

    // Escape closes the dialog and leaves the editor as it was.
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(trigger(page)).toHaveText('Arial');
  });

  test('lays the menu out in sections, wider than the panel, with headers that stay at the top', async ({ page }) => {
    await openEditorWithSelectedText(page);
    await waitForBundledFonts(page);
    await trigger(page).click();

    const scroller = page.getByTestId('font-family-picker-scroller');
    const header = (id: string) => section(page, id).locator('.font-menu-section-toggle');
    await expect(scroller.locator('.font-menu-section-toggle')).toHaveText([
      /^Import/,
      /^In this canvas/,
      /^Favorites/,
      /^All fonts/,
    ]);
    await expect(section(page, 'import').getByRole('button', { name: /^Import font from/ })).toHaveText([
      'Import font from file…',
      'Import font from Google…',
    ]);
    await expect(section(page, 'canvas').getByRole('option')).toHaveText(['Arial']);
    await expect(section(page, 'favorites')).toContainText('Star a font to keep it here.');

    // The menu is wider than the properties panel, and all of it shows: the
    // panel does not clip it, and it is wholly on the page.
    const menuBox = (await page.locator('.font-family-picker-popover').boundingBox())!;
    const panelBox = (await page.locator('.properties-panel').boundingBox())!;
    const viewport = page.viewportSize()!;
    expect(menuBox.width).toBeGreaterThan(panelBox.width);
    expect(menuBox.x).toBeGreaterThanOrEqual(0);
    expect(menuBox.x + menuBox.width).toBeLessThanOrEqual(viewport.width);
    expect(menuBox.y + menuBox.height).toBeLessThanOrEqual(viewport.height);
    expect(
      await page.evaluate(
        ([x, y]) =>
          Boolean(document.elementFromPoint(x, y)?.closest('.font-family-picker-popover')),
        [menuBox.x + 6, menuBox.y + 12] as const,
      ),
    ).toBe(true);

    // The names start at the same place, with or without the arrow of a family
    // before them, and a font's name is also its tooltip.
    const barlow = allFonts(page).getByRole('option', { name: 'Barlow', exact: true });
    const arial = allFonts(page).getByRole('option', { name: 'Arial', exact: true });
    const nameLeft = async (row: typeof barlow) =>
      (await row.locator('.font-family-picker-option-text').boundingBox())!.x;
    expect(await nameLeft(barlow)).toBe(await nameLeft(arial));
    await expect(barlow.locator('.font-family-picker-family-arrow')).toBeVisible();
    await expect(barlow).toHaveAttribute('title', 'Barlow');
    // A preview is the size of the import commands.
    expect(await arial.evaluate((row) => getComputedStyle(row).fontSize)).toBe(
      await page
        .getByRole('button', { name: 'Import font from file…' })
        .evaluate((button) => getComputedStyle(button).fontSize),
    );

    // A row far down the list is given its font when it comes near view, not before.
    const lastRow = allFonts(page).getByRole('option').last();
    await expect(arial).toHaveAttribute('data-preview-shown', 'true');
    await expect(lastRow).not.toHaveAttribute('data-preview-shown', 'true');

    // Scrolled into the full list, its header is at the top of the menu and
    // the ones before it are gone.
    await scroller.evaluate((element) => {
      element.scrollTop = 1500;
    });
    const scrollerBox = (await scroller.boundingBox())!;
    const pinnedBox = (await header('all').boundingBox())!;
    expect(Math.abs(pinnedBox.y - scrollerBox.y)).toBeLessThan(1);
    await expect(header('import')).not.toBeInViewport();
    await expect(header('favorites')).not.toBeInViewport();

    await lastRow.scrollIntoViewIfNeeded();
    await expect(lastRow).toHaveAttribute('data-preview-shown', 'true');
    expect(await lastRow.evaluate((row) => row.style.fontFamily)).not.toBe('');

    // A header closes its section, and opens it again.
    await header('all').click();
    await expect(header('all')).toHaveAttribute('aria-expanded', 'false');
    await expect(allFonts(page).getByRole('option')).toHaveCount(0);
    await expect(section(page, 'canvas').getByRole('option')).toHaveText(['Arial']);
    await header('all').click();
    await expect(arial).toBeVisible();
  });

  test('closes a submenu when the list scrolls or the pointer leaves the menu', async ({ page }) => {
    await openEditorWithSelectedText(page);
    await waitForBundledFonts(page);
    await trigger(page).click();

    const family = allFonts(page).getByRole('option', { name: 'Barlow', exact: true });
    await family.scrollIntoViewIfNeeded();
    await family.hover();
    await expect(submenu(page)).toBeVisible();

    // The wheel moves the rows under a pointer that stays where it is: the
    // submenu goes, and none opens for the families that pass under the pointer.
    await page.mouse.wheel(0, 300);
    await expect(submenu(page)).toHaveCount(0);
    await page.mouse.wheel(0, -300);
    await page.waitForTimeout(400);
    await expect(submenu(page)).toHaveCount(0);

    // Moving the pointer brings a submenu back; leaving the menu for the canvas closes it.
    await family.hover({ position: { x: 60, y: 6 } });
    await expect(submenu(page)).toBeVisible();
    await page.mouse.move(300, 300, { steps: 5 });
    await expect(submenu(page)).toHaveCount(0);
    await expect(menu(page)).toBeVisible();
  });

  // B69: on macOS the list moved one pixel more after a click had opened a
  // submenu, and the submenu closed under a pointer that was still on its row.
  test('FL-23 keeps a submenu beside its row while the list moves under a pointer still on the row', async ({ page }) => {
    await openEditorWithSelectedText(page);
    await waitForBundledFonts(page);
    await trigger(page).click();

    // Two weights: a submenu short enough to sit level with its row, not pinned above the window's bottom.
    const family = allFonts(page).getByRole('option', { name: 'Codystar', exact: true });
    await family.scrollIntoViewIfNeeded();
    await family.click();
    await expect(submenu(page)).toBeVisible();
    // The submenu is level with its row, where it goes when opened from the row as it is now.
    const expectPlacedAsIfOpenedNow = async () => {
      const kept = (await submenu(page).boundingBox())!;
      expect(Math.abs(kept.y - (await family.boundingBox())!.y)).toBeLessThan(0.5);
      await page.keyboard.press('Escape');
      await expect(submenu(page)).toHaveCount(0);
      await expect(menu(page)).toBeVisible();
      await family.click();
      const opened = (await submenu(page).boundingBox())!;
      expect(Math.abs(kept.x - opened.x)).toBeLessThan(0.5);
      expect(Math.abs(kept.y - opened.y)).toBeLessThan(0.5);
    };

    // The list moves a pixel on its own, as Chromium on macOS moved it after
    // bringing the row into view: the pointer is still on the row.
    await menu(page).evaluate((element) => {
      element.scrollTop += 1;
    });
    await page.waitForTimeout(300);
    await expect(submenu(page)).toBeVisible();
    await expect(family).toHaveAttribute('aria-expanded', 'true');
    await expectPlacedAsIfOpenedNow();

    // A short turn of the wheel that leaves the row under the pointer: the same.
    await page.mouse.wheel(0, 4);
    await page.waitForTimeout(300);
    await expect(submenu(page)).toBeVisible();
    await expectPlacedAsIfOpenedNow();

    // Once the row has moved out from under the pointer, the submenu goes
    // (the wheel test above has the long scroll).
    await page.mouse.wheel(0, 120);
    await expect(submenu(page)).toHaveCount(0);
  });

  test('reaches the star, the headers and the import commands from the keyboard', async ({ page }) => {
    await openEditorWithSelectedText(page);
    await waitForBundledFonts(page);
    await trigger(page).focus();
    await page.keyboard.press('ArrowDown');

    // The menu opens with the focus in its search field, the first Tab stop,
    // and the keyboard on the canvas's font, in that section's own list.
    const searchField = page.getByRole('textbox', { name: 'Search fonts' });
    await expect(searchField).toBeFocused();
    const canvasList = section(page, 'canvas').getByRole('listbox');
    await expect(canvasList).toHaveAttribute('tabindex', '0');
    // Past the import header, its two commands and the section's header.
    for (let stop = 0; stop < 5; stop += 1) {
      await page.keyboard.press('Tab');
    }
    await expect(canvasList).toBeFocused();

    // * stars the row the keyboard is on.
    await page.keyboard.press('*');
    await expect(section(page, 'favorites').getByRole('option')).toHaveText(['Arial']);
    await expect(canvasList).toBeFocused();

    // Back along the Tab stops: the section's header, then the import commands.
    await page.keyboard.press('Shift+Tab');
    await expect(section(page, 'canvas').locator('.font-menu-section-toggle')).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(page.getByRole('button', { name: 'Import font from Google…' })).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(page.getByRole('button', { name: 'Import font from file…' })).toBeFocused();

    // On past the list to the last header, which closes and opens its section.
    for (let stop = 0; stop < 5; stop += 1) {
      await page.keyboard.press('Tab');
    }
    const allHeader = allFonts(page).locator('.font-menu-section-toggle');
    await expect(allHeader).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(allHeader).toHaveAttribute('aria-expanded', 'false');
    await expect(allFonts(page).getByRole('option')).toHaveCount(0);
    await page.keyboard.press('Enter');
    await expect(allHeader).toHaveAttribute('aria-expanded', 'true');

    // Tab past the last stop leaves the menu, which closes, for what follows the font control.
    await page.keyboard.press('Tab');
    await expect(menu(page)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Next font' })).toBeFocused();
  });

  test('FL-19 stars a font in every section that lists it, and keeps favorites across a reload, imported fonts too', async ({ page }) => {
    await mockGoogleFonts(page, GOOGLE_FONTS);
    await openEditorWithSelectedText(page);
    await waitForBundledFonts(page);

    // An imported font that no canvas uses.
    await trigger(page).click();
    await page.getByRole('button', { name: 'Import font from Google…' }).click();
    const dialog = page.getByRole('dialog', { name: 'Import font from Google' });
    await dialog.getByRole('combobox', { name: 'Font name' }).pressSequentially('testfont d');
    await dialog.getByRole('option').first().click();
    await dialog.getByRole('button', { name: 'Add font' }).click();
    await expect(dialog).toHaveCount(0);
    await expectStoredUploadedFontFiles(page, ['TestfontDisplay-Regular.ttf']);

    await trigger(page).click();
    const favorites = section(page, 'favorites');
    await star(allFonts(page), 'Arial').click();
    await star(allFonts(page), 'Testfont Display').click();
    await star(allFonts(page), 'Barlow').click();

    // Starring picks nothing and leaves the menu open.
    await expect(trigger(page)).toHaveText('Arial');
    await expect(favorites.getByRole('option')).toHaveText(['Arial', 'Barlow', 'Testfont Display']);
    // Arial is in the canvas, in the favorites and in the full list: one star, shown in each.
    await expect(stars(page, 'Arial', true)).toHaveCount(3);
    await expect(stars(page, 'Barlow', true)).toHaveCount(2);
    await expect(star(section(page, 'canvas'), 'Arial')).toHaveAttribute('data-favorite', 'true');
    // A starred family is its row, submenu and all.
    await favorites.getByRole('option', { name: 'Barlow', exact: true }).hover();
    await expect(submenu(page).getByRole('option', { name: 'Barlow Black' })).toBeVisible();

    // The saved canvas does not use the imported font; only the favorite keeps it.
    await expect
      .poll(async () => {
        const saved = await readPersistedCanvasDocument(page);
        const nodes = Array.isArray(saved?.nodes) ? saved.nodes : [];
        return nodes.flatMap((node) => collectPersistedTextFontFamilies(node));
      })
      .toEqual(['Arial']);
    await page.reload();
    await waitForEditor(page);
    await selectTextLayer(page);
    await waitForBundledFonts(page);
    await trigger(page).click();

    await expect(favorites.getByRole('option')).toHaveText(['Arial', 'Barlow', 'Testfont Display']);
    await expectStoredUploadedFontFiles(page, ['TestfontDisplay-Regular.ttf']);
    expect(await measureSample(page, 'Testfont Display')).toBe(await measureSample(page, 'Righteous'));

    // Unstarred from any of its rows, it is unstarred in all, and leaves the favorites.
    await star(favorites, 'Arial').click();
    await expect(favorites.getByRole('option')).toHaveText(['Barlow', 'Testfont Display']);
    await expect(stars(page, 'Arial', false)).toHaveCount(2);

    // A favorite is picked like any other row.
    await favorites.getByRole('option', { name: 'Testfont Display', exact: true }).click();
    await expect(trigger(page)).toHaveText('Testfont Display');
    await expect(menu(page)).toHaveCount(0);
  });

  // B95: under a control near the bottom of the window the menu opened
  // downward anyway and ran off the page.
  test('FL-29 opens above a font control too near the bottom of the window, and stays wholly in it', async ({ page }) => {
    await openEditorWithSelectedText(page);
    await waitForBundledFonts(page);
    // A window that leaves 100 px under the font control: too little for the list.
    const before = (await trigger(page).boundingBox())!;
    await page.setViewportSize({ width: page.viewportSize()!.width, height: Math.round(before.y + before.height + 100) });
    const control = (await trigger(page).boundingBox())!;
    const viewport = page.viewportSize()!;
    expect(control.y + control.height).toBeLessThanOrEqual(viewport.height);
    await trigger(page).click();

    // The menu is above the control, its bottom on the control's top, and wholly in the window.
    const popover = page.locator('.font-family-picker-popover');
    const menuBox = (await popover.boundingBox())!;
    // The 8 px the placement keeps from the window's edge (MENU_WINDOW_MARGIN).
    expect(menuBox.y).toBeGreaterThanOrEqual(8);
    expect(menuBox.y + menuBox.height).toBeLessThanOrEqual(control.y + 2);
    expect(menuBox.y + menuBox.height).toBeLessThanOrEqual(viewport.height);

    // Its headers still stay at the top of the list as it scrolls.
    const scroller = page.getByTestId('font-family-picker-scroller');
    await scroller.evaluate((element) => {
      element.scrollTop = 1500;
    });
    const scrollerBox = (await scroller.boundingBox())!;
    const pinnedBox = (await section(page, 'all').locator('.font-menu-section-toggle').boundingBox())!;
    expect(Math.abs(pinnedBox.y - scrollerBox.y)).toBeLessThan(1);

    // A family's weights open beside it, wholly in the window too.
    const family = allFonts(page).getByRole('option', { name: 'Barlow', exact: true });
    await family.scrollIntoViewIfNeeded();
    await family.hover();
    await expect(submenu(page)).toBeVisible();
    const submenuBox = (await submenu(page).boundingBox())!;
    expect(submenuBox.x + submenuBox.width).toBeLessThanOrEqual(menuBox.x);
    expect(submenuBox.y).toBeGreaterThanOrEqual(0);
    expect(submenuBox.y + submenuBox.height).toBeLessThanOrEqual(viewport.height);
    await submenu(page).getByRole('option', { name: 'Barlow Bold' }).click();
    await expect(trigger(page)).toHaveText('Barlow Bold');
  });
});
