import { afterEach, describe, expect, it, vi } from 'vitest';

import { createRectangleItem } from '../document/documentDefaults';
import { parseCanvasNodes, parseProjectDocument, serializeProjectDocument } from '../document/documentSchema';
import type { CanvasItem, CanvasNode, GroupNode } from '../document/documentTypes';
import { createGroupNode, getNodeById } from '../document/sceneGraph';
import { reduceEditorState } from './editorReducer';
import { createDefaultEditorState } from './editorState';
import type { EditorAction } from './editorActions';

/**
 * A file whose nodes share an id opens with the later ones renamed, the first
 * keeping its id, and one console line naming each rename: before, an edit, a
 * selection or a delete by id reached both or only the first.
 */

function fileOf(nodes: CanvasNode[]) {
  return JSON.parse(
    JSON.stringify({
      version: 2,
      name: 'Twins',
      canvas: { width: 1024, height: 1024, presetId: 'square-sm' },
      background: '#ffffff',
      nodes,
      fonts: [],
    }),
  ) as unknown;
}

const first = createRectangleItem({ id: 'twin', name: 'First', x: 10, fill: '#ff0000' });
const second = createRectangleItem({ id: 'twin', name: 'Second', x: 400, fill: '#0000ff' });

let warn: ReturnType<typeof vi.spyOn>;
function open(nodes: CanvasNode[]) {
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const document = parseProjectDocument(fileOf(nodes));
  return reduceEditorState(createDefaultEditorState(), { type: 'load_document', document });
}

function after(nodes: CanvasNode[], ...actions: ((opened: CanvasNode[]) => EditorAction)[]) {
  return actions.reduce((state, action) => reduceEditorState(state, action(state.document.nodes)), open(nodes)).document
    .nodes;
}

const leaves = (nodes: CanvasNode[]): CanvasItem[] =>
  nodes.flatMap((node) => (node.kind === 'group' ? leaves((node as GroupNode).children) : [node as CanvasItem]));

afterEach(() => {
  vi.restoreAllMocks();
});

describe('a file with two items that share an id', () => {
  it('opens with the first keeping its id and the second given a new one, named on the console', () => {
    const nodes = open([first, second]).document.nodes as CanvasItem[];
    expect(nodes.map((node) => node.name)).toEqual(['First', 'Second']);
    expect(nodes[0].id).toBe('twin');
    expect(nodes[1].id).not.toBe('twin');
    expect(getNodeById(nodes, 'twin')?.name).toBe('First');
    expect(warn).toHaveBeenCalledTimes(1);
    const [line] = warn.mock.calls[0] as [string];
    expect(line).toContain('1 node whose id an earlier one had, each given a new id');
    expect(line).toContain(`rectangle "Second" id "twin" (now "${nodes[1].id}")`);
  });

  it('leaves one untouched when the other is edited or deleted', () => {
    const edited = after([first, second], (nodes) => ({ type: 'update_node', itemId: nodes[1].id, changes: { opacity: 0.5 } }));
    expect(edited.map((node) => (node as CanvasItem).opacity)).toEqual([1, 0.5]);

    const deleted = after([first, second], () => ({ type: 'delete_nodes', nodeIds: ['twin'] }));
    expect(deleted.map((node) => node.name)).toEqual(['Second']);
  });

  it('saves the new id, and opens again as it was saved', () => {
    const opened = open([first, second]).document;
    const saved = serializeProjectDocument(opened);
    warn.mockClear();
    expect(parseProjectDocument(JSON.parse(saved))).toEqual(opened);
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('ids shared inside groups', () => {
  it('renames a child whose id an item outside the group has, and keeps the group whole', () => {
    const child = createRectangleItem({ id: 'twin', name: 'Child' });
    const group = { ...createGroupNode([child, createRectangleItem({ id: 'other', name: 'Other' })]), id: 'group' };
    const nodes = open([first, group]).document.nodes;
    const [, openedGroup] = nodes as [CanvasItem, GroupNode];
    expect(openedGroup.id).toBe('group');
    expect(openedGroup.children.map((node) => node.name)).toEqual(['Child', 'Other']);
    expect(openedGroup.children[0].id).not.toBe('twin');
    expect(openedGroup.children[1].id).toBe('other');

    const edited = after([first, group], (opened) => ({
      type: 'update_node',
      itemId: (opened[1] as GroupNode).children[0].id,
      changes: { opacity: 0.25 },
    }));
    expect(leaves(edited).map((item) => [item.name, item.opacity])).toEqual([
      ['First', 1],
      ['Child', 0.25],
      ['Other', 1],
    ]);
  });

  it('renames an item whose id a group before it has, so the group is still the one its id names', () => {
    const group = { ...createGroupNode([createRectangleItem({ id: 'inner', name: 'Inner' })]), id: 'twin' };
    const nodes = open([group, second]).document.nodes;
    expect(nodes[0].id).toBe('twin');
    expect(nodes[1].id).not.toBe('twin');
    expect(getNodeById(nodes, 'twin')?.kind).toBe('group');

    const deleted = after([group, second], () => ({ type: 'delete_nodes', nodeIds: ['twin'] }));
    expect(deleted.map((node) => node.name)).toEqual(['Second']);
  });
});

describe('nodes opened from the clipboard or a favourite', () => {
  it('renames a repeated id the same way', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const nodes = parseCanvasNodes(JSON.parse(JSON.stringify([first, second])));
    expect(nodes[0].id).toBe('twin');
    expect(nodes[1].id).not.toBe('twin');
  });
});

describe('a file whose ids are all different', () => {
  it('opens with every id as it was and logs nothing', () => {
    const nodes = open([first, { ...second, id: 'other' }]).document.nodes;
    expect(nodes.map((node) => node.id)).toEqual(['twin', 'other']);
    expect(warn).not.toHaveBeenCalled();
  });
});
