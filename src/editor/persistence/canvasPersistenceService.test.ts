import { describe, expect, it, vi } from 'vitest';

import {
  createDefaultProjectDocument,
  createGeneratorItem,
  createImageItem,
} from '../document/documentDefaults';
import { normalizeProjectDocument } from '../document/documentNormalizer';
import { serializeProjectDocument } from '../document/documentSchema';
import { CanvasPersistenceService } from './canvasPersistenceService';
import type { RawCanvasStore } from './indexedDbCanvasStore';

function createMockStore(overrides: Partial<RawCanvasStore> = {}): RawCanvasStore {
  return {
    read: vi.fn().mockResolvedValue(null),
    write: vi.fn().mockResolvedValue(undefined),
    readDocumentId: vi.fn().mockResolvedValue(null),
    clear: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

describe('CanvasPersistenceService', () => {
  it('round-trips a persisted canvas document', async () => {
    let serializedDocument: string | null = null;
    const store = createMockStore({
      read: vi.fn().mockImplementation(async () => serializedDocument),
      write: vi.fn().mockImplementation(async (value: string) => {
        serializedDocument = value;
      }),
    });
    const service = new CanvasPersistenceService(store);
    const projectDocument = createDefaultProjectDocument();

    const expectedDocument = normalizeProjectDocument(projectDocument);

    await service.save(projectDocument, 'document-1');

    await expect(service.load()).resolves.toEqual(expectedDocument);
    expect(store.write).toHaveBeenCalledWith(expect.any(String), 'document-1');
  });


  it('round-trips persisted image adjustments through the autosave store', async () => {
    let serializedDocument: string | null = null;
    const store = createMockStore({
      read: vi.fn().mockImplementation(async () => serializedDocument),
      write: vi.fn().mockImplementation(async (value: string) => {
        serializedDocument = value;
      }),
    });
    const service = new CanvasPersistenceService(store);
    const image = createImageItem({
      src: 'data:image/png;base64,AAA',
      mimeType: 'image/png',
      originalWidth: 40,
      originalHeight: 20,
    });
    image.adjustments = {
      brightness: 180,
      contrast: 25,
      tintColor: '#abcdef',
      tintStrength: 40,
    };
    image.crop = {
      x: 6,
      y: 4,
      width: 28,
      height: 12,
    };

    await service.save(
      {
        ...createDefaultProjectDocument(),
        nodes: [image],
      },
      'document-1',
    );

    await expect(service.load()).resolves.toMatchObject({
      nodes: [
        {
          kind: 'image',
          crop: {
            x: 6,
            y: 4,
            width: 28,
            height: 12,
          },
          adjustments: {
            brightness: 180,
            contrast: 25,
            tintColor: '#abcdef',
            tintStrength: 40,
          },
        },
      ],
    });
  });

  it('clears invalid persisted payloads instead of throwing', async () => {
    const store = createMockStore({
      read: vi.fn().mockResolvedValue('{oops'),
      clear: vi.fn().mockResolvedValue(undefined),
    });
    const service = new CanvasPersistenceService(store);

    await expect(service.load()).resolves.toBeNull();
    expect(store.clear).toHaveBeenCalledOnce();
  });

  it('opens a saved canvas whose generator count was stored as a decimal, rounded, and keeps it stored', async () => {
    const layer = createGeneratorItem('bands', 1024, 1024);
    const saved = JSON.parse(
      serializeProjectDocument({ ...createDefaultProjectDocument(), nodes: [layer] }),
    );
    saved.nodes[0].generatorParams.stripeCount = 5.5;
    const store = createMockStore({ read: vi.fn().mockResolvedValue(JSON.stringify(saved)) });
    const service = new CanvasPersistenceService(store);

    const loaded = await service.load();

    expect(loaded?.nodes[0]).toMatchObject({
      kind: 'generator',
      generatorParams: { generatorType: 'bands', stripeCount: 6 },
    });
    expect(store.clear).not.toHaveBeenCalled();
  });

  it('clears persisted state on request', async () => {
    const store = createMockStore({
      clear: vi.fn().mockResolvedValue(undefined),
    });
    const service = new CanvasPersistenceService(store);

    await service.clear();

    expect(store.clear).toHaveBeenCalledOnce();
  });
});
