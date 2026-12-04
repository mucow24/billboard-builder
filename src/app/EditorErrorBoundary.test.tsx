import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { EditorErrorBoundary } from './EditorErrorBoundary';
import { createDefaultProjectDocument } from '../editor/document/documentDefaults';
import { IndexedDbCanvasStore } from '../editor/persistence/indexedDbCanvasStore';
import { listSetAside, readSetAside } from '../editor/persistence/setAsideStore';
import { useEditorStore } from '../editor/state/store';
import { freshIndexedDbPerTest } from '../test/fakeIndexedDb';
import { resetEditorStore } from '../test/editorStore';

const { mockDownloadBlob } = vi.hoisted(() => ({ mockDownloadBlob: vi.fn() }));

vi.mock(import('../editor/io/download'), () => ({ downloadBlob: mockDownloadBlob }));

// Real timers throughout: fake-indexeddb completes requests on macrotasks.
freshIndexedDbPerTest();

function Broken(): never {
  throw new Error('boom');
}

function renderBroken(reload = vi.fn()) {
  render(
    <EditorErrorBoundary reload={reload}>
      <Broken />
    </EditorErrorBoundary>,
  );
  return reload;
}

/** The text of the blob a `downloadBlob` call was given (jsdom's Blob has no `text()`). */
function blobText(call: unknown[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsText(call[0] as Blob);
  });
}

describe('EditorErrorBoundary', () => {
  beforeEach(() => {
    mockDownloadBlob.mockReset();
    resetEditorStore();
    // React logs the error it caught.
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders its children while they do not throw', () => {
    render(
      <EditorErrorBoundary>
        <p>editor</p>
      </EditorErrorBoundary>,
    );

    expect(screen.getByText('editor')).toBeInTheDocument();
  });

  it('shows the error and the ways out in place of an editor that throws', () => {
    renderBroken();

    expect(screen.getByRole('alert')).toHaveTextContent('The editor stopped working');
    expect(screen.getByText('boom')).toBeInTheDocument();
    for (const name of ['Reload', 'Download working copy', 'Start blank']) {
      expect(screen.getByRole('button', { name })).toBeInTheDocument();
    }
  });

  it('reloads', async () => {
    const reload = renderBroken();

    await userEvent.click(screen.getByRole('button', { name: 'Reload' }));

    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('downloads the canvas in the editor', async () => {
    resetEditorStore({ document: { ...createDefaultProjectDocument(), name: 'Poster' } });
    renderBroken();

    await userEvent.click(screen.getByRole('button', { name: 'Download working copy' }));

    await waitFor(() => expect(mockDownloadBlob).toHaveBeenCalledTimes(1));
    expect(mockDownloadBlob.mock.calls[0]![1]).toBe('Poster.json');
    expect(JSON.parse(await blobText(mockDownloadBlob.mock.calls[0]!))).toMatchObject({ name: 'Poster' });
  });

  it('downloads the stored working copy as it is when the canvas in the editor cannot be written out', async () => {
    await new IndexedDbCanvasStore().write('{"stored":true}', 'document-1');
    // Not a document: writing it out throws.
    useEditorStore.setState((state) => ({ editor: { ...state.editor, document: null as never } }));
    renderBroken();

    await userEvent.click(screen.getByRole('button', { name: 'Download working copy' }));

    await waitFor(() => expect(mockDownloadBlob).toHaveBeenCalledTimes(1));
    await expect(blobText(mockDownloadBlob.mock.calls[0]!)).resolves.toBe('{"stored":true}');
  });

  it('starts blank by setting the stored canvas aside, never deleting it, then reloading', async () => {
    await new IndexedDbCanvasStore().write('{"stored":true}', 'document-1');
    const reload = renderBroken();

    await userEvent.click(screen.getByRole('button', { name: 'Start blank' }));

    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    const [summary] = await listSetAside();
    expect(summary).toMatchObject({
      source: 'crashed-working-copy',
      documentId: 'document-1',
      reason: 'The editor stopped working: boom',
    });
    await expect(readSetAside(summary!.id)).resolves.toMatchObject({ raw: '{"stored":true}' });
    await expect(new IndexedDbCanvasStore().readDocumentId()).resolves.toBeNull();
  });

  it('says so, and does not reload, when the stored canvas cannot be set aside', async () => {
    vi.stubGlobal('indexedDB', undefined);
    const reload = renderBroken();

    await userEvent.click(screen.getByRole('button', { name: 'Start blank' }));

    expect(
      await screen.findByText(/The canvas could not be set aside, so it was left as it is/),
    ).toBeInTheDocument();
    expect(reload).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Start blank' })).toBeEnabled();
  });
});
