import path from 'node:path';

import type { Page } from '@playwright/test';
import { expect, test } from './support/test';

import {
  buildSvgFixture,
  collectLeafNodes,
  createGroupedProjectDocument,
  createGroupNodeFixture,
  createLineFixture,
  createProjectDocument,
  createRectangleFixture,
  createSimpleGroupFixture,
  createTextFixture,
} from './support/fixtures';
import { openFreshEditor, waitForBundledFonts, waitForEditor } from './support/startup';
import { clickItem, dragEmptyCanvas } from './support/canvas';
import { clickLayerRow, clickToolbarPopoverItem, openLayersTab, openPropertiesTab } from './support/panels';
import {
  APP_CLIPBOARD_MIME_TYPE,
  captureDownload,
  copySelectionToClipboardPayload,
  cutSelectionToClipboardPayload,
  pasteClipboardPayload,
  pasteClipboardPayloadOnActiveElement,
  pasteClipboardPayloadWithImageFile,
  pasteImageClipboardFile,
  readDownloadedSvg,
  saveAndReadProject,
  uploadProject,
} from './support/files';
import { isMounted } from './support/harness';
import {
  expectPersistedCanvasFontFiles,
  expectStoredUploadedFontFiles,
  uploadNamedFontFromPath,
} from './support/persistence';

const modifier = process.platform === 'darwin' ? 'Meta' : 'Control';

function bundledFontPath(fileName: string) {
  return path.join(process.cwd(), 'src/assets/fonts', fileName);
}

async function chooseFontFamily(page: Page, family: string) {
  await page.getByTestId('font-family-picker-trigger').click();
  await page.getByRole('option', { name: family, exact: true }).click();
  await expect(page.getByTestId('font-family-picker-trigger')).toContainText(family);
}

/**
 * How wide the browser draws a sample in a font family. Without the family's
 * font file the browser falls back to another font, and the width changes.
 */
async function measureSampleWidth(page: Page, family: string) {
  return page.evaluate((fontFamily) => {
    const context = document.createElement('canvas').getContext('2d');
    if (!context) {
      throw new Error('2D canvas is unavailable.');
    }
    context.font = `400 200px ${JSON.stringify(fontFamily)}`;
    return context.measureText('Hamburgefonstiv').width;
  }, family);
}

/** The outline of every text layer in an SVG export, without its position on the canvas. */
function exportedTextOutlines(svg: string): string[] {
  return [...svg.matchAll(/<path d="([^"]+)"/g)].map((match) => match[1]);
}

async function exportSvg(page: Page) {
  return readDownloadedSvg(
    await captureDownload(page, async () => {
      await clickToolbarPopoverItem(page, 'Export', 'SVG');
    }),
  );
}

interface SavedNode {
  id: string;
  kind: string;
  x?: number;
  y?: number;
  vertices?: Array<{ x: number; y: number }>;
  children?: SavedNode[];
}

function expectSavedGroup(project: Record<string, unknown>, nodeId: string): SavedNode {
  const nodes = project.nodes as SavedNode[];
  const group = nodes.find((node) => node.id === nodeId);
  if (!group || group.kind !== 'group') {
    throw new Error(`Expected grouped project to include group ${nodeId}.`);
  }
  return group;
}

/** The node ids of the Layers rows, front to back, the way the panel lists them. */
function layerRowIds(page: Page) {
  return page
    .locator('[data-testid^="layers-primary-label-"]')
    .evaluateAll((labels) =>
      labels.map((label) => label.getAttribute('data-testid')!.replace('layers-primary-label-', '')),
    );
}

