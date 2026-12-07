/**
 * The frames the stage draws. It draws one only when what it shows changed
 * (`drawOnChange` in src/editor/rendering/stage; docs/rendering.md, "Frames").
 * These read its count of frames through the test harness (`rendererStats`),
 * wait for it to come to rest, and check, after every test, that it left
 * nothing it holds undrawn (`expectCanvasDrawn`, which `support/test.ts` runs).
 */
import type { Page, TestInfo } from '@playwright/test';

import type { StageFrameCount } from '../../src/editor/rendering/stage/testHarness/rendererStats';

/** The frames the stage has drawn and whether one is due; null where the page holds no editor. */
export function stageFrames(page: Page): Promise<StageFrameCount | null> {
  return page.evaluate(() => window.__BB_TEST__?.rendererStats?.frames() ?? null);
}

/**
 * Waits for the stage to come to rest: three animation frames running in which
 * it drew nothing and no frame was due. Gives up after forty. Returns whether
 * it rested and the frames drawn by then; null where the page holds no editor.
 */
export function stageAtRest(page: Page): Promise<{ atRest: boolean; drawn: number } | null> {
  return page.evaluate(async () => {
    const stats = window.__BB_TEST__?.rendererStats;
    if (!stats) return null;
    // An animation frame, or as long as several take where none comes, then a
    // task, for what React does after it. None comes for a while when the
    // renderer is behind (on Windows' software renderer none came in 300 ms,
    // with a frame due, at the end of FL-10), and none ever where a test
    // stopped them (e2e/editor.export-after-change.spec.ts), which then waits
    // here forty times over: four seconds, too little to tell the two apart for.
    const nextFrame = () =>
      new Promise<void>((resolve) => {
        const timeout = setTimeout(resolve, 100);
        requestAnimationFrame(() => {
          clearTimeout(timeout);
          setTimeout(resolve, 0);
        });
      });
    let drawn = stats.frames().drawn;
    let quiet = 0;
    for (let i = 0; i < 40 && quiet < 3; i += 1) {
      await nextFrame();
      const now = stats.frames();
      quiet = now.due || now.drawn !== drawn ? 0 : quiet + 1;
      drawn = now.drawn;
    }
    return { atRest: quiet >= 3, drawn };
  });
}

/**
 * The renderers that draw one scene to the same pixels every time: the
 * software ones (Windows' WARP, SwiftShader, Mesa's llvmpipe). A GPU need not:
 * on the NVIDIA card every redraw of an unchanged scene moves pixels (B6 in
 * docs/reviews/bug-followups.md).
 */
const SAME_PIXELS_EVERY_TIME = /Basic Render Driver|SwiftShader|llvmpipe/i;

/** Whether this worker's browser draws with such a renderer: asked of the first page checked. */
let rendererRepeats: boolean | null = null;

async function rendererDrawsTheSameEveryTime(page: Page): Promise<boolean> {
  if (rendererRepeats === null) {
    const name = await page.evaluate(() => {
      const gl = document.createElement('canvas').getContext('webgl');
      const info = gl?.getExtension('WEBGL_debug_renderer_info');
      const renderer = gl && info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '';
      gl?.getExtension('WEBGL_lose_context')?.loseContext();
      return renderer;
    });
    rendererRepeats = SAME_PIXELS_EVERY_TIME.test(name);
  }
  return rendererRepeats;
}

/**
 * Only the stage in the picture, on one flat colour. Everything but the canvas
 * and what it lies in is unseen: panels, menus and dialogs lie over the
 * canvas. And what the canvas lies in draws nothing of its own: the page's
 * backdrop is a gradient, which shows through the canvas, and the browser does
 * not paint it to the same pixels every time (at 900 by 800 one pixel of it
 * came out one level apart in 116 of 672 pairs of screenshots with no frame
 * drawn between them; on a flat colour, in none of 672).
 */
const ONLY_THE_STAGE = [
  '*:not(:has(canvas.editor-stage)):not(canvas.editor-stage), *::before, *::after ' +
    '{ opacity: 0 !important; transition: none !important; animation: none !important; }',
  ':has(canvas.editor-stage) { background: none !important; box-shadow: none !important; border-color: transparent !important; ' +
    'mask: none !important; filter: none !important; backdrop-filter: none !important; transition: none !important; animation: none !important; }',
  'html:has(canvas.editor-stage) { background: #808080 !important; }',
].join(' ');

