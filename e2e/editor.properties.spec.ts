import { promises as fs } from 'node:fs';
import path from 'node:path';

import type { Locator, Page } from '@playwright/test';
import { expect, test } from './support/test';

import {
  createEllipseFixture,
  createImageFixture,
  createLineFixture,
  createProjectDocument,
  createRectangleFixture,
  createTextFixture,
} from './support/fixtures';
import { openFreshEditor, waitForBundledFonts } from './support/startup';
import { clickEmptyCanvas, clickItem, dragHandle } from './support/canvas';
import { addGenerator, clickLayerRow, openLayersTab, openPropertiesTab } from './support/panels';
import { saveAndReadProject, uploadFont, uploadProject } from './support/files';
import { canvasPointsToPage, canvasPointToPage, readState } from './support/harness';

async function expectSliders(page: Page, sectionName: string, labels: string[]) {
  const toggle = page.locator('button.property-block-toggle').filter({
    has: page.locator('span', { hasText: new RegExp(`^${sectionName}$`) }),
  });
  if (await toggle.getAttribute('aria-expanded') !== 'true') {
    await toggle.click();
  }
  const section = toggle.locator('..');
  for (const label of labels) {
    await expect(section.getByRole('slider', { name: label, exact: true })).toBeVisible();
  }
}

/** Fails unless the page point is over the canvas with no panel or picker on top of it. */
async function expectPointOnBareCanvas(page: Page, point: { x: number; y: number }) {
  const where = await page.evaluate(({ x, y }) => {
    const element = document.elementFromPoint(x, y);
    return {
      insideStage: Boolean(element?.closest('[data-testid="canvas-stage-root"]')),
      insidePicker: Boolean(element?.closest('.color-picker-panel')),
    };
  }, point);
  expect(where).toEqual({ insideStage: true, insidePicker: false });
}

/** Presses a slider at its thumb with the real mouse, drags to a page point and lets go there. */
async function dragSliderThumbTo(page: Page, slider: Locator, destination: { x: number; y: number }) {
  const box = await slider.boundingBox();
  if (!box) {
    throw new Error('Expected the slider to have a box.');
  }
  const { min, max, value } = await slider.evaluate((element: HTMLInputElement) => ({
    min: Number(element.min),
    max: Number(element.max),
    value: Number(element.value),
  }));
  // The thumb's centre travels the track less one thumb width; a press a few
  // pixels off is still on the thumb or moves it there.
  const thumbWidth = box.height;
  const thumbX = box.x + thumbWidth / 2 + ((value - min) / (max - min)) * (box.width - thumbWidth);
  const y = box.y + box.height / 2;
  await page.mouse.move(thumbX, y);
  await page.mouse.down();
  await page.mouse.move(thumbX - 12, y, { steps: 3 });
  await page.mouse.move(destination.x, destination.y, { steps: 6 });
  await page.mouse.up();
}

async function rectanglePosition(page: Page, id: string) {
  const item = (await readState(page)).selectedItems.find((entry) => entry.id === id);
  return item ? { x: Math.round(item.x), y: Math.round(item.y) } : null;
}

