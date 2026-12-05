import { describe, expect, it } from 'vitest';

import { everyItemKindDocument } from './everyItemKind';
import { parseProjectDocument, serializeProjectDocument } from '../editor/document/documentSchema';
import type { CanvasNode, GeneratorCanvasItem, ProjectDocument } from '../editor/document/documentTypes';
import { getAllGenerators, type GeneratorFieldSpec } from '../editor/generators';
import type { EditorAction } from '../editor/core/editorActions';
import { reduceEditorState } from '../editor/core/editorReducer';
import { createDefaultEditorState, type EditorState } from '../editor/core/editorState';

// Group 4 of UT/T4 (plan to A): what a command makes of every item kind still
// saves to a file that loads back the same. documentRoundTrip.test.ts checks
// the fixture itself; here each node goes in through the reducer, as an edit
// does.

const fixture = everyItemKindDocument();
const group = fixture.nodes[0];
const items = group.kind === 'group' ? group.children : [];

function apply(state: EditorState, action: EditorAction): EditorState {
  return reduceEditorState(state, action);
}

/** The fixture's canvas and fonts, with no nodes, loaded as a file is. */
function emptyState(): EditorState {
  return apply(createDefaultEditorState(), { type: 'load_document', document: { ...fixture, nodes: [] } });
}

function savedAndLoaded(document: ProjectDocument): ProjectDocument {
  return parseProjectDocument(JSON.parse(serializeProjectDocument(document)));
}

describe('every item kind through a command', () => {
  it.each([...items, group].map((node: CanvasNode) => ({ id: node.id, node })))(
    '$id, inserted, saves and loads back the same',
    ({ node }) => {
      const state = apply(emptyState(), { type: 'insert_nodes', nodes: [node] });

      expect(state.document.nodes).toEqual([node]);
      expect(savedAndLoaded(state.document)).toEqual(state.document);
    },
  );
});

/** The slider's ends of a range field, for the layer as it is. */
function sliderEnds(field: GeneratorFieldSpec, layer: GeneratorCanvasItem, document: ProjectDocument): number[] {
  const bounds = field.getBounds?.({
    canvasWidth: document.canvas.width,
    canvasHeight: document.canvas.height,
    params: layer.generatorParams,
  });
  const min = bounds?.min ?? field.min;
  const max = bounds?.max ?? field.max;
  return [min, max].filter((end): end is number => end !== undefined);
}

const rangeFields = getAllGenerators().flatMap((spec) =>
  spec.fields
    .filter((field) => field.type === 'range')
    .map((field) => ({ generator: spec.type, key: field.key, field })),
);

describe('every generator range field at its slider ends, through a command', () => {
  it('has range fields to check', () => {
    expect(rangeFields.length).toBeGreaterThan(getAllGenerators().length);
  });

  it.each(rangeFields)('$generator $key', ({ generator, key, field }) => {
    const layer = items.find(
      (item): item is GeneratorCanvasItem => item.kind === 'generator' && item.generatorParams.generatorType === generator,
    )!;
    const loaded = apply(emptyState(), { type: 'insert_nodes', nodes: [layer] });
    const ends = sliderEnds(field, layer, loaded.document);
    expect(ends, 'a range field without slider ends').toHaveLength(2);

    for (const end of ends) {
      const state = apply(loaded, {
        type: 'update_node',
        itemId: layer.id,
        changes: { generatorParams: { ...layer.generatorParams, [key]: end } } as Partial<GeneratorCanvasItem>,
      });
      const stored = state.document.nodes[0] as GeneratorCanvasItem;

      expect((stored.generatorParams as unknown as Record<string, unknown>)[key], `${key} = ${end}`).toBe(end);
      expect(savedAndLoaded(state.document), `${key} = ${end}`).toEqual(state.document);
    }
  });
});
