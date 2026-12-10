import type { Page } from '@playwright/test';

import { expect } from './test';
import { readState } from './harness';

/** Waits for `count` animation frames in the page. */
export const frames = (page: Page, count: number) =>
  page.evaluate(
    (n) =>
      new Promise<void>((resolve) => {
        let left = n;
        const step = () => (--left <= 0 ? resolve() : requestAnimationFrame(step));
        requestAnimationFrame(step);
      }),
    count,
  );

/**
 * Types `percent` into the HUD's zoom and waits until the stage has drawn for
 * it, and its pictures (B26) too. The zoom lands within a percent of it (at a
 * device scale of 0.8, 50% lands on 51%).
 */
export async function zoomTo(page: Page, percent: number): Promise<void> {
  await page.getByTestId('viewport-zoom').click();
  await page.getByTestId('viewport-zoom-input').fill(String(percent));
  await page.keyboard.press('Enter');
  await expect
    .poll(async () => {
      const { viewport } = await readState(page);
      return viewport.rasterZoom === viewport.zoom && Math.abs(viewport.zoom * 100 - percent) <= 1;
    })
    .toBe(true);
  await frames(page, 3);
}
