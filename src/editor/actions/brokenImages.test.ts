import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createDefaultProjectDocument, createImageItem } from '../document/documentDefaults';
import type { CanvasNode, ProjectDocument } from '../document/documentTypes';
import { createGroupNode } from '../document/sceneGraph';
import { isImageBroken, retryImages } from '../state/imageLoadStatus';
import { useEditorStore } from '../state/store';
import { answerBrokenImages, askToRemoveBrokenImages, retryBrokenImages, useBrokenImagesRequest } from './brokenImages';

vi.mock(import('../state/imageLoadStatus'), async (importOriginal) => ({
  ...(await importOriginal()),
  isImageBroken: vi.fn(),
  retryImages: vi.fn(),
}));

const broken = new Set<string>();
beforeEach(() => {
  broken.clear();
  vi.mocked(isImageBroken).mockImplementation((src) => broken.has(src));
  vi.mocked(retryImages).mockReset().mockResolvedValue(undefined);
  useBrokenImagesRequest.setState({ request: null });
});

const image = (name: string, src: string, hidden = false) => ({
  ...createImageItem({ src, mimeType: 'image/png', originalWidth: 10, originalHeight: 10, name }),
  id: name,
  hidden,
});

function documentOf(nodes: CanvasNode[]): ProjectDocument {
  return { ...createDefaultProjectDocument(), nodes };
}

const request = () => useBrokenImagesRequest.getState().request;
const editor = () => useEditorStore.getState().editor;
const layerNames = () => editor().document.nodes.map((node) => node.name);

describe('retryBrokenImages', () => {
  it('tries the shown broken images once more and loads the hidden ones, in one go, and says whether there were any', async () => {
    broken.add('/a.png').add('/c.png').add('/hidden.png');
    const document = documentOf([
      image('Logo', '/a.png'),
      image('Photo', '/b.png'),
      createGroupNode([image('Badge', '/c.png')]),
      image('Old', '/hidden.png', true),
    ]);
    expect(await retryBrokenImages(document)).toBe(true);
    expect(retryImages).toHaveBeenCalledExactlyOnceWith(['/a.png', '/c.png', '/hidden.png']);
  });

  it('does nothing when every shown image loaded', async () => {
    expect(await retryBrokenImages(documentOf([image('Logo', '/a.png')]))).toBe(false);
    expect(retryImages).not.toHaveBeenCalled();
  });
});

describe('askToRemoveBrokenImages', () => {
  it('lets a document whose shown images all loaded through, whatever its hidden ones', async () => {
    broken.add('/hidden.png');
    const document = documentOf([image('Logo', '/a.png'), image('Old', '/hidden.png', true)]);
    expect(await askToRemoveBrokenImages(document, vi.fn())).toBeNull();
    expect(request()).toBeNull();
  });

  it('opens the dialog with the shown broken images, in layer order', async () => {
    broken.add('/a.png').add('/c.png');
    const document = documentOf([image('Logo', '/a.png'), image('Photo', '/b.png'), createGroupNode([image('Badge', '/c.png')])]);
    const asked = askToRemoveBrokenImages(document, vi.fn());
    await vi.waitFor(() => expect(request()).not.toBeNull());
    expect(request()).toMatchObject({ images: [{ id: 'Logo', name: 'Logo' }, { id: 'Badge', name: 'Badge' }], hiddenCount: 0 });
    await answerBrokenImages('cancel');
    expect(await asked).toBe(false);
  });

  it('resolves with what removing and exporting did', async () => {
    broken.add('/a.png');
    const asked = askToRemoveBrokenImages(documentOf([image('Logo', '/a.png')]), async () => true);
    await vi.waitFor(() => expect(request()).not.toBeNull());
    await answerBrokenImages('remove');
    expect(await asked).toBe(true);
  });

  it('is opened by a broken image at opacity 0, which the canvas marks at full strength (PixiItemView.test.tsx)', async () => {
    broken.add('/a.png');
    const asked = askToRemoveBrokenImages(documentOf([{ ...image('Logo', '/a.png'), opacity: 0 }]), vi.fn());
    await vi.waitFor(() => expect(request()?.images).toEqual([{ id: 'Logo', name: 'Logo' }]));
    await answerBrokenImages('cancel');
    await asked;
  });
  it('counts the hidden images known to be broken, without naming them or loading anything', async () => {
    broken.add('/a.png').add('/hidden.png');
    const document = documentOf([image('Logo', '/a.png'), image('Old', '/hidden.png', true), image('Fine', '/f.png', true)]);
    const asked = askToRemoveBrokenImages(document, vi.fn());
    await vi.waitFor(() => expect(request()).not.toBeNull());
    expect(retryImages).not.toHaveBeenCalled();
    expect(request()).toMatchObject({ images: [{ id: 'Logo', name: 'Logo' }], hiddenCount: 1 });
    await answerBrokenImages('cancel');
    await asked;
  });
});

