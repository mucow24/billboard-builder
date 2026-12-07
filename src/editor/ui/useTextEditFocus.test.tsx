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
    act(() => useEditorStore.getState().requestTextEdit({ itemId: 'words', selectAll: true, afterPress: false }));

    expect(box()).toHaveFocus();
    expect([box().selectionStart, box().selectionEnd]).toEqual([0, 9]);
    expect(useEditorStore.getState().textEditRequest).toBeNull();
  });

  it('puts the caret at the end for a double-click, once its press has ended', () => {
    renderSelectionInspector({ selectedItem: words });
    act(() => useEditorStore.getState().requestTextEdit({ itemId: 'words', selectAll: false, afterPress: true }));

    // The press's mousedown would take a focus given now to the page.
    expect(box()).not.toHaveFocus();
    act(() => {
      window.dispatchEvent(new Event('pointerup'));
    });
    expect(box()).toHaveFocus();
    expect([box().selectionStart, box().selectionEnd]).toEqual([9, 9]);
    expect(useEditorStore.getState().textEditRequest).toBeNull();
  });

  it.each([
    ['cancelled', () => new Event('pointercancel')],
    ['ended by Escape', () => new KeyboardEvent('keydown', { key: 'Escape' })],
    ['ended by the window losing the focus', () => new Event('blur')],
  ])('drops a request made during a press that is %s, so the next press does not focus the box', (_, ending) => {
    renderSelectionInspector({ selectedItem: words });
    act(() => useEditorStore.getState().requestTextEdit({ itemId: 'words', selectAll: false, afterPress: true }));

    act(() => {
      window.dispatchEvent(ending());
    });
    expect(useEditorStore.getState().textEditRequest).toBeNull();
    act(() => {
      window.dispatchEvent(new Event('pointerup'));
    });
    expect(box()).not.toHaveFocus();
  });

  it('waits while the panel shows another selection', () => {
    renderSelectionInspector({ selectedItem: words });
    act(() => useEditorStore.getState().requestTextEdit({ itemId: 'other', selectAll: true, afterPress: false }));

    expect(box()).not.toHaveFocus();
    expect(useEditorStore.getState().textEditRequest).toEqual({ itemId: 'other', selectAll: true, afterPress: false });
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

    act(() => useEditorStore.getState().requestTextEdit({ itemId: 'words', selectAll: true, afterPress: false }));
    expect(useShellStore.getState().inspector).toEqual({ tab: 'properties', collapsed: false });
    act(() => useEditorStore.getState().takeTextEditRequest());
  });
});
