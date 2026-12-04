import { expect, test } from '../support/test';
import {
  captureDownload,
  clickToolbarPopoverItem,
  createProjectDocument,
  createTextFixture,
  openFreshEditor,
  readDownloadedSvg,
  uploadProject,
  waitForBundledFonts,
} from '../support/editor';

// Run by playwright.shaper.config.ts in Chromium, Firefox and WebKit.
test('loads the text shaper and exports text as SVG', async ({ page }) => {
  const wasm = page.waitForResponse((response) => /harfbuzz[^/]*\.wasm(\?|$)/.test(response.url()));
  await openFreshEditor(page);
  await waitForBundledFonts(page);

  const albertus = { family: 'Albertus MT Std', file: 'Albertus MT Std Regular.otf' };
  const doc = {
    ...createProjectDocument([
      createTextFixture({
        id: 'shaped',
        name: 'shaped',
        // A ligature, and a letter the font draws from a base and a mark.
        text: `office ${String.fromCodePoint(0x163)}`,
        fontFamily: albertus.family,
        fontSize: 120,
        x: 40,
        y: 40,
        width: 1000,
        height: 300,
      }),
    ]),
    fonts: [{ family: albertus.family, sourceName: albertus.file, kind: 'bundled' }],
  };
  await uploadProject(page, doc, 'shaper.json');

  const svg = await readDownloadedSvg(
    await captureDownload(page, async () => {
      await clickToolbarPopoverItem(page, 'Export', 'SVG');
    }),
  );

  expect((await wasm).ok()).toBe(true);
  const paths = [...svg.matchAll(/<path d="([^"]+)"/g)].map((match) => match[1]);
  expect(paths).toHaveLength(1);
  expect(paths[0]).not.toContain('NaN');
});
