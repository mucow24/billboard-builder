import { describe, expect, it } from 'vitest';

import { createRectangleItem } from '../document/documentDefaults';
import { parseProjectDocument } from '../document/documentSchema';
import type { CanvasItem } from '../document/documentTypes';
import { getNodeById } from '../document/sceneGraph';
import { reduceEditorState } from './editorReducer';
import { createDefaultEditorState } from './editorState';
import type { EditorAction } from './editorActions';

/**
 * What happens today to a file whose items share an id, recorded for PR 11's
 * ledger and not yet changed: nothing rejects or renames the second one, and
 * every edit that names the id reaches both, or the first only.
 */
describe('a file with two items that share an id', () => {
  const file = {
    version: 2,
    name: 'Twins',
    canvas: { width: 1024, height: 1024, presetId: 'square-sm' },
    background: '#ffffff',
    nodes: [
      createRectangleItem({ id: 'twin', name: 'First', x: 10, fill: '#ff0000' }),
      createRectangleItem({ id: 'twin', name: 'Second', x: 400, fill: '#0000ff' }),
    ],
    fonts: [],
  };

  function open() {
    const document = parseProjectDocument(JSON.parse(JSON.stringify(file)));
    return reduceEditorState(createDefaultEditorState(), { type: 'load_document', document });
  }

  function after(...actions: EditorAction[]) {
    return actions.reduce(reduceEditorState, open()).document.nodes as CanvasItem[];
  }

  it('opens with both items and their one id', () => {
    const nodes = open().document.nodes as CanvasItem[];
    expect(nodes.map(({ id, name }) => [id, name])).toEqual([
      ['twin', 'First'],
      ['twin', 'Second'],
    ]);
  });

  it('finds only the first by its id', () => {
    expect(getNodeById(open().document.nodes, 'twin')?.name).toBe('First');
  });

  it('applies an edit of the id to both', () => {
    const nodes = after({ type: 'update_node', itemId: 'twin', changes: { opacity: 0.5 } });
    expect(nodes.map((node) => node.opacity)).toEqual([0.5, 0.5]);
  });

  it('deletes both when the id is deleted', () => {
    expect(after({ type: 'delete_nodes', nodeIds: ['twin'] })).toEqual([]);
  });
});