test.describe('editor properties flows', () => {
  test('PI-01 PI-05 shows the empty state, then one Opacity for a text, a shape, a line, a generator and an image together', async ({
    page,
  }) => {
    // Every kind of item has the one Opacity, in its Opacity section; here at
    // different opacities, so the field reads Mixed and the edit sets one value.
    const items = [
      createRectangleFixture({ id: 'opacity-rect', x: 140, y: 160, width: 160, height: 90, opacity: 1 }),
      createTextFixture({ id: 'opacity-text', x: 360, y: 160, width: 260, height: 96, opacity: 0.8 }),
      createLineFixture({ id: 'opacity-line', x: 140, y: 420, startX: 140, startY: 420, endX: 420, endY: 460, width: 280, height: 40, opacity: 0.6 }),
      createImageFixture({ id: 'opacity-image', x: 560, y: 380, width: 160, height: 90, opacity: 0.7 }),
    ];

    await openFreshEditor(page);
    await openPropertiesTab(page);
    await expect(page.getByText('Nothing selected')).toBeVisible();

    await uploadProject(page, createProjectDocument(items), 'properties-opacity.json');
    // A new generator lands on top, selected; Layers adds the rest to it.
    await addGenerator(page, 'Scanlines');
    const [generatorId] = (await readState(page)).selectedNodeIds;
    await openLayersTab(page);
    for (const item of items) {
      await page.getByTestId(`layers-row-${item.id}`).click({ modifiers: ['Shift'] });
    }
    await openPropertiesTab(page);

    await expect(page.getByRole('heading', { name: '5 items selected' })).toBeVisible();
    const opacitySection = page.locator('[data-section="opacity"]');
    // The whole-item sections close the panel: Opacity, then Blur.
    const sectionKeys = await page
      .getByTestId('properties-tab-body')
      .locator('[data-section]')
      .evaluateAll((sections) => sections.map((section) => section.getAttribute('data-section')));
    expect(sectionKeys.slice(-2)).toEqual(['opacity', 'blur']);
    const opacity = opacitySection.getByRole('spinbutton', { name: 'Opacity' });
    await expect(opacity).toHaveValue('');
    await opacity.fill('0.4');
    await opacity.press('Enter');
    await expect(opacity).toHaveValue('0.4');

    const opacities = async () =>
      Object.fromEntries(
        ((await saveAndReadProject(page)).nodes as Array<{ id: string; opacity: number }>).map((node) => [node.id, node.opacity]),
      );
    expect(await opacities()).toEqual({
      'opacity-rect': 0.4,
      'opacity-text': 0.4,
      'opacity-line': 0.4,
      'opacity-image': 0.4,
      [generatorId]: 0.4,
    });

    // One undo step for the edit, across every item.
    await page.keyboard.press('ControlOrMeta+z');
    expect(await opacities()).toEqual({
      'opacity-rect': 1,
      'opacity-text': 0.8,
      'opacity-line': 0.6,
      'opacity-image': 0.7,
      [generatorId]: 1,
    });
  });

  test('UI-11 the font field shows a long font name whole (B78)', async ({ page }) => {
    await openFreshEditor(page);
    await waitForBundledFonts(page);
    await uploadProject(
      page,
      createProjectDocument([createTextFixture({ id: 'long-font-name', fontFamily: 'Barlow Extra Light' })]),
    );
    await clickItem(page, 'long-font-name');
    const name = page.getByTestId('font-family-picker-trigger').locator('.font-family-picker-trigger-text');
    await expect(name).toHaveText('Barlow Extra Light');
    expect(await name.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  });

  test('PI-29 the empty Properties panel counts only the fonts the user uploaded (B80)', async ({ page }) => {
    await openFreshEditor(page);
    await waitForBundledFonts(page);
    const emptyPanel = page.locator('.empty-panel-inner');
    await expect(emptyPanel).toContainText('Nothing selected');
    await expect(emptyPanel).not.toContainText('uploaded font');

    await uploadProject(page, createProjectDocument([createTextFixture({ id: 'font-count-text' })]));
    await clickItem(page, 'font-count-text');
    // A file of its own name: a bundled file picked again is the bundled font.
    const ownFont = test.info().outputPath('MyOwnFont.ttf');
    await fs.copyFile(path.join(process.cwd(), 'src/assets/fonts/CalSans-Regular.ttf'), ownFont);
    await uploadFont(page, ownFont);
    await page.keyboard.press('Escape');
    await clickEmptyCanvas(page, { x: 40, y: 40 });
    await expect(emptyPanel).toContainText('1 uploaded font(s) ready in this session.');
  });

  test('PI-04 PI-05 PI-10 PI-11 shows exact shared fields across mixed kinds and applies shared edits', async ({
    page,
  }) => {
    const rectangle = createRectangleFixture({
      id: 'shared-rect',
      name: 'Shared Rectangle',
      x: 140,
      y: 160,
      width: 170,
      height: 110,
      fill: '#f97316',
      shadow: {
        color: '#111111',
        blur: 2,
        offsetX: 3,
        offsetY: 4,
        opacity: 0.3,
      },
    });
    const text = createTextFixture({
      id: 'shared-text',
      name: 'Shared Text',
      x: 430,
      y: 170,
      width: 260,
      height: 96,
      fill: '#ffffff',
      shadow: {
        color: '#222222',
        blur: 7,
        offsetX: 8,
        offsetY: 9,
        opacity: 0.6,
      },
    });

    await openFreshEditor(page);
    await uploadProject(
      page,
      createProjectDocument([rectangle, text]),
      'properties-shared-cross-kind.json',
    );

    await clickItem(page, 'shared-rect');
    await clickItem(page, 'shared-text', { shiftKey: true });
    await openPropertiesTab(page);

    await expect(page.getByRole('heading', { name: '2 items selected' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Geometry' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Shadow' })).toBeVisible();
    await expect(page.getByLabel('Fill', { exact: true })).toBeVisible();
    // A rectangle's border and a text's outline are the same two fields.
    await expect(page.getByRole('button', { name: 'Stroke' })).toBeVisible();
    await expect(page.getByLabel('Font')).toHaveCount(0);

    await page.getByRole('button', { name: 'Geometry' }).click();
    await expect(page.getByRole('spinbutton', { name: 'X' })).toBeVisible();
    await page.getByRole('button', { name: 'Shadow' }).click();
    await expect(page.getByRole('spinbutton', { name: 'Blur Radius' })).toBeVisible();

    await page.getByLabel('Fill', { exact: true }).click();
    await page.getByLabel('Fill hex').fill('#33669980');
    await page.getByLabel('Fill hex').press('Enter');
    await page.getByRole('spinbutton', { name: 'X', exact: true }).fill('280');
    await page.getByRole('spinbutton', { name: 'Blur Radius' }).fill('12');

    const savedProject = await saveAndReadProject(page);
    expect(savedProject.nodes).toEqual([
      expect.objectContaining({
        id: 'shared-rect',
        fill: '#33669980',
        x: 280,
        shadow: expect.objectContaining({
          color: '#111111',
          blur: 12,
          offsetX: 3,
          offsetY: 4,
          opacity: 0.3,
        }),
      }),
      expect.objectContaining({
        id: 'shared-text',
        fill: '#33669980',
        x: 280,
        shadow: expect.objectContaining({
          color: '#222222',
          blur: 12,
          offsetX: 8,
          offsetY: 9,
          opacity: 0.6,
        }),
      }),
    ]);
  });

  test('PI-06 PI-10 PI-11 edits text content, font, advanced text, geometry, and shadow through the Properties panel', async ({
    page,
  }) => {
    const text = createTextFixture({
      id: 'properties-text',
      name: 'Properties Text',
      x: 180,
      y: 180,
      width: 320,
      height: 96,
      text: 'Original text',
    });

    await openFreshEditor(page);
    await uploadProject(page, createProjectDocument([text]), 'properties-text.json');
    await clickItem(page, 'properties-text');
    await openPropertiesTab(page);

    await page.getByLabel('Text content').fill('Edited text from Properties');
    await page.getByRole('spinbutton', { name: 'Size' }).fill('1');
    await page.getByTestId('font-family-picker-trigger').click();
    await page.getByRole('option', { name: 'Georgia', exact: true }).click();
    await expect(page.getByTestId('font-family-picker-trigger')).toContainText('Georgia');
    await page.getByRole('button', { name: 'Bold' }).click();
    await page.getByRole('button', { name: 'Align center', exact: true }).click();
    await page.getByRole('button', { name: 'Align middle' }).click();

    await page.getByRole('button', { name: 'Advanced text' }).click();
    await page.getByRole('spinbutton', { name: 'Line height' }).fill('1.4');
    await page.getByRole('spinbutton', { name: 'Character spacing' }).fill('2');
    await page.getByRole('spinbutton', { name: 'Padding top' }).fill('8');

    await page.getByRole('button', { name: /Geometry/ }).click();
    await page.getByRole('spinbutton', { name: 'X' }).fill('260');
    await page.getByRole('spinbutton', { name: 'Rotation' }).fill('18');
    await page.getByRole('button', { name: /Geometry/ }).click();
    await expect(page.getByRole('spinbutton', { name: 'X' })).toBeHidden();
    await page.getByRole('button', { name: /Geometry/ }).click();
    await expect(page.getByRole('spinbutton', { name: 'X' })).toBeVisible();

    await page.getByRole('button', { name: 'Shadow' }).click();
    // The Stroke section above has a Color of its own: the shadow's is the last.
    await page.getByRole('button', { name: 'Color', exact: true }).last().click();
    await page.getByLabel('Color hex', { exact: true }).fill('#33669980');
    await page.getByLabel('Color hex', { exact: true }).press('Enter');
    await page.getByRole('spinbutton', { name: 'Blur Radius' }).fill('12');
    await page.getByRole('spinbutton', { name: 'Offset X' }).fill('6');

    const savedProject = await saveAndReadProject(page);
    expect(savedProject.nodes).toEqual([
      expect.objectContaining({
        id: 'properties-text',
        text: 'Edited text from Properties',
        fontSize: 1,
        fontFamily: 'Georgia',
        fontWeight: 'bold',
        align: 'center',
        verticalAlign: 'middle',
        lineHeight: 1.4,
        letterSpacing: 2,
        x: expect.closeTo(282.66, 0),
        y: expect.closeTo(132.91, 0),
        rotation: 18,
        padding: expect.objectContaining({ top: 8 }),
        shadow: expect.objectContaining({
          color: '#33669980',
          blur: 12,
          offsetX: 6,
        }),
      }),
    ]);
  });

  test('PI-07 PI-08 PI-09 edits shape, line, and image properties through the Properties panel', async ({
    page,
  }) => {
    const rectangle = createRectangleFixture({
      id: 'properties-rect',
      name: 'Properties Rectangle',
      x: 140,
      y: 140,
      width: 180,
      height: 120,
    });
    const line = createLineFixture({
      id: 'properties-line',
      name: 'Properties Line',
      x: 140,
      y: 520,
      startX: 140,
      startY: 520,
      endX: 420,
      endY: 560,
      width: 280,
      height: 40,
    });
    const image = createImageFixture({
      id: 'properties-image',
      name: 'Properties Image',
      x: 560,
      y: 180,
      width: 160,
      height: 90,
    });

    await openFreshEditor(page);
    await uploadProject(
      page,
      createProjectDocument([rectangle, line, image]),
      'properties-shape-line-image.json',
    );

    await clickItem(page, 'properties-rect');
    await openPropertiesTab(page);
    await page.getByLabel('Fill', { exact: true }).click();
    await page.getByLabel('Fill hex').fill('#123456ff');
    await page.getByLabel('Fill hex').press('Enter');
    await page.getByLabel('Color', { exact: true }).first().click();
    await page.getByLabel('Color hex').first().fill('#abcdef80');
    await page.getByLabel('Color hex').first().press('Enter');
    await page.getByRole('spinbutton', { name: 'Width value' }).fill('5');
    await page.getByRole('button', { name: 'Geometry' }).click();
    await page.getByRole('spinbutton', { name: 'Corner radius' }).fill('12');
    await page.getByRole('spinbutton', { name: 'Rotation' }).fill('22');
    await page.getByRole('spinbutton', { name: 'Rotation' }).press('Enter');

    await clickItem(page, 'properties-line');
    await openPropertiesTab(page);
    await page.getByRole('spinbutton', { name: 'Width value' }).fill('9');
    await page.getByRole('spinbutton', { name: 'Start X' }).fill('150');
    await page.getByRole('spinbutton', { name: 'End Y' }).fill('590');
    await page.getByRole('spinbutton', { name: 'End Y' }).press('Enter');

    await clickItem(page, 'properties-image');
    await openPropertiesTab(page);
    await page.getByRole('button', { name: 'Mirror' }).click();
    await expect(page.getByRole('button', { name: 'Mirror' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await page.getByLabel('Preserve aspect ratio').uncheck();
    await page.getByRole('spinbutton', { name: 'Brightness value' }).fill('120');
    await page.getByRole('spinbutton', { name: 'Contrast value' }).fill('70');
    await page.getByRole('spinbutton', { name: 'Tint strength value' }).fill('25');
    await page.getByRole('button', { name: 'Tint color', exact: true }).click();
    await page.getByLabel('Tint color hex').fill('#ff0000ff');
    await page.getByLabel('Tint color hex').press('Enter');

    const savedProject = await saveAndReadProject(page);
    expect(savedProject.nodes).toEqual([
      expect.objectContaining({
        id: 'properties-rect',
        fill: '#123456ff',
        stroke: '#abcdef80',
        strokeWidth: 5,
        cornerRadius: 12,
        rotation: 22,
      }),
      expect.objectContaining({
        id: 'properties-line',
        strokeWidth: 9,
        // Start X and End Y edit the line's first and last vertex.
        vertices: [
          { x: 150, y: 520 },
          { x: 420, y: 590 },
        ],
      }),
      expect.objectContaining({
        id: 'properties-image',
        mirrorHorizontal: true,
        preserveAspectRatio: false,
        adjustments: expect.objectContaining({
          brightness: 120,
          contrast: 70,
          tintStrength: 25,
          tintColor: '#ff0000',
        }),
      }),
    ]);
  });

  test('edits blur radius through the Properties panel and persists the value', async ({
    page,
  }) => {
    const rectangle = createRectangleFixture({
      id: 'blur-rect',
      name: 'Blur Rectangle',
      x: 180,
      y: 180,
      width: 200,
      height: 140,
    });

    await openFreshEditor(page);
    await uploadProject(page, createProjectDocument([rectangle]), 'properties-blur.json');
    await clickItem(page, 'blur-rect');
    await openPropertiesTab(page);

    await page.getByRole('button', { name: 'Blur' }).click();
    await page.getByRole('spinbutton', { name: 'Radius' }).fill('10');

    const savedProject = await saveAndReadProject(page);
    expect(savedProject.nodes).toEqual([
      expect.objectContaining({
        id: 'blur-rect',
        blurRadius: 10,
      }),
    ]);
  });

  test('edits rectangle and text gradient properties through the Properties panel', async ({
    page,
  }) => {
    const rectangle = createRectangleFixture({
      id: 'gradient-rect',
      name: 'Gradient Rectangle',
      x: 160,
      y: 160,
      width: 220,
      height: 160,
      fill: '#ff0000ff',
    });
    const text = createTextFixture({
      id: 'gradient-text',
      name: 'Gradient Text',
      x: 460,
      y: 180,
      width: 280,
      height: 120,
      text: 'Gradient headline',
      fill: '#ffffff',
      padding: {
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
      },
    });

    await openFreshEditor(page);
    await uploadProject(page, createProjectDocument([rectangle, text]), 'properties-gradients.json');

    await clickItem(page, 'gradient-rect');
    await openPropertiesTab(page);
    let inspector = page.getByTestId('properties-tab-body');
    // The second color and the swap only apply to a gradient, so a solid fill disables them.
    await expect(inspector.getByLabel('Secondary fill')).toBeDisabled();
    await expect(inspector.getByRole('button', { name: 'Swap fill colors' })).toBeDisabled();
    await inspector.getByRole('button', { name: 'Toggle gradient' }).click();
    await expect(inspector.getByLabel('Secondary fill')).toBeEnabled();
    await expect(inspector.getByRole('button', { name: 'Swap fill colors' })).toBeEnabled();
    await inspector.getByRole('button', { name: 'Secondary fill', exact: true }).click();
    await page.getByLabel('Secondary fill hex').fill('#00ff00ff');
    await page.getByLabel('Secondary fill hex').press('Enter');

    await clickItem(page, 'gradient-text');
    await openPropertiesTab(page);
    inspector = page.getByTestId('properties-tab-body');
    await inspector.getByRole('button', { name: 'Toggle gradient' }).click();
    await inspector.getByRole('button', { name: 'Secondary fill', exact: true }).click();
    await page.getByLabel('Secondary fill hex').fill('#ff00ffff');
    await page.getByLabel('Secondary fill hex').press('Enter');
    await inspector.getByRole('button', { name: 'Advanced text' }).click();
    await inspector.getByRole('spinbutton', { name: 'Padding top' }).fill('18');

    const savedProject = await saveAndReadProject(page);
    expect(savedProject.nodes).toEqual([
      expect.objectContaining({
        id: 'gradient-rect',
        gradientEnabled: true,
        fill: '#ff0000ff',
        secondaryFill: '#00ff00ff',
      }),
      expect.objectContaining({
        id: 'gradient-text',
        gradientEnabled: true,
        fill: '#ffffff',
        secondaryFill: '#ff00ffff',
        padding: expect.objectContaining({
          top: 18,
        }),
      }),
    ]);
  });

  test('slider drags commit a single history entry so one Ctrl+Z reverts the drag', async ({
    page,
  }) => {
    const rectangle = createRectangleFixture({
      id: 'drag-rect',
      name: 'Drag Rectangle',
      x: 180,
      y: 180,
      width: 200,
      height: 140,
      cornerRadius: 0,
    });

    await openFreshEditor(page);
    await uploadProject(
      page,
      createProjectDocument([rectangle]),
      'properties-drag-undo.json',
    );
    await clickItem(page, 'drag-rect');
    await openPropertiesTab(page);

    await page.getByRole('button', { name: 'Geometry' }).click();
    const slider = page.getByRole('slider', { name: 'Corner radius' });
    await expect(slider).toBeVisible();
    await expect(slider).toHaveValue('0');

    // Simulate a pointer-driven slider drag: pointerdown, multiple intermediate
    // change events, pointerup. Without the history-interaction wiring, each
    // intermediate change would write its own undo entry, so a single Ctrl+Z
    // would only revert the final step rather than the entire drag.
    await slider.dispatchEvent('pointerdown');
    await slider.evaluate((el: HTMLInputElement) => {
      const valueSetter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )?.set;
      for (const value of ['5', '10', '15', '20', '25']) {
        valueSetter?.call(el, value);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      }
    });
    await slider.dispatchEvent('pointerup');

    // After the drag, the radius should reflect the final dragged value.
    await expect(slider).toHaveValue('25');

    // One Ctrl+Z should restore the pre-drag value (0), not an intermediate one.
    await page.keyboard.press('ControlOrMeta+z');
    await expect(slider).toHaveValue('0');

    const savedProject = await saveAndReadProject(page);
    expect(savedProject.nodes).toEqual([
      expect.objectContaining({ id: 'drag-rect', cornerRadius: 0 }),
    ]);
  });

  test('PI-16 a colour-wheel drag let go over the canvas is one undo step and leaves undo working', async ({
    page,
  }) => {
    await openFreshEditor(page);
    await uploadProject(
      page,
      createProjectDocument([
        createRectangleFixture({ id: 'wheel-rect', x: 100, y: 100, width: 200, height: 100 }),
      ]),
      'colour-wheel-release.json',
    );
    await clickItem(page, 'wheel-rect');
    await openPropertiesTab(page);

    await page.getByLabel('Fill', { exact: true }).click();
    const hex = page.getByLabel('Fill hex');
    await expect(hex).toHaveValue('#f97316ff');

    // Press on the wheel, drag, and let go over empty canvas: outside the
    // wheel and outside the picker.
    const wheel = page.locator('.color-picker-wheel');
    await expect(wheel).toBeVisible();
    const wheelBox = await wheel.boundingBox();
    if (!wheelBox) {
      throw new Error('Expected the colour wheel to have a box.');
    }
    const wheelCenter = { x: wheelBox.x + wheelBox.width / 2, y: wheelBox.y + wheelBox.height / 2 };
    const overCanvas = await canvasPointToPage(page, { x: 500, y: 520 });
    await expectPointOnBareCanvas(page, overCanvas);
    await page.mouse.move(wheelCenter.x, wheelCenter.y);
    await page.mouse.down();
    await page.mouse.move(wheelCenter.x + 30, wheelCenter.y + 40, { steps: 4 });
    await page.mouse.move(overCanvas.x, overCanvas.y, { steps: 6 });
    await page.mouse.up();

    await expect(hex).not.toHaveValue('#f97316ff');
    const draggedFill = await hex.inputValue();

    // The whole drag is one step back and one step forward.
    await page.keyboard.press('ControlOrMeta+z');
    await expect(hex).toHaveValue('#f97316ff');
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(hex).toHaveValue(draggedFill);

    // Later edits are recorded again: move the rectangle on the canvas and
    // take the move back.
    const [grab, drop] = await canvasPointsToPage(page, [
      { x: 200, y: 150 },
      { x: 420, y: 330 },
    ]);
    await page.mouse.move(grab.x, grab.y);
    await page.mouse.down();
    await page.mouse.move(drop.x, drop.y, { steps: 8 });
    await page.mouse.up();
    // Where exactly it lands depends on snapping; it only has to have moved.
    await expect
      .poll(async () => {
        const position = await rectanglePosition(page, 'wheel-rect');
        return position ? position.x > 250 && position.y > 220 : false;
      })
      .toBe(true);
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(async () => rectanglePosition(page, 'wheel-rect')).toEqual({ x: 100, y: 100 });

    const savedProject = await saveAndReadProject(page);
    expect(savedProject.nodes).toEqual([
      expect.objectContaining({ id: 'wheel-rect', x: 100, y: 100, fill: draggedFill }),
    ]);
  });

  test('PI-17 slider drags let go over the canvas are one undo step each and leave undo working', async ({
    page,
  }) => {
    await openFreshEditor(page);
    await uploadProject(
      page,
      createProjectDocument([
        createRectangleFixture({
          id: 'slider-rect',
          x: 100,
          y: 100,
          width: 200,
          height: 100,
          cornerRadius: 30,
        }),
      ]),
      'slider-release.json',
    );
    await clickItem(page, 'slider-rect');
    await openPropertiesTab(page);
    const overCanvas = await canvasPointToPage(page, { x: 500, y: 520 });
    await expectPointOnBareCanvas(page, overCanvas);

    // A Properties slider: grab the thumb, drag, and let go over the canvas.
    // The pointer ends left of the slider, so the value ends at its minimum.
    await page.getByRole('button', { name: 'Geometry' }).click();
    const radius = page.getByRole('slider', { name: 'Corner radius' });
    await expect(radius).toHaveValue('30');
    await dragSliderThumbTo(page, radius, overCanvas);
    await expect(radius).toHaveValue('0');
    await page.keyboard.press('ControlOrMeta+z');
    await expect(radius).toHaveValue('30');
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(radius).toHaveValue('0');

    // A slider inside the colour picker, the same way.
    await page.getByLabel('Fill', { exact: true }).click();
    const hex = page.getByLabel('Fill hex');
    await expect(hex).toHaveValue('#f97316ff');
    await expectPointOnBareCanvas(page, overCanvas);
    const lightness = page.getByRole('slider', { name: 'Fill lightness' });
    await dragSliderThumbTo(page, lightness, overCanvas);
    await expect(hex).toHaveValue('#000000ff');
    await page.keyboard.press('ControlOrMeta+z');
    await expect(hex).toHaveValue('#f97316ff');

    // Still recording: one more step back undoes the corner radius drag.
    await page.keyboard.press('ControlOrMeta+z');
    await expect(radius).toHaveValue('30');
  });

  test('numeric properties render slider+input combos', async ({ page }) => {
    const rectangle = createRectangleFixture({
      id: 'slider-rect',
      name: 'Slider Rectangle',
      x: 140,
      y: 160,
      width: 180,
      height: 120,
    });
    const text = createTextFixture({
      id: 'slider-text',
      name: 'Slider Text',
      x: 420,
      y: 160,
      width: 280,
      height: 96,
    });
    const image = createImageFixture({
      id: 'slider-image',
      name: 'Slider Image',
      x: 140,
      y: 380,
      width: 160,
      height: 90,
    });

    await openFreshEditor(page);
    await uploadProject(
      page,
      createProjectDocument([rectangle, text, image]),
      'properties-sliders.json',
    );

    const inspector = page.getByTestId('properties-tab-body');

    // Rectangle: stroke width, corner radius, rotation, blur radius, shadow fields
    await clickItem(page, 'slider-rect');
    await openPropertiesTab(page);
    await expect(inspector.getByRole('heading', { name: 'Rectangle' })).toBeVisible();
    await expectSliders(page, 'Opacity', ['Opacity']);
    await expectSliders(page, 'Stroke', ['Width']);
    await expectSliders(page, 'Geometry', ['Rotation', 'Corner radius']);
    await expectSliders(page, 'Blur', ['Radius']);
    await expectSliders(page, 'Shadow', ['Opacity', 'Blur Radius', 'Offset X', 'Offset Y']);

    // Text: font size, line height, character spacing, rotation
    await clickItem(page, 'slider-text');
    await openPropertiesTab(page);
    await expect(inspector.getByRole('heading', { name: 'Text' })).toBeVisible();
    await expectSliders(page, 'Opacity', ['Opacity']);
    await expectSliders(page, 'Text', ['Size']);
    await expect(page.getByRole('slider', { name: 'Size', exact: true })).toHaveAttribute('step', '1');
    await expect(page.getByRole('spinbutton', { name: 'Size value', exact: true })).toHaveAttribute('step', '1');
    await expectSliders(page, 'Advanced text', ['Line height', 'Character spacing']);
    await expectSliders(page, 'Geometry', ['Rotation']);

    // Image: opacity, rotation
    await clickItem(page, 'slider-image');
    await openPropertiesTab(page);
    await expect(inspector.getByText('Slider Image')).toBeVisible();
    await expectSliders(page, 'Opacity', ['Opacity']);
    await expectSliders(page, 'Geometry', ['Rotation']);
  });

  test('locks and unlocks the selection from the Properties header', async ({ page }) => {
    const rectangle = createRectangleFixture({
      id: 'lock-rect',
      name: 'Lock Rectangle',
      x: 140,
      y: 160,
      width: 180,
      height: 120,
    });
    const ellipse = createEllipseFixture({
      id: 'lock-ellipse',
      name: 'Lock Ellipse',
      x: 420,
      y: 160,
      width: 180,
      height: 120,
      locked: true,
    });

    await openFreshEditor(page);
    await uploadProject(page, createProjectDocument([rectangle, ellipse]), 'properties-lock.json');

    // Locking keeps the item selected, so the same button undoes a stray click.
    await clickItem(page, 'lock-rect');
    await openPropertiesTab(page);
    const lockButton = page.getByRole('button', { name: 'Lock selection', exact: true });
    const unlockButton = page.getByRole('button', { name: 'Unlock selection', exact: true });
    await expect(lockButton).toHaveAttribute('aria-pressed', 'false');
    await lockButton.click();
    await expect(unlockButton).toHaveAttribute('aria-pressed', 'true');
    await expect(
      page.getByTestId('properties-tab-body').getByRole('heading', { name: 'Rectangle' }),
    ).toBeVisible();

    // The locked selection has no live handles: dragging where the resize
    // handle was leaves the item's size alone (checked in the saved project).
    await dragHandle(page, 'lock-rect', 'middle-right', 80, 0);

    // A locked item can still be selected from Layers, and is unlocked in place.
    await openLayersTab(page);
    await clickLayerRow(page, 'Ellipse');
    await openPropertiesTab(page);
    await expect(unlockButton).toHaveAttribute('aria-pressed', 'true');
    await unlockButton.click();
    await expect(lockButton).toHaveAttribute('aria-pressed', 'false');

    const savedProject = await saveAndReadProject(page);
    expect(savedProject.nodes).toEqual([
      expect.objectContaining({ id: 'lock-rect', locked: true, x: 140, width: 180 }),
      expect.objectContaining({ id: 'lock-ellipse', locked: false }),
    ]);
  });

  // The .properties-panel reset of every control's border and background came
  // after .inspector-toggle-button.active and .mixed and won: an "on" Bold,
  // Italic or Mirror button looked the same as an "off" one, and a mixed one
  // lost its dashed border. Only the browser applies the CSS, so this is e2e.
  test('Bold, Italic and Mirror look like an active alignment button when on', async ({
    page,
  }) => {
    const look = (button: Locator) =>
      button.evaluate((element) => {
        const style = getComputedStyle(element);
        return {
          background: style.backgroundColor,
          borderColor: style.borderTopColor,
          borderStyle: style.borderTopStyle,
        };
      });
    // Controls fade between looks over 150 ms, and the pointer's hover look
    // would stand in for the resting one, so move it away and poll.
    const expectLook = async (button: Locator, expected: Awaited<ReturnType<typeof look>>) => {
      await page.mouse.move(0, 0);
      await expect.poll(() => look(button)).toEqual(expected);
    };

    const boldText = createTextFixture({ id: 'toggle-bold', fontWeight: 'bold' });
    const plainText = createTextFixture({ id: 'toggle-plain', y: 460 });
    const image = createImageFixture({ id: 'toggle-image' });

    await openFreshEditor(page);
    await uploadProject(
      page,
      createProjectDocument([boldText, plainText, image]),
      'toggle-looks.json',
    );
    await clickItem(page, 'toggle-bold');
    await openPropertiesTab(page);

    const bold = page.getByRole('button', { name: 'Bold' });
    const italic = page.getByRole('button', { name: 'Italic' });
    const alignOn = await look(page.getByRole('button', { name: 'Align left', exact: true }));
    const alignOff = await look(page.getByRole('button', { name: 'Align center', exact: true }));
    expect(alignOn.background).not.toBe(alignOff.background);

    await expect(bold).toHaveAttribute('aria-pressed', 'true');
    await expectLook(bold, alignOn);
    await expectLook(italic, alignOff);

    await bold.click();
    await expect(bold).toHaveAttribute('aria-pressed', 'false');
    await expectLook(bold, alignOff);
    // Under the pointer, as straight after a click, an "on" button stays lit.
    await italic.click();
    await expect.poll(() => look(italic)).toEqual(alignOn);

    await bold.click();
    await clickItem(page, 'toggle-plain', { shiftKey: true });
    await expect(bold).toHaveClass(/\bmixed\b/);
    await expect.poll(() => look(bold).then((value) => value.borderStyle)).toBe('dashed');

    await clickItem(page, 'toggle-image');
    const mirror = page.getByRole('button', { name: 'Mirror' });
    await expectLook(mirror, alignOff);
    await mirror.click();
    await expect(mirror).toHaveAttribute('aria-pressed', 'true');
    await expectLook(mirror, alignOn);
  });

  test('keeps a size edit on the text box it was made for when another is clicked', async ({
    page,
  }) => {
    const upper = createTextFixture({ id: 'size-upper', name: 'Upper', x: 200, y: 120, fontSize: 40 });
    const lower = createTextFixture({ id: 'size-lower', name: 'Lower', x: 200, y: 320, fontSize: 40 });
    const sizeBox = page.getByRole('spinbutton', { name: 'Size value', exact: true });
    // Real mouse input throughout: the browser moves focus only after the
    // press has been handled, which is the order this test is about.
    const clickText = async (item: { x: number; y: number }) => {
      const point = await canvasPointToPage(page, { x: item.x + 60, y: item.y + 20 });
      await page.mouse.click(point.x, point.y);
    };

    await openFreshEditor(page);
    await uploadProject(page, createProjectDocument([upper, lower]), 'properties-size-leak.json');
    await openPropertiesTab(page);

    // Wheel over the focused size box, then click the other text box.
    await clickText(upper);
    await expect(sizeBox).toHaveValue('40');
    await sizeBox.click();
    await page.mouse.wheel(0, -100);
    await expect(sizeBox).not.toHaveValue('40');
    const wheeledSize = Number(await sizeBox.inputValue());
    expect(wheeledSize).toBeGreaterThan(40);
    await clickText(lower);
    await expect(sizeBox).toHaveValue('40');

    // A typed size that is not yet entered goes to the box it was typed for.
    await sizeBox.click();
    await sizeBox.press('ControlOrMeta+a');
    await page.keyboard.type('90');
    await clickText(upper);
    await expect(sizeBox).toHaveValue(String(wheeledSize));

    const savedProject = await saveAndReadProject(page);
    expect(savedProject.nodes).toEqual([
      expect.objectContaining({ id: 'size-upper', fontSize: wheeledSize }),
      expect.objectContaining({ id: 'size-lower', fontSize: 90 }),
    ]);
  });

  test('steps a number box by the wheel: five steps with Shift, a tenth with Ctrl', async ({
    page,
  }) => {
    const text = createTextFixture({ id: 'wheel-text', name: 'Wheel', x: 200, y: 120, fontSize: 40 });
    const sizeBox = page.getByRole('spinbutton', { name: 'Size value', exact: true });

    await openFreshEditor(page);
    await uploadProject(page, createProjectDocument([text]), 'properties-wheel-step.json');
    await openPropertiesTab(page);
    await clickItem(page, 'wheel-text');
    await expect(sizeBox).toHaveValue('40');
    const zoomBefore = await page.evaluate(() => window.devicePixelRatio);

    // Real wheel input: Ctrl+wheel must not zoom the page, and Shift+wheel
    // reaches the page as a sideways scroll.
    await sizeBox.click();
    await page.mouse.wheel(0, -100);
    await expect(sizeBox).toHaveValue('41');

    await page.keyboard.down('Shift');
    await page.mouse.wheel(0, -100);
    await page.keyboard.up('Shift');
    await expect(sizeBox).toHaveValue('46');

    await page.keyboard.down('Control');
    await page.mouse.wheel(0, 100);
    await page.keyboard.up('Control');
    await expect(sizeBox).toHaveValue('45.9');
    expect(await page.evaluate(() => window.devicePixelRatio)).toBe(zoomBefore);

    const savedProject = await saveAndReadProject(page);
    expect(savedProject.nodes).toEqual([
      expect.objectContaining({ id: 'wheel-text', fontSize: 45.9 }),
    ]);
  });
});
