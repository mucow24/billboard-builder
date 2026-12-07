import { describe, expect, it } from 'vitest';

import { buildInteractionCommit } from './commit';
import { buildRenderedRenderables, getCommitChanges, type InteractionSession, type SelectionFrame } from './interactionSession';
import { createCreateSession, createDragSession, createGroupDragSession, createGroupResizeSession, createGroupRotateSession, createMarqueeSession, createPolygonEdgeInsertSession, createPolygonVertexSession, createRotateSession, getMarqueeSelection } from './createSession';
import { currentSelectionSetSignature, nextOwnedSelectionFrame, ownedFrameForGroupCommit, selectionFrameFor, selectionItemRotations, selectionOutline, type OwnedSelectionFrame } from './selectionFrame';
import { resolveInteractionSession } from './resolveSession';
import { NO_MODIFIERS } from './modifiers';
import {
  createGeneratorItem,
  createImageItem,
  createLineItem,
  createPolygonItem,
  createRectangleItem,
} from '../../document/documentDefaults';
import { createGroupNode } from '../../document/sceneGraph';
import { buildRenderableCanvasItems } from './renderAdapter';
import { getSelectionRenderBounds } from './selectionGeometry';
import { getItemAABB } from '../../geometry/itemBounds';
import { buildSnapCandidates } from '../../geometry/snapping';
import { rotatePoint } from '../../geometry/transform2d';
import { buildGroupRotatePreviews } from './groupTransforms';
import type { CanvasItem, ProjectDocument, SnapRect } from '../../document/documentTypes';

function createDocument(nodes: ProjectDocument['nodes']): ProjectDocument {
  return {
    version: 2,
    name: 'Untitled canvas',
    canvas: {
      width: 1024,
      height: 1024,
      presetId: 'square-lg',
    },
    background: '#ffffff00',
    nodes,
    fonts: [],
  };
}

// The lines a press builds for a gesture among these siblings.
function snapAmong(siblings: CanvasItem[], stageRect: SnapRect) {
  return buildSnapCandidates(siblings.map(getItemAABB), stageRect);
}

