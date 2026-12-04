import { beforeEach, describe, expect, it } from 'vitest';

import {
  createGeneratorItem,
  createGroupNode,
  createDefaultProjectDocument,
  createLineItem,
  createPolygonItem,
  createRectangleItem,
  createTextItem,
  MAX_CANVAS_DIMENSION,
  MIN_LINE_STROKE_WIDTH,
} from '../document/documentDefaults';
import { parseProjectDocument, serializeProjectDocument } from '../document/documentSchema';
import {
  canGroupNodes,
  canReorderNodes,
  collectLeafItems,
  getNodeById,
  resolveActionNodeIds,
} from '../document/sceneGraph';
import { insertPolygonVertex } from '../document/polygonVertices';
import { applyEditorCommand, useEditorStore } from './store';
import { resetEditorStore } from '../../test/editorStore';

function getEditorState() {
  return useEditorStore.getState().editor;
}

describe('editor command reducer', () => {
  it('adds an item and selects it immediately', () => {
    const baseDocument = createDefaultProjectDocument();
    const item = createRectangleItem();

    const nextDocument = applyEditorCommand(baseDocument, {
      type: 'add_node',
      item,
    });

    expect(nextDocument.nodes.flatMap(collectLeafItems)).toHaveLength(1);
  });

  it('reorders items and renormalizes z-indices', () => {
    const firstItem = createTextItem({ zIndex: 0 });
    const secondItem = createRectangleItem({ zIndex: 1 });
    const document = {
      ...createDefaultProjectDocument(),
      nodes: [firstItem, secondItem],
    };

    const nextDocument = applyEditorCommand(document, {
      type: 'reorder_node',
      nodeId: firstItem.id,
      mode: 'front',
    });

    const items = nextDocument.nodes.flatMap(collectLeafItems);
    expect(items.map((item) => item.id)).toEqual([
      secondItem.id,
      firstItem.id,
    ]);
    expect(items.map((item) => item.zIndex)).toEqual([0, 1]);
  });

  it('updates canvas settings, selection state, and registered fonts', () => {
    const item = createTextItem({
      fontFamily: 'Test Sans',
    });
    const documentWithItem = applyEditorCommand(createDefaultProjectDocument(), {
      type: 'add_node',
      item,
    });
    const resizedDocument = applyEditorCommand(documentWithItem, {
      type: 'set_canvas_size',
      canvas: { width: 640, height: 480, presetId: 'custom' },
    });
    const recoloredDocument = applyEditorCommand(resizedDocument, {
      type: 'set_background',
      background: '#101010',
    });
    const selectedDocument = applyEditorCommand(recoloredDocument, {
      type: 'clear_selection',
    });
    const fontDocument = applyEditorCommand(selectedDocument, {
      type: 'register_font',
      font: {
        family: 'Test Sans',
        sourceName: 'TestSans.ttf',
        kind: 'uploaded',
      },
    });

    expect(fontDocument.canvas).toEqual({
      width: 640,
      height: 480,
      presetId: 'custom',
    });
    expect(fontDocument.background).toBe('#101010');
    expect(getEditorState().session.selectedNodeIds).toEqual([]);
    expect(fontDocument.fonts).toHaveLength(1);
  });

  it('sizes the canvas and its generators to the rounded, capped size', () => {
    const generator = createGeneratorItem('bands', 1920, 1080);
    const doc = { ...createDefaultProjectDocument(), nodes: [generator] };

    const resized = applyEditorCommand(doc, {
      type: 'set_canvas_size',
      canvas: { width: 640.5, height: 1e6 },
    });

    expect(resized.canvas).toMatchObject({ width: 641, height: MAX_CANVAS_DIMENSION });
    const gen = resized.nodes.flatMap(collectLeafItems).find((i) => i.kind === 'generator')!;
    expect(gen.width).toBe(641);
    expect(gen.height).toBe(MAX_CANVAS_DIMENSION);
  });

  it('updates generator item dimensions when canvas is resized', () => {
    const generator = createGeneratorItem('bands', 1920, 1080);
    const rect = createRectangleItem();
    const doc = { ...createDefaultProjectDocument(), nodes: [generator, rect] };

    const resized = applyEditorCommand(doc, {
      type: 'set_canvas_size',
      canvas: { width: 640, height: 480 },
    });

    const items = resized.nodes.flatMap(collectLeafItems);
    const gen = items.find((i) => i.kind === 'generator')!;
    const r = items.find((i) => i.kind === 'rectangle')!;

    expect(gen.width).toBe(640);
    expect(gen.height).toBe(480);
    expect(r.width).toBe(rect.width);
    expect(r.height).toBe(rect.height);
  });

  it('updates generator dimensions inside groups when canvas is resized', () => {
    const generator = createGeneratorItem('bands', 1920, 1080);
    const rect = createRectangleItem();
    const group = createGroupNode([generator, rect]);
    const doc = { ...createDefaultProjectDocument(), nodes: [group] };

    const resized = applyEditorCommand(doc, {
      type: 'set_canvas_size',
      canvas: { width: 800, height: 600 },
    });

    const items = resized.nodes.flatMap(collectLeafItems);
    const gen = items.find((i) => i.kind === 'generator')!;

    expect(gen.width).toBe(800);
    expect(gen.height).toBe(600);
  });

  it('deletes selected items and can replace the whole document', () => {
    const firstItem = createTextItem();
    const secondItem = createRectangleItem();
    const seededDocument = {
      ...createDefaultProjectDocument(),
      nodes: [firstItem, secondItem],
    };
    const prunedDocument = applyEditorCommand(seededDocument, {
      type: 'delete_nodes',
      nodeIds: [firstItem.id],
    });
    const loadedDocument = applyEditorCommand(prunedDocument, {
      type: 'load_document',
      document: createDefaultProjectDocument(),
    });

    expect(prunedDocument.nodes.flatMap(collectLeafItems)).toHaveLength(1);
    expect(loadedDocument.nodes.flatMap(collectLeafItems)).toHaveLength(0);
  });

  it('recomputes line geometry from endpoint updates', () => {
    const item = createLineItem({
      vertices: [{ x: 10, y: 20 }, { x: 110, y: 60 }],
    });
    const document = {
      ...createDefaultProjectDocument(),
      nodes: [item],
    };

    const nextDocument = applyEditorCommand(document, {
      type: 'update_node',
      itemId: item.id,
      changes: { vertices: [item.vertices[0], { x: 160, y: 90 }] },
    });
    const nextItem = nextDocument.nodes.flatMap(collectLeafItems)[0];

    expect(nextItem.width).toBe(150);
    expect(nextItem.height).toBe(70);
    expect(nextItem.x).toBe(10);
    expect(nextItem.y).toBe(20);
  });

  it('clamps runtime values back into the persisted document invariants', () => {
    const rectangleItem = createRectangleItem({
      opacity: 1,
      shadow: {
        color: '#000000',
        blur: 2,
        offsetX: 4,
        offsetY: 5,
        opacity: 0.4,
      },
    });
    const document = {
      ...createDefaultProjectDocument(),
      nodes: [rectangleItem],
    };

    const nextDocument = applyEditorCommand(document, {
      type: 'update_node',
      itemId: rectangleItem.id,
      changes: {
        width: 0,
        height: Number.NaN,
        opacity: 2,
        shadow: {
          ...rectangleItem.shadow,
          blur: -10,
          opacity: -0.5,
        },
      },
    });
    const nextItem = nextDocument.nodes.flatMap(collectLeafItems)[0];

    expect(nextItem.width).toBe(1);
    expect(nextItem.height).toBe(1);
    expect(nextItem.opacity).toBe(1);
    expect(nextItem.shadow.blur).toBe(0);
    expect(nextItem.shadow.opacity).toBe(0);
    expect(() =>
      parseProjectDocument(JSON.parse(serializeProjectDocument(nextDocument)))
    ).not.toThrow();
  });

  it('keeps line stroke width positive and derives line bounds from its vertices', () => {
    const lineItem = createLineItem({
      vertices: [{ x: 40, y: 50 }, { x: 20, y: 10 }],
      strokeWidth: 6,
    });
    const document = {
      ...createDefaultProjectDocument(),
      nodes: [lineItem],
    };

    const nextDocument = applyEditorCommand(document, {
      type: 'update_node',
      itemId: lineItem.id,
      changes: {
        vertices: [lineItem.vertices[0], { x: 5, y: 0 }],
        strokeWidth: -3,
      },
    });
    const nextLine = nextDocument.nodes.flatMap(collectLeafItems)[0];

    // A line is an open polygon.
    if (nextLine.kind !== 'polygon') {
      throw new Error('Expected normalized line item.');
    }
    expect(nextLine.closed).toBe(false);
    // A line is only its stroke, so its width never drops below 1.
    expect(nextLine.strokeWidth).toBe(MIN_LINE_STROKE_WIDTH);
    expect(nextLine.x).toBe(5);
    expect(nextLine.y).toBe(0);
    expect(nextLine.width).toBe(35);
    expect(nextLine.height).toBe(50);
  });

  it('normalizes loaded documents through the same invariant gate as command updates', () => {
    const liveItem = createRectangleItem({ zIndex: 0 });
    const orphanedSelection = createRectangleItem({
      id: 'loaded-1',
      zIndex: 5,
      opacity: 4,
      shadow: {
        color: '#000000',
        blur: 3,
        offsetX: 0,
        offsetY: 0,
        opacity: 2,
      },
    });
    const secondItem = createTextItem({
      id: 'loaded-2',
      zIndex: 2,
      shadow: undefined as never,
    });
    const loadedDocument = {
      ...createDefaultProjectDocument(),
      nodes: [orphanedSelection, secondItem],
    };

    useEditorStore.getState().dispatch({ type: 'add_node', item: liveItem });
    useEditorStore.getState().loadDocument(loadedDocument);

    const document = getEditorState().document;
    const items = document.nodes.flatMap(collectLeafItems);

    expect(items.map((item) => item.id)).toEqual(['loaded-1', 'loaded-2']);
    expect(items.map((item) => item.zIndex)).toEqual([0, 1]);
    expect(getEditorState().session.selectedNodeIds).toEqual([]);
    expect(items[1].shadow).toEqual({
      color: '#000000',
      blur: 0,
      offsetX: 0,
      offsetY: 0,
      opacity: 0,
    });
    expect(items[0].opacity).toBe(1);
    expect(items[0].shadow.opacity).toBe(1);
    expect(useEditorStore.getState().canUndo()).toBe(false);
  });
});

