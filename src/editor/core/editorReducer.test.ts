import { describe, expect, it } from 'vitest';

import {
  createDefaultProjectDocument,
  createGeneratorItem,
  createLineItem,
  createRectangleItem,
  createTextItem,
  MAX_CANVAS_DIMENSION,
  MIN_LINE_STROKE_WIDTH,
} from '../document/documentDefaults';
import { parseProjectDocument, serializeProjectDocument } from '../document/documentSchema';
import type {
  CanvasNode,
  DocumentFontReference,
  GeneratorCanvasItem,
  ProjectDocument,
  UploadedFont,
} from '../document/documentTypes';
import { cloneCanvasNode, collectLeafItems, createGroupNode } from '../document/sceneGraph';
import { fontEntriesForFile } from '../document/fontEntries';
import { createDefaultEditorState, type EditorState } from './editorState';
import { reduceEditorState } from './editorReducer';
import type { EditorAction } from './editorActions';
import { everyItemKindDocument } from '../../test/everyItemKind';

/** The document after one command, from a fresh editor holding `document`. */
function applyCommand(document: ProjectDocument, command: EditorAction): ProjectDocument {
  return reduceEditorState(createDefaultEditorState(document), command).document;
}

describe('editor reducer', () => {
  it('adds an item and selects it immediately', () => {
    const state = createDefaultEditorState();
    const item = createRectangleItem();

    const nextState = reduceEditorState(state, { type: 'insert_nodes', nodes: [item] });

    expect(nextState.document.nodes.flatMap(collectLeafItems)).toHaveLength(1);
    expect(nextState.session.selectedNodeIds).toEqual([item.id]);
    expect(nextState.history.past).toEqual([state.document]);
  });

  it('treats selection-only commands as session-safe history no-ops', () => {
    const item = createRectangleItem();
    const seeded = reduceEditorState(createDefaultEditorState(), { type: 'insert_nodes', nodes: [item] });

    const selected = reduceEditorState(seeded, { type: 'select_nodes', nodeIds: [item.id] });

    expect(selected.session.selectedNodeIds).toEqual([item.id]);
    expect(selected.history).toEqual(seeded.history);
  });

  it('opens by replacing the document and resetting redo history', () => {
    const firstItem = createRectangleItem();
    const secondDoc = {
      ...createDefaultProjectDocument(),
      nodes: [createTextItem({ id: 'loaded-item' })],
    };
    const seeded = reduceEditorState(createDefaultEditorState(), { type: 'insert_nodes', nodes: [firstItem] });
    const undone = reduceEditorState(seeded, { type: 'undo' });

    const opened = reduceEditorState(undone, { type: 'load_document', document: secondDoc });

    expect(opened.document.nodes.flatMap(collectLeafItems).map((item) => item.id)).toEqual(['loaded-item']);
    expect(opened.session.selectedNodeIds).toEqual([]);
    expect(opened.history.future).toEqual([]);
    expect(opened.history.past).toEqual([]);
  });


  it('records a grouped transaction as a single undo step', () => {
    const state = createDefaultEditorState();
    const first = createRectangleItem({ id: 'first' });
    const second = createRectangleItem({ id: 'second' });

    const nextState = reduceEditorState(
      state,
      {
        type: 'transaction',
        actions: [
          { type: 'insert_nodes', nodes: [first] },
          { type: 'insert_nodes', nodes: [second] },
        ],
      }
    );

    expect(nextState.document.nodes.flatMap(collectLeafItems)).toHaveLength(2);
    expect(nextState.history.past).toHaveLength(1);

    const undone = reduceEditorState(nextState, { type: 'undo' });
    expect(undone.document.nodes.flatMap(collectLeafItems)).toHaveLength(0);
  });

  it('does not create history for session-only transactions', () => {
    const seeded = reduceEditorState(createDefaultEditorState(), { type: 'insert_nodes', nodes: [createRectangleItem()] });

    const nextState = reduceEditorState(
      seeded,
      {
        type: 'transaction',
        actions: [
          { type: 'set_active_tool', tool: 'text' },
          { type: 'select_nodes', nodeIds: [] },
        ],
      }
    );

    expect(nextState.history).toEqual(seeded.history);
    expect(nextState.session.activeTool).toBe('text');
  });

  // Canvas > Revert replaces the document this way, so it can be undone.
  it('replaces the document as one undoable step and clears the selection', () => {
    const item = createRectangleItem();
    const seeded = reduceEditorState(createDefaultEditorState(), { type: 'insert_nodes', nodes: [item] });

    const replaced = reduceEditorState(seeded, {
      type: 'replace_document',
      document: { ...createDefaultProjectDocument(), nodes: [item] },
    });
    expect(replaced.document.nodes.flatMap(collectLeafItems)).toHaveLength(1);
    expect(replaced.session.selectedNodeIds).toEqual([]);
    expect(replaced.history.past).toEqual(seeded.history.past);

    const emptied = reduceEditorState(replaced, { type: 'replace_document', document: createDefaultProjectDocument() });
    expect(emptied.document.nodes.flatMap(collectLeafItems)).toHaveLength(0);
    expect(emptied.history.past).toHaveLength(2);

    const undone = reduceEditorState(emptied, { type: 'undo' });
    expect(undone.document.nodes.flatMap(collectLeafItems)).toHaveLength(1);
  });

  it('undoes and redoes document mutations', () => {
    const item = createRectangleItem();
    const seeded = reduceEditorState(createDefaultEditorState(), { type: 'insert_nodes', nodes: [item] });

    const undone = reduceEditorState(seeded, { type: 'undo' });
    const redone = reduceEditorState(undone, { type: 'redo' });

    expect(undone.document.nodes.flatMap(collectLeafItems)).toHaveLength(0);
    expect(redone.document.nodes.flatMap(collectLeafItems)).toHaveLength(1);
  });

  it('normalizes document updates through the reducer path', () => {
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
    const baseDocument = {
      ...createDefaultProjectDocument(),
      nodes: [rectangleItem],
    };

    const nextDocument = applyCommand(baseDocument, {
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

  it('recomputes line geometry from endpoint updates', () => {
    const item = createLineItem({ vertices: [{ x: 10, y: 20 }, { x: 110, y: 60 }] });
    const document = {
      ...createDefaultProjectDocument(),
      nodes: [item],
    };

    const nextDocument = applyCommand(document, {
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

  // A favorite saved on a 1024 x 512 canvas, inserted into a 2048 x 1024 one:
  // the canvas draws the generator at its own size, so the SVG export, which
  // sizes it by its box, must see that size too.
  it('sizes an inserted generator, also inside a group, to the canvas', () => {
    const document = {
      ...createDefaultProjectDocument(),
      canvas: { width: 2048, height: 1024 },
    };
    const loose = createGeneratorItem('bands', 1024, 512);
    const grouped = createGeneratorItem('scanlines', 1024, 512);
    const group = createGroupNode([grouped]);

    const nextDocument = applyCommand(document, {
      type: 'insert_nodes',
      nodes: [loose, group],
    });

    for (const item of nextDocument.nodes.flatMap(collectLeafItems)) {
      expect(item).toMatchObject({ width: 2048, height: 1024 });
    }
  });

  // What the inspector sends when 5.5 is typed into Band Count: the box shows
  // 6, and 6 is what the document holds.
  it('stores a decimal given for a whole-number generator setting as a whole number', () => {
    const bands = createGeneratorItem('bands', 1024, 1024);
    const document = {
      ...createDefaultProjectDocument(),
      nodes: [bands],
    };

    const nextDocument = applyCommand(document, {
      type: 'update_node',
      itemId: bands.id,
      changes: {
        generatorParams: { ...bands.generatorParams, stripeCount: 5.5, stripeThickness: 5.5 },
      } as Partial<GeneratorCanvasItem>,
    });
    const nextItem = nextDocument.nodes.flatMap(collectLeafItems)[0] as GeneratorCanvasItem;

    // Any other setting keeps its decimals.
    expect(nextItem.generatorParams).toMatchObject({ stripeCount: 6, stripeThickness: 5.5 });
  });

  it('reorders items', () => {
    const firstItem = createTextItem();
    const secondItem = createRectangleItem();
    const document = {
      ...createDefaultProjectDocument(),
      nodes: [firstItem, secondItem],
    };

    const nextDocument = applyCommand(document, {
      type: 'reorder_nodes',
      nodeIds: [firstItem.id],
      mode: 'front',
    });

    const items = nextDocument.nodes.flatMap(collectLeafItems);
    expect(items.map((item) => item.id)).toEqual([
      secondItem.id,
      firstItem.id,
    ]);
  });

  it('updates canvas settings and registered fonts', () => {
    const item = createTextItem({
      fontFamily: 'Test Sans',
    });
    const documentWithItem = applyCommand(createDefaultProjectDocument(), {
      type: 'insert_nodes',
      nodes: [item],
    });
    const resizedDocument = applyCommand(documentWithItem, {
      type: 'set_canvas_size',
      canvas: { width: 640, height: 480, presetId: 'custom' },
    });
    const recoloredDocument = applyCommand(resizedDocument, {
      type: 'set_background',
      background: '#101010',
    });
    const fontDocument = applyCommand(recoloredDocument, {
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
    expect(fontDocument.fonts).toHaveLength(1);
  });

  it('sizes the canvas and its generators to the rounded, capped size', () => {
    const generator = createGeneratorItem('bands', 1920, 1080);
    const doc = { ...createDefaultProjectDocument(), nodes: [generator] };

    const resized = applyCommand(doc, {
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

    const resized = applyCommand(doc, {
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

    const resized = applyCommand(doc, {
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
    const prunedDocument = applyCommand(seededDocument, {
      type: 'delete_nodes',
      nodeIds: [firstItem.id],
    });
    const loadedDocument = applyCommand(prunedDocument, {
      type: 'load_document',
      document: createDefaultProjectDocument(),
    });

    expect(prunedDocument.nodes.flatMap(collectLeafItems)).toHaveLength(1);
    expect(loadedDocument.nodes.flatMap(collectLeafItems)).toHaveLength(0);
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

    const nextDocument = applyCommand(document, {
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

  describe('interaction sessions', () => {
    function seedWithRectangle(width = 100) {
      const item = createRectangleItem({ id: 'rect-1', width });
      const seeded = reduceEditorState(createDefaultEditorState(), { type: 'insert_nodes', nodes: [item] });
      return { seeded, item };
    }

    it('batches multiple update_node actions into a single history entry on commit', () => {
      const { seeded, item } = seedWithRectangle(100);

      const begun = reduceEditorState(seeded, { type: 'begin_interaction' });
      const afterFirst = reduceEditorState(begun, { type: 'update_node', itemId: item.id, changes: { width: 110 } });
      const afterSecond = reduceEditorState(afterFirst, { type: 'update_node', itemId: item.id, changes: { width: 120 } });
      const afterThird = reduceEditorState(afterSecond, { type: 'update_node', itemId: item.id, changes: { width: 150 } });
      const committed = reduceEditorState(afterThird, {
        type: 'commit_interaction',
      });

      // Exactly one new history entry versus the seeded state.
      expect(committed.history.past).toHaveLength(seeded.history.past.length + 1);
      // The entry is the pre-begin document.
      expect(committed.history.past.at(-1)).toBe(seeded.document);
      // Document reflects the final value.
      const leaf = committed.document.nodes.flatMap(collectLeafItems)[0];
      expect(leaf.width).toBe(150);
      // Interaction slot cleared.
      expect(committed.interactionSnapshot).toBeNull();
    });

    it('exposes intermediate document state during an interaction (live preview)', () => {
      const { seeded, item } = seedWithRectangle(100);

      const begun = reduceEditorState(seeded, { type: 'begin_interaction' });
      const afterFirst = reduceEditorState(begun, { type: 'update_node', itemId: item.id, changes: { width: 130 } });

      // Intermediate document reflects the dragged value...
      const leaf = afterFirst.document.nodes.flatMap(collectLeafItems)[0];
      expect(leaf.width).toBe(130);
      // ...but history was NOT pushed yet.
      expect(afterFirst.history.past).toEqual(seeded.history.past);
      // Snapshot holds the pre-begin document.
      expect(afterFirst.interactionSnapshot).toBe(seeded.document);
    });

    it('commit with no mutating actions does not push a history entry', () => {
      const { seeded } = seedWithRectangle(100);

      const begun = reduceEditorState(seeded, { type: 'begin_interaction' });
      const committed = reduceEditorState(begun, { type: 'commit_interaction' });

      expect(committed.history.past).toEqual(seeded.history.past);
      expect(committed.interactionSnapshot).toBeNull();
    });

    it('undo and redo are no-ops while an interaction is active', () => {
      const { seeded, item } = seedWithRectangle(100);

      const begun = reduceEditorState(seeded, { type: 'begin_interaction' });
      const dragged = reduceEditorState(begun, { type: 'update_node', itemId: item.id, changes: { width: 150 } });

      const undoAttempt = reduceEditorState(dragged, { type: 'undo' });
      expect(undoAttempt).toBe(dragged);

      const redoAttempt = reduceEditorState(dragged, { type: 'redo' });
      expect(redoAttempt).toBe(dragged);
    });

    it('second begin while one is active is a no-op', () => {
      const { seeded, item } = seedWithRectangle(100);

      const begun = reduceEditorState(seeded, { type: 'begin_interaction' });
      const dragged = reduceEditorState(begun, { type: 'update_node', itemId: item.id, changes: { width: 150 } });
      const begunAgain = reduceEditorState(dragged, { type: 'begin_interaction' });

      // Snapshot is still the pre-begin document, NOT the intermediate (width=150) state.
      expect(begunAgain.interactionSnapshot).toBe(seeded.document);
    });

    it('load_document dispatched mid-interaction clears interactionSnapshot', () => {
      const { seeded, item } = seedWithRectangle(100);

      const begun = reduceEditorState(seeded, { type: 'begin_interaction' });
      const dragged = reduceEditorState(begun, { type: 'update_node', itemId: item.id, changes: { width: 150 } });

      const loaded = reduceEditorState(dragged, {
        type: 'load_document',
        document: { ...createDefaultProjectDocument(), nodes: [createTextItem({ id: 'loaded' })] },
      });

      expect(loaded.interactionSnapshot).toBeNull();
    });
  });

  it('collapses singleton groups after deleting a grouped child through the reducer command path', () => {
    const first = createRectangleItem({ id: 'first' });
    const second = createTextItem({ id: 'second' });
    const group = createGroupNode([first, second], 'Poster Group');
    group.id = 'group-1';
    const document = {
      ...createDefaultProjectDocument(),
      nodes: [group],
    };

    const nextDocument = applyCommand(document, {
      type: 'delete_nodes',
      nodeIds: [first.id],
    });

    expect(nextDocument.nodes).toHaveLength(1);
    expect(nextDocument.nodes[0]).toMatchObject({
      id: second.id,
      kind: 'text',
    });
  });

  it('updates the canvas name and pushes a single undo entry', () => {
    const state = createDefaultEditorState();
    expect(state.document.name).toBe('Untitled canvas');

    const renamed = reduceEditorState(state, { type: 'set_canvas_name', name: 'My Banner' });
    expect(renamed.document.name).toBe('My Banner');
    expect(renamed.history.past).toEqual([state.document]);

    const undone = reduceEditorState(renamed, { type: 'undo' });
    expect(undone.document.name).toBe('Untitled canvas');
  });

  describe('edits that change nothing', () => {
    function seeded() {
      const item = createRectangleItem({ id: 'rect-1', width: 100, fill: '#ff0000ff' });
      const group = {
        ...createGroupNode([createRectangleItem({ id: 'rect-2' }), createRectangleItem({ id: 'rect-3' })]),
        id: 'group-1',
      };
      const state = reduceEditorState(createDefaultEditorState(), { type: 'insert_nodes', nodes: [item, group] });
      return { state, item };
    }

    it('record no undo step for a command that leaves the document as it was', () => {
      const { state, item } = seeded();
      const { canvas, background, name } = state.document;
      const commands: EditorAction[] = [
        { type: 'set_canvas_size', canvas: { ...canvas } },
        { type: 'set_background', background },
        { type: 'set_canvas_name', name },
        { type: 'update_node', itemId: item.id, changes: { width: 100, fill: '#ff0000ff' } },
        { type: 'update_group', groupId: 'group-1', changes: { locked: false } },
        { type: 'reorder_nodes', nodeIds: ['group-1'], mode: 'front' },
        { type: 'reorder_nodes', nodeIds: [item.id], mode: 'back' },
        { type: 'move_node', nodeId: item.id, targetParentId: null, targetIndex: 0 },
        { type: 'delete_nodes', nodeIds: ['missing'] },
      ];

      for (const command of commands) {
        const next = reduceEditorState(state, command);
        expect(next.history, command.type).toBe(state.history);
      }
    });

    it('record no undo step for a transaction that leaves the document as it was', () => {
      const { state, item } = seeded();
      const next = reduceEditorState(
        state,
        {
          type: 'transaction',
          actions: [
            { type: 'update_node', itemId: item.id, changes: { width: 150 } },
            { type: 'update_node', itemId: item.id, changes: { width: 100 } },
          ],
        }
      );
      expect(next.history).toBe(state.history);
    });

    it('record no undo step for an interaction that ends where it started', () => {
      const { state, item } = seeded();
      const begun = reduceEditorState(state, { type: 'begin_interaction' });
      const changed = reduceEditorState(begun, { type: 'update_node', itemId: item.id, changes: { width: 150 } });
      const changedBack = reduceEditorState(changed, { type: 'update_node', itemId: item.id, changes: { width: 100 } });
      const committed = reduceEditorState(changedBack, { type: 'commit_interaction' });

      expect(committed.history).toBe(state.history);
      expect(committed.interactionSnapshot).toBeNull();
    });

    it('still record a step for a size that only changes the preset', () => {
      const { state } = seeded();
      const { width, height } = state.document.canvas;
      const next = reduceEditorState(
        state,
        { type: 'set_canvas_size', canvas: { width, height, presetId: undefined } }
      );
      expect(next.history.past).toEqual([...state.history.past, state.document]);
    });
  });
});

describe('font references of the families text is set in', () => {
  function fontFile(
    sourceName: string,
    overrides: Partial<UploadedFont> = {},
  ): UploadedFont {
    return {
      family: 'Poster Sans',
      sourceName,
      weight: '400',
      style: 'normal',
      kind: 'uploaded',
      ...overrides,
    };
  }

  function reference({ family, sourceName, kind }: UploadedFont): DocumentFontReference {
    return { family, sourceName, kind };
  }

  const regular = fontFile('PosterSans-Regular.ttf');
  const bold = fontFile('PosterSans-Bold.ttf', { weight: '700' });
  const italic = fontFile('PosterSans-Italic.ttf', { style: 'italic' });

  /**
   * Lists each of `fonts` in turn, as the font registry does (`listAvailableFont`:
   * every entry of the file, an entry already listed not again), and hands the
   * list to the reducer after each, as the session's subscription does.
   */
  function makeAvailable(state: EditorState, ...fonts: UploadedFont[]): EditorState {
    return fonts.reduce((current, font) => {
      const listed = current.session.availableFonts;
      const added = fontEntriesForFile(font).filter(
        (entry) => !listed.some((known) => known.family === entry.family && known.sourceName === entry.sourceName),
      );
      return added.length === 0
        ? current
        : reduceEditorState(current, { type: 'set_available_fonts', fonts: [...listed, ...added] });
    }, state);
  }

  function registerFont(state: EditorState, font: UploadedFont): EditorState {
    return reduceEditorState(
      state,
      { type: 'register_font', font: reference(font) },
    );
  }

  /** A document whose only text item is set in `fontFamily`. */
  function stateWithText(fontFamily = 'Poster Sans'): EditorState {
    return reduceEditorState(
      createDefaultEditorState(),
      { type: 'insert_nodes', nodes: [createTextItem({ id: 'headline', fontFamily })] },
    );
  }

  // Startup registers the default family before the editor mounts. SVG export
  // takes a family without a reference for a system font, and refuses it.
  it('references the bundled default font of new text, so that it exports', () => {
    const barlow = fontFile('Barlow-Regular.ttf', { family: 'Barlow', kind: 'bundled' });
    const state = reduceEditorState(
      makeAvailable(createDefaultEditorState(), barlow),
      { type: 'insert_nodes', nodes: [createTextItem({ x: 0, y: 0 })] },
    );

    expect(state.document.fonts).toEqual([reference(barlow)]);
  });

  it('references the heavier weight bold text is drawn in, and drops it when the text is no longer bold', () => {
    const light = fontFile('PosterSans-Light.ttf', { family: 'Poster Sans Light' });
    const semiBold = fontFile('PosterSans-SemiBold.ttf', { family: 'Poster Sans SemiBold' });
    const black = fontFile('PosterSans-Black.ttf', { family: 'Poster Sans Black' });
    const setWeight = (state: EditorState, fontWeight: 'normal' | 'bold') =>
      reduceEditorState(
        state,
        { type: 'update_node', itemId: 'headline', changes: { fontWeight } },
      );

    const regularText = makeAvailable(stateWithText('Poster Sans Light'), light, semiBold, black);
    expect(regularText.document.fonts).toEqual([reference(light)]);

    const boldText = setWeight(regularText, 'bold');
    expect(boldText.document.fonts).toEqual([reference(light), reference(semiBold)]);

    expect(setWeight(boldText, 'normal').document.fonts).toEqual([reference(light)]);
  });

  // B54: a typeface with nothing heavier than Bold draws bold Medium text in
  // the base family's 700 face. The normalizer must keep the reference that adds.
  it('keeps the reference of the Bold face that bold Medium text is drawn in, and records no step for a command that changes nothing', () => {
    const medium = fontFile('PosterSans-Medium.ttf', { family: 'Poster Sans Medium' });
    const boldFace = fontFile('PosterSans-Bold.ttf', { weight: '700' });
    const state = reduceEditorState(
      makeAvailable(stateWithText('Poster Sans Medium'), regular, medium, boldFace),
      { type: 'update_node', itemId: 'headline', changes: { fontWeight: 'bold' } },
    );
    const fonts = [reference(medium), reference(regular), reference(boldFace)];
    expect(state.document.fonts).toEqual(fonts);

    const unchanged = reduceEditorState(
      state,
      { type: 'update_node', itemId: 'headline', changes: { fontWeight: 'bold' } },
    );
    expect(unchanged.document.fonts).toEqual(fonts);
    expect(unchanged.history).toEqual(state.history);
  });

  it('references every uploaded file of a family that text is set in', () => {
    const state = makeAvailable(stateWithText(), regular, bold, italic);

    expect(state.document.fonts).toEqual([
      reference(regular),
      reference(bold),
      reference(italic),
    ]);
  });

  // How a file is listed (a Bold file twice, once each) is fontRegistry.test.ts's.
  it('takes the font list as given, and keeps the state when it is the same list', () => {
    const fonts = [regular];
    const state = reduceEditorState(createDefaultEditorState(), { type: 'set_available_fonts', fonts });

    expect(state.session.availableFonts).toBe(fonts);
    expect(reduceEditorState(state, { type: 'set_available_fonts', fonts })).toBe(state);
  });

  it('references a Bold file by its "<Family> Bold" entry for text set in that entry alone', () => {
    const state = makeAvailable(stateWithText('Poster Sans Bold'), regular, bold);

    expect(state.document.fonts).toEqual([
      { family: 'Poster Sans Bold', sourceName: 'PosterSans-Bold.ttf', kind: 'uploaded' },
    ]);
  });

  it('keeps an explicitly registered file first, whichever of the family was uploaded first', () => {
    const state = makeAvailable(createDefaultEditorState(), bold, regular);

    // As when a favorite is inserted together with the references it was saved with.
    const inserted = reduceEditorState(
      state,
      {
        type: 'transaction',
        actions: [
          {
            type: 'insert_nodes',
            nodes: [createTextItem({ id: 'favorite-headline', fontFamily: 'Poster Sans' })],
          },
          { type: 'register_font', font: reference(regular) },
        ],
      },
    );

    expect(inserted.document.fonts).toEqual([reference(regular), reference(bold)]);
  });

  it('references a file uploaded after its family was registered, without an undo step', () => {
    const chosen = registerFont(makeAvailable(stateWithText(), regular), regular);
    expect(chosen.document.fonts).toEqual([reference(regular)]);

    const uploadedLater = makeAvailable(chosen, bold);

    expect(uploadedLater.document.fonts).toEqual([reference(regular), reference(bold)]);
    expect(uploadedLater.history).toBe(chosen.history);
  });

  it('leaves the document untouched when the uploaded family is not referenced', () => {
    const state = stateWithText('Arial');

    const uploaded = makeAvailable(state, regular, bold);

    expect(uploaded.document).toBe(state.document);
    expect(uploaded.document.fonts).toEqual([]);
  });

  it('does not re-add files that are already referenced', () => {
    const complete = registerFont(makeAvailable(stateWithText(), regular, bold), regular);

    const selected = reduceEditorState(
      complete,
      { type: 'select_nodes', nodeIds: ['headline'] },
    );
    const reuploaded = makeAvailable(selected, bold);

    expect(reuploaded.document).toBe(complete.document);
  });

  it('still references a later upload after undoing back past it', () => {
    const chosen = registerFont(makeAvailable(stateWithText(), regular), regular);
    const moved = reduceEditorState(
      chosen,
      { type: 'update_node', itemId: 'headline', changes: { x: 400 } },
    );
    const uploadedLater = makeAvailable(moved, bold);

    // The restored snapshot predates the upload, but its text still uses the family.
    const undone = reduceEditorState(uploadedLater, { type: 'undo' });

    const headlineX = (state: EditorState) => state.document.nodes.flatMap(collectLeafItems)[0].x;
    expect(headlineX(undone)).toBe(headlineX(chosen));
    expect(headlineX(undone)).not.toBe(400);
    expect(undone.document.fonts).toEqual([reference(regular), reference(bold)]);

    const redone = reduceEditorState(undone, { type: 'redo' });
    expect(redone.document.fonts).toEqual([reference(regular), reference(bold)]);
  });

  it('completes the family of a loaded document from the files uploaded this session', () => {
    const state = makeAvailable(createDefaultEditorState(), regular, bold);

    const loaded = reduceEditorState(
      state,
      {
        type: 'load_document',
        document: {
          ...createDefaultProjectDocument(),
          nodes: [createTextItem({ id: 'loaded-headline', fontFamily: 'Poster Sans' })],
          fonts: [reference(bold)],
        },
      },
    );

    expect(loaded.document.fonts).toEqual([reference(bold), reference(regular)]);
  });

  it('completes the family inside a transaction that inserts text with one reference', () => {
    const state = makeAvailable(createDefaultEditorState(), regular, bold);

    const inserted = reduceEditorState(
      state,
      {
        type: 'transaction',
        actions: [
          {
            type: 'insert_nodes',
            nodes: [createTextItem({ id: 'favorite-headline', fontFamily: 'Poster Sans' })],
          },
          { type: 'register_font', font: reference(regular) },
        ],
      },
    );

    expect(inserted.document.fonts).toEqual([reference(regular), reference(bold)]);
    expect(inserted.history.past).toHaveLength(1);
  });

  it('adds uploaded files to a family that is referenced through a bundled file', () => {
    const bundledRegular = fontFile('PosterSans-Regular.otf', { kind: 'bundled' });
    const bundledBold = fontFile('PosterSans-Bold.otf', { kind: 'bundled', weight: '700' });
    const uploadedBoldItalic = fontFile('PosterSans-BoldItalic.ttf', {
      weight: '700',
      style: 'italic',
    });
    const state = makeAvailable(stateWithText(), bundledRegular, bundledBold, uploadedBoldItalic);

    const registered = registerFont(state, bundledRegular);

    // Bundled files load at every start, so one reference is enough for them.
    expect(registered.document.fonts).toEqual([
      reference(bundledRegular),
      reference(uploadedBoldItalic),
    ]);
  });

  it('ignores uploaded files of other families', () => {
    const otherFamily = fontFile('SessionSans-Bold.ttf', { family: 'Session Sans', weight: '700' });
    const state = makeAvailable(stateWithText(), regular, otherFamily);

    const registered = registerFont(state, regular);

    expect(registered.document.fonts).toEqual([reference(regular)]);
  });

  it('drops every reference of a family once no text uses it', () => {
    const complete = registerFont(makeAvailable(stateWithText(), regular, bold), regular);

    const switched = reduceEditorState(
      complete,
      { type: 'update_node', itemId: 'headline', changes: { fontFamily: 'Arial' } },
    );

    expect(switched.document.fonts).toEqual([]);
  });

  describe('when text enters the document', () => {
    const bundledBold = fontFile('PosterSans-Bold.otf', { kind: 'bundled', weight: '700' });
    const bundledRegular = fontFile('PosterSans-Regular.otf', { kind: 'bundled' });
    const otherFamily = fontFile('SessionSans-Regular.ttf', { family: 'Session Sans' });

    /** What a paste dispatches: the pasted nodes, then their selection. */
    function paste(state: EditorState, ...nodes: CanvasNode[]): EditorState {
      return reduceEditorState(
        state,
        {
          type: 'transaction',
          actions: [
            { type: 'insert_nodes', nodes },
            { type: 'select_nodes', nodeIds: nodes.map((node) => node.id) },
          ],
        },
      );
    }

    it('references the first file of a bundled family that pasted text is set in', () => {
      const state = makeAvailable(createDefaultEditorState(), bundledBold, bundledRegular);

      const pasted = paste(state, createTextItem({ id: 'pasted', fontFamily: 'Poster Sans' }));

      // The file the font picker used to register: the first one the family has.
      expect(pasted.document.fonts).toEqual([reference(bundledBold)]);
    });

    it('references every uploaded file of the family that pasted text is set in', () => {
      const state = makeAvailable(createDefaultEditorState(), regular, bold);

      const pasted = paste(state, createTextItem({ id: 'pasted', fontFamily: 'Poster Sans' }));

      expect(pasted.document.fonts).toEqual([reference(regular), reference(bold)]);
    });

    it('puts the reference back when the only text in a font is cut and pasted', () => {
      const state = makeAvailable(stateWithText(), regular);
      const [headline] = state.document.nodes;

      const cut = reduceEditorState(
        state,
        { type: 'delete_nodes', nodeIds: ['headline'] },
      );
      expect(cut.document.fonts).toEqual([]);

      const pasted = paste(cut, cloneCanvasNode(headline));

      expect(pasted.document.fonts).toEqual([reference(regular)]);
    });

    it('references each family once for text nested in a pasted group', () => {
      const state = makeAvailable(createDefaultEditorState(), bundledBold, otherFamily);

      const pasted = paste(
        state,
        createGroupNode([
          createTextItem({ id: 'first', fontFamily: 'Poster Sans' }),
          createRectangleItem({ id: 'shape' }),
          createGroupNode([
            createTextItem({ id: 'second', fontFamily: 'Session Sans' }),
            createTextItem({ id: 'third', fontFamily: 'Poster Sans' }),
          ]),
        ]),
      );

      expect(pasted.document.fonts).toEqual([reference(bundledBold), reference(otherFamily)]);
    });

    it('adds no reference for a family the session has no file for', () => {
      const state = makeAvailable(createDefaultEditorState(), regular);

      const pasted = paste(state, createTextItem({ id: 'pasted', fontFamily: 'Arial' }));

      expect(pasted.document.fonts).toEqual([]);
    });

    it('undoes and redoes a paste together with its font reference', () => {
      const state = makeAvailable(createDefaultEditorState(), regular);

      const pasted = paste(state, createTextItem({ id: 'pasted', fontFamily: 'Poster Sans' }));
      expect(pasted.history.past).toHaveLength(1);

      const undone = reduceEditorState(pasted, { type: 'undo' });
      expect(undone.document.nodes).toEqual([]);
      expect(undone.document.fonts).toEqual([]);

      const redone = reduceEditorState(undone, { type: 'redo' });
      expect(redone.document.fonts).toEqual([reference(regular)]);
    });

    it('references the family that existing text is switched to', () => {
      const state = makeAvailable(stateWithText('Arial'), bundledBold);

      const switched = reduceEditorState(
        state,
        {
          type: 'update_node',
          itemId: 'headline',
          changes: { fontFamily: 'Poster Sans' },
        },
      );

      expect(switched.document.fonts).toEqual([reference(bundledBold)]);
    });

    it('references the families of a loaded document that came without references', () => {
      const state = makeAvailable(createDefaultEditorState(), bundledBold);

      const loaded = reduceEditorState(
        state,
        {
          type: 'load_document',
          document: {
            ...createDefaultProjectDocument(),
            nodes: [createTextItem({ id: 'loaded-headline', fontFamily: 'Poster Sans' })],
          },
        },
      );

      expect(loaded.document.fonts).toEqual([reference(bundledBold)]);
    });

    it('references a font imported after text was already set in its family, without an undo step', () => {
      const state = stateWithText();
      expect(state.document.fonts).toEqual([]);

      const imported = makeAvailable(state, regular);

      expect(imported.document.fonts).toEqual([reference(regular)]);
      expect(imported.history).toBe(state.history);
    });
  });
});

// Item identity (step B5 of the plan to A): a command leaves every item it
// does not change the same object, so nothing keyed on an item draws it again.
describe('editor reducer item identity', () => {
  function loadedState(): EditorState {
    return reduceEditorState(createDefaultEditorState(), { type: 'load_document', document: everyItemKindDocument() });
  }

  function leavesOf(state: EditorState) {
    return state.document.nodes.flatMap(collectLeafItems);
  }

  it('keeps every other item the same object after an edit to one item', () => {
    const state = loadedState();
    const before = leavesOf(state);
    const edited = before.find(({ kind }) => kind === 'text')!;

    const next = reduceEditorState(state, {
      type: 'update_node',
      itemId: edited.id,
      changes: { x: edited.x + 10, opacity: 0.5 },
    });

    const after = leavesOf(next);
    expect(after.map(({ id }) => id)).toEqual(before.map(({ id }) => id));
    after.forEach((item, index) => {
      if (item.id === edited.id) expect(item).toMatchObject({ x: edited.x + 10, opacity: 0.5 });
      else expect(item, item.id).toBe(before[index]);
    });
    expect(next.document.canvas).toBe(state.document.canvas);
    expect(next.document.fonts).toBe(state.document.fonts);
  });

  it('keeps every item the same object through a selection change, and every other one through a transaction', () => {
    const state = loadedState();
    const before = leavesOf(state);
    const [first, second] = before;

    const selected = reduceEditorState(state, { type: 'select_nodes', nodeIds: [first!.id] });
    const moved = reduceEditorState(selected, {
      type: 'transaction',
      actions: [
        { type: 'update_node', itemId: first!.id, changes: { y: first!.y + 5 } },
        { type: 'update_node', itemId: second!.id, changes: { y: second!.y + 5 } },
      ],
    });

    expect(selected.document).toBe(state.document);
    expect(leavesOf(moved).slice(2)).toEqual(before.slice(2));
    leavesOf(moved)
      .slice(2)
      .forEach((item, index) => expect(item, item.id).toBe(before[index + 2]));
  });

  it('returns the same document, and records no undo step, for an edit that changes nothing', () => {
    const state = loadedState();
    const item = leavesOf(state)[0]!;

    const next = reduceEditorState(state, { type: 'update_node', itemId: item.id, changes: { x: item.x } });

    expect(next.document).toBe(state.document);
    expect(next.history).toBe(state.history);
  });
});