test.describe('editor shortcuts', () => {
  test('toggles inspector tabs and switches tools via keyboard', async ({ page }) => {
    await openFreshEditor(page);

    await test.step('toggles inspector tabs with 1/2/3 digit keys', async () => {
      await page.evaluate(() => {
        (document.activeElement as HTMLElement | null)?.blur?.();
      });

      const propertiesTab = page.getByRole('tab', { name: 'Properties' });
      const layersTab = page.getByRole('tab', { name: /Layers/ });
      const favoritesTab = page.getByRole('tab', { name: /Favorites/ });

      await expect(propertiesTab).toHaveAttribute('aria-selected', 'true');

      await page.keyboard.press('2');
      await expect(layersTab).toHaveAttribute('aria-selected', 'true');
      await expect(propertiesTab).toHaveAttribute('aria-selected', 'false');
      await expect(page.getByTestId('layers-tab-body')).toBeVisible();

      await page.keyboard.press('3');
      await expect(favoritesTab).toHaveAttribute('aria-selected', 'true');
      await expect(page.getByTestId('favorites-tab-body')).toBeVisible();

      await page.keyboard.press('1');
      await expect(propertiesTab).toHaveAttribute('aria-selected', 'true');
      await expect(page.getByTestId('properties-tab-body')).toBeVisible();

      await page.keyboard.press('1');
      await expect(propertiesTab).toHaveAttribute('aria-selected', 'false');
      await expect(page.getByTestId('properties-tab-body')).toBeHidden();

      await page.keyboard.press('1');
      await expect(propertiesTab).toHaveAttribute('aria-selected', 'true');
      await expect(page.getByTestId('properties-tab-body')).toBeVisible();
    });

    await test.step('KB-01 switches tools via hotkeys', async () => {
      await page.keyboard.press('H');
      await expect(page.getByRole('button', { name: 'Hand (H)' })).toHaveAttribute('aria-pressed', 'true');
      await page.keyboard.press('Z');
      await expect(page.getByRole('button', { name: 'Zoom (Z)' })).toHaveAttribute('aria-pressed', 'true');
      await page.keyboard.press('T');
      await expect(page.getByRole('button', { name: 'Text (T)' })).toHaveAttribute('aria-pressed', 'true');
      await page.keyboard.press('R');
      await expect(page.getByRole('button', { name: 'Rect (R)' })).toHaveAttribute('aria-pressed', 'true');
      await page.keyboard.press('O');
      await expect(page.getByRole('button', { name: 'Ellipse (O)' })).toHaveAttribute('aria-pressed', 'true');
      await page.keyboard.press('L');
      await expect(page.getByRole('button', { name: 'Line (L)' })).toHaveAttribute('aria-pressed', 'true');
      await page.keyboard.press('V');
      await expect(page.getByRole('button', { name: 'Select (V)' })).toHaveAttribute('aria-pressed', 'true');
    });
  });

  test('KB-02 KB-03 KB-06 KB-07 KB-12 GD-12 GD-13 nudges, duplicates, deletes, undoes, redoes, and ignores invalid group shortcuts on a single rectangle', async ({ page }) => {
    const rectangle = createRectangleFixture({
      id: 'nudge-shape',
      x: 180,
      y: 180,
      width: 200,
      height: 120,
    });

    await openFreshEditor(page);
    await uploadProject(page, createProjectDocument([rectangle]));

    await test.step('nudge, duplicate, delete, undo, redo', async () => {
      await clickItem(page, 'nudge-shape');
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('Shift+ArrowDown');

      const nudgedProject = await saveAndReadProject(page);

      const nudgedItem = (nudgedProject.nodes as Array<Record<string, number | string>>)[0];
      expect(Number(nudgedItem.x)).toBe(181);
      expect(Number(nudgedItem.y)).toBe(185);

      await page.keyboard.press(`${modifier}+D`);
      await openLayersTab(page);
      await expect(page.locator('.layer-row')).toHaveCount(2);

      await page.keyboard.press('Delete');
      await expect(page.locator('.layer-row')).toHaveCount(1);

      await page.keyboard.press(`${modifier}+Z`);
      await expect(page.locator('.layer-row')).toHaveCount(2);

      await page.keyboard.press(`${modifier}+Shift+Z`);
      await expect(page.locator('.layer-row')).toHaveCount(1);
    });

    await test.step('ignores invalid group/ungroup shortcuts for single item', async () => {
      await clickItem(page, 'nudge-shape');
      await page.keyboard.press(`${modifier}+G`);
      await page.keyboard.press(`Shift+${modifier}+G`);

      const savedProject = await saveAndReadProject(page);
      expect(savedProject.version).toBe(2);
      expect(savedProject.nodes).toEqual([
        expect.objectContaining({
          id: 'nudge-shape',
          kind: 'rectangle',
        }),
      ]);
    });
  });

  test('selects all and clears selection through keyboard commands', async ({ page }) => {
    const first = createRectangleFixture({
      id: 'first',
      x: 100,
      y: 100,
      width: 80,
      height: 40,
    });
    const second = createRectangleFixture({
      id: 'second',
      x: 260,
      y: 220,
      width: 90,
      height: 60,
      fill: '#0ea5e9',
      stroke: '#0369a1ff',
    });

    await openFreshEditor(page);
    await uploadProject(page, createProjectDocument([first, second]));
    await page.evaluate(() => {
      (document.activeElement as HTMLElement | null)?.blur?.();
    });

    await page.keyboard.press(`${modifier}+A`);
    await expect.poll(() => isMounted(page, 'group-handle:rotater')).toBe(true);

    await page.keyboard.press('Escape');
    await expect.poll(() => isMounted(page, 'group-handle:rotater')).toBe(false);

    await dragEmptyCanvas(page, { x: 80, y: 80 }, { x: 380, y: 320 });
    await expect.poll(() => isMounted(page, 'group-handle:rotater')).toBe(true);
  });

  test('KB-10 Cmd/Ctrl+A leaves hidden layers out, so Delete keeps them (#41)', async ({ page }) => {
    await openFreshEditor(page);
    await uploadProject(
      page,
      createProjectDocument([
        createRectangleFixture({ id: 'shown', name: 'Shown' }),
        createRectangleFixture({ id: 'hidden', name: 'Hidden', x: 500, hidden: true }),
      ]),
    );
    await openLayersTab(page);

    await page.keyboard.press(`${modifier}+A`);
    await expect(page.locator('.layer-row.active')).toHaveCount(1);
    await expect(page.locator('.layer-row.active [data-testid="layers-primary-label-shown"]')).toHaveCount(1);

    await page.keyboard.press('Delete');
    await expect.poll(() => layerRowIds(page)).toEqual(['hidden']);
    const project = await saveAndReadProject(page);
    expect((project.nodes as SavedNode[]).map((node) => node.id)).toEqual(['hidden']);
  });

  test('KB-08 LY-10 moves every item of a multi-selection up and down one step together (#38)', async ({
    page,
  }) => {
    await openFreshEditor(page);
    await uploadProject(
      page,
      createProjectDocument([
        createRectangleFixture({ id: 'a', name: 'A', x: 100, y: 100, width: 200, height: 120 }),
        createRectangleFixture({ id: 'b', name: 'B', x: 400, y: 100, width: 200, height: 120 }),
        createRectangleFixture({ id: 'c', name: 'C', x: 700, y: 100, width: 200, height: 120 }),
      ]),
    );
    await openLayersTab(page);
    const rows = () => layerRowIds(page);
    await expect.poll(rows).toEqual(['c', 'b', 'a']);

    await clickItem(page, 'a');
    await clickItem(page, 'b', { shiftKey: true });
    await expect(page.locator('.layer-row.active')).toHaveCount(2);

    await page.keyboard.press(`${modifier}+ArrowUp`);
    await expect.poll(rows).toEqual(['b', 'a', 'c']);
    await page.keyboard.press(`${modifier}+ArrowDown`);
    await expect.poll(rows).toEqual(['c', 'b', 'a']);

    await page.getByRole('button', { name: 'Move up' }).click();
    await expect.poll(rows).toEqual(['b', 'a', 'c']);
    await page.getByRole('button', { name: 'Move down' }).click();
    await expect.poll(rows).toEqual(['c', 'b', 'a']);

    // A selected item already on top stays there while the others still move.
    await page.keyboard.press('Escape');
    await expect(page.locator('.layer-row.active')).toHaveCount(0);
    await clickItem(page, 'a');
    await clickItem(page, 'c', { shiftKey: true });
    await expect(page.locator('.layer-row.active')).toHaveCount(2);
    await page.keyboard.press(`${modifier}+ArrowUp`);
    await expect.poll(rows).toEqual(['c', 'a', 'b']);
    const project = await saveAndReadProject(page);
    expect((project.nodes as SavedNode[]).map((node) => node.id)).toEqual(['b', 'a', 'c']);
  });

  for (const action of ['copy', 'cut'] as const) {
    test(`CB-11 ${action} and paste of a selection picked top-first keeps its stacking order (#52)`, async ({
      page,
    }) => {
      await openFreshEditor(page);
      await uploadProject(
        page,
        createProjectDocument([
          createRectangleFixture({ id: 'bottom', name: 'Bottom' }),
          createTextFixture({ id: 'top', name: 'Top' }),
        ]),
      );
      await openLayersTab(page);

      // Click the upper item first, then Shift-click the lower one.
      await clickItem(page, 'top');
      await clickItem(page, 'bottom', { shiftKey: true });
      await expect(page.locator('.layer-row.active')).toHaveCount(2);

      const written =
        action === 'copy'
          ? await copySelectionToClipboardPayload(page)
          : await cutSelectionToClipboardPayload(page);
      expect(written.defaultPrevented).toBe(true);
      const pasted = await pasteClipboardPayload(page, written.payload);
      expect(pasted.defaultPrevented).toBe(true);

      await expect(page.locator('.layer-row-label')).toHaveText(
        action === 'copy' ? ['Text', 'Rectangle', 'Text', 'Rectangle'] : ['Text', 'Rectangle'],
      );
      const project = await saveAndReadProject(page);
      expect((project.nodes as SavedNode[]).map((node) => node.kind)).toEqual(
        action === 'copy' ? ['rectangle', 'text', 'rectangle', 'text'] : ['rectangle', 'text'],
      );
    });
  }

  test('KB-13 toggles bold and italic on the selected text with Cmd/Ctrl+B and Cmd/Ctrl+I', async ({ page }) => {
    const text = createTextFixture({ id: 'styled-text', x: 180, y: 180 });
    const shape = createRectangleFixture({ id: 'plain-shape', x: 600, y: 400 });

    await openFreshEditor(page);
    await uploadProject(page, createProjectDocument([text, shape]));
    await clickItem(page, 'styled-text');
    await openPropertiesTab(page);
    const bold = page.getByRole('button', { name: 'Bold', exact: true });
    const italic = page.getByRole('button', { name: 'Italic', exact: true });
    await expect(bold).toHaveAttribute('aria-pressed', 'false');
    await expect(italic).toHaveAttribute('aria-pressed', 'false');

    await page.keyboard.press(`${modifier}+B`);
    await expect(bold).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press(`${modifier}+I`);
    await expect(italic).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press(`${modifier}+B`);
    await expect(bold).toHaveAttribute('aria-pressed', 'false');

    await page.keyboard.press(`${modifier}+Z`);
    await expect(bold).toHaveAttribute('aria-pressed', 'true');
    await expect(italic).toHaveAttribute('aria-pressed', 'true');

    // With the shape selected the keys change nothing and add no undo step,
    // so the next undo takes back the italic from earlier.
    await clickItem(page, 'plain-shape');
    await page.keyboard.press(`${modifier}+B`);
    await page.keyboard.press(`${modifier}+I`);
    await page.keyboard.press(`${modifier}+Z`);

    const savedProject = await saveAndReadProject(page);
    expect(savedProject.nodes).toEqual([
      expect.objectContaining({ id: 'styled-text', fontWeight: 'bold', fontStyle: 'normal' }),
      expect.objectContaining({ id: 'plain-shape', kind: 'rectangle' }),
    ]);
  });

  test('KB-02 KB-03 KB-06 KB-07 KB-12 GD-12 GD-13 nudges, duplicates, deletes, undoes, and redoes grouped nodes as whole subtrees', async ({
    page,
  }) => {
    const groupedDocument = createGroupedProjectDocument([
      createGroupNodeFixture(
        [
          createRectangleFixture({
            id: 'shortcut-group-rect',
            x: 180,
            y: 180,
            width: 180,
            height: 120,
          }),
          createLineFixture({
            id: 'shortcut-group-line',
            x: 220,
            y: 260,
            startX: 220,
            startY: 260,
            endX: 430,
            endY: 318,
            width: 210,
            height: 58,
          }),
        ],
        {
          id: 'shortcut-group',
          name: 'Shortcut Group',
        },
      ),
    ]);

    await openFreshEditor(page);
    await uploadProject(page, groupedDocument, 'shortcut-group.json');

    await openLayersTab(page);
    await clickLayerRow(page, 'Shortcut Group');

    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Shift+ArrowDown');

    const nudgedProject = await saveAndReadProject(page);
    const nudgedGroup = expectSavedGroup(nudgedProject, 'shortcut-group');
    expect(nudgedGroup.children).toEqual([
      expect.objectContaining({
        id: 'shortcut-group-rect',
        x: 181,
        y: 185,
      }),
      expect.objectContaining({
        id: 'shortcut-group-line',
        vertices: [
          { x: 221, y: 265 },
          { x: 431, y: 323 },
        ],
      }),
    ]);

    await page.keyboard.press(`${modifier}+D`);
    await openLayersTab(page);
    await expect(page.getByRole('button', { name: 'Shortcut Group', exact: true })).toHaveCount(2);

    const duplicatedProject = await saveAndReadProject(page);
    const duplicatedGroups = (duplicatedProject.nodes as SavedNode[]).filter(
      (node) => node.kind === 'group',
    );
    expect(duplicatedGroups).toHaveLength(2);
    expect(duplicatedGroups[0].id).toBe('shortcut-group');
    expect(duplicatedGroups[1].id).not.toBe('shortcut-group');
    expect(duplicatedGroups[1].children).toEqual([
      expect.objectContaining({
        id: expect.any(String),
        x: 205,
        y: 209,
      }),
      expect.objectContaining({
        id: expect.any(String),
        vertices: [
          { x: 245, y: 289 },
          { x: 455, y: 347 },
        ],
      }),
    ]);

    await page.keyboard.press('Delete');
    await expect(page.getByRole('button', { name: 'Shortcut Group', exact: true })).toHaveCount(1);

    await page.keyboard.press(`${modifier}+Z`);
    await expect(page.getByRole('button', { name: 'Shortcut Group', exact: true })).toHaveCount(2);

    await page.keyboard.press(`${modifier}+Shift+Z`);
    await expect(page.getByRole('button', { name: 'Shortcut Group', exact: true })).toHaveCount(1);
  });

  test('KB-09 reorders selected groups as units and surfaces grouped multi-selection in properties', async ({
    page,
  }) => {
    const groupedDocument = createGroupedProjectDocument([
      createGroupNodeFixture(
        [
          createRectangleFixture({
            id: 'reorder-group-rect',
            x: 140,
            y: 180,
            width: 180,
            height: 120,
          }),
        ],
        {
          id: 'reorder-group',
          name: 'Reorder Group',
        },
      ),
      createRectangleFixture({
        id: 'reorder-sibling',
        name: 'Reorder Sibling',
        x: 520,
        y: 220,
        width: 180,
        height: 120,
        fill: '#0ea5e9',
        stroke: '#0369a1ff',
      }),
    ]);

    await openFreshEditor(page);
    await uploadProject(page, groupedDocument, 'reorder-group.json');

    await openLayersTab(page);
    await clickLayerRow(page, 'Reorder Group');
    await page.keyboard.press(`${modifier}+ArrowUp`);

    let reorderedProject = await saveAndReadProject(page);
    expect((reorderedProject.nodes as SavedNode[]).map((node) => node.id)).toEqual([
      'reorder-sibling',
      'reorder-group',
    ]);

    await page.keyboard.press(`${modifier}+ArrowDown`);
    reorderedProject = await saveAndReadProject(page);
    expect((reorderedProject.nodes as SavedNode[]).map((node) => node.id)).toEqual([
      'reorder-group',
      'reorder-sibling',
    ]);

    await page.keyboard.press(`Shift+${modifier}+ArrowUp`);
    reorderedProject = await saveAndReadProject(page);
    expect((reorderedProject.nodes as SavedNode[]).map((node) => node.id)).toEqual([
      'reorder-sibling',
      'reorder-group',
    ]);

    await page.keyboard.press(`Shift+${modifier}+ArrowDown`);
    reorderedProject = await saveAndReadProject(page);
    expect((reorderedProject.nodes as SavedNode[]).map((node) => node.id)).toEqual([
      'reorder-group',
      'reorder-sibling',
    ]);

    await page.keyboard.press(`${modifier}+A`);
    await openLayersTab(page);
    await expect(page.locator('.layer-row.active')).toHaveCount(2);
    await expect(page.locator('.layer-row.active').filter({ hasText: 'Reorder Group' })).toHaveCount(1);
    await expect(page.locator('.layer-row.active').filter({ hasText: 'Reorder Group' })).toContainText('Reorder Group');
    await expect(page.locator('.layer-row.active').filter({ hasText: 'Rectangle' })).toContainText('Rectangle');
    await openPropertiesTab(page);
    await expect(page.getByRole('heading', { name: '2 items selected' })).toBeVisible();
    await expect(page.getByLabel('Fill', { exact: true })).toBeVisible();
    await expect(page.getByRole('slider', { name: 'Group Opacity' })).toHaveCount(0);

    await page.keyboard.press('Escape');
    await expect.poll(() => isMounted(page, 'group-handle:rotater')).toBe(false);
  });

  test('CB-01 CB-02 CB-03 CB-05 copies, cuts, and pastes grouped subtrees through browser clipboard events', async ({
    page,
  }) => {
    const groupedDocument = createGroupedProjectDocument([
      createGroupNodeFixture(
        [
          createRectangleFixture({
            id: 'clipboard-group-rect',
            x: 180,
            y: 180,
            width: 180,
            height: 120,
          }),
          createRectangleFixture({
            id: 'clipboard-group-rect-2',
            x: 400,
            y: 240,
            width: 160,
            height: 96,
            fill: '#22c55e',
            stroke: '#15803dff',
          }),
        ],
        {
          id: 'clipboard-group',
          name: 'Clipboard Group',
        },
      ),
    ]);

    await openFreshEditor(page);
    await uploadProject(page, groupedDocument, 'clipboard-group.json');

    await openLayersTab(page);
    await clickLayerRow(page, 'Clipboard Group');

    const copied = await copySelectionToClipboardPayload(page);
    expect(copied.defaultPrevented).toBe(true);
    expect(copied.payload[APP_CLIPBOARD_MIME_TYPE]).toContain('"version":2');

    const pasted = await pasteClipboardPayload(page, copied.payload);
    expect(pasted.defaultPrevented).toBe(true);
    await expect(page.getByRole('button', { name: 'Clipboard Group', exact: true })).toHaveCount(2);

    let clipboardProject = await saveAndReadProject(page);
    let groupedNodes = (clipboardProject.nodes as SavedNode[]).filter((node) => node.kind === 'group');
    expect(groupedNodes).toHaveLength(2);
    expect(groupedNodes[1].id).not.toBe('clipboard-group');

    const cut = await cutSelectionToClipboardPayload(page);
    expect(cut.defaultPrevented).toBe(true);
    expect(cut.payload[APP_CLIPBOARD_MIME_TYPE]).toContain('"version":2');
    await expect(page.getByRole('button', { name: 'Clipboard Group', exact: true })).toHaveCount(1);

    const rePasted = await pasteClipboardPayload(page, cut.payload);
    expect(rePasted.defaultPrevented).toBe(true);
    await expect(page.getByRole('button', { name: 'Clipboard Group', exact: true })).toHaveCount(2);

    clipboardProject = await saveAndReadProject(page);
    groupedNodes = (clipboardProject.nodes as SavedNode[]).filter((node) => node.kind === 'group');
    expect(groupedNodes).toHaveLength(2);
  });

  test('CB-04 pasting the same payload again puts each clone a further step off the original', async ({ page }) => {
    await openFreshEditor(page);
    await uploadProject(
      page,
      createProjectDocument([createRectangleFixture({ id: 'repeat-rect', name: 'Repeat Rectangle', x: 180, y: 180 })]),
      'repeat-paste.json',
    );
    await clickItem(page, 'repeat-rect');
    await openLayersTab(page);
    const copied = await copySelectionToClipboardPayload(page);

    // Each paste of the same payload lands 24 canvas units further on, so the
    // clones do not cover one another.
    for (let paste = 1; paste <= 2; paste += 1) {
      expect((await pasteClipboardPayload(page, copied.payload)).defaultPrevented).toBe(true);
      await expect(page.locator('.layer-row')).toHaveCount(1 + paste);
    }

    const positions = collectLeafNodes((await saveAndReadProject(page)).nodes as Array<Record<string, unknown>>)
      .map((node) => ({ x: Number(node.x), y: Number(node.y) }))
      .sort((a, b) => a.x - b.x);
    expect(positions).toEqual([
      { x: 180, y: 180 },
      { x: 204, y: 204 },
      { x: 228, y: 228 },
    ]);
  });

  test('CB-12 a copied group that is locked and hidden is pasted hidden and unlocked', async ({ page }) => {
    await openFreshEditor(page);
    await uploadProject(page, createSimpleGroupFixture(), 'clipboard-locked-group.json');

    await openLayersTab(page);
    const groupRow = page.getByTestId('layers-row-simple-group');
    await groupRow.getByRole('button', { name: 'Lock layer' }).click();
    await groupRow.getByRole('button', { name: 'Hide layer' }).click();
    await clickLayerRow(page, 'Simple Group');

    const copied = await copySelectionToClipboardPayload(page);
    expect(copied.defaultPrevented).toBe(true);
    const pasted = await pasteClipboardPayload(page, copied.payload);
    expect(pasted.defaultPrevented).toBe(true);

    // Both group rows show the hidden state, and only the original the locked
    // one: a pasted copy starts unlocked. Their items have neither.
    await expect(page.getByRole('button', { name: 'Simple Group', exact: true })).toHaveCount(2);
    await expect(page.getByRole('button', { name: 'Unlock layer' })).toHaveCount(1);
    await expect(groupRow.getByRole('button', { name: 'Unlock layer' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Show layer' })).toHaveCount(2);

    const groups = ((await saveAndReadProject(page)).nodes as SavedNode[]).filter(
      (node) => node.kind === 'group',
    );
    expect(groups).toEqual([
      expect.objectContaining({ id: 'simple-group', locked: true, hidden: true }),
      expect.objectContaining({ locked: false, hidden: true }),
    ]);
  });

  test('GD-25 Ctrl+D duplicates a locked group holding a locked item as an unlocked copy', async ({ page }) => {
    await openFreshEditor(page);
    await uploadProject(page, createSimpleGroupFixture(), 'duplicate-locked-group.json');

    await openLayersTab(page);
    const groupRow = page.getByTestId('layers-row-simple-group');
    const childRow = page.getByTestId('layers-row-group-rect-1');
    await childRow.getByRole('button', { name: 'Lock layer' }).click();
    await groupRow.getByRole('button', { name: 'Lock layer' }).click();
    await clickLayerRow(page, 'Simple Group');

    await page.keyboard.press(`${modifier}+D`);
    await expect(page.getByRole('button', { name: 'Simple Group', exact: true })).toHaveCount(2);
    // The copy comes in collapsed; open it so its items' rows are seen too.
    await page.getByRole('button', { name: 'Expand Simple Group' }).click();
    await expect(page.locator('.layer-row')).toHaveCount(6);

    // Only the original's rows show the locked state: the copy, and the item
    // inside it, start unlocked.
    await expect(page.getByRole('button', { name: 'Unlock layer' })).toHaveCount(2);
    await expect(groupRow.getByRole('button', { name: 'Unlock layer' })).toBeVisible();
    await expect(childRow.getByRole('button', { name: 'Unlock layer' })).toBeVisible();

    const groups = ((await saveAndReadProject(page)).nodes as SavedNode[]).filter(
      (node) => node.kind === 'group',
    );
    expect(groups).toEqual([
      expect.objectContaining({
        id: 'simple-group',
        locked: true,
        children: [
          expect.objectContaining({ id: 'group-rect-1', locked: true }),
          expect.objectContaining({ id: 'group-rect-2', locked: false }),
        ],
      }),
      expect.objectContaining({
        locked: false,
        children: [
          expect.objectContaining({ locked: false }),
          expect.objectContaining({ locked: false }),
        ],
      }),
    ]);
    expect(groups[1].id).not.toBe('simple-group');
  });

  test('CB-06 CB-07 CB-08 prioritizes app clipboard payloads, pastes images, and ignores clipboard events from editable targets', async ({
    page,
  }) => {
    const rectangle = createRectangleFixture({
      id: 'clipboard-priority-rect',
      name: 'Clipboard Priority Rectangle',
      x: 180,
      y: 180,
      width: 200,
      height: 120,
    });

    await openFreshEditor(page);
    await uploadProject(page, createProjectDocument([rectangle]), 'clipboard-priority.json');

    await clickItem(page, 'clipboard-priority-rect');
    const copied = await copySelectionToClipboardPayload(page);
    const prioritizedPaste = await pasteClipboardPayloadWithImageFile(page, copied.payload);
    expect(prioritizedPaste.defaultPrevented).toBe(true);

    let savedProject = await saveAndReadProject(page);
    expect((savedProject.nodes as SavedNode[])).toHaveLength(2);
    expect((savedProject.nodes as SavedNode[]).every((node) => node.kind === 'rectangle')).toBe(true);

    await clickToolbarPopoverItem(page, 'Canvas', 'New');
    const pastedImage = await pasteImageClipboardFile(page);
    expect(pastedImage.defaultPrevented).toBe(true);
    await openLayersTab(page);
    await expect(page.getByRole('button', { name: 'Image', exact: true })).toBeVisible();

    savedProject = await saveAndReadProject(page);
    expect(savedProject.nodes).toEqual([expect.objectContaining({ kind: 'image' })]);

    await page.evaluate(() => {
      const input = document.createElement('input');
      input.id = 'clipboard-editable-target';
      document.body.appendChild(input);
      input.focus();
    });
    const ignoredPaste = await pasteClipboardPayloadOnActiveElement(page, copied.payload);
    expect(ignoredPaste.defaultPrevented).toBe(false);

    await clickToolbarPopoverItem(page, 'Canvas', 'New');
    await openLayersTab(page);
    await expect(page.locator('.layer-row')).toHaveCount(0);
  });

  test('CB-14 pastes SVG markup copied as text as an SVG image, and leaves other text alone', async ({ page }) => {
    await openFreshEditor(page);

    const ignored = await pasteClipboardPayload(page, { 'text/plain': 'Grand opening' });
    expect(ignored.defaultPrevented).toBe(false);

    const pasted = await pasteClipboardPayload(page, {
      'text/plain': `<?xml version="1.0" encoding="UTF-8"?>\n${buildSvgFixture()}`,
    });
    expect(pasted.defaultPrevented).toBe(true);
    await openLayersTab(page);
    await expect(page.locator('.layer-row')).toHaveCount(1);

    const savedProject = await saveAndReadProject(page);
    expect(savedProject.nodes).toEqual([
      expect.objectContaining({
        kind: 'image',
        name: 'pasted.svg',
        mimeType: 'image/svg+xml',
        originalWidth: 160,
        originalHeight: 90,
        width: 160,
        height: 90,
        src: expect.stringMatching(/^data:image\/svg\+xml;base64,/),
      }),
    ]);
  });

  // Regression: cutting the only text set in a font takes the font off the canvas,
  // and pasting the text back did not put it on again. The canvas was then saved
  // without the font, the next start deleted the stored font file as unused, and
  // the text was drawn in a fallback font with no missing-font warning.
  test('CB-09 keeps the imported font of cut and pasted text across a reload', async ({ page }) => {
    await openFreshEditor(page);
    await uploadProject(
      page,
      createProjectDocument([createTextFixture({ id: 'pasted-font-text' })]),
      'pasted-font-text.json',
    );
    const fontPicker = page.getByTestId('font-family-picker-trigger');

    await clickItem(page, 'pasted-font-text');
    // The family name of an imported font comes from its file name.
    await uploadNamedFontFromPath(page, bundledFontPath('CalSans-Regular.ttf'), 'PasteProbe-Regular.ttf');
    await chooseFontFamily(page, 'Paste Probe');
    await expectPersistedCanvasFontFiles(page, ['PasteProbe-Regular.ttf']);
    const widthBeforeCut = await measureSampleWidth(page, 'Paste Probe');
    expect(widthBeforeCut).not.toBe(await measureSampleWidth(page, 'No Such Font Family'));
    // A font the canvas never uses. The next start deletes it, so its absence
    // after the reload shows that the clean-up of unused fonts has run.
    await uploadNamedFontFromPath(page, bundledFontPath('Barlow-Regular.ttf'), 'Unused-Upload-Regular.otf');
    await expectStoredUploadedFontFiles(page, ['PasteProbe-Regular.ttf', 'Unused-Upload-Regular.otf']);

    const cut = await cutSelectionToClipboardPayload(page);
    expect(cut.defaultPrevented).toBe(true);
    await openLayersTab(page);
    await expect(page.locator('.layer-row')).toHaveCount(0);
    // With its only text gone, the canvas no longer references the font.
    await expectPersistedCanvasFontFiles(page, []);

    const pasted = await pasteClipboardPayload(page, cut.payload);
    expect(pasted.defaultPrevented).toBe(true);
    await expect(page.locator('.layer-row')).toHaveCount(1);
    await openPropertiesTab(page);
    await expect(fontPicker).toContainText('Paste Probe');
    await expectPersistedCanvasFontFiles(page, ['PasteProbe-Regular.ttf']);

    await page.reload();
    await waitForEditor(page);
    await openLayersTab(page);
    await page.getByRole('button', { name: 'Text', exact: true }).click();
    await openPropertiesTab(page);
    await expect(fontPicker).toContainText('Paste Probe');
    await expectStoredUploadedFontFiles(page, ['PasteProbe-Regular.ttf']);
    await expect
      .poll(async () => measureSampleWidth(page, 'Paste Probe'), {
        message: 'Expected the pasted text to be drawn in its imported font after the reload.',
      })
      .toBe(widthBeforeCut);
    await expect(page.getByText('Missing fonts')).toHaveCount(0);
  });

  // Regression: pasted text set in a bundled font was left without a font
  // reference in the same way. SVG export then took the font for a system font,
  // which has no outlines to embed, and refused to export.
  test('CB-10 exports cut and pasted text set in a bundled font as SVG outlines', async ({ page }) => {
    await openFreshEditor(page);
    // The bundled fonts keep arriving after the editor appears, and text drawn
    // before its font is registered keeps its fallback look.
    await waitForBundledFonts(page);
    await uploadProject(
      page,
      createProjectDocument([createTextFixture({ id: 'pasted-bundled-text', text: 'Pasted' })]),
      'pasted-bundled-text.json',
    );
    const fontPicker = page.getByTestId('font-family-picker-trigger');

    await clickItem(page, 'pasted-bundled-text');
    await chooseFontFamily(page, 'Cal Sans');
    const outlinesBeforeCut = exportedTextOutlines(await exportSvg(page));
    expect(outlinesBeforeCut).toHaveLength(1);

    const cut = await cutSelectionToClipboardPayload(page);
    expect(cut.defaultPrevented).toBe(true);
    await openLayersTab(page);
    await expect(page.locator('.layer-row')).toHaveCount(0);

    const pasted = await pasteClipboardPayload(page, cut.payload);
    expect(pasted.defaultPrevented).toBe(true);
    await expect(page.locator('.layer-row')).toHaveCount(1);
    await openPropertiesTab(page);
    await expect(fontPicker).toContainText('Cal Sans');

    // The export downloads instead of being refused, and draws the pasted text
    // with the outlines it had before the cut.
    const svg = await exportSvg(page);
    expect(svg).not.toContain('<text');
    expect(exportedTextOutlines(svg)).toEqual(outlinesBeforeCut);
    await expect(page.getByText(/Can't export to SVG/)).toHaveCount(0);
    await expectPersistedCanvasFontFiles(page, ['CalSans-Regular.ttf']);
  });
});