describe('two exports asking at once', () => {
  it('ends the earlier export with false when a later one opens the dialog, and the later one with its answer', async () => {
    broken.add('/a.png');
    const document = documentOf([image('Logo', '/a.png')]);
    const firstAgain = vi.fn(async () => true);
    const secondAgain = vi.fn(async () => true);
    const first = askToRemoveBrokenImages(document, firstAgain);
    await vi.waitFor(() => expect(request()?.exportAgain).toBe(firstAgain));
    const second = askToRemoveBrokenImages(document, secondAgain);
    await vi.waitFor(() => expect(request()?.exportAgain).toBe(secondAgain));
    expect(await Promise.race([first, new Promise((resolve) => setTimeout(() => resolve('still waiting'), 50))])).toBe(false);

    await answerBrokenImages('remove');
    expect(await second).toBe(true);
    expect(firstAgain).not.toHaveBeenCalled();
    expect(secondAgain).toHaveBeenCalledTimes(1);
  });
});
describe('answerBrokenImages', () => {
  async function openDialog(exportAgain = vi.fn(async () => true)) {
    broken.add('/a.png').add('/c.png').add('/hidden.png');
    const document = documentOf([
      image('Logo', '/a.png'),
      image('Photo', '/b.png'),
      image('Badge', '/c.png'),
      image('Old', '/hidden.png', true),
    ]);
    useEditorStore.getState().loadDocument(document);
    const asked = askToRemoveBrokenImages(document, exportAgain);
    await vi.waitFor(() => expect(request()).not.toBeNull());
    return { exportAgain, asked };
  }

  it('removes the shown broken images in one undo step, then runs the export asked for', async () => {
    const { exportAgain, asked } = await openDialog();
    expect(await answerBrokenImages('remove')).toBe(true);
    expect(await asked).toBe(true);
    expect(request()).toBeNull();
    expect(layerNames()).toEqual(['Photo', 'Old']);
    expect(exportAgain).toHaveBeenCalledTimes(1);
    useEditorStore.getState().undo();
    expect(layerNames()).toEqual(['Logo', 'Photo', 'Badge', 'Old']);
  });

  it('removes nothing on cancel, and selects the broken images', async () => {
    const { exportAgain, asked } = await openDialog();
    expect(await answerBrokenImages('cancel')).toBe(false);
    expect(await asked).toBe(false);
    expect(request()).toBeNull();
    expect(layerNames()).toEqual(['Logo', 'Photo', 'Badge', 'Old']);
    expect(editor().session.selectedNodeIds).toEqual(['Logo', 'Badge']);
    expect(exportAgain).not.toHaveBeenCalled();
  });

  it('ends the wait of the export that asked when running it again throws', async () => {
    const { asked } = await openDialog(vi.fn(async (): Promise<boolean> => {
      throw new Error('boom');
    }));
    await expect(answerBrokenImages('remove')).rejects.toThrow('boom');
    expect(await asked).toBe(false);
  });
  it('blocks on a broken image inside a group at opacity 0, and Cancel selects exactly the broken images', async () => {
    broken.add('/a.png').add('/c.png');
    const group = { ...createGroupNode([image('Badge', '/c.png'), image('Photo', '/b.png')]), opacity: 0 };
    const document = documentOf([image('Logo', '/a.png'), group]);
    useEditorStore.getState().loadDocument(document);
    const asked = askToRemoveBrokenImages(document, vi.fn());
    await vi.waitFor(() => expect(request()?.images.map((entry) => entry.id)).toEqual(['Logo', 'Badge']));
    await answerBrokenImages('cancel');
    expect(await asked).toBe(false);
    expect(editor().session.selectedNodeIds).toEqual(['Logo', 'Badge']);
  });
  it('does nothing when no dialog is open', async () => {
    expect(await answerBrokenImages('remove')).toBe(false);
  });
});
