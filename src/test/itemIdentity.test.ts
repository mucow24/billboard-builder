import { describe, expect, it } from 'vitest';

import type { EditorAction } from '../editor/core/editorActions';
import { reduceEditorState } from '../editor/core/editorReducer';
import { createDefaultEditorState, type EditorState } from '../editor/core/editorState';
import {
  createDefaultProjectDocument,
  createEllipseItem,
  createGeneratorItem,
  createRectangleItem,
  createTextItem,
} from '../editor/document/documentDefaults';
import { parseProjectDocument, serializeProjectDocument } from '../editor/document/documentSchema';
import type { ProjectDocument } from '../editor/document/documentTypes';
import { collectLeafItems, createGroupNode, getNodeById } from '../editor/document/sceneGraph';
import { documentToSvg } from '../editor/io/svg/documentToSvg';
import { buildGroupResizePreviews } from '../editor/rendering/interaction/groupTransforms';
import { buildRenderableCanvasItems, type RenderableCanvasItem } from '../editor/rendering/interaction/renderAdapter';
import { getSelectionRenderBounds } from '../editor/rendering/interaction/selectionGeometry';
import { makeSvgDeps } from './svgExportFakes';

// The proof of step B5 of the plan to A. An edit now leaves every item it did
// not change the same object, and the stage gives such an item its last
// renderable again. Skipping by identity fails as stale output after an edit,
// which a freshly loaded file cannot show: so this scripts edits (a fill
// change, a group resize, a group's opacity, undo, redo, a drill into the
// group, a text edit), building the renderables after each step as the stage
// does, and then compares the result, renderables and export, with the same
// document saved and loaded fresh.

function createScene(): ProjectDocument {
  return {
    ...createDefaultProjectDocument(),
    nodes: [
      { ...createGeneratorItem('scanlines', 1024, 1024), id: 'gen' },
      createRectangleItem({ id: 'rect', x: 40, y: 60, width: 200, height: 120, fill: '#ff0000' }),
      createTextItem({ id: 'title', x: 300, y: 80, text: 'Before' }),
      {
        ...createGroupNode([
          createEllipseItem({ id: 'dot', x: 500, y: 500, width: 80, height: 80 }),
          createRectangleItem({ id: 'bar', x: 620, y: 520, width: 160, height: 40 }),
        ]),
        id: 'pair',
        opacity: 0.8,
      },
    ],
  };
}

function groupResize(state: EditorState): EditorAction {
  const pair = getNodeById(state.document.nodes, 'pair');
  if (!pair) throw new Error('The scene has no group pair.');
  const items = collectLeafItems(pair);
  const bounds = getSelectionRenderBounds(items);
  if (!bounds) throw new Error('The group has no bounds.');
  const previews = buildGroupResizePreviews(items, bounds, 'bottom-right', {
    x: bounds.x + bounds.width + 120,
    y: bounds.y + bounds.height + 60,
  }, 0, 1, false);
  return {
    type: 'transaction',
    actions: previews.map((preview) => ({ type: 'update_node', itemId: preview.id, changes: preview })),
  };
}

const script: ((state: EditorState) => EditorAction)[] = [
  () => ({ type: 'select_nodes', nodeIds: ['rect'] }),
  () => ({ type: 'update_node', itemId: 'rect', changes: { fill: '#00ff00' } }),
  () => ({ type: 'select_nodes', nodeIds: ['pair'] }),
  () => ({ type: 'begin_interaction' }),
  groupResize,
  () => ({ type: 'commit_interaction' }),
  () => ({ type: 'update_group', groupId: 'pair', changes: { opacity: 0.5 } }),
  () => ({ type: 'undo' }),
  () => ({ type: 'undo' }),
  () => ({ type: 'redo' }),
  () => ({ type: 'redo' }),
  () => ({ type: 'select_nodes', nodeIds: ['dot'] }),
  () => ({ type: 'update_node', itemId: 'title', changes: { text: 'After' } }),
];

function renderablesOf(state: EditorState): RenderableCanvasItem[] {
  return buildRenderableCanvasItems(state.document, state.session.selectedNodeIds);
}

describe('scripted edits', () => {
  it('render and export as the document they leave does when loaded fresh', () => {
    let state = reduceEditorState(createDefaultEditorState(), { type: 'load_document', document: createScene() });
    renderablesOf(state);
    for (const step of script) {
      state = reduceEditorState(state, step(state));
      renderablesOf(state);
    }
    const fresh = parseProjectDocument(JSON.parse(serializeProjectDocument(state.document)));

    // The script did what it says, so the comparison is not of two unedited scenes.
    const leaves = new Map(state.document.nodes.flatMap(collectLeafItems).map((item) => [item.id, item]));
    expect(leaves.get('rect')).toMatchObject({ fill: '#00ff00' });
    expect(leaves.get('title')).toMatchObject({ text: 'After' });
    expect(leaves.get('bar')?.width).toBeGreaterThan(160);
    expect(getNodeById(state.document.nodes, 'pair')).toMatchObject({ opacity: 0.5 });

    expect(fresh).toEqual(state.document);
    expect(renderablesOf(state)).toEqual(buildRenderableCanvasItems(fresh, state.session.selectedNodeIds));
    expect(documentToSvg(state.document, makeSvgDeps()).svg).toBe(documentToSvg(fresh, makeSvgDeps()).svg);
  });

  it('give an item the stage drew before its renderable again only while nothing about it changed', () => {
    let state = reduceEditorState(createDefaultEditorState(), { type: 'load_document', document: createScene() });
    let renderables = renderablesOf(state);
    for (const step of script) {
      const action = step(state);
      state = reduceEditorState(state, action);
      const next = renderablesOf(state);
      const previous = new Map(renderables.map((renderable) => [renderable.id, renderable]));
      for (const renderable of next) {
        const before = previous.get(renderable.id);
        // Same object, or a renderable that differs in something: never a copy.
        if (before !== renderable) expect(renderable, `${action.type} ${renderable.id}`).not.toEqual(before);
      }
      renderables = next;
    }
  });
});
