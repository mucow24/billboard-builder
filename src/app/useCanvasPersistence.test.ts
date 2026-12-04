// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ProjectDocument } from '../editor/document/documentTypes';
import { defaultCanvasPersistenceService } from '../editor/persistence/canvasPersistenceService';

import { resetAppStatus, useAppStatus } from '../editor/actions/appStatus';
import { useCanvasPersistence } from './useCanvasPersistence';

const firstDocument = { id: 'first' } as unknown as ProjectDocument;
const secondDocument = { id: 'second' } as unknown as ProjectDocument;

function setVisibility(state: DocumentVisibilityState) {
  Object.defineProperty(window.document, 'visibilityState', { configurable: true, value: state });
}

describe('useCanvasPersistence', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetAppStatus({ setAside: [] });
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

  describe('records how it went, for the top bar and the banner', () => {
    const autosave = () => useAppStatus.getState().autosave;

    it('is pending while a change waits, and stored once it is written', async () => {
      const { save } = renderEditedDocument();
      expect(autosave()).toEqual({ state: 'pending' });

      await vi.advanceTimersByTimeAsync(100);

      expect(save).toHaveBeenCalledTimes(1);
      expect(autosave()).toEqual({ state: 'stored' });
    });

    it('stays failed through later changes until a write succeeds', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const { save, view } = renderEditedDocument();
      save.mockRejectedValueOnce(new Error('The quota has been exceeded.'));

      await vi.advanceTimersByTimeAsync(100);
      expect(autosave()).toEqual({ state: 'failed', reason: 'The quota has been exceeded.' });

      view.rerender({ document: firstDocument });
      expect(autosave()).toEqual({ state: 'failed', reason: 'The quota has been exceeded.' });

      await vi.advanceTimersByTimeAsync(200);
      expect(save).toHaveBeenLastCalledWith(firstDocument, 'canvas');
      expect(autosave()).toEqual({ state: 'stored' });
    });

    it('is still pending when a write succeeds after another change came in', async () => {
      let finishWrite: () => void = () => {};
      const { save, view } = renderEditedDocument();
      save.mockImplementationOnce(() => new Promise<void>((resolve) => (finishWrite = resolve)));
      await vi.advanceTimersByTimeAsync(100);

      view.rerender({ document: firstDocument });
      finishWrite();
      await vi.advanceTimersByTimeAsync(0);

      expect(autosave()).toEqual({ state: 'pending' });
    });
  });

  it('does not save when the page becomes visible', () => {
    const { save } = renderEditedDocument();

    window.document.dispatchEvent(new Event('visibilitychange'));

    expect(save).not.toHaveBeenCalled();
  });
});
