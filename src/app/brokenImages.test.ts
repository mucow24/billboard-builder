import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createDefaultProjectDocument, createImageItem } from '../editor/document/documentDefaults';
import type { CanvasNode, ProjectDocument } from '../editor/document/documentTypes';
import { createGroupNode } from '../editor/document/sceneGraph';
import { isImageBroken } from '../editor/rendering/stage/items/imageStore';
import { brokenImageNames, refuseBrokenImages } from './brokenImages';

vi.mock(import('../editor/rendering/stage/items/imageStore'), async (importOriginal) => ({
  ...(await importOriginal()),
  isImageBroken: vi.fn(),
}));

const broken = new Set<string>();
beforeEach(() => {
  broken.clear();
  vi.mocked(isImageBroken).mockImplementation((src) => broken.has(src));
});

const image = (name: string, src: string, hidden = false) =>
  ({ ...createImageItem({ src, mimeType: 'image/png', originalWidth: 10, originalHeight: 10, name }), hidden });

function documentOf(nodes: CanvasNode[]): ProjectDocument {
  return { ...createDefaultProjectDocument(), nodes };
}

describe('brokenImageNames', () => {
  it('names the shown images that could not be loaded, in layer order', () => {
    broken.add('/a.png').add('/c.png');
    const document = documentOf([image('Logo', '/a.png'), image('Photo', '/b.png'), createGroupNode([image('Badge', '/c.png')])]);
    expect(brokenImageNames(document)).toEqual(['Logo', 'Badge']);
  });

  it('leaves out a hidden image, which no export draws', () => {
    broken.add('/a.png');
    expect(brokenImageNames(documentOf([image('Logo', '/a.png', true)]))).toEqual([]);
  });
});

describe('refuseBrokenImages', () => {
  it('lets a document whose images all loaded through', () => {
    expect(() => refuseBrokenImages(documentOf([image('Logo', '/a.png')]))).not.toThrow();
  });

  it('refuses with the names and what to do', () => {
    broken.add('/a.png');
    expect(() => refuseBrokenImages(documentOf([image('Logo', '/a.png')]))).toThrow(
      'An image could not be loaded: “Logo”. Replace or delete it, then export again.',
    );
    broken.add('/b.png');
    expect(() => refuseBrokenImages(documentOf([image('Logo', '/a.png'), image('Photo', '/b.png')]))).toThrow(
      'Some images could not be loaded: “Logo”, “Photo”. Replace or delete them, then export again.',
    );
  });
});
