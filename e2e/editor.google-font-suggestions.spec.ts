import { expect, test } from './support/test';

import { createProjectDocument, createTextFixture } from './support/fixtures';
import { openFreshEditor, waitForBundledFonts } from './support/startup';
import { openLayersTab, openPropertiesTab } from './support/panels';
import { uploadProject } from './support/files';
import { mockGoogleFonts, type GoogleFontFixture } from './support/googleFonts';

// More matches than the list shows at once.
const MANY_FONTS: GoogleFontFixture[] = 'ABCDEFGHIJKLMN'.split('').map((letter) => ({
  family: `Scroller ${letter}`,
  category: 'sans-serif',
  files: { regular: 'Barlow-Regular.ttf' },
}));

test.describe('Google font import suggestions', () => {
  test('arrowing through the suggestions keeps the highlighted one in view', async ({ page }) => {
    await mockGoogleFonts(page, MANY_FONTS);
    await openFreshEditor(page);
    await uploadProject(page, createProjectDocument([createTextFixture({ id: 'suggest-text' })]));
    await waitForBundledFonts(page);
    await openLayersTab(page);
    await page.getByRole('button', { name: 'Text', exact: true }).click();
    await openPropertiesTab(page);

    await page.getByTestId('font-family-picker-trigger').click();
    await page.getByRole('button', { name: 'Import font from Google…' }).click();
    const dialog = page.getByRole('dialog', { name: 'Import font from Google' });
    const nameBox = dialog.getByRole('combobox', { name: 'Font name' });
    await nameBox.pressSequentially('scroller');
    const list = dialog.getByRole('listbox', { name: 'Matching fonts' });
    await expect(list.getByRole('option')).toHaveCount(12);
    // The list is shorter than its rows, so the last ones are out of sight.
    expect(await list.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);

    const inView = (index: number) =>
      list.evaluate((element, optionIndex) => {
        const option = element.querySelectorAll('[role="option"]')[optionIndex];
        const box = option.getBoundingClientRect();
        const frame = element.getBoundingClientRect();
        return box.top >= frame.top - 1 && box.bottom <= frame.bottom + 1;
      }, index);

    for (let index = 1; index <= 11; index++) {
      await nameBox.press('ArrowDown');
      await expect(list.getByRole('option').nth(index)).toHaveAttribute('aria-selected', 'true');
      expect(await inView(index), `suggestion ${index} is in view`).toBe(true);
    }
    for (let index = 10; index >= 0; index--) {
      await nameBox.press('ArrowUp');
      await expect(list.getByRole('option').nth(index)).toHaveAttribute('aria-selected', 'true');
      expect(await inView(index), `suggestion ${index} is in view`).toBe(true);
    }
  });
});
