import type { Page } from '@playwright/test';
import { expect, test } from './support/test';

import { createImageFixture, createProjectDocument } from './support/fixtures';
import { openFreshEditor } from './support/startup';
import { clickItem } from './support/canvas';
import { openPropertiesTab } from './support/panels';
import { exportPngPixels, uploadProject } from './support/files';
import { readState } from './support/harness';

type Ink = 'cyan' | 'orange' | 'other';

/** Export > PNG and name the colour at each canvas point. */
async function exportAndSample(
  page: Page,
  points: Array<{ x: number; y: number }>,
): Promise<Ink[]> {
  return (await exportPngPixels(page, points)).map(({ r, g, b }) => {
    // The fixture's circle is #22d3ee, its rounded rectangle #f97316.
    if (r < 90 && g > 170 && b > 190) return 'cyan';
    if (r > 200 && g > 70 && g < 160 && b < 80) return 'orange';
    return 'other';
  });
}

test.describe('Image mirror', () => {
  // Pixi's width setter keeps the sign the sprite's scale already has. The
  // mirror used to be drawn with a negative sprite width, so un-mirroring left
  // the sprite flipped and moved it outside its clip mask: the image vanished,
  // and came and went on further clicks.
  test('PI-09b flips the image back and forth on repeated clicks', async ({ page }) => {
    // 160x90 at (520, 320): a cyan circle on the left, an orange block on the right.
    const image = createImageFixture({ id: 'mirror-image' });

    await openFreshEditor(page);
    await uploadProject(
      page,
      { ...createProjectDocument([image]), background: '#ffffffff' },
      'image-mirror.json',
    );
    await expect.poll(async () => (await readState(page)).renderedItemCount).toBe(1);

    // The circle's centre, and the same distance in from the opposite edge,
    // which falls inside the orange block.
    const points = [
      { x: 520 + 45, y: 320 + 45 },
      { x: 520 + 160 - 45, y: 320 + 45 },
    ];
    const plain: Ink[] = ['cyan', 'orange'];
    const mirrored: Ink[] = ['orange', 'cyan'];

    expect(await exportAndSample(page, points)).toEqual(plain);

    await clickItem(page, 'mirror-image');
    await openPropertiesTab(page);
    const mirrorButton = page.getByRole('button', { name: 'Mirror' });

    for (const [click, expected] of [mirrored, plain, mirrored, plain].entries()) {
      await test.step(`click ${click + 1}`, async () => {
        await mirrorButton.click();
        await expect(mirrorButton).toHaveAttribute(
          'aria-pressed',
          expected === mirrored ? 'true' : 'false',
        );
        expect(await exportAndSample(page, points)).toEqual(expected);
      });
    }
  });

  // Bug #24: Mirror flipped the whole picture inside its own footprint, so a
  // cropped image showed the opposite part of the picture instead of what was
  // in view, flipped.
  test('PI-09b flips what a cropped image shows, in place', async ({ page }) => {
    // The left half of the picture, 80x90 at (520, 320): the circle (centre
    // x 45, radius 24) spans frame x 21 to 69.
    const image = createImageFixture({
      id: 'cropped-image',
      width: 80,
      crop: { x: 0, y: 0, width: 80, height: 90 },
    });

    await openFreshEditor(page);
    await uploadProject(
      page,
      { ...createProjectDocument([image]), background: '#ffffffff' },
      'image-mirror-cropped.json',
    );
    await expect.poll(async () => (await readState(page)).renderedItemCount).toBe(1);

    // Just left of the circle, and inside it near its right edge.
    const points = [
      { x: 520 + 15, y: 320 + 45 },
      { x: 520 + 65, y: 320 + 45 },
    ];
    expect(await exportAndSample(page, points)).toEqual(['other', 'cyan']);

    await clickItem(page, 'cropped-image');
    await openPropertiesTab(page);
    const mirrorButton = page.getByRole('button', { name: 'Mirror' });
    await mirrorButton.click();
    await expect(mirrorButton).toHaveAttribute('aria-pressed', 'true');
    // Flipped across the 80 px frame, the circle spans x 11 to 59.
    expect(await exportAndSample(page, points)).toEqual(['cyan', 'other']);

    await mirrorButton.click();
    await expect(mirrorButton).toHaveAttribute('aria-pressed', 'false');
    expect(await exportAndSample(page, points)).toEqual(['other', 'cyan']);
  });

  // Bug #20: a picture turned inside its frame (in crop mode) was mirrored
  // about a corner instead of in place: turned 90 degrees it landed wholly
  // outside its frame, and the mirrored image showed nothing.
  test('PI-09b flips a picture turned a quarter inside its frame in place', async ({ page }) => {
    // The 160x90 picture turned 90 degrees in a 60x160 frame at (520, 320):
    // picture (u, v) is drawn at frame (70 - v, u), so the circle (centre
    // (45, 45), radius 24) spans frame x 1 to 49 on row 45, off the frame's
    // centre line.
    const image = createImageFixture({
      id: 'turned-image',
      width: 60,
      height: 160,
      sourceTransform: { x: 70, y: 0, width: 160, height: 90, rotation: 90 },
    });

    await openFreshEditor(page);
    await uploadProject(
      page,
      { ...createProjectDocument([image]), background: '#ffffffff' },
      'image-mirror-turned.json',
    );
    await expect.poll(async () => (await readState(page)).renderedItemCount).toBe(1);

    // Inside the circle near the frame's left edge, and the point as far in
    // from its right edge, which is past the circle.
    const points = [
      { x: 520 + 5, y: 320 + 45 },
      { x: 520 + 55, y: 320 + 45 },
    ];
    expect(await exportAndSample(page, points)).toEqual(['cyan', 'other']);

    await clickItem(page, 'turned-image');
    await openPropertiesTab(page);
    const mirrorButton = page.getByRole('button', { name: 'Mirror' });
    await mirrorButton.click();
    await expect(mirrorButton).toHaveAttribute('aria-pressed', 'true');

    // Flipped left to right in its frame: the circle spans x 11 to 59.
    expect(await exportAndSample(page, points)).toEqual(['other', 'cyan']);
  });
});
