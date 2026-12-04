// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ProjectDocument } from '../editor/document/documentTypes';
import { defaultCanvasPersistenceService } from '../editor/persistence/canvasPersistenceService';

import { useCanvasPersistence } from './useCanvasPersistence';

const firstDocument = { id: 'first' } as unknown as ProjectDocument;
const secondDocument = { id: 'second' } as unknown as ProjectDocument;

function setVisibility(state: DocumentVisibilityState) {
  Object.defineProperty(window.document, 'visibilityState', { configurable: true, value: state });
}

describe('useCanvasPersistence', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    setVisibility('visible');
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function renderEditedDocument() {
    const save = vi.spyOn(defaultCanvasPersistenceService, 'save').mockResolvedValue();
    const view = renderHook(
      ({ document }) => useCanvasPersistence({ document, documentId: 'canvas' }),
      { initialProps: { document: firstDocument } },
    );
    vi.advanceTimersByTime(200);
    save.mockClear();
    view.rerender({ document: secondDocument });
    vi.advanceTimersByTime(50);
    return { save, view };
  }

  it('saves a change 150 ms after it', () => {
    const { save } = renderEditedDocument();
    expect(save).not.toHaveBeenCalled();

    vi.advanceTimersByTime(100);

    expect(save).toHaveBeenCalledExactlyOnceWith(secondDocument, 'canvas');
  });

  it('saves a pending change at once when the page is hidden for good', () => {
    const { save, view } = renderEditedDocument();

    window.dispatchEvent(new Event('pagehide'));
    view.unmount();
    vi.advanceTimersByTime(1000);

    expect(save).toHaveBeenCalledExactlyOnceWith(secondDocument, 'canvas');
  });

  it('saves a pending change at once when the tab goes to the background', () => {
    const { save, view } = renderEditedDocument();

    setVisibility('hidden');
    window.document.dispatchEvent(new Event('visibilitychange'));
    view.unmount();
    vi.advanceTimersByTime(1000);

    expect(save).toHaveBeenCalledExactlyOnceWith(secondDocument, 'canvas');
  });

  it('does not save again for a page that is hidden after the change was saved', () => {
    const { save } = renderEditedDocument();
    vi.advanceTimersByTime(100);
    save.mockClear();

    window.dispatchEvent(new Event('pagehide'));

    expect(save).not.toHaveBeenCalled();
  });

  it('saves nothing while autosave is off, not even when the page is hidden', () => {
    const save = vi.spyOn(defaultCanvasPersistenceService, 'save').mockResolvedValue();
    const view = renderHook(
      ({ document }) => useCanvasPersistence({ document, documentId: 'canvas', enabled: false }),
      { initialProps: { document: firstDocument } },
    );
    view.rerender({ document: secondDocument });
    vi.advanceTimersByTime(1000);
    window.dispatchEvent(new Event('pagehide'));
    setVisibility('hidden');
    window.document.dispatchEvent(new Event('visibilitychange'));

    expect(save).not.toHaveBeenCalled();
  });

  it('does not save when the page becomes visible', () => {
    const { save } = renderEditedDocument();

    window.document.dispatchEvent(new Event('visibilitychange'));

    expect(save).not.toHaveBeenCalled();
  });
});
