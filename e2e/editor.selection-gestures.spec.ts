import { expect, test, type Page } from '@playwright/test';

import {
  clickItem,
  createGroupNodeFixture,
  createGroupedProjectDocument,
  createRectangleFixture,
  doubleClickItem,
  dragItemTo,
  openFreshEditor,
  openLayersTab,
  saveAndReadProject,
  setCanvasTestHooksEnabled,
  uploadProject,
} from './support/editor';

type SavedNode = { id: string; x?: number; y?: number; children?: SavedNode[] };

async function readLeafPositions(page: Page) {
  const positions: Record<string, { x: number; y: number }> = {};
  const visit = (nodes: SavedNode[]) => {
    for (const node of nodes) {
      if (node.children) {
        visit(node.children);
      } else {
        positions[node.id] = { x: Number(node.x), y: Number(node.y) };
      }
    }
  };
  visit((await saveAndReadProject(page)).nodes as unknown as SavedNode[]);
  return positions;
}

function rectangle(id: string, x: number, zIndex: number) {
  return createRectangleFixture({ id, name: id, x, y: 200, width: 120, height: 100, zIndex });
}

test.describe('canvas selection and drag gestures', () => {
  test('CS-28 a locked group, or a selection holding a locked item, does not move when its contents are dragged', async ({
    page,
  }) => {
    const document = createGroupedProjectDocument([
      createGroupNodeFixture([rectangle('locked-a', 160, 0), rectangle('locked-b', 340, 1)], {
        id: 'locked-group',
        name: 'Locked Group',
      }),
      rectangle('loose-c', 560, 2),
      rectangle('loose-d', 740, 3),
    ]);

    await openFreshEditor(page);
    await uploadProject(page, document, 'locked-drag.json');
    await setCanvasTestHooksEnabled(page, false);
    await openLayersTab(page);
    const groupRow = page.getByTestId('layers-row-locked-group');
    await groupRow.getByRole('button', { name: 'Lock layer' }).click();
    await expect(groupRow.getByRole('button', { name: 'Unlock layer' })).toBeVisible();
    const before = await readLeafPositions(page);

    // Unselected: a press-drag on a child picks up nothing. The press still
    // selects the group, as a click would.
    await dragItemTo(page, 'locked-a', 320, 420);
    await expect(groupRow).toHaveClass(/active/);
    // Selected: a second drag from the other child does not move it either.
    await dragItemTo(page, 'locked-b', 500, 460);
    await expect(groupRow).toHaveClass(/active/);
    expect(await readLeafPositions(page)).toEqual(before);

    // A multi-selection with a locked member: dragging the unlocked member
    // moves nothing.
    await clickItem(page, 'loose-c');
    await clickItem(page, 'loose-d', { shiftKey: true });
    await expect(page.locator('.layer-row.active')).toHaveCount(2);
    const lockedRow = page.getByTestId('layers-row-loose-d');
    await lockedRow.getByRole('button', { name: 'Lock layer' }).click();
    await expect(lockedRow.getByRole('button', { name: 'Unlock layer' })).toBeVisible();
    await dragItemTo(page, 'loose-c', 700, 500);
    await expect(page.locator('.layer-row.active')).toHaveCount(2);
    expect(await readLeafPositions(page)).toEqual(before);

    // The drags left no undo steps: the first undo takes back the last lock.
    await page.keyboard.press('ControlOrMeta+z');
    await expect(lockedRow.getByRole('button', { name: 'Lock layer' })).toBeVisible();
    await expect(groupRow.getByRole('button', { name: 'Unlock layer' })).toBeVisible();
  });

  test('GD-16 siblings shift-selected inside a drilled-into group drag and toggle as themselves, not as the group', async ({
    page,
  }) => {
    const document = createGroupedProjectDocument([
      createGroupNodeFixture(
        [rectangle('sibling-x', 160, 0), rectangle('sibling-y', 340, 1), rectangle('sibling-w', 520, 2)],
        { id: 'sibling-group', name: 'Sibling Group' },
      ),
    ]);

    await openFreshEditor(page);
    await uploadProject(page, document, 'drilled-siblings.json');
    await setCanvasTestHooksEnabled(page, false);
    await openLayersTab(page);
    const activeRows = page.locator('.layer-row.active');
    const expectActiveRows = async (ids: string[]) => {
      await expect(activeRows).toHaveCount(ids.length);
      for (const id of ids) {
        await expect(page.getByTestId(`layers-row-${id}`)).toHaveClass(/active/);
      }
    };
    const before = await readLeafPositions(page);

    // Select the group, drill into X, then Shift-click its sibling Y.
    await clickItem(page, 'sibling-y');
    await expectActiveRows(['sibling-group']);
    await doubleClickItem(page, 'sibling-x');
    await expectActiveRows(['sibling-x']);
    await clickItem(page, 'sibling-y', { shiftKey: true });
    await expectActiveRows(['sibling-x', 'sibling-y']);

    // Dragging X moves the two siblings, not the whole group.
    await dragItemTo(page, 'sibling-x', 220 + 100, 250 + 150);
    await expectActiveRows(['sibling-x', 'sibling-y']);
    const after = await readLeafPositions(page);
    const moved = {
      x: after['sibling-x'].x - before['sibling-x'].x,
      y: after['sibling-x'].y - before['sibling-x'].y,
    };
    expect(moved.x).toBeGreaterThan(80);
    expect(moved.y).toBeGreaterThan(130);
    expect(after['sibling-y']).toEqual({ x: before['sibling-y'].x + moved.x, y: before['sibling-y'].y + moved.y });
    expect(after['sibling-w']).toEqual(before['sibling-w']);

    // Shift-click adds the third sibling, and takes one out again.
    await clickItem(page, 'sibling-w', { shiftKey: true });
    await expectActiveRows(['sibling-x', 'sibling-y', 'sibling-w']);
    await clickItem(page, 'sibling-x', { shiftKey: true });
    await expectActiveRows(['sibling-y', 'sibling-w']);
  });
});