describe('interactionSession', () => {
  const canvasBounds = { x: 0, y: 0, width: 1024, height: 1024 };

  it('keeps unchanged renderables by reference while overlaying previews', () => {
    const first = createRectangleItem({ id: 'first' });
    const second = createRectangleItem({ id: 'second', x: 220 });
    const group = createGroupNode([first, second], 'Poster Group');
    group.id = 'group-1';
    const renderables = buildRenderableCanvasItems(createDocument([group]), [group.id]);
    const [firstRenderable, secondRenderable] = renderables;
    const preview = createRectangleItem({ id: 'second', x: 999, y: 888 });

    const rendered = buildRenderedRenderables(renderables, {
      kind: 'drag',
      itemId: second.id,
      originalItem: second,
      previewItem: preview,
      snap: snapAmong([first], canvasBounds),
      pointerStart: { x: 0, y: 0 },
      guides: [],
      modifiers: NO_MODIFIERS,
      axisLock: null,
      leftClickSlop: false,
      pickup: false,
    });

    expect(rendered[0]).toBe(firstRenderable);
    expect(rendered[1]).not.toBe(secondRenderable);
    expect(rendered[1]).toMatchObject({
      id: second.id,
      x: 999,
      y: 888,
      groupPath: secondRenderable.groupPath,
      selectableNodeId: secondRenderable.selectableNodeId,
      opacity: secondRenderable.opacity,
    });
  });

  it('returns the original renderables array when no preview is active', () => {
    const first = createRectangleItem({ id: 'first' });
    const second = createRectangleItem({ id: 'second' });
    const renderables = buildRenderableCanvasItems(createDocument([first, second]), []);

    expect(buildRenderedRenderables(renderables, null)).toBe(renderables);
  });

  it('synthesizes create previews with default render metadata', () => {
    const first = createRectangleItem({ id: 'first' });
    const renderables = buildRenderableCanvasItems(createDocument([first]), []);
    const createPreview = createRectangleItem({ id: 'created', x: 320, y: 240, opacity: 0.6 });

    const rendered = buildRenderedRenderables(renderables, {
      kind: 'create',
      tool: 'rectangle',
      itemId: 'created',
      pointerStart: { x: 10, y: 20 },
      previewItem: createPreview,
      snap: snapAmong([], canvasBounds),
      guides: [],
      modifiers: NO_MODIFIERS,
    });

    expect(rendered).toHaveLength(2);
    expect(rendered[0]).toBe(renderables[0]);
    expect(rendered[1]).toMatchObject({
      id: 'created',
      groupPath: [],
      selectableNodeId: 'created',
      opacity: 0.6,
    });
  });

  it('returns null for group sessions without a frame or enough items', () => {
    const item = createRectangleItem();

    expect(
      createGroupDragSession(
        { x: 10, y: 20 },
        {
          selectedItems: [item],
          snap: snapAmong([], canvasBounds),
          activeSelectionFrame: null,
        }
      )
    ).toBeNull();
  });

  it('uses the final pointer to build a create commit when there is no preview item yet', () => {
    const session = createCreateSession('rectangle', { x: 100, y: 120 }, snapAmong([], canvasBounds), 'created');
    const commit = buildInteractionCommit(session, {
      nodes: [],
      pointer: { x: 180, y: 200 },
      canvasBounds,
      zoom: 1,
    });

    expect(commit).toEqual({
      kind: 'create',
      item: expect.objectContaining({
        kind: 'rectangle',
        x: 100,
        y: 120,
        width: 80,
        height: 80,
      }),
      nextTool: 'select',
    });
  });

  it('drops a sub-threshold create preview and commits the centered default on a click', () => {
    // Regression: a stray same-spot pointermove between down and up builds a
    // 1x1 preview; a click must still drop the full default-size item centered
    // on the click, not the degenerate preview.
    const start = { x: 500, y: 400 };
    const session = createCreateSession('polygon', start, snapAmong([], canvasBounds), 'created');
    const moved = resolveInteractionSession(
      session,
      start,
      { ...NO_MODIFIERS, ctrl: true },
      { zoom: 1 },
    );
    expect(moved.kind).toBe('create');
    if (moved.kind !== 'create') return;
    expect(moved.previewItem).not.toBeNull();

    const commit = buildInteractionCommit(moved, {
      nodes: [],
      pointer: { x: 501, y: 400 },
      canvasBounds,
      zoom: 1,
    });
    expect(commit.kind).toBe('create');
    if (commit.kind !== 'create') return;
    expect(commit.item.kind).toBe('polygon');
    expect(commit.item.width).toBeGreaterThan(1);
    expect(commit.item.height).toBeGreaterThan(1);
    // Centered on the click.
    expect(commit.item.x + commit.item.width / 2).toBeCloseTo(500, 0);
    expect(commit.item.y + commit.item.height / 2).toBeCloseTo(400, 0);
  });

  it('keeps a real drag preview when the pointer traveled past the click threshold', () => {
    const session = createCreateSession('rectangle', { x: 100, y: 120 }, snapAmong([], canvasBounds), 'created');
    const dragged = resolveInteractionSession(
      session,
      { x: 260, y: 300 },
      { ...NO_MODIFIERS, ctrl: true },
      { zoom: 1 },
    );
    if (dragged.kind !== 'create') throw new Error('expected create session');

    const commit = buildInteractionCommit(dragged, {
      nodes: [],
      pointer: { x: 260, y: 300 },
      canvasBounds,
      zoom: 1,
    });
    if (commit.kind !== 'create') throw new Error('expected create commit');
    expect(commit.item).toMatchObject({ kind: 'rectangle', x: 100, y: 120, width: 160, height: 180 });
  });

  describe('the create click-vs-drag threshold is in screen pixels', () => {
    const createAt = (zoom: number, start: { x: number; y: number }, end: { x: number; y: number }, move: boolean) => {
      const session = createCreateSession('rectangle', start, snapAmong([], canvasBounds), 'created');
      const resolved = move
        ? resolveInteractionSession(session, end, { ...NO_MODIFIERS, ctrl: true }, { zoom })
        : session;
      const commit = buildInteractionCommit(resolved, { nodes: [], pointer: end, canvasBounds, zoom });
      if (commit.kind !== 'create') throw new Error('expected create commit');
      return commit.item;
    };

    it('at 800% a 24x16 screen-px drag draws a 3x2 shape, not the default item', () => {
      expect(createAt(8, { x: 100, y: 100 }, { x: 103, y: 102 }, true)).toMatchObject({ x: 100, y: 100, width: 3, height: 2 });
    });

    it('at 800% the same drag draws a 3x2 shape when no move was processed', () => {
      expect(createAt(8, { x: 100, y: 100 }, { x: 103, y: 102 }, false)).toMatchObject({ x: 100, y: 100, width: 3, height: 2 });
    });

    it('at 20% a click with 1 screen px of jitter drops the default item centred on the click', () => {
      const item = createAt(0.2, { x: 500, y: 500 }, { x: 505, y: 500 }, true);
      expect(item.width).toBeGreaterThan(50);
      expect(item.height).toBeGreaterThan(50);
      expect(item.x + item.width / 2).toBeCloseTo(500, 0);
      expect(item.y + item.height / 2).toBeCloseTo(500, 0);
    });

    it('at 20% a 5 screen-px drag still draws a drag-sized shape', () => {
      expect(createAt(0.2, { x: 500, y: 500 }, { x: 525, y: 510 }, true)).toMatchObject({ x: 500, y: 500, width: 25, height: 10 });
    });
  });

  describe('edge "+" commits', () => {
    const lineEnds = [{ x: 100, y: 100 }, { x: 300, y: 100 }];
    const plus = { x: 200, y: 100 };

    function commitInsert(item: ReturnType<typeof createLineItem>, pointer: { x: number; y: number }, zoom: number) {
      const session = createPolygonEdgeInsertSession(item, 0, plus, snapAmong([], canvasBounds));
      if (!session) throw new Error('expected an insert session');
      const resolved = resolveInteractionSession(
        session,
        pointer,
        { ...NO_MODIFIERS, ctrl: true },
        { zoom },
      );
      return buildInteractionCommit(resolved, { nodes: [item], pointer, canvasBounds, zoom });
    }

    it('adds nothing when a line "+" is tapped, even with a little jitter', () => {
      const line = createLineItem({ vertices: lineEnds });

      expect(commitInsert(line, plus, 1)).toEqual({ kind: 'none' });
      expect(commitInsert(line, { x: 202, y: 102 }, 1)).toEqual({ kind: 'none' });
    });

    it('judges the tap in screen pixels: a pixel of jitter at 10% adds nothing, a 16-pixel drag at 800% splits', () => {
      const line = createLineItem({ vertices: lineEnds });

      expect(commitInsert(line, { x: 210, y: 100 }, 0.1)).toEqual({ kind: 'none' });
      const commit = commitInsert(line, { x: 200, y: 102 }, 8);
      if (commit.kind !== 'single-item') throw new Error('expected a single-item commit');
      expect(commit.changes).toMatchObject({ vertices: [lineEnds[0], { x: 200, y: 102 }, lineEnds[1]] });
    });

    it('splits a line when its "+" is dragged out', () => {
      const line = createLineItem({ vertices: lineEnds });

      const commit = commitInsert(line, { x: 220, y: 180 }, 1);
      if (commit.kind !== 'single-item') throw new Error('expected a single-item commit');
      expect(commit.changes).toMatchObject({
        vertices: [lineEnds[0], { x: 220, y: 180 }, lineEnds[1]],
      });
    });

    it('still inserts a point when a closed polygon "+" is tapped', () => {
      const polygon = createPolygonItem({
        vertices: [...lineEnds, { x: 300, y: 300 }, { x: 100, y: 300 }],
      });

      const commit = commitInsert(polygon, plus, 1);
      if (commit.kind !== 'single-item') throw new Error('expected a single-item commit');
      expect(commit.changes).toMatchObject({
        vertices: [lineEnds[0], plus, lineEnds[1], { x: 300, y: 300 }, { x: 100, y: 300 }],
      });
    });
  });

  describe('a press and release within the click slop moves nothing', () => {
    // 3 units off the canvas centre lines: inside the snap distance at zoom 1.
    const nearGuides = createRectangleItem({ id: 'near', x: 515, y: 515, width: 200, height: 160 });
    const other = createRectangleItem({ id: 'other', x: 100, y: 100, width: 80, height: 60 });
    const press = { x: 600, y: 600 };

    const commitDrag = (release: { x: number; y: number }, zoom: number) => {
      const session = createDragSession(nearGuides, press, snapAmong([other], canvasBounds));
      const resolved = resolveInteractionSession(session, release, NO_MODIFIERS, { zoom });
      return buildInteractionCommit(resolved, { nodes: [nearGuides, other], pointer: release, canvasBounds, zoom });
    };

    it('commits nothing for a drag that never moved', () => {
      expect(commitDrag(press, 1)).toEqual({ kind: 'none' });
      expect(commitDrag({ x: 601, y: 601 }, 1)).toEqual({ kind: 'none' });
    });

    it('shows the box unmoved and unsnapped while the pointer stays inside the slop', () => {
      const resolved = resolveInteractionSession(createDragSession(nearGuides, press, snapAmong([other], canvasBounds)), { x: 601, y: 600 }, NO_MODIFIERS, {
        zoom: 1,
      });
      if (resolved.kind !== 'drag') throw new Error('expected a drag session');

      expect(resolved.previewItem).toMatchObject({ x: 515, y: 515 });
      expect(resolved.guides).toEqual([]);
    });

    it('once the pointer has left the slop, coming back inside it still snaps, and commits what it showed', () => {
      const session = createDragSession(nearGuides, press, snapAmong([other], canvasBounds));
      const away = resolveInteractionSession(session, { x: 650, y: 650 }, NO_MODIFIERS, { zoom: 1 });
      const back = resolveInteractionSession(away, { x: 601, y: 600 }, NO_MODIFIERS, { zoom: 1 });
      if (back.kind !== 'drag') throw new Error('expected a drag session');
      expect(back.previewItem).toMatchObject({ x: 512, y: 512 });
      expect(back.guides).not.toEqual([]);

      const atRelease = resolveInteractionSession(back, { x: 601, y: 600 }, NO_MODIFIERS, { zoom: 1 });
      expect(
        buildInteractionCommit(atRelease, {
          nodes: [nearGuides, other],
          pointer: { x: 601, y: 600 },
          canvasBounds,
          zoom: 1,
        }),
      ).toMatchObject({ kind: 'single-item', itemId: 'near', changes: { x: 512, y: 512 } });
    });

    it('shows a group unmoved and unsnapped while the pointer stays inside the slop', () => {
      const session = createGroupDragSession(press, {
        selectedItems: [nearGuides, other],
        snap: snapAmong([], canvasBounds),
        activeSelectionFrame: { bounds: { x: 100, y: 100, width: 615, height: 575 }, rotation: 0 },
      });
      if (!session) throw new Error('expected a group drag session');
      const resolved = resolveInteractionSession(session, { x: 601, y: 601 }, NO_MODIFIERS, { zoom: 1 });
      if (resolved.kind !== 'group-drag') throw new Error('expected a group drag session');

      expect(resolved.previewItems).toEqual(session.previewItems);
      expect(resolved.guides).toEqual([]);
    });

    it('judges the slop in screen pixels', () => {
      // 8 canvas units at 25% is 2 screen pixels: a click.
      expect(commitDrag({ x: 608, y: 600 }, 0.25)).toEqual({ kind: 'none' });
      // 1 canvas unit at 400% is 4 screen pixels: a drag.
      expect(commitDrag({ x: 601, y: 600 }, 4)).toMatchObject({ kind: 'single-item', itemId: 'near' });
    });

    it('commits nothing for a group drag that never moved', () => {
      const session = createGroupDragSession(press, {
        selectedItems: [nearGuides, other],
        snap: snapAmong([], canvasBounds),
        activeSelectionFrame: { bounds: { x: 100, y: 100, width: 615, height: 575 }, rotation: 0 },
      });
      if (!session) throw new Error('expected a group drag session');
      const resolved = resolveInteractionSession(session, press, NO_MODIFIERS, { zoom: 1 });

      expect(
        buildInteractionCommit(resolved, { nodes: [nearGuides, other], pointer: press, canvasBounds, zoom: 1 }),
      ).toEqual({ kind: 'none' });
    });
  });

  it('builds marquee commits from hit-tested ordered items', () => {
    const visible = createRectangleItem({ id: 'visible', x: 100, y: 100, width: 60, height: 40 });
    const hidden = createRectangleItem({ id: 'hidden', x: 120, y: 110, width: 60, height: 40, hidden: true });
    const commit = buildInteractionCommit(
      { ...createMarqueeSession({ x: 90, y: 90 }), currentPointer: { x: 180, y: 160 } },
      {
        nodes: [visible, hidden],
        pointer: { x: 180, y: 160 },
        canvasBounds,
        zoom: 1,
      }
    );

    expect(commit).toEqual({
      kind: 'marquee',
      nodeIds: ['visible'],
    });
  });

  it('excludes locked items from marquee selection', () => {
    const unlocked = createRectangleItem({ id: 'unlocked', x: 100, y: 100, width: 60, height: 40 });
    const locked = createRectangleItem({ id: 'locked', x: 120, y: 110, width: 60, height: 40, locked: true });
    const commit = buildInteractionCommit(
      { ...createMarqueeSession({ x: 90, y: 90 }), currentPointer: { x: 200, y: 170 } },
      {
        nodes: [unlocked, locked],
        pointer: { x: 200, y: 170 },
        canvasBounds,
        zoom: 1,
      }
    );

    expect(commit).toEqual({
      kind: 'marquee',
      nodeIds: ['unlocked'],
    });
  });

  it('selects fully off-canvas items when the marquee stays outside the canvas', () => {
    const offCanvas = createRectangleItem({
      id: 'off-canvas',
      x: -180,
      y: 120,
      width: 140,
      height: 120,
    });

    const commit = buildInteractionCommit(
      { ...createMarqueeSession({ x: -260, y: 80 }), currentPointer: { x: -40, y: 280 } },
      {
        nodes: [offCanvas],
        pointer: { x: -40, y: 280 },
        canvasBounds,
        zoom: 1,
      }
    );

    expect(commit).toEqual({
      kind: 'marquee',
      nodeIds: ['off-canvas'],
    });
  });

  it('includes edge-crossing and fully off-canvas items when the marquee crosses the canvas edge', () => {
    const partlyVisible = createRectangleItem({
      id: 'partly-visible',
      x: -80,
      y: 140,
      width: 180,
      height: 120,
    });
    const fullyOutside = createRectangleItem({
      id: 'fully-outside',
      x: -260,
      y: 140,
      width: 120,
      height: 120,
    });

    const commit = buildInteractionCommit(
      { ...createMarqueeSession({ x: -300, y: 100 }), currentPointer: { x: 90, y: 300 } },
      {
        nodes: [partlyVisible, fullyOutside],
        pointer: { x: 90, y: 300 },
        canvasBounds,
        zoom: 1,
      }
    );

    expect(commit).toEqual({
      kind: 'marquee',
      nodeIds: ['partly-visible', 'fully-outside'],
    });
  });

  it('selects the outermost group of each touched item, once, in stacking order', () => {
    const innerLeaf = createRectangleItem({ id: 'inner-leaf', x: 100, y: 100, width: 60, height: 40 });
    const outerLeaf = createRectangleItem({ id: 'outer-leaf', x: 200, y: 100, width: 60, height: 40 });
    const inner = createGroupNode([innerLeaf], 'Inner');
    const outer = createGroupNode([inner, outerLeaf], 'Outer');
    const loose = createRectangleItem({ id: 'loose', x: 100, y: 200, width: 60, height: 40 });
    const marquee = { ...createMarqueeSession({ x: 90, y: 90 }), currentPointer: { x: 270, y: 210 } };

    expect(getMarqueeSelection(marquee, [outer, loose])).toEqual([outer.id, loose.id]);
    expect(getMarqueeSelection({ ...marquee, currentPointer: { x: 150, y: 120 } }, [outer, loose])).toEqual([
      outer.id,
    ]);
  });

  it('never marquee-selects a generator, which covers the whole canvas', () => {
    const generator = { ...createGeneratorItem('noise', 1024, 1024), id: 'generator' };
    const rectangle = createRectangleItem({ id: 'rectangle', x: 100, y: 100, width: 60, height: 40 });
    const marquee = { ...createMarqueeSession({ x: 90, y: 90 }), currentPointer: { x: 270, y: 210 } };

    expect(getMarqueeSelection(marquee, [generator, rectangle])).toEqual([rectangle.id]);
  });

  it('resolves group resize sessions into updates and a committed frame', () => {
    const first = createRectangleItem({ id: 'first', x: 100, y: 100, width: 80, height: 40 });
    const second = createRectangleItem({ id: 'second', x: 220, y: 100, width: 80, height: 40 });
    const frame: SelectionFrame = {
      bounds: { x: 100, y: 100, width: 200, height: 40 },
      rotation: 0,
    };
    const session = createGroupResizeSession('middle-right', { x: 300, y: 120 }, {
      selectedItems: [first, second],
      snap: snapAmong([createLineItem({ id: 'sibling-line' })], canvasBounds),
      activeSelectionFrame: frame,
    });

    if (!session) {
      throw new Error('Expected group resize session.');
    }

    const resolved = resolveInteractionSession(session, { x: 360, y: 120 }, NO_MODIFIERS, {
      zoom: 1,
    });
    const commit = buildInteractionCommit(resolved, {
      nodes: [first, second],
      pointer: { x: 360, y: 120 },
      canvasBounds,
      zoom: 1,
    });

    expect(commit.kind).toBe('group');
    if (commit.kind !== 'group') {
      throw new Error('Expected group commit.');
    }
    expect(commit.updates).toHaveLength(2);
    expect(commit.selectionFrame).toEqual({
      bounds: { x: 100, y: 100, width: 260, height: 40 },
      rotation: 0,
    });
  });

  it('commits a scaled image source when a group resize stretches an image', () => {
    const image = {
      ...createImageItem({
        x: 100,
        y: 100,
        width: 200,
        height: 100,
        originalWidth: 400,
        originalHeight: 200,
        src: 'data:image/svg+xml,',
        mimeType: 'image/svg+xml',
      }),
      id: 'image',
      // Free to stretch: an image that preserves its aspect ratio would keep
      // its proportions instead (interactionSession.groupResizeAspect.test.ts).
      preserveAspectRatio: false,
      sourceTransform: { x: -50, y: -20, width: 300, height: 150, rotation: 0 },
    };
    const rectangle = createRectangleItem({ id: 'rect', x: 320, y: 100, width: 80, height: 100 });
    const session = createGroupResizeSession('middle-right', { x: 400, y: 150 }, {
      selectedItems: [image, rectangle],
      snap: snapAmong([], canvasBounds),
      activeSelectionFrame: { bounds: { x: 100, y: 100, width: 300, height: 100 }, rotation: 0 },
    });
    if (!session) {
      throw new Error('Expected group resize session.');
    }

    const resolved = resolveInteractionSession(session, { x: 700, y: 150 }, NO_MODIFIERS, {
      zoom: 1,
    });
    const commit = buildInteractionCommit(resolved, {
      nodes: [image, rectangle],
      pointer: { x: 700, y: 150 },
      canvasBounds,
      zoom: 1,
    });

    if (commit.kind !== 'group') {
      throw new Error('Expected group commit.');
    }
    expect(commit.updates.find((update) => update.itemId === 'image')?.changes).toMatchObject({
      width: 400,
      height: 100,
      sourceTransform: { x: -100, y: -20, width: 600, height: 150, rotation: 0 },
    });
  });

  it('widens snap threshold when zoomed out', () => {
    const first = createRectangleItem({ id: 'first', x: 100, y: 100, width: 80, height: 40 });
    const second = createRectangleItem({ id: 'second', x: 220, y: 100, width: 80, height: 40 });
    const frame: SelectionFrame = {
      bounds: { x: 100, y: 100, width: 200, height: 40 },
      rotation: 0,
    };
    const session = createGroupDragSession({ x: 200, y: 120 }, {
      selectedItems: [first, second],
      snap: snapAmong([], canvasBounds),
      activeSelectionFrame: frame,
    });

    if (!session) {
      throw new Error('Expected group drag session.');
    }

    // Move group 12 canvas-pixels away from stage center (512).
    // At zoom=1, threshold=8 so 12px is too far — no snap.
    // At zoom=0.5, threshold=16 so 12px should snap.
    const noSnap = resolveInteractionSession(session, { x: 424, y: 120 }, NO_MODIFIERS, {
      zoom: 1,
    });
    expect(noSnap.guides).toEqual([]);

    const snapped = resolveInteractionSession(session, { x: 424, y: 120 }, NO_MODIFIERS, {
      zoom: 0.5,
    });
    expect(snapped.guides).toEqual(
      expect.arrayContaining([{ orientation: 'vertical', position: 512 }])
    );
  });

  // Decided by Mike, 2026-12-04 ("Standardize to 22.5 deg
  // absolute"): one rule for an item and a multi-selection. Started at 20
  // degrees and turned by 45 with Shift, both land on 67.5. The rule it
  // replaced snapped a selection's turn to 15 degree steps from where the
  // drag started, which gave the selection 65.
  it('GT-22 snaps a Shift-rotation to 22.5 degree steps from upright, for one item and for a multi-selection alike', () => {
    const shift = { ...NO_MODIFIERS, shift: true };
    const turned = (id: string, x: number) => createRectangleItem({ id, x, y: 300, width: 200, height: 120, rotation: 20 });
    // The pointer turns 45 degrees around a centre, from straight above it.
    const turnAround = (center: { x: number; y: number }) => {
      const start = { x: center.x, y: center.y - 100 };
      return { start, end: rotatePoint(start, center, 45) };
    };

    const item = turned('item', 300);
    const box = getItemAABB(item);
    const itemTurn = turnAround({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
    const single = buildInteractionCommit(
      resolveInteractionSession(createRotateSession(item, itemTurn.start), itemTurn.end, shift, { zoom: 1 }),
      { nodes: [item], pointer: itemTurn.end, canvasBounds, zoom: 1 },
    );
    expect(single.kind === 'single-item' && single.changes.rotation).toBe(67.5);

    const items = [turned('first', 300), turned('second', 600)];
    const bounds = getSelectionRenderBounds(items);
    if (!bounds) throw new Error('Expected selection bounds.');
    const groupTurn = turnAround({ x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 });
    const session = createGroupRotateSession(groupTurn.start, { selectedItems: items, activeSelectionFrame: { bounds, rotation: 20 } });
    if (!session) throw new Error('Expected group rotate session.');
    const group = buildInteractionCommit(
      resolveInteractionSession(session, groupTurn.end, shift, { zoom: 1 }),
      { nodes: items, pointer: groupTurn.end, canvasBounds, zoom: 1 },
    );
    if (group.kind !== 'group') throw new Error('Expected group commit.');
    expect(group.selectionFrame?.rotation).toBeCloseTo(67.5, 9);
    group.updates.forEach(({ changes }) => expect(changes.rotation).toBeCloseTo(67.5, 9));
  });

  it('snaps create session preview to stage guides', () => {
    const session = {
      ...createCreateSession('rectangle', { x: 50, y: 50 }, snapAmong([], canvasBounds), 'created'),
    };
    // Pointer x=515 is 3px from canvas center (512) — within snap threshold
    const resolved = resolveInteractionSession(session, { x: 515, y: 200 }, NO_MODIFIERS, {
      zoom: 1,
    });

    expect(resolved.guides).toEqual(
      expect.arrayContaining([{ orientation: 'vertical', position: 512 }])
    );
    if (resolved.kind === 'create' && resolved.previewItem) {
      // The right edge of the rect should snap to 512
      expect(resolved.previewItem.x + resolved.previewItem.width).toBe(512);
    }
  });

  it('snaps create session line endpoint to stage guides', () => {
    const session = {
      ...createCreateSession('line', { x: 100, y: 100 }, snapAmong([], canvasBounds), 'created'),
    };
    // Pointer y=515 is 3px from canvas center (512)
    const resolved = resolveInteractionSession(session, { x: 400, y: 515 }, NO_MODIFIERS, {
      zoom: 1,
    });

    expect(resolved.guides).toEqual(
      expect.arrayContaining([{ orientation: 'horizontal', position: 512 }])
    );
  });

  it('does not snap create session when Ctrl is held', () => {
    const session = {
      ...createCreateSession('rectangle', { x: 50, y: 50 }, snapAmong([], canvasBounds), 'created'),
    };
    const resolved = resolveInteractionSession(session, { x: 515, y: 200 }, { ...NO_MODIFIERS, ctrl: true }, {
      zoom: 1,
    });

    expect(resolved.guides).toEqual([]);
  });

  it('clears the guides a create session showed once Ctrl is held, as a drag does', () => {
    const session = createCreateSession('rectangle', { x: 50, y: 50 }, snapAmong([], canvasBounds), 'created');
    const snapped = resolveInteractionSession(session, { x: 515, y: 200 }, NO_MODIFIERS, { zoom: 1 });
    expect(snapped.guides).not.toEqual([]);

    const held = resolveInteractionSession(snapped, { x: 530, y: 220 }, { ...NO_MODIFIERS, ctrl: true }, { zoom: 1 });

    expect(held.guides).toEqual([]);
  });

  it('constrains create rectangle to square when Shift is held', () => {
    const session = {
      ...createCreateSession('rectangle', { x: 100, y: 100 }, snapAmong([], canvasBounds), 'created'),
    };
    const resolved = resolveInteractionSession(session, { x: 250, y: 180 }, { ...NO_MODIFIERS, shift: true }, {
      zoom: 1,
    });

    if (resolved.kind !== 'create' || !resolved.previewItem) {
      throw new Error('Expected create preview.');
    }
    // Larger dimension is x (150), so both should be 150
    expect(resolved.previewItem.width).toBe(resolved.previewItem.height);
    expect(resolved.previewItem.width).toBe(150);
  });

  it('constrains create ellipse to circle when Shift is held', () => {
    const session = {
      ...createCreateSession('ellipse', { x: 100, y: 100 }, snapAmong([], canvasBounds), 'created'),
    };
    const resolved = resolveInteractionSession(session, { x: 200, y: 260 }, { ...NO_MODIFIERS, shift: true }, {
      zoom: 1,
    });

    if (resolved.kind !== 'create' || !resolved.previewItem) {
      throw new Error('Expected create preview.');
    }
    expect(resolved.previewItem.kind).toBe('ellipse');
    // Larger dimension is y (160), so both should be 160
    expect(resolved.previewItem.width).toBe(resolved.previewItem.height);
    expect(resolved.previewItem.width).toBe(160);
  });

  it('does not constrain create line with Shift held', () => {
    const session = {
      ...createCreateSession('line', { x: 100, y: 100 }, snapAmong([], canvasBounds), 'created'),
    };
    const resolved = resolveInteractionSession(session, { x: 250, y: 180 }, { ...NO_MODIFIERS, shift: true }, {
      zoom: 1,
    });

    if (resolved.kind !== 'create' || !resolved.previewItem || resolved.previewItem.kind !== 'polygon') {
      throw new Error('Expected line create preview.');
    }
    // A line is an open polygon dragged out from its first vertex to its
    // second, which matches the pointer rather than being constrained to 1:1.
    expect(resolved.previewItem.closed).toBe(false);
    expect(resolved.previewItem.vertices).toEqual([
      { x: 100, y: 100 },
      { x: 250, y: 180 },
    ]);
  });

  it('constrains group resize to original aspect ratio when shiftConstrain is true', () => {
    const first = createRectangleItem({ id: 'first', x: 100, y: 100, width: 80, height: 40 });
    const second = createRectangleItem({ id: 'second', x: 220, y: 100, width: 80, height: 40 });
    const frame: SelectionFrame = {
      bounds: { x: 100, y: 100, width: 200, height: 40 },
      rotation: 0,
    };
    const session = createGroupResizeSession('bottom-right', { x: 300, y: 140 }, {
      selectedItems: [first, second],
      snap: snapAmong([], canvasBounds),
      activeSelectionFrame: frame,
    });

    if (!session) {
      throw new Error('Expected group resize session.');
    }

    // Drag bottom-right corner: +100 in x, +30 in y
    const resolved = resolveInteractionSession(
      session,
      { x: 400, y: 170 },
      { ...NO_MODIFIERS, shift: true },
      { zoom: 1 }
    );

    if (resolved.kind !== 'group-resize') {
      throw new Error('Expected group-resize session.');
    }

    // Original ratio is 200/40 = 5. The constrained result should maintain that.
    const commit = buildInteractionCommit(resolved, {
      nodes: [first, second],
      pointer: { x: 400, y: 170 },
      canvasBounds,
      zoom: 1,
    });
    if (commit.kind !== 'group') {
      throw new Error('Expected group commit.');
    }
    expect(commit.selectionFrame).toBeTruthy();
    const b = commit.selectionFrame!.bounds;
    expect(b.width / b.height).toBeCloseTo(5, 1);
  });

  it('keeps the group aspect ratio locked when a proportional resize snaps a vertical guide', () => {
    // Square selection (ratio 1). Drag the bottom-right corner proportionally so
    // the moving corner lands at (462, 462): the right edge (x=462) is 8px from a
    // sibling's left edge at x=470 (snaps), while the bottom edge is out of range
    // of every horizontal guide. Snapping only the right edge used to stretch the
    // selection across the band; the ratio must stay locked instead.
    const first = createRectangleItem({ id: 'first', x: 100, y: 100, width: 100, height: 100 });
    const second = createRectangleItem({ id: 'second', x: 200, y: 200, width: 100, height: 100 });
    const sibling = createRectangleItem({ id: 'guide', x: 470, y: 700, width: 40, height: 40 });
    const frame: SelectionFrame = { bounds: { x: 100, y: 100, width: 200, height: 200 }, rotation: 0 };
    const session = createGroupResizeSession('bottom-right', { x: 300, y: 300 }, {
      selectedItems: [first, second],
      snap: snapAmong([sibling], canvasBounds),
      activeSelectionFrame: frame,
    });
    if (!session) throw new Error('Expected group resize session.');

    const resolved = resolveInteractionSession(
      session,
      { x: 462, y: 462 },
      { ...NO_MODIFIERS, shift: true },
      { zoom: 1 }
    );
    if (resolved.kind !== 'group-resize') throw new Error('Expected group-resize session.');

    expect(resolved.guides).toContainEqual({ orientation: 'vertical', position: 470 });
    const commit = buildInteractionCommit(resolved, {
      nodes: [first, second],
      pointer: { x: 462, y: 462 },
      canvasBounds,
      zoom: 1,
    });
    if (commit.kind !== 'group') throw new Error('Expected group commit.');
    const b = commit.selectionFrame!.bounds;
    // Right edge snapped to the guide (width 370) and height scaled to match.
    expect(b.width).toBeCloseTo(370, 1);
    expect(b.width / b.height).toBeCloseTo(1, 3);
  });

  it('keeps the group aspect ratio locked when a proportional resize snaps a horizontal guide', () => {
    // Mirror of the vertical case: the bottom edge (y=462) snaps to a sibling's
    // top edge at y=470 while the right edge is out of range, so the width must
    // scale to match the snapped height.
    const first = createRectangleItem({ id: 'first', x: 100, y: 100, width: 100, height: 100 });
    const second = createRectangleItem({ id: 'second', x: 200, y: 200, width: 100, height: 100 });
    const sibling = createRectangleItem({ id: 'guide', x: 700, y: 470, width: 40, height: 40 });
    const frame: SelectionFrame = { bounds: { x: 100, y: 100, width: 200, height: 200 }, rotation: 0 };
    const session = createGroupResizeSession('bottom-right', { x: 300, y: 300 }, {
      selectedItems: [first, second],
      snap: snapAmong([sibling], canvasBounds),
      activeSelectionFrame: frame,
    });
    if (!session) throw new Error('Expected group resize session.');

    const resolved = resolveInteractionSession(
      session,
      { x: 462, y: 462 },
      { ...NO_MODIFIERS, shift: true },
      { zoom: 1 }
    );
    if (resolved.kind !== 'group-resize') throw new Error('Expected group-resize session.');

    expect(resolved.guides).toContainEqual({ orientation: 'horizontal', position: 470 });
    const commit = buildInteractionCommit(resolved, {
      nodes: [first, second],
      pointer: { x: 462, y: 462 },
      canvasBounds,
      zoom: 1,
    });
    if (commit.kind !== 'group') throw new Error('Expected group commit.');
    const b = commit.selectionFrame!.bounds;
    expect(b.height).toBeCloseTo(370, 1);
    expect(b.width / b.height).toBeCloseTo(1, 3);
  });

  it('snaps group drag using AABB when frame is rotated', () => {
    // Two items at different positions, with a rotated selection frame.
    // The frame rotation means current.bounds is NOT the AABB.
    // The fix should snap based on the items' AABB instead.
    const first = createRectangleItem({ id: 'first', x: 100, y: 100, width: 80, height: 40, rotation: 45 });
    const second = createRectangleItem({ id: 'second', x: 200, y: 100, width: 80, height: 40, rotation: 45 });

    // Frame with non-zero rotation — bounds are NOT the AABB
    const frame: SelectionFrame = {
      bounds: { x: 100, y: 80, width: 200, height: 80 },
      rotation: 45,
    };
    const session = createGroupDragSession({ x: 200, y: 120 }, {
      selectedItems: [first, second],
      snap: snapAmong([], canvasBounds),
      activeSelectionFrame: frame,
    });

    if (!session) {
      throw new Error('Expected group drag session.');
    }

    // Resolve the session — should not throw and should produce valid previews
    const resolved = resolveInteractionSession(session, { x: 300, y: 120 }, NO_MODIFIERS, {
      zoom: 1,
    });

    expect(resolved.kind).toBe('group-drag');
    if (resolved.kind !== 'group-drag') return;
    expect(resolved.previewItems).toHaveLength(2);
    // The items should have moved by the drag delta
    expect(resolved.previewItems[0].x).not.toBe(first.x);
  });

  describe('shift-drag of a multi-selection', () => {
    const first = createRectangleItem({ id: 'first', x: 100, y: 100, width: 80, height: 40 });
    const second = createRectangleItem({ id: 'second', x: 200, y: 100, width: 80, height: 40 });
    const stage = { zoom: 1 };

    function startSession() {
      const session = createGroupDragSession({ x: 150, y: 120 }, {
        selectedItems: [first, second],
        snap: snapAmong([], canvasBounds),
        activeSelectionFrame: { bounds: { x: 100, y: 100, width: 180, height: 40 }, rotation: 0 },
      });
      if (!session) {
        throw new Error('Expected group drag session.');
      }
      return session;
    }

    function resolveAt(
      session: ReturnType<typeof startSession>,
      pointer: { x: number; y: number },
      shiftConstrain: boolean,
    ) {
      const resolved = resolveInteractionSession(
        session,
        pointer,
        { ...NO_MODIFIERS, shift: shiftConstrain, ctrl: true },
        stage,
      );
      if (resolved.kind !== 'group-drag') {
        throw new Error('Expected group drag session.');
      }
      return resolved;
    }

    const offsets = (session: ReturnType<typeof resolveAt>) =>
      session.previewItems.map((item, index) => {
        const original = [first, second][index];
        return { x: item.x - original.x, y: item.y - original.y };
      });

    it('locks the drag to its dominant axis, and keeps that axis for the rest of the drag', () => {
      const horizontal = resolveAt(startSession(), { x: 200, y: 140 }, true);
      expect(offsets(horizontal)).toEqual([{ x: 50, y: 0 }, { x: 50, y: 0 }]);

      // Moving on mostly vertically keeps the axis chosen first.
      const later = resolveAt(horizontal, { x: 210, y: 240 }, true);
      expect(offsets(later)).toEqual([{ x: 60, y: 0 }, { x: 60, y: 0 }]);

      const vertical = resolveAt(startSession(), { x: 160, y: 200 }, true);
      expect(offsets(vertical)).toEqual([{ x: 0, y: 80 }, { x: 0, y: 80 }]);
    });

    it('moves freely without Shift', () => {
      const free = resolveAt(startSession(), { x: 200, y: 140 }, false);
      expect(offsets(free)).toEqual([{ x: 50, y: 20 }, { x: 50, y: 20 }]);
    });
  });
});

describe('polygon vertex sessions', () => {
  const stageBounds = { x: 0, y: 0, width: 1024, height: 1024 };
  const squarePolygon = () =>
    createPolygonItem({
      vertices: [
        { x: 100, y: 100 },
        { x: 300, y: 100 },
        { x: 300, y: 300 },
        { x: 100, y: 300 },
      ],
    });

  describe('Shift locks the vertex to the line to one of its neighbors', () => {
    // A kite with no upright edge: vertex 1 (300,150) has vertex 0 up and to
    // its left along (-2,-1) and vertex 2 below it along (-1,2).
    const kite = () =>
      createPolygonItem({
        vertices: [
          { x: 100, y: 50 },
          { x: 300, y: 150 },
          { x: 200, y: 350 },
          { x: 60, y: 250 },
        ],
      });
    const keys = (shift: boolean) => ({ ...NO_MODIFIERS, shift, ctrl: true });
    const start = () => {
      const session = createPolygonVertexSession(kite(), 1, { x: 300, y: 150 }, snapAmong([], stageBounds));
      if (!session) throw new Error('Expected polygon vertex session.');
      return session;
    };
    const vertexOf = (session: InteractionSession) => {
      if (session.kind !== 'polygon-vertex' || session.previewItem.kind !== 'polygon') {
        throw new Error('Expected a polygon vertex session.');
      }
      return session.previewItem.vertices[1];
    };

    it('picks the neighbor whose edge the drag sets off along, and keeps it', () => {
      // Mostly downwards: the edge to vertex 2. (290,170) is on its line.
      const down = resolveInteractionSession(start(), { x: 300, y: 175 }, keys(true), { zoom: 1 });
      expect(vertexOf(down).x).toBeCloseTo(290, 6);
      expect(vertexOf(down).y).toBeCloseTo(170, 6);
      // The lock stays on that edge when the pointer then runs along the other.
      const later = resolveInteractionSession(down, { x: 380, y: 190 }, keys(true), { zoom: 1 });
      const offset = { x: vertexOf(later).x - 300, y: vertexOf(later).y - 150 };
      expect(offset.x * 2 + offset.y).toBeCloseTo(0, 6);

      // Mostly to the right: the edge to vertex 0, continued past the vertex.
      const right = resolveInteractionSession(start(), { x: 340, y: 170 }, keys(true), { zoom: 1 });
      expect(vertexOf(right).x).toBeCloseTo(340, 6);
      expect(vertexOf(right).y).toBeCloseTo(170, 6);
    });

    it('moves freely until the drag has gone far enough to show a direction, and without Shift', () => {
      const short = resolveInteractionSession(start(), { x: 303, y: 152 }, keys(true), { zoom: 1 });
      expect(vertexOf(short)).toEqual({ x: 303, y: 152 });

      const free = resolveInteractionSession(start(), { x: 300, y: 175 }, keys(false), { zoom: 1 });
      expect(vertexOf(free)).toEqual({ x: 300, y: 175 });
    });
  });

  it('drags a vertex through resolve and commits the updated vertices', () => {
    const item = squarePolygon();
    const session = createPolygonVertexSession(item, 1, { x: 300, y: 100 }, snapAmong([], stageBounds));
    if (!session) throw new Error('Expected polygon vertex session.');
    expect(session.insertedVertex).toBe(false);

    const resolved = resolveInteractionSession(
      session,
      { x: 360, y: 80 },
      { ...NO_MODIFIERS, ctrl: true },
      { zoom: 1 },
    );
    expect(resolved.kind).toBe('polygon-vertex');
    if (resolved.kind !== 'polygon-vertex') return;
    if (resolved.previewItem.kind !== 'polygon') throw new Error('expected polygon preview');
    expect(resolved.previewItem.vertices[1]).toEqual({ x: 360, y: 80 });

    const commit = buildInteractionCommit(resolved, {
      nodes: [item],
      pointer: { x: 360, y: 80 },
      canvasBounds: stageBounds,
      zoom: 1,
    });
    expect(commit.kind).toBe('single-item');
    if (commit.kind !== 'single-item') return;
    expect(commit.changes).toMatchObject({
      vertices: [
        { x: 100, y: 100 },
        { x: 360, y: 80 },
        { x: 300, y: 300 },
        { x: 100, y: 300 },
      ],
      x: 100,
      y: 80,
      scaleX: 1,
      scaleY: 1,
    });
  });

  it('returns null for a vertex session on a missing vertex', () => {
    expect(createPolygonVertexSession(squarePolygon(), 9, { x: 0, y: 0 }, snapAmong([], stageBounds))).toBeNull();
  });

  it('edge insert starts from a preview containing the midpoint vertex', () => {
    const item = squarePolygon();
    const session = createPolygonEdgeInsertSession(item, 1, { x: 300, y: 200 }, snapAmong([], stageBounds));
    if (!session) throw new Error('Expected edge insert session.');

    expect(session.insertedVertex).toBe(true);
    expect(session.vertexIndex).toBe(2);
    if (session.previewItem.kind !== 'polygon') throw new Error('expected polygon preview');
    expect(session.previewItem.vertices).toHaveLength(5);
    expect(session.previewItem.vertices[2]).toEqual({ x: 300, y: 200 });

    // A no-move tap still commits the insert (the preview already differs from
    // the document item).
    const commit = buildInteractionCommit(session, {
      nodes: [item],
      pointer: { x: 300, y: 200 },
      canvasBounds: stageBounds,
      zoom: 1,
    });
    expect(commit.kind).toBe('single-item');
    if (commit.kind !== 'single-item') return;
    expect((commit.changes as { vertices: unknown[] }).vertices).toHaveLength(5);
  });

  it('rejects an edge insert for an out-of-range edge index', () => {
    expect(createPolygonEdgeInsertSession(squarePolygon(), 4, { x: 0, y: 0 }, snapAmong([], stageBounds))).toBeNull();
  });

  it('persists vertices plus the derived box on commit', () => {
    const item = squarePolygon();
    expect(getCommitChanges(item)).toEqual({
      vertices: item.vertices,
      x: 100,
      y: 100,
      width: 200,
      height: 200,
      scaleX: 1,
      scaleY: 1,
    });
  });

  it('commits the scale of the preview it is given, never a fixed 1', () => {
    const rect = createRectangleItem({ x: 10, y: 20, width: 100, height: 80, scaleX: 2, scaleY: 0.5 });
    expect(getCommitChanges(rect)).toEqual({
      x: 10,
      y: 20,
      width: 100,
      height: 80,
      rotation: 0,
      scaleX: 2,
      scaleY: 0.5,
    });
  });
});

describe('selectionFrameFor', () => {
  const frame: SelectionFrame = { bounds: { x: 10, y: 20, width: 300, height: 100 }, rotation: 30 };
  const owned = {
    frame,
    selectionSignature: currentSelectionSetSignature(['a', 'b']),
    outline: [],
    itemRotations: [],
    awaitsCommit: false,
  };

  it('returns the frame for the items it was made for, in any order', () => {
    expect(selectionFrameFor(owned, currentSelectionSetSignature(['a', 'b']))).toBe(frame);
    expect(selectionFrameFor(owned, currentSelectionSetSignature(['b', 'a']))).toBe(frame);
  });

  it('returns nothing for any other selection', () => {
    expect(selectionFrameFor(owned, currentSelectionSetSignature(['c', 'd']))).toBeNull();
    expect(selectionFrameFor(owned, currentSelectionSetSignature(['a', 'b', 'c']))).toBeNull();
    expect(selectionFrameFor(owned, currentSelectionSetSignature(['a']))).toBeNull();
    expect(selectionFrameFor(null, currentSelectionSetSignature(['a', 'b']))).toBeNull();
  });
});

describe('nextOwnedSelectionFrame', () => {
  const left = createRectangleItem({ id: 'left', x: 100, y: 100, width: 80, height: 40 });
  const right = createRectangleItem({ id: 'right', x: 220, y: 100, width: 80, height: 40 });
  const pair = [left, right];
  const pairBounds = { x: 100, y: 100, width: 200, height: 40 };
  const pairCenter = { x: 200, y: 120 };
  const rotaterStart = { x: 200, y: 20 };

  /** The items as a group rotation by `degrees` about the pair's centre leaves them. */
  function turnTogether(items: CanvasItem[], degrees: number): CanvasItem[] {
    return buildGroupRotatePreviews(items, pairBounds, rotaterStart, rotatePoint(rotaterStart, pairCenter, degrees), null);
  }

  /** The frame a group rotation by `degrees` leaves on its items. */
  function turnedFrameOf(items: CanvasItem[], degrees: number): OwnedSelectionFrame {
    return {
      frame: { bounds: pairBounds, rotation: degrees },
      selectionSignature: currentSelectionSetSignature(items.map((item) => item.id)),
      outline: selectionOutline(turnTogether(items, degrees)),
      itemRotations: selectionItemRotations(turnTogether(items, degrees)),
      awaitsCommit: false,
    };
  }

  function expectBoundsCloseTo(frame: SelectionFrame | undefined, bounds: SelectionFrame['bounds']) {
    expect(frame?.bounds.x).toBeCloseTo(bounds.x, 6);
    expect(frame?.bounds.y).toBeCloseTo(bounds.y, 6);
    expect(frame?.bounds.width).toBeCloseTo(bounds.width, 6);
    expect(frame?.bounds.height).toBeCloseTo(bounds.height, 6);
  }

  it('gives a selection with no kept frame an upright one and records where its items are', () => {
    const next = nextOwnedSelectionFrame(null, pair);

    expect(next).toEqual({
      frame: { bounds: pairBounds, rotation: 0 },
      selectionSignature: currentSelectionSetSignature(['left', 'right']),
      outline: selectionOutline(pair),
      itemRotations: [0, 0],
      awaitsCommit: false,
    });
    expect(nextOwnedSelectionFrame(null, [])).toBeNull();
  });

  it('keeps the rotation while the items stay as the frame was fitted to them', () => {
    const turned = turnTogether(pair, 30);
    const next = nextOwnedSelectionFrame(turnedFrameOf(pair, 30), turned);

    expect(next?.frame.rotation).toBe(30);
    expectBoundsCloseTo(next?.frame, pairBounds);
    // The same items listed in another order are the same selection.
    expect(nextOwnedSelectionFrame(turnedFrameOf(pair, 30), [...turned].reverse())?.frame.rotation).toBe(30);
  });

  it('keeps the rotation when the items are moved together', () => {
    const nudged = turnTogether(pair, 30).map((item) => ({ ...item, x: item.x + 1, y: item.y - 5 }));
    const next = nextOwnedSelectionFrame(turnedFrameOf(pair, 30), nudged);

    expect(next?.frame.rotation).toBe(30);
    expectBoundsCloseTo(next?.frame, { ...pairBounds, x: pairBounds.x + 1, y: pairBounds.y - 5 });
    expect(next?.outline).toEqual(selectionOutline(nudged));
  });

  it('turns the frame back to exactly upright when the group rotation is undone', () => {
    const next = nextOwnedSelectionFrame(turnedFrameOf(pair, 30), pair);

    expect(next?.frame.rotation).toBe(0);
    expectBoundsCloseTo(next?.frame, pairBounds);
  });

  it('turns the frame with the items when the group rotation is redone', () => {
    const upright = nextOwnedSelectionFrame(null, pair);
    const next = nextOwnedSelectionFrame(upright, turnTogether(pair, 30));

    expect(next?.frame.rotation).toBeCloseTo(30, 6);
    expectBoundsCloseTo(next?.frame, pairBounds);
  });

  it('follows an undo back from a second rotation to the first', () => {
    const next = nextOwnedSelectionFrame(turnedFrameOf(pair, 75), turnTogether(pair, 30));

    expect(next?.frame.rotation).toBeCloseTo(30, 6);
    expectBoundsCloseTo(next?.frame, pairBounds);
  });

  it('is upright after the undo of a rotation past half a turn', () => {
    expect(nextOwnedSelectionFrame(turnedFrameOf(pair, 200), pair)?.frame.rotation).toBe(0);
  });

  it('gives an upright frame when each item is set upright on its own', () => {
    const setUpright = turnTogether(pair, 30).map((item) => ({ ...item, rotation: 0 }));
    const next = nextOwnedSelectionFrame(turnedFrameOf(pair, 30), setUpright);

    expect(next?.frame.rotation).toBe(0);
    expectBoundsCloseTo(next?.frame, getSelectionRenderBounds(setUpright)!);
  });

  it('gives an upright frame when one item is turned on its own', () => {
    const [turnedLeft, turnedRight] = turnTogether(pair, 30);
    const oneTurned = [turnedLeft, { ...turnedRight, rotation: 75 }];

    expect(nextOwnedSelectionFrame(turnedFrameOf(pair, 30), oneTurned)?.frame.rotation).toBe(0);
  });

  it('keeps the rotation when the items are resized: they are still aligned with the frame', () => {
    const turned = turnTogether(pair, 30);
    const widened = turned.map((item) => ({ ...item, width: item.width * 2 }));
    const next = nextOwnedSelectionFrame(turnedFrameOf(pair, 30), widened);

    expect(next?.frame.rotation).toBe(30);
    expect(next?.outline).toEqual(selectionOutline(widened));
    // The undo of that resize keeps it as well.
    expect(nextOwnedSelectionFrame(next, turned)?.frame.rotation).toBe(30);
  });

  it('keeps the rotation when a line in the selection is reshaped', () => {
    const line = createLineItem({ id: 'line', x: 100, y: 200 });
    const [turnedLeft, turnedLine] = turnTogether([left, line], 30);
    if (turnedLine.kind !== 'polygon') {
      throw new Error('Expected the line to stay a polygon item.');
    }
    const reshaped = {
      ...turnedLine,
      vertices: turnedLine.vertices.map((vertex, index) => (index === 0 ? { ...vertex, x: vertex.x - 40 } : vertex)),
    };

    expect(nextOwnedSelectionFrame(turnedFrameOf([left, line], 30), [turnedLeft, reshaped])?.frame.rotation).toBe(30);
  });

  it('gives any other selection an upright frame', () => {
    const third = createRectangleItem({ id: 'third', x: 100, y: 400, width: 200, height: 50 });
    const next = nextOwnedSelectionFrame(turnedFrameOf(pair, 30), [...turnTogether(pair, 30), third]);

    expect(next?.frame.rotation).toBe(0);
    expect(next?.selectionSignature).toBe(currentSelectionSetSignature(['left', 'right', 'third']));
  });

  it('follows items that are turned by their points, not by a rotation value', () => {
    const line = createLineItem({ id: 'line', x: 100, y: 200 });
    const mixed = [left, line];
    const owned = turnedFrameOf(mixed, 30);

    expect(nextOwnedSelectionFrame(owned, turnTogether(mixed, 30))?.frame.rotation).toBe(30);
    expect(nextOwnedSelectionFrame(owned, mixed)?.frame.rotation).toBe(0);
  });
});

describe('ownedFrameForGroupCommit', () => {
  const left = createRectangleItem({ id: 'left', x: 100, y: 100, width: 80, height: 40 });
  const right = createRectangleItem({ id: 'right', x: 220, y: 100, width: 80, height: 40 });
  const bounds = { x: 100, y: 100, width: 200, height: 40 };
  const turned = buildGroupRotatePreviews([left, right], bounds, { x: 200, y: 20 }, { x: 300, y: 120 }, null);
  const commit = {
    kind: 'group' as const,
    updates: turned.map((item) => ({ itemId: item.id, changes: getCommitChanges(item) })),
    selectionFrame: { bounds, rotation: 90 },
  };

  it('owns the frame for the items as the commit leaves them', () => {
    const owned = ownedFrameForGroupCommit(commit, [right, left]);

    expect(owned?.frame).toBe(commit.selectionFrame);
    expect(owned?.selectionSignature).toBe(currentSelectionSetSignature(['left', 'right']));
    expect(owned?.outline).toEqual(selectionOutline(turned));
    expect(owned?.itemRotations).toEqual(selectionItemRotations(turned));
    // The document then holds those items: the frame keeps its rotation.
    expect(nextOwnedSelectionFrame(owned, turned)?.frame.rotation).toBe(90);
  });

  it('lets the committed frame stand until the document holds the commit, but only once', () => {
    const owned = ownedFrameForGroupCommit(commit, [left, right]);

    // The document still holds the items from before the gesture.
    const waiting = nextOwnedSelectionFrame(owned, [left, right]);
    expect(waiting?.frame).toBe(commit.selectionFrame);
    expect(waiting?.outline).toEqual(selectionOutline(turned));

    // Then the commit arrives...
    expect(nextOwnedSelectionFrame(waiting, turned)?.frame.rotation).toBe(90);
    // ...or it never does: the items are upright, and so is the frame.
    expect(nextOwnedSelectionFrame(waiting, [left, right])?.frame.rotation).toBe(0);
  });

  it('stops waiting once the document has held the commit', () => {
    const settled = nextOwnedSelectionFrame(ownedFrameForGroupCommit(commit, [left, right]), turned);

    // An undo straight after the gesture.
    expect(nextOwnedSelectionFrame(settled, [left, right])?.frame.rotation).toBe(0);
  });

  it('owns nothing when the gesture leaves no frame', () => {
    expect(ownedFrameForGroupCommit({ ...commit, selectionFrame: null }, [left, right])).toBeNull();
  });
});
