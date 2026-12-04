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
  it('tries the shown broken images once more, and says whether there were any', async () => {
    broken.add('/a.png').add('/c.png').add('/hidden.png');
    const document = documentOf([
      image('Logo', '/a.png'),
      image('Photo', '/b.png'),
      createGroupNode([image('Badge', '/c.png')]),
      image('Old', '/hidden.png', true),
    ]);
    expect(await retryBrokenImages(document)).toBe(true);
    expect(retryImages).toHaveBeenCalledWith(['/a.png', '/c.png']);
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
    expect(await askToRemoveBrokenImages(document, vi.fn())).toBe(false);
    expect(request()).toBeNull();
  });

  it('opens the dialog with the shown broken images, in layer order', async () => {
    broken.add('/a.png').add('/c.png');
    const document = documentOf([image('Logo', '/a.png'), image('Photo', '/b.png'), createGroupNode([image('Badge', '/c.png')])]);
    expect(await askToRemoveBrokenImages(document, vi.fn())).toBe(true);
    expect(request()).toMatchObject({ images: [{ id: 'Logo', name: 'Logo' }, { id: 'Badge', name: 'Badge' }], hiddenCount: 0 });
  });

  it('tries the hidden images first, and counts those that are broken without naming them', async () => {
    broken.add('/a.png');
    vi.mocked(retryImages).mockImplementation(async () => {
      broken.add('/hidden.png');
    });
    const document = documentOf([image('Logo', '/a.png'), image('Old', '/hidden.png', true), image('Fine', '/f.png', true)]);
    await askToRemoveBrokenImages(document, vi.fn());
    expect(retryImages).toHaveBeenCalledWith(['/hidden.png', '/f.png']);
    expect(request()).toMatchObject({ images: [{ id: 'Logo', name: 'Logo' }], hiddenCount: 1 });
  });
});

describe('answerBrokenImages', () => {
  function openDialog(exportAgain = vi.fn(async () => true)) {
    broken.add('/a.png').add('/c.png').add('/hidden.png');
    const document = documentOf([
      image('Logo', '/a.png'),
      image('Photo', '/b.png'),
      image('Badge', '/c.png'),
      image('Old', '/hidden.png', true),
    ]);
    useEditorStore.getState().loadDocument(document);
    return { exportAgain, opened: askToRemoveBrokenImages(document, exportAgain) };
  }

  it('removes the shown broken images in one undo step, then runs the export asked for', async () => {
    const { exportAgain, opened } = openDialog();
    await opened;
    expect(await answerBrokenImages('remove')).toBe(true);
    expect(request()).toBeNull();
    expect(layerNames()).toEqual(['Photo', 'Old']);
    expect(exportAgain).toHaveBeenCalledTimes(1);
    useEditorStore.getState().undo();
    expect(layerNames()).toEqual(['Logo', 'Photo', 'Badge', 'Old']);
  });

  it('removes nothing on cancel, and selects the broken images', async () => {
    const { exportAgain, opened } = openDialog();
    await opened;
    expect(await answerBrokenImages('cancel')).toBe(false);
    expect(request()).toBeNull();
    expect(layerNames()).toEqual(['Logo', 'Photo', 'Badge', 'Old']);
    expect(editor().session.selectedNodeIds).toEqual(['Logo', 'Badge']);
    expect(exportAgain).not.toHaveBeenCalled();
  });

  it('does nothing when no dialog is open', async () => {
    expect(await answerBrokenImages('remove')).toBe(false);
  });
});
