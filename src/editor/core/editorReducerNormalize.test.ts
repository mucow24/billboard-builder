import { describe, expect, it, vi } from 'vitest';

import { everyItemKindDocument } from '../../test/everyItemKind';
import { normalizeProjectDocument } from '../document/documentNormalizer';
import { reduceEditorState } from './editorReducer';
import { createDefaultEditorState, type EditorState } from './editorState';

// Passes through to the real normalizer, counting the calls.
vi.mock(import('../document/documentNormalizer'), async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, normalizeProjectDocument: vi.fn(actual.normalizeProjectDocument) };
});

const normalized = vi.mocked(normalizeProjectDocument);

function loaded(): EditorState {
  return reduceEditorState(createDefaultEditorState(), { type: 'load_document', document: everyItemKindDocument() });
}

// MOD/M4 (plan to A): the document the reducer holds is already normal (its
// own output, or a load's), so a command normalizes once, what it made.
describe('the reducer normalizes once per command', () => {
  it('for an edit', () => {
    const state = loaded();
    normalized.mockClear();

    reduceEditorState(state, { type: 'update_node', itemId: 'rectangle', changes: { x: 5 } });

    expect(normalized).toHaveBeenCalledTimes(1);
  });

  it('for each step of a transaction', () => {
    const state = loaded();
    normalized.mockClear();

    reduceEditorState(state, {
      type: 'transaction',
      actions: [
        { type: 'update_node', itemId: 'rectangle', changes: { x: 5 } },
        { type: 'update_node', itemId: 'ellipse', changes: { y: 6 } },
      ],
    });

    expect(normalized).toHaveBeenCalledTimes(2);
  });

  it('for a load, of the document it is given', () => {
    normalized.mockClear();

    loaded();

    expect(normalized).toHaveBeenCalledTimes(1);
  });
});