describe('editor store history', () => {
  beforeEach(() => {
    resetEditorStore({ session: { exportScale: 2 } });
  });

  it('records undo and redo history for document mutations', () => {
    const item = createRectangleItem();

    useEditorStore.getState().dispatch({ type: 'add_node', item });
    expect(getEditorState().document.nodes.flatMap(collectLeafItems)).toHaveLength(1);

    useEditorStore.getState().undo();
    expect(getEditorState().document.nodes.flatMap(collectLeafItems)).toHaveLength(0);

    useEditorStore.getState().redo();
    expect(getEditorState().document.nodes.flatMap(collectLeafItems)).toHaveLength(1);
  });

  it('updates only the selected item through the convenience action', () => {
    const item = createRectangleItem();
    useEditorStore.getState().dispatch({ type: 'add_node', item });

    useEditorStore.getState().updateSelectedItem({ width: 512, height: 256 });

    const updatedItem = getEditorState().document.nodes.flatMap(collectLeafItems)[0];
    expect(updatedItem.width).toBe(512);
    expect(updatedItem.height).toBe(256);
  });

  it('supports convenience actions for selection, reorder and export scale', () => {
    const firstItem = createTextItem({ zIndex: 0 });
    const secondItem = createRectangleItem({ zIndex: 1 });

    useEditorStore.getState().dispatch({ type: 'add_node', item: firstItem });
    useEditorStore.getState().dispatch({ type: 'add_node', item: secondItem });

    useEditorStore.getState().selectSingleNode(firstItem.id);
    useEditorStore.getState().reorderSelectedNode('front');
    useEditorStore.getState().setCanvasSize({ width: 800, height: 600 });
    useEditorStore.getState().setExportScale(4);
    useEditorStore.getState().setMissingFontFamilies(['Ghost Font']);

    expect(getEditorState().document.nodes.flatMap(collectLeafItems).at(-1)?.id).toBe(firstItem.id);
    expect(getEditorState().document.canvas.width).toBe(800);
    expect(getEditorState().session.exportScale).toBe(4);
    expect(getEditorState().session.missingFontFamilies).toEqual(['Ghost Font']);
    expect(useEditorStore.getState().canUndo()).toBe(true);
  });

  it('deduplicates available fonts and supports explicit document loading', () => {
    const uploadedFont = {
      family: 'Session Sans',
      sourceName: 'SessionSans.ttf',
      weight: '400' as const,
      style: 'normal' as const,
      kind: 'uploaded' as const,
    };
    const loadedDocument = {
      ...createDefaultProjectDocument(),
      background: '#222222',
    };

    useEditorStore.getState().registerAvailableFont(uploadedFont);
    useEditorStore.getState().registerAvailableFont(uploadedFont);
    useEditorStore.getState().loadDocument(loadedDocument);

    expect(getEditorState().session.availableFonts).toEqual([uploadedFont]);
    expect(getEditorState().document.background).toBe('#222222');
    expect(useEditorStore.getState().canUndo()).toBe(false);
  });

  it('creates items by kind and can delete the current selection', () => {
    useEditorStore.getState().setActiveTool('polygon');
    useEditorStore.getState().createItemAt('polygon', 10, 20);
    useEditorStore.getState().deleteSelectedNodes();

    expect(getEditorState().document.nodes.flatMap(collectLeafItems)).toHaveLength(0);
    expect(getEditorState().history.past.length).toBeGreaterThan(0);
    expect(getEditorState().session.activeTool).toBe('select');
  });

  it('selects the parent group of the current node when requested', () => {
    const child = createRectangleItem({ id: 'child' });
    const group = createGroupNode([child], 'Parent Group');
    group.id = 'group-1';

    resetEditorStore({
      document: {
        ...createDefaultProjectDocument(),
        nodes: [group],
      },
      session: {
        selectedNodeIds: [child.id],
      },
    });

    expect(useEditorStore.getState().selectParentNode()).toBe(true);
    expect(getEditorState().session.selectedNodeIds).toEqual([group.id]);
  });

  it('groups sibling nodes and ungroups them again through the store helpers', () => {
    const firstItem = createRectangleItem({ id: 'first' });
    const secondItem = createTextItem({ id: 'second' });

    resetEditorStore({
      document: {
        ...createDefaultProjectDocument(),
        nodes: [firstItem, secondItem],
      },
      session: {
        selectedNodeIds: [firstItem.id, secondItem.id],
      },
    });

    useEditorStore.getState().groupSelectedNodes();

    const groupedNode = getEditorState().document.nodes[0];
    expect(groupedNode?.kind).toBe('group');
    expect(getEditorState().session.selectedNodeIds).toEqual([groupedNode!.id]);

    useEditorStore.getState().ungroupSelectedNode();

    expect(getEditorState().document.nodes.map((node) => node.id)).toEqual([
      firstItem.id,
      secondItem.id,
    ]);
    expect(getEditorState().session.selectedNodeIds).toEqual([
      firstItem.id,
      secondItem.id,
    ]);
  });

  it('duplicates selected recursive groups and selects the cloned subtree root', () => {
    const child = createRectangleItem({ id: 'child', x: 32, y: 44 });
    const group = createGroupNode([child], 'Poster Group');
    group.id = 'group-1';

    resetEditorStore({
      document: {
        ...createDefaultProjectDocument(),
        nodes: [group],
      },
      session: {
        selectedNodeIds: [group.id],
      },
    });

    useEditorStore.getState().duplicateSelectedNodes();

    expect(getEditorState().document.nodes).toHaveLength(2);
    const clonedGroup = getEditorState().document.nodes[1];
    expect(clonedGroup?.kind).toBe('group');
    expect(clonedGroup?.id).not.toBe(group.id);
    if (!clonedGroup || clonedGroup.kind !== 'group') {
      throw new Error('Expected duplicated group.');
    }
    expect(clonedGroup.children).toHaveLength(1);
    expect(clonedGroup.children[0]?.id).not.toBe(child.id);
    expect(getEditorState().session.selectedNodeIds).toEqual([clonedGroup.id]);
  });

  it('returns cloned group IDs from duplicateSelectedNodes', () => {
    const child = createRectangleItem({ id: 'child', x: 10, y: 20 });
    const group = createGroupNode([child], 'Banner Group');
    group.id = 'group-1';

    resetEditorStore({
      document: {
        ...createDefaultProjectDocument(),
        nodes: [group],
      },
      session: {
        selectedNodeIds: [group.id],
      },
    });

    const result = useEditorStore.getState().duplicateSelectedNodes();

    const clonedGroup = getEditorState().document.nodes[1];
    expect(result).toEqual([clonedGroup!.id]);
  });

  it('returns empty array from duplicateSelectedNodes when duplicating non-group items', () => {
    const item = createRectangleItem({ id: 'rect-1', x: 10, y: 20 });

    resetEditorStore({
      document: {
        ...createDefaultProjectDocument(),
        nodes: [item],
      },
      session: {
        selectedNodeIds: [item.id],
      },
    });

    const result = useEditorStore.getState().duplicateSelectedNodes();

    expect(result).toEqual([]);
  });

  it('duplicates locked items unlocked, down to the items inside a group', () => {
    const lockedRectangle = createRectangleItem({ id: 'locked-rectangle', locked: true });
    const lockedChild = createTextItem({ id: 'locked-child', locked: true });
    const unlockedChild = createRectangleItem({ id: 'unlocked-child' });
    const lockedGroup = { ...createGroupNode([lockedChild, unlockedChild]), id: 'locked-group', locked: true };
    resetEditorStore({
      document: { ...createDefaultProjectDocument(), nodes: [lockedRectangle, lockedGroup] },
      session: { selectedNodeIds: [lockedRectangle.id, lockedGroup.id] },
    });

    useEditorStore.getState().duplicateSelectedNodes();

    const [rectangle, group, copiedRectangle, copiedGroup] = getEditorState().document.nodes;
    expect([rectangle!.locked, group!.locked]).toEqual([true, true]);
    expect(getEditorState().session.selectedNodeIds).toEqual([copiedRectangle!.id, copiedGroup!.id]);
    expect(copiedRectangle).toMatchObject({ kind: 'rectangle', locked: false });
    expect(copiedGroup).toMatchObject({
      kind: 'group',
      locked: false,
      children: [
        expect.objectContaining({ kind: 'text', locked: false }),
        expect.objectContaining({ kind: 'rectangle', locked: false }),
      ],
    });
    // The originals inside the duplicated group keep their locks.
    expect(getNodeById(getEditorState().document.nodes, lockedChild.id)?.locked).toBe(true);
  });

  it('nudges selected group descendants while leaving locked items in place', () => {
    const movable = createRectangleItem({ id: 'movable', x: 20, y: 30 });
    const locked = createRectangleItem({ id: 'locked', x: 80, y: 90, locked: true });
    const line = createLineItem({
      id: 'line',
      x: 10,
      y: 15,
      vertices: [{ x: 10, y: 15 }, { x: 110, y: 45 }],
    });
    const group = createGroupNode([movable, locked, line], 'Nudge Group');
    group.id = 'group-1';

    resetEditorStore({
      document: {
        ...createDefaultProjectDocument(),
        nodes: [group],
      },
      session: {
        selectedNodeIds: [group.id],
      },
    });

    useEditorStore.getState().nudgeSelectedNodes(5, -3);

    const nextItems = getEditorState().document.nodes.flatMap(collectLeafItems);
    expect(nextItems.find((item) => item.id === movable.id)).toMatchObject({
      x: 25,
      y: 27,
    });
    expect(nextItems.find((item) => item.id === locked.id)).toMatchObject({
      x: 80,
      y: 90,
    });
    expect(nextItems.find((item) => item.id === line.id)).toMatchObject({
      vertices: [{ x: 15, y: 12 }, { x: 115, y: 42 }],
    });
  });

  it('nudges a selected group while leaving a locked group nested inside it in place (#39)', () => {
    const b1 = createRectangleItem({ id: 'b1', x: 10, y: 10 });
    const b2 = createRectangleItem({ id: 'b2', x: 60, y: 10 });
    const c = createRectangleItem({ id: 'c', x: 200, y: 10 });
    const inner = createGroupNode([b1, b2], 'Inner');
    inner.id = 'inner';
    inner.locked = true;
    const outer = createGroupNode([inner, c], 'Outer');
    outer.id = 'outer';

    resetEditorStore({
      document: { ...createDefaultProjectDocument(), nodes: [outer] },
      session: { selectedNodeIds: [outer.id] },
    });

    useEditorStore.getState().nudgeSelectedNodes(5, 0);

    const x = (id: string) =>
      getEditorState().document.nodes.flatMap(collectLeafItems).find((item) => item.id === id)?.x;
    expect(x('c')).toBe(205);
    expect(x('b1')).toBe(10);
    expect(x('b2')).toBe(60);
  });

  it('leaves a child drilled into inside a locked group in place, a polygon vertex included, and keeps its vertices', () => {
    const a = createRectangleItem({ id: 'a', x: 10, y: 10 });
    // Four corners, so that Delete would have a vertex to take above the floor of three.
    const polygon = createPolygonItem({
      id: 'p',
      vertices: [{ x: 100, y: 100 }, { x: 200, y: 100 }, { x: 200, y: 200 }, { x: 100, y: 200 }],
    });
    const group = createGroupNode([a, polygon], 'Locked');
    group.locked = true;

    resetEditorStore({
      document: { ...createDefaultProjectDocument(), nodes: [group] },
      session: { selectedNodeIds: [a.id] },
    });
    const leaf = (id: string) =>
      getEditorState().document.nodes.flatMap(collectLeafItems).find((item) => item.id === id);

    useEditorStore.getState().nudgeSelectedNodes(5, 0);
    expect(leaf('a')?.x).toBe(10);

    useEditorStore.getState().selectSingleNode(polygon.id);
    useEditorStore.getState().setSelectedPolygonVertex({ itemId: polygon.id, vertexIndex: 2 });
    useEditorStore.getState().nudgeSelectedNodes(5, 0);
    expect(leaf('p')).toMatchObject({ vertices: polygon.vertices });

    expect(useEditorStore.getState().deleteSelectedPolygonVertex()).toBe(false);
    expect(leaf('p')).toMatchObject({ vertices: polygon.vertices });
  });

  it('leaves a generator background at the origin when Ctrl+A and an arrow key nudge everything (#40)', () => {
    const generator = createGeneratorItem('bands', 1920, 1080);
    const rect = createRectangleItem({ id: 'rect', x: 300, y: 200 });
    const group = createGroupNode([createGeneratorItem('noise', 1920, 1080), createRectangleItem({ id: 'inner', x: 40, y: 50 })], 'Group');
    resetEditorStore({
      document: { ...createDefaultProjectDocument(), nodes: [generator, rect, group] },
    });

    useEditorStore.getState().selectAllNodes();
    useEditorStore.getState().nudgeSelectedNodes(10, 5);

    const items = getEditorState().document.nodes.flatMap(collectLeafItems);
    for (const item of items.filter((entry) => entry.kind === 'generator')) {
      expect({ x: item.x, y: item.y }).toEqual({ x: 0, y: 0 });
    }
    expect(items.find((item) => item.id === 'rect')).toMatchObject({ x: 310, y: 205 });
    expect(items.find((item) => item.id === 'inner')).toMatchObject({ x: 50, y: 55 });
  });

  describe('a selection drilled into a group', () => {
    function drilledGroup(selectedNodeIds: string[], lockedIds: string[] = []) {
      const children = ['a', 'b', 'c'].map((id, index) =>
        createRectangleItem({ id, x: index * 100, y: 10, locked: lockedIds.includes(id) })
      );
      const group = createGroupNode(children, 'Outer');
      group.id = 'outer';
      const loose = createRectangleItem({ id: 'loose', x: 500, y: 10 });
      resetEditorStore({
        document: { ...createDefaultProjectDocument(), nodes: [group, loose] },
        session: { selectedNodeIds },
      });
    }
    const leaf = (id: string) =>
      getEditorState().document.nodes.flatMap(collectLeafItems).find((item) => item.id === id);
    const childIds = () => {
      const group = getNodeById(getEditorState().document.nodes, 'outer');
      return group && 'children' in group ? group.children.map((child) => child.id) : [];
    };

    it('nudges the children drilled into, but not a locked one', () => {
      drilledGroup(['a', 'b'], ['b']);

      useEditorStore.getState().nudgeSelectedNodes(5, 2);

      expect(leaf('a')).toMatchObject({ x: 5, y: 12 });
      expect(leaf('b')).toMatchObject({ x: 100, y: 10 });
      expect(leaf('c')).toMatchObject({ x: 200, y: 10 });
    });

    it('nudges a child once when its group is selected as well', () => {
      drilledGroup(['outer', 'a']);

      useEditorStore.getState().nudgeSelectedNodes(5, 0);

      expect(leaf('a')?.x).toBe(5);
      expect(leaf('b')?.x).toBe(105);
      expect(leaf('loose')?.x).toBe(500);
    });

    it('duplicates a child into its own group, just above it, and selects the copy', () => {
      drilledGroup(['a']);

      useEditorStore.getState().duplicateSelectedNodes();

      const ids = childIds();
      expect(ids).toHaveLength(4);
      expect(ids[0]).toBe('a');
      expect(ids.slice(2)).toEqual(['b', 'c']);
      expect(getEditorState().session.selectedNodeIds).toEqual([ids[1]]);
      expect(getEditorState().document.nodes.map((node) => node.id)).toEqual(['outer', 'loose']);
    });

    it('duplicates a selection that spans parents, each node just above itself, in one undo step', () => {
      drilledGroup(['a', 'loose']);

      useEditorStore.getState().duplicateSelectedNodes();

      const ids = childIds();
      expect(ids).toHaveLength(4);
      expect([ids[0], ...ids.slice(2)]).toEqual(['a', 'b', 'c']);
      const topIds = getEditorState().document.nodes.map((node) => node.id);
      expect(topIds).toHaveLength(3);
      expect(topIds.slice(0, 2)).toEqual(['outer', 'loose']);
      expect(leaf(ids[1]!)).toMatchObject({ kind: 'rectangle' });
      expect(getNodeById(getEditorState().document.nodes, topIds[2]!)?.kind).toBe('rectangle');
      expect(getEditorState().session.selectedNodeIds).toEqual([ids[1], topIds[2]]);
      expect(getEditorState().history.past).toHaveLength(1);

      useEditorStore.getState().undo();

      expect(childIds()).toEqual(['a', 'b', 'c']);
      expect(getEditorState().document.nodes.map((node) => node.id)).toEqual(['outer', 'loose']);
    });

    it('duplicates children of two different groups into their own groups', () => {
      const first = createGroupNode(['a', 'b'].map((id) => createRectangleItem({ id })), 'First');
      first.id = 'first';
      const second = createGroupNode(['c', 'd'].map((id) => createRectangleItem({ id })), 'Second');
      second.id = 'second';
      resetEditorStore({
        document: { ...createDefaultProjectDocument(), nodes: [first, second] },
        session: { selectedNodeIds: ['a', 'd'] },
      });

      useEditorStore.getState().duplicateSelectedNodes();

      const childrenOf = (groupId: string) => {
        const group = getNodeById(getEditorState().document.nodes, groupId);
        return group && 'children' in group ? group.children.map((child) => child.id) : [];
      };
      const [a, aCopy, b] = childrenOf('first');
      const [c, d, dCopy] = childrenOf('second');
      expect([a, b, c, d]).toEqual(['a', 'b', 'c', 'd']);
      expect(childrenOf('first')).toHaveLength(3);
      expect(childrenOf('second')).toHaveLength(3);
      expect(getEditorState().session.selectedNodeIds).toEqual([aCopy, dCopy]);
      expect(getEditorState().document.nodes.map((node) => node.id)).toEqual(['first', 'second']);
    });

    it('reorders children within their group', () => {
      drilledGroup(['a']);
      useEditorStore.getState().reorderSelectedNode('forward');
      expect(childIds()).toEqual(['b', 'a', 'c']);

      useEditorStore.getState().selectSingleNode('c');
      useEditorStore.getState().toggleSelectedNode('b');
      useEditorStore.getState().reorderSelectedNode('back');
      expect(childIds()).toEqual(['b', 'c', 'a']);
      expect(getEditorState().document.nodes.map((node) => node.id)).toEqual(['outer', 'loose']);
    });

    it('groups siblings inside their parent', () => {
      drilledGroup(['b', 'a']);

      useEditorStore.getState().groupSelectedNodes();

      const group = getNodeById(getEditorState().document.nodes, 'outer');
      const [inner, last] = group && 'children' in group ? group.children : [];
      expect(inner && 'children' in inner ? inner.children.map((child) => child.id) : []).toEqual(['a', 'b']);
      expect(last?.id).toBe('c');
      expect(getEditorState().session.selectedNodeIds).toEqual([inner?.id]);
    });

    it('enables Group and the layer-order buttons exactly when Ctrl+G and Ctrl+Up act', () => {
      // What the toolbar is told, from the same resolved selection as the store.
      const toolbar = () => {
        const { document, session } = getEditorState();
        const actionIds = resolveActionNodeIds(document.nodes, session.selectedNodeIds);
        return {
          canGroup: canGroupNodes(document.nodes, actionIds),
          canReorder: canReorderNodes(document.nodes, actionIds),
        };
      };
      const topLevelIds = () => getEditorState().document.nodes.map((node) => node.id);

      // A group shift-clicked together with one of its own children in Layers:
      // the actions work on the group alone, so reorder is on and Group is off.
      drilledGroup(['outer', 'a']);
      expect(toolbar()).toEqual({ canGroup: false, canReorder: true });

      useEditorStore.getState().groupSelectedNodes();
      expect(topLevelIds()).toEqual(['outer', 'loose']);
      expect(childIds()).toEqual(['a', 'b', 'c']);

      useEditorStore.getState().reorderSelectedNode('forward');
      expect(topLevelIds()).toEqual(['loose', 'outer']);
      expect(childIds()).toEqual(['a', 'b', 'c']);

      // A child and a node outside its group: no common parent, so both are
      // off, and neither action changes anything.
      drilledGroup(['a', 'loose']);
      expect(toolbar()).toEqual({ canGroup: false, canReorder: false });
      const before = getEditorState().document;
      useEditorStore.getState().groupSelectedNodes();
      useEditorStore.getState().reorderSelectedNode('forward');
      expect(getEditorState().document).toEqual(before);
    });
  });

  it('locks a mixed multi-selection in one undo step and keeps it selected', () => {
    const free = createRectangleItem({ id: 'free' });
    const pinned = createRectangleItem({ id: 'pinned', locked: true });
    const child = createRectangleItem({ id: 'child' });
    const group = createGroupNode([child], 'Lock Group');
    group.id = 'group-1';

    resetEditorStore({
      document: {
        ...createDefaultProjectDocument(),
        nodes: [free, pinned, group],
      },
      session: {
        selectedNodeIds: [free.id, pinned.id, group.id],
      },
    });

    useEditorStore.getState().setSelectionLocked(true);

    const lockedById = () =>
      Object.fromEntries(
        [free.id, pinned.id, group.id, child.id].map((id) => [
          id,
          getNodeById(getEditorState().document.nodes, id)?.locked,
        ])
      );
    // The group is pinned through its own flag; its child keeps its own state.
    expect(lockedById()).toEqual({ free: true, pinned: true, 'group-1': true, child: false });
    expect(getEditorState().session.selectedNodeIds).toEqual([free.id, pinned.id, group.id]);
    expect(getEditorState().history.past).toHaveLength(1);

    useEditorStore.getState().undo();

    expect(lockedById()).toEqual({ free: false, pinned: true, 'group-1': false, child: false });
  });

  it('unlocks a selected group with the locks inside it and keeps it selected', () => {
    const free = createRectangleItem({ id: 'free' });
    const pinned = createRectangleItem({ id: 'pinned', locked: true });
    const group = createGroupNode([free, pinned], 'Lock Group');
    group.id = 'group-1';
    group.locked = true;

    resetEditorStore({
      document: {
        ...createDefaultProjectDocument(),
        nodes: [group],
      },
      session: {
        selectedNodeIds: [group.id],
      },
    });

    useEditorStore.getState().setSelectionLocked(false);

    expect(getNodeById(getEditorState().document.nodes, group.id)?.locked).toBe(false);
    expect(getNodeById(getEditorState().document.nodes, pinned.id)?.locked).toBe(false);
    expect(getEditorState().session.selectedNodeIds).toEqual([group.id]);
    expect(getEditorState().history.past).toHaveLength(1);
  });

  it('leaves history and selection alone when the selection is already in the requested lock state', () => {
    const free = createRectangleItem({ id: 'free' });

    resetEditorStore({
      document: {
        ...createDefaultProjectDocument(),
        nodes: [free],
      },
      session: {
        selectedNodeIds: [free.id],
      },
    });

    useEditorStore.getState().setSelectionLocked(false);

    expect(getEditorState().history.past).toHaveLength(0);
    expect(getEditorState().session.selectedNodeIds).toEqual([free.id]);
  });

  it('treats parent selection and structural convenience helpers as no-ops when invalid', () => {
    const firstChild = createRectangleItem({ id: 'first-child' });
    const secondChild = createRectangleItem({ id: 'second-child' });
    const firstGroup = createGroupNode([firstChild], 'First');
    firstGroup.id = 'first-group';
    const secondGroup = createGroupNode([secondChild], 'Second');
    secondGroup.id = 'second-group';

    resetEditorStore({
      document: {
        ...createDefaultProjectDocument(),
        nodes: [firstGroup, secondGroup],
      },
      session: {
        selectedNodeIds: [],
      },
    });

    expect(useEditorStore.getState().selectParentNode()).toBe(false);

    useEditorStore.getState().duplicateSelectedNodes();
    useEditorStore.getState().reorderSelectedNode('front');
    useEditorStore.getState().ungroupSelectedNode();

    expect(getEditorState().document.nodes.map((node) => node.id)).toEqual([
      firstGroup.id,
      secondGroup.id,
    ]);
  });

  it('deletes a specific item by id while preserving unrelated selection and undo history', () => {
    const firstItem = createRectangleItem({ zIndex: 0 });
    const secondItem = createTextItem({ zIndex: 1 });

    useEditorStore.getState().dispatch({ type: 'add_node', item: firstItem });
    useEditorStore.getState().dispatch({ type: 'add_node', item: secondItem });
    useEditorStore.getState().selectSingleNode(secondItem.id);

    useEditorStore.getState().deleteNode(firstItem.id);

    expect(getEditorState().document.nodes.flatMap(collectLeafItems)).toHaveLength(1);
    expect(getEditorState().document.nodes.flatMap(collectLeafItems)[0].id).toBe(secondItem.id);
    expect(getEditorState().session.selectedNodeIds).toEqual([secondItem.id]);
    expect(useEditorStore.getState().canUndo()).toBe(true);

    useEditorStore.getState().undo();

    expect(getEditorState().document.nodes.flatMap(collectLeafItems)).toHaveLength(2);
  });

  it('treats empty undo, redo, and selection convenience actions as no-ops', () => {
    useEditorStore.getState().undo();
    useEditorStore.getState().redo();
    useEditorStore.getState().updateSelectedItem({ width: 320 });
    useEditorStore.getState().deleteSelectedNodes();
    useEditorStore.getState().reorderSelectedNode('front');

    expect(getEditorState().document).toEqual(createDefaultProjectDocument());
    expect(useEditorStore.getState().canRedo()).toBe(false);
  });

  it('clears the redo stack after a new mutation and deduplicates document fonts', () => {
    const firstItem = createRectangleItem();
    const secondItem = createTextItem({
      fontFamily: 'Poster Sans',
    });

    useEditorStore.getState().dispatch({ type: 'add_node', item: firstItem });
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().canRedo()).toBe(true);

    useEditorStore.getState().dispatch({ type: 'add_node', item: secondItem });
    expect(useEditorStore.getState().canRedo()).toBe(false);

    useEditorStore.getState().dispatch({
      type: 'register_font',
      font: {
        family: 'Poster Sans',
        sourceName: 'PosterSans.ttf',
        kind: 'uploaded',
      },
    });
    useEditorStore.getState().dispatch({
      type: 'register_font',
      font: {
        family: 'Poster Sans',
        sourceName: 'PosterSans.ttf',
        kind: 'uploaded',
      },
    });

    expect(getEditorState().document.fonts).toEqual([
      {
        family: 'Poster Sans',
        sourceName: 'PosterSans.ttf',
        kind: 'uploaded',
      },
    ]);
  });
});

