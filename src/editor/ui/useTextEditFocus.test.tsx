import { act, renderHook, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { createTextItem } from '../document/documentDefaults';
import { useEditorStore } from '../state/store';
import { renderSelectionInspector } from '../../test/renderInspector';
import { resetShellStore, toggleInspectorTab, useShellStore } from './shellStore';
import { useTextEditOpensProperties } from './useTextEditFocus';

const words = createTextItem({ id: 'words', text: 'Neon sign' });
const box = () => screen.getByRole('textbox', { name: 'Text content' }) as HTMLTextAreaElement;

describe('useTextEditFocus', () => {
  it('focuses the Text content box of the text asked for, its words selected, and takes the request', () => {
    renderSelectionInspector({ selectedItem: words });
    act(() => useEditorStore.getState().requestTextEdit({ itemId: 'words', selectAll: true }));

    expect(box()).toHaveFocus();
    expect([box().selectionStart, box().selectionEnd]).toEqual([0, 9]);
    expect(useEditorStore.getState().textEditRequest).toBeNull();
  });

  it('puts the caret at the end for a double-click', () => {
    renderSelectionInspector({ selectedItem: words });
    act(() => useEditorStore.getState().requestTextEdit({ itemId: 'words', selectAll: false }));

    expect(box()).toHaveFocus();
    expect([box().selectionStart, box().selectionEnd]).toEqual([9, 9]);
  });

  it('waits while the panel shows another selection', () => {
    renderSelectionInspector({ selectedItem: words });
    act(() => useEditorStore.getState().requestTextEdit({ itemId: 'other', selectAll: true }));

    expect(box()).not.toHaveFocus();
    expect(useEditorStore.getState().textEditRequest).toEqual({ itemId: 'other', selectAll: true });
    act(() => useEditorStore.getState().takeTextEditRequest());
  });

  it('is a six-line box that wraps', () => {
    renderSelectionInspector({ selectedItem: words });
    expect(box().rows).toBe(6);
    expect(box().getAttribute('wrap')).toBeNull();
  });
});

describe('useTextEditOpensProperties', () => {
  it('shows the Properties tab, the panel open, when a text is asked for', () => {
    resetShellStore();
    toggleInspectorTab('layers');
    toggleInspectorTab('layers');
    expect(useShellStore.getState().inspector).toEqual({ tab: 'layers', collapsed: true });
    renderHook(() => useTextEditOpensProperties());

    act(() => useEditorStore.getState().requestTextEdit({ itemId: 'words', selectAll: true }));
    expect(useShellStore.getState().inspector).toEqual({ tab: 'properties', collapsed: false });
    act(() => useEditorStore.getState().takeTextEditRequest());
  });
});
