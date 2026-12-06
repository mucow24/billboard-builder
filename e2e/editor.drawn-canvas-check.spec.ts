import type { Page } from '@playwright/test';
import { expect, test } from './support/test';

import { stageAtRest } from './support/drawnCanvas';
import { uploadProject } from './support/files';
import { createProjectDocument, createRectangleFixture } from './support/fixtures';
import { openFreshEditor, waitForBundledFonts } from './support/startup';

// The check that runs after every test that passed (`expectCanvasDrawn` in
// e2e/support/drawnCanvas.ts: the canvas shows what the stage holds), held to
// account. The control below ends with a canvas that shows something else, so
// the check must fail it; test.fail() turns that failure into the pass, and
// reports a test the check let through as a failure.
//
// The check looks only where a software renderer draws, and a GPU run would
// report the control as let through. So the control runs only where the run
// was told that a software renderer draws (BB_E2E_RENDERER=software, which
// .github/workflows/e2e.yml sets). It asks the run, not the browser: told so
// and drawn by anything else, the check does nothing and the control fails,
// which is the report that the run does not check what it says it checks.

/** The colour `paintOver` fills the canvas with: nothing in the editor is drawn in it. */
const PAINT = { red: 255, green: 0, blue: 255 };

/**
 * Fills the canvas with `PAINT` behind the stage's back, through the canvas's
 * own WebGL context. Pixi records nothing of it and nothing asks for a frame,
 * as with a change to the scene that the stage was not told of: the screen
 * shows one thing and the stage holds another.
 *
 * The context is left as it was found. Pixi keeps its own record of the
 * colour it clears with and of the target it draws into, and sets neither
 * again while its record says it is set: left on `PAINT`, every later frame
 * would clear the canvas to it.
 */
async function paintOver(page: Page): Promise<void> {
  await page.evaluate(({ red, green, blue }) => {
    const canvas = document.querySelector<HTMLCanvasElement>('canvas.editor-stage')!;
    // The context the canvas has: a canvas gives out the one it was first asked for.
    const gl = (canvas.getContext('webgl2') ?? canvas.getContext('webgl'))!;
    const target = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
    const [r, g, b, a] = gl.getParameter(gl.COLOR_CLEAR_VALUE) as Float32Array;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.clearColor(red / 255, green / 255, blue / 255, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.clearColor(r, g, b, a);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
  }, PAINT);
}

/** How much of the screen over the canvas is `PAINT`, from 0 to 1. Panels lie over parts of the canvas. */
async function paintedShare(page: Page): Promise<number> {
  const shot = await page.locator('canvas.editor-stage').screenshot();
  return page.evaluate(
    async ({ png, red, green, blue }) => {
      const context = await window.__bbDecodeImage!(`data:image/png;base64,${png}`, { willReadFrequently: true });
      const { data } = context.getImageData(0, 0, context.canvas.width, context.canvas.height);
      let count = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (Math.abs(data[i] - red) < 25 && Math.abs(data[i + 1] - green) < 25 && Math.abs(data[i + 2] - blue) < 25) count += 1;
      }
      return count / (data.length / 4);
    },
    { png: shot.toString('base64'), ...PAINT },
  );
}

/** An editor with one square on the canvas, at rest. */
async function openSquare(page: Page): Promise<void> {
  await openFreshEditor(page);
  await uploadProject(
    page,
    createProjectDocument([createRectangleFixture({ id: 'a-square', x: 312, y: 312, width: 400, height: 400, fill: '#0000ff' })]),
    'square.json',
  );
  // The fonts that load in the background render the editor again as they arrive.
  await waitForBundledFonts(page);
  expect((await stageAtRest(page))?.atRest, 'the stage comes to rest').toBe(true);
}

test.describe('the check that the canvas shows what the stage holds', () => {
  // test.fail() would also pass on a broken paintOver. This one must pass,
  // so a paintOver that paints nothing, or that the stage notices, fails it.
  test('the helper: paints over the canvas without the stage noticing, and a frame puts the scene back', async ({ page }) => {
    await openSquare(page);
    expect(await paintedShare(page), 'paint on the screen before').toBe(0);

    await paintOver(page);
    await expect.poll(() => paintedShare(page), { message: 'paint on the screen' }).toBeGreaterThan(0.5);
    const rest = await stageAtRest(page);
    expect(rest?.atRest, 'the stage is still at rest').toBe(true);
    expect(await paintedShare(page), 'paint on the screen, the stage having drawn nothing').toBeGreaterThan(0.5);

    await page.evaluate(() => window.__BB_TEST__!.rendererStats!.drawFrame());
    await expect.poll(() => paintedShare(page), { message: 'paint on the screen after a frame' }).toBe(0);
  });

  test('the control: fails a test that ends with a canvas that shows something else', async ({ page }) => {
    test.skip(process.env.BB_E2E_RENDERER !== 'software', 'the check looks only where a software renderer draws');
    test.fail();
    await openSquare(page);
    await paintOver(page);
  });
});