/** The stage's canvas as the screen shows it, in device pixels; null where there is none. */
async function stageScreenshot(page: Page): Promise<Buffer | null> {
  const box = await page.locator('canvas.editor-stage').boundingBox();
  return box ? page.screenshot({ clip: box, style: ONLY_THE_STAGE }) : null;
}

/** How many pixels of two screenshots of one size differ. */
function differingPixels(page: Page, one: Buffer, other: Buffer): Promise<number> {
  return page.evaluate(
    async (images) => {
      const [first, second] = await Promise.all(
        images.map((png) => window.__bbDecodeImage!(`data:image/png;base64,${png}`, { willReadFrequently: true })),
      );
      const { width, height } = first.canvas;
      const a = new Uint32Array(first.getImageData(0, 0, width, height).data.buffer);
      const b = new Uint32Array(second.getImageData(0, 0, width, height).data.buffer);
      let count = 0;
      for (let i = 0; i < a.length; i += 1) {
        if (a[i] !== b[i]) count += 1;
      }
      return count;
    },
    [one.toString('base64'), other.toString('base64')],
  );
}

/** What the check found, as the test's `drawn-canvas` annotation says it. */
type Outcome = 'checked' | 'not at rest' | 'changed meanwhile';

/**
 * Fails if the canvas does not show what the stage holds: with the stage at
 * rest, a frame drawn though none was due must change no pixel of the screen.
 * If it does, something changed what the stage shows without Pixi recording
 * it and without asking for a frame (`requestFrame`), so the screen kept the
 * old picture.
 *
 * It runs only where the renderer draws the same scene to the same pixels
 * every time (`SAME_PIXELS_EVERY_TIME`): a software renderer (Windows' WARP,
 * SwiftShader, llvmpipe), not a developer's GPU. It concludes nothing, and passes, where the stage
 * does not come to rest or draws a frame of its own during the check: the
 * test's `drawn-canvas` annotation says which.
 */
export async function expectCanvasDrawn(page: Page, testInfo: TestInfo): Promise<void> {
  if (page.isClosed() || !(await stageFrames(page)) || !(await rendererDrawsTheSameEveryTime(page))) return;
  const note = (outcome: Outcome) => {
    testInfo.annotations.push({ type: 'drawn-canvas', description: outcome });
  };
  const rest = await stageAtRest(page);
  if (!rest?.atRest) return note('not at rest');
  const before = await stageScreenshot(page);
  const forced = await page.evaluate(async () => {
    const stats = window.__BB_TEST__?.rendererStats;
    if (!stats) return null;
    const was = stats.drawFrame();
    // The frame is on the screen after the next animation frame.
    await new Promise<void>((resolve) => {
      const timeout = setTimeout(resolve, 100);
      requestAnimationFrame(() => {
        clearTimeout(timeout);
        setTimeout(resolve, 0);
      });
    });
    return was;
  });
  const after = await stageScreenshot(page);
  const now = await stageFrames(page);
  // Only the frame drawn here, and that one not due: otherwise the stage drew
  // a change of its own while this looked, and the two pictures say nothing.
  const alone = forced && now && !forced.due && forced.drawn === rest.drawn && now.drawn === forced.drawn + 1 && !now.due;
  if (!before || !after || !alone) return note('changed meanwhile');
  note('checked');
  if (before.equals(after)) return;
  await testInfo.attach('canvas-before-frame.png', { body: before, contentType: 'image/png' });
  await testInfo.attach('canvas-after-frame.png', { body: after, contentType: 'image/png' });
  const pixels = await differingPixels(page, before, after);
  throw new Error(
    `The canvas did not show what the stage holds: with the stage at rest and no frame due, drawing a frame changed ${pixels} ` +
      'pixels of it (see the attached canvas-before-frame.png and canvas-after-frame.png). Something changed what the stage ' +
      'shows that Pixi does not record, and asked for no frame: see requestFrame in src/editor/rendering/stage/drawOnChange.ts.',
  );
}
