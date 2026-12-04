import type { Page } from '@playwright/test';
import { expect, test } from './support/test';

import {
  createGroupedProjectDocument,
  createGroupNodeFixture,
  createRectangleFixture,
} from './support/fixtures';
import { openFreshEditor } from './support/startup';
import { clickItem, doubleClickItem } from './support/canvas';
import { openLayersTab } from './support/panels';
import { saveAndReadProject, uploadProject } from './support/files';

type SavedNode = { id: string; kind?: string; x?: number; y?: number; children?: SavedNode[] };

function rectangle(id: string, x: number, zIndex: number) {
  return createRectangleFixture({ id, name: id, x, y: 200, width: 120, height: 100, zIndex });
}

/** A group of three side-by-side rectangles, `child-a` at the bottom of the stack. */
function threeChildGroup() {
  return createGroupedProjectDocument([
    createGroupNodeFixture(
      [rectangle('child-a', 120, 0), rectangle('child-b', 300, 1), rectangle('child-c', 640, 2)],
      { id: 'outer-group', name: 'Outer Group' },
    ),
  ]);
}

async function readSavedNodes(page: Page) {
  return (await saveAndReadProject(page)).nodes as unknown as SavedNode[];
}

/**
 * Opens `document`, selects the group from the canvas by clicking `viaId` and
 * drills into `childId` with a double-click (a click on another child first,
 * so the double-click is not the second half of a click-drag on the same item).
 */
async function openAndDrillInto(page: Page, document: Record<string, unknown>, viaId: string, childId: string) {
  await openFreshEditor(page);
  await uploadProject(page, document, 'drilled-actions.json');
  await openLayersTab(page);
  await clickItem(page, viaId);
  await expect(page.getByTestId('layers-row-outer-group')).toHaveClass(/active/);
  await doubleClickItem(page, childId);
  await expect(page.getByTestId(`layers-row-${childId}`)).toHaveClass(/active/);
}

test.describe('store actions on a selection drilled into a group', () => {
  test('GD-19 arrow keys nudge a child drilled into, and leave its siblings in place', async ({ page }) => {
    await openAndDrillInto(page, threeChildGroup(), 'child-b', 'child-a');

    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Shift+ArrowDown');

    const [group] = await readSavedNodes(page);
    expect(group.children?.map((child) => ({ id: child.id, x: child.x, y: child.y }))).toEqual([
      { id: 'child-a', x: 121, y: 205 },
      { id: 'child-b', x: 300, y: 200 },
      { id: 'child-c', x: 640, y: 200 },
    ]);
  });

  test('GD-20 Ctrl+D duplicates a child drilled into inside the same group, just above it', async ({ page }) => {
    await openAndDrillInto(page, threeChildGroup(), 'child-b', 'child-a');

    await page.keyboard.press('ControlOrMeta+d');
    // The copy is selected, so the original row is no longer the active one.
    await expect(page.getByTestId('layers-row-child-a')).not.toHaveClass(/active/);

    const nodes = await readSavedNodes(page);
    expect(nodes.map((node) => node.id)).toEqual(['outer-group']);
    const childIds = nodes[0].children?.map((child) => child.id) ?? [];
    expect(childIds).toHaveLength(4);
    expect(childIds[0]).toBe('child-a');
    expect(childIds.slice(2)).toEqual(['child-b', 'child-c']);
    expect(childIds[1]).not.toBe('child-a');
  });

  test('GD-21 Ctrl+Up and Move to top reorder a child drilled into within its group', async ({ page }) => {
    await openAndDrillInto(page, threeChildGroup(), 'child-b', 'child-a');

    await page.keyboard.press('ControlOrMeta+ArrowUp');
    await expect
      .poll(async () => (await readSavedNodes(page))[0].children?.map((child) => child.id))
      .toEqual(['child-b', 'child-a', 'child-c']);

    await page.getByRole('button', { name: /^Move to top/ }).click();
    const nodes = await readSavedNodes(page);
    expect(nodes.map((node) => node.id)).toEqual(['outer-group']);
    expect(nodes[0].children?.map((child) => child.id)).toEqual(['child-b', 'child-c', 'child-a']);
  });

  test('KB-04 GD-22 Ctrl+G groups siblings drilled into inside their own group', async ({ page }) => {
    await openAndDrillInto(page, threeChildGroup(), 'child-c', 'child-a');
    await clickItem(page, 'child-b', { shiftKey: true });
    await expect(page.locator('.layer-row.active')).toHaveCount(2);

    await page.keyboard.press('ControlOrMeta+g');

    const nodes = await readSavedNodes(page);
    expect(nodes.map((node) => node.id)).toEqual(['outer-group']);
    const [inner, last] = nodes[0].children ?? [];
    expect(nodes[0].children).toHaveLength(2);
    expect(inner.kind).toBe('group');
    expect(inner.children?.map((child) => child.id)).toEqual(['child-a', 'child-b']);
    expect(last.id).toBe('child-c');
  });
});