describe('polygon vertex sub-selection', () => {
  const squareVertices = [
    { x: 100, y: 100 },
    { x: 300, y: 100 },
    { x: 300, y: 300 },
    { x: 100, y: 300 },
  ];

  function addSelectedPolygon(overrides: Parameters<typeof createPolygonItem>[0] = {}) {
    const item = createPolygonItem({ vertices: squareVertices, ...overrides });
    useEditorStore.getState().dispatch({ type: 'add_node', item });
    return item;
  }

  function getPolygon(itemId: string) {
    const node = getEditorState().document.nodes.find((entry) => entry.id === itemId);
    if (!node || node.kind !== 'polygon') throw new Error('expected polygon node');
    return node;
  }

  beforeEach(() => {
    resetEditorStore();
  });

  it('creates a polygon via createItemAt with a starter square ring', () => {
    useEditorStore.getState().createItemAt('polygon', 50, 60);

    const [node] = getEditorState().document.nodes;
    expect(node).toMatchObject({ kind: 'polygon', x: 50, y: 60, closed: true });
    if (node.kind !== 'polygon') throw new Error('expected polygon node');
    expect(node.vertices).toHaveLength(4);
  });

  it('deletes the selected vertex and clears the sub-selection', () => {
    const item = addSelectedPolygon();
    useEditorStore.getState().setSelectedPolygonVertex({ itemId: item.id, vertexIndex: 1 });

    expect(useEditorStore.getState().deleteSelectedPolygonVertex()).toBe(true);

    expect(getPolygon(item.id).vertices).toEqual([
      { x: 100, y: 100 },
      { x: 300, y: 300 },
      { x: 100, y: 300 },
    ]);
    expect(getEditorState().session.selectedPolygonVertex).toBeNull();
    // The polygon itself stays selected for further editing.
    expect(getEditorState().session.selectedNodeIds).toEqual([item.id]);
  });

  it('no-ops the vertex delete at the 3-vertex floor', () => {
    const item = addSelectedPolygon({ vertices: squareVertices.slice(0, 3) });
    useEditorStore.getState().setSelectedPolygonVertex({ itemId: item.id, vertexIndex: 0 });

    expect(useEditorStore.getState().deleteSelectedPolygonVertex()).toBe(true);

    expect(getPolygon(item.id).vertices).toHaveLength(3);
    expect(getEditorState().document.nodes).toHaveLength(1);
  });

  it('deletes a vertex of a bent line down to its two ends, where it holds no sub-selection', () => {
    const item = addSelectedPolygon({ vertices: squareVertices.slice(0, 3), closed: false });
    useEditorStore.getState().setSelectedPolygonVertex({ itemId: item.id, vertexIndex: 1 });

    expect(useEditorStore.getState().deleteSelectedPolygonVertex()).toBe(true);
    expect(getPolygon(item.id).vertices).toEqual([
      { x: 100, y: 100 },
      { x: 300, y: 300 },
    ]);

    // Straight again: it cannot hold a vertex sub-selection, so Delete is
    // not swallowed here and falls through to deleting the line.
    useEditorStore.getState().setSelectedPolygonVertex({ itemId: item.id, vertexIndex: 0 });
    expect(getEditorState().session.selectedPolygonVertex).toBeNull();
    expect(useEditorStore.getState().deleteSelectedPolygonVertex()).toBe(false);
    expect(getPolygon(item.id).vertices).toHaveLength(2);
    expect(getPolygon(item.id).closed).toBe(false);
  });

  it('drops the sub-selection when undo turns a split line back into a straight one', () => {
    const ends = [{ x: 100, y: 100 }, { x: 300, y: 100 }];
    const item = addSelectedPolygon({ vertices: ends, closed: false });
    useEditorStore.getState().dispatch({
      type: 'update_node',
      itemId: item.id,
      changes: { vertices: [ends[0], { x: 200, y: 180 }, ends[1]] },
    });
    useEditorStore.getState().setSelectedPolygonVertex({ itemId: item.id, vertexIndex: 1 });
    expect(getEditorState().session.selectedPolygonVertex).not.toBeNull();

    useEditorStore.getState().undo();

    // Index 1 still exists (it is now the far end), but a straight line never
    // keeps a sub-selection.
    expect(getPolygon(item.id).vertices).toEqual(ends);
    expect(getEditorState().session.selectedPolygonVertex).toBeNull();

    // So the arrow keys move the whole line, not one end...
    useEditorStore.getState().nudgeSelectedNodes(5, 7);
    expect(getPolygon(item.id).vertices).toEqual([{ x: 105, y: 107 }, { x: 305, y: 107 }]);
    // ...and Delete is left for the line itself.
    expect(useEditorStore.getState().deleteSelectedPolygonVertex()).toBe(false);
  });

  it('nudges only the selected vertex, and the whole ring otherwise', () => {
    const item = addSelectedPolygon();
    useEditorStore.getState().setSelectedPolygonVertex({ itemId: item.id, vertexIndex: 2 });

    useEditorStore.getState().nudgeSelectedNodes(5, -5);
    expect(getPolygon(item.id).vertices[2]).toEqual({ x: 305, y: 295 });
    expect(getPolygon(item.id).vertices[0]).toEqual({ x: 100, y: 100 });

    useEditorStore.getState().setSelectedPolygonVertex(null);
    useEditorStore.getState().nudgeSelectedNodes(10, 0);
    expect(getPolygon(item.id).vertices[0]).toEqual({ x: 110, y: 100 });
    expect(getPolygon(item.id).x).toBe(110);
  });

  it('drops a dangling vertex sub-selection when the selection changes', () => {
    const item = addSelectedPolygon();
    useEditorStore.getState().setSelectedPolygonVertex({ itemId: item.id, vertexIndex: 1 });
    expect(getEditorState().session.selectedPolygonVertex).not.toBeNull();

    useEditorStore.getState().selectSingleNode(undefined);

    expect(getEditorState().session.selectedPolygonVertex).toBeNull();
  });

  for (const widen of ['Ctrl+A', 'Shift-click'] as const) {
    it(`drops the sub-selection when ${widen} widens the selection, so arrows and Delete act on every item (#35)`, () => {
      const item = addSelectedPolygon();
      const rect = createRectangleItem({ id: 'rect', x: 400, y: 400 });
      useEditorStore.getState().dispatch({ type: 'add_node', item: rect });
      useEditorStore.getState().selectSingleNode(item.id);
      useEditorStore.getState().setSelectedPolygonVertex({ itemId: item.id, vertexIndex: 0 });

      if (widen === 'Ctrl+A') {
        useEditorStore.getState().selectAllNodes();
      } else {
        useEditorStore.getState().toggleSelectedNode(rect.id);
      }

      expect(getEditorState().session.selectedNodeIds).toHaveLength(2);
      expect(getEditorState().session.selectedPolygonVertex).toBeNull();
      useEditorStore.getState().nudgeSelectedNodes(10, 0);
      expect(getPolygon(item.id).vertices.map((vertex) => vertex.x)).toEqual([110, 310, 310, 110]);
      expect(getEditorState().document.nodes.find((node) => node.id === rect.id)).toMatchObject({ x: 410 });
      expect(useEditorStore.getState().deleteSelectedPolygonVertex()).toBe(false);
    });
  }

  it('drops the sub-selection when undo or redo changes the vertex count before it (#48)', () => {
    const item = addSelectedPolygon();
    // What the "+" on the first edge commits: a new point at index 1, selected.
    const inserted = insertPolygonVertex(squareVertices, 0);
    useEditorStore.getState().dispatch({
      type: 'update_node',
      itemId: item.id,
      changes: { vertices: inserted },
    });
    useEditorStore.getState().setSelectedPolygonVertex({ itemId: item.id, vertexIndex: 1 });

    useEditorStore.getState().undo();
    expect(getEditorState().session.selectedPolygonVertex).toBeNull();
    useEditorStore.getState().deleteSelectedPolygonVertex();
    expect(getPolygon(item.id).vertices).toEqual(squareVertices);

    // Redo brings the point back without its old sub-selection on another corner.
    useEditorStore.getState().setSelectedPolygonVertex({ itemId: item.id, vertexIndex: 1 });
    useEditorStore.getState().redo();
    expect(getPolygon(item.id).vertices).toEqual(inserted);
    expect(getEditorState().session.selectedPolygonVertex).toBeNull();
  });

  it('keeps the sub-selection when undo only moves the vertex back', () => {
    const item = addSelectedPolygon();
    useEditorStore.getState().setSelectedPolygonVertex({ itemId: item.id, vertexIndex: 2 });
    useEditorStore.getState().nudgeSelectedNodes(5, 0);

    useEditorStore.getState().undo();

    expect(getPolygon(item.id).vertices).toEqual(squareVertices);
    expect(getEditorState().session.selectedPolygonVertex).toEqual({ itemId: item.id, vertexIndex: 2 });
  });

  it('drops the sub-selection when undo removes the vertex it points at', () => {
    const item = addSelectedPolygon();
    const inserted = [...squareVertices, { x: 200, y: 350 }];
    useEditorStore.getState().dispatch({
      type: 'update_node',
      itemId: item.id,
      changes: { vertices: inserted },
    });
    useEditorStore.getState().setSelectedPolygonVertex({ itemId: item.id, vertexIndex: 4 });

    useEditorStore.getState().undo();

    expect(getPolygon(item.id).vertices).toHaveLength(4);
    expect(getEditorState().session.selectedPolygonVertex).toBeNull();
  });
});
