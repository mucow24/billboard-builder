import { describe, expect, it, vi } from 'vitest';

import {
  createDefaultProjectDocument,
  createGeneratorItem,
  createImageItem,
} from '../document/documentDefaults';
import { normalizeProjectDocument } from '../document/documentNormalizer';
import { serializeProjectDocument } from '../document/documentSchema';
import { freshIndexedDbPerTest } from '../../test/fakeIndexedDb';
import { CanvasPersistenceService } from './canvasPersistenceService';
import { IndexedDbCanvasStore, type RawCanvasStore } from './indexedDbCanvasStore';
import { CANVAS_STORE_NAME, runTransaction } from './indexedDbEditorDatabase';

/**
 * A store whose working copy is what `read` returns. It sets nothing aside:
 * the tests of that use IndexedDB.
 */
function createMockStore({
  read = async () => null,
  ...overrides
}: Partial<Omit<RawCanvasStore, 'readWorkingCopy'>> & {
  read?: () => Promise<string | null>;
} = {}): RawCanvasStore {
  return {
    readWorkingCopy: async (parse) => {
      const raw = await read();
      return raw === null ? { kind: 'none' } : { kind: 'ok', value: parse(raw) };
    },
    write: vi.fn().mockResolvedValue(undefined),
    readDocumentId: vi.fn().mockResolvedValue(null),
    ...overrides,
  };
}

describe('CanvasPersistenceService', () => {
  it('round-trips a persisted canvas document', async () => {
    let serializedDocument: string | null = null;
    const store = createMockStore({
      read: async () => serializedDocument,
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
      read: async () => serializedDocument,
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
      saturation: 30,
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

  describe('a working copy that cannot be read', () => {
    freshIndexedDbPerTest();

    /** Every record of the `canvas` store, by key. */
    async function readCanvasStore(): Promise<Record<string, unknown>> {
      return runTransaction<Record<string, unknown>>(CANVAS_STORE_NAME, 'readonly', (store) => {
        const keys = store.getAllKeys();
        const values = store.getAll();
        return () =>
          Object.fromEntries(keys.result.map((key, index) => [String(key), values.result[index]]));
      });
    }

    it('is set aside with the id of its library document, and nothing is stored in its place', async () => {
      await new IndexedDbCanvasStore().write('{oops', 'document-1');
      const service = new CanvasPersistenceService(new IndexedDbCanvasStore());
      const onSetAside = vi.fn();

      await expect(service.load(onSetAside)).resolves.toBeNull();

      expect(onSetAside).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ source: 'working-copy', documentId: 'document-1' }),
      );
      const stored = Object.entries(await readCanvasStore());
      expect(stored).toEqual([
        [
          expect.stringMatching(/^unreadable:/),
          expect.objectContaining({ source: 'working-copy', raw: '{oops', documentId: 'document-1' }),
        ],
      ]);
      // Nothing is loaded and no id stays behind, so the editor starts blank
      // as a new document, and its autosave cannot be taken for the old one.
      await expect(service.loadDocumentId()).resolves.toBeNull();
    });

    it('is set aside when it is JSON that is not a document, and a later start finds nothing to read', async () => {
      await new IndexedDbCanvasStore().write('{"nodes":"no"}', 'document-1');
      const service = new CanvasPersistenceService(new IndexedDbCanvasStore());

      await expect(service.load()).resolves.toBeNull();
      await expect(service.load()).resolves.toBeNull();

      const records = Object.values(await readCanvasStore());
      expect(records).toEqual([expect.objectContaining({ raw: '{"nodes":"no"}' })]);
    });
  });

  it('opens a saved canvas whose generator count was stored as a decimal, rounded, and keeps it stored', async () => {
    const layer = createGeneratorItem('bands', 1024, 1024);
    const saved = JSON.parse(
      serializeProjectDocument({ ...createDefaultProjectDocument(), nodes: [layer] }),
    );
    saved.nodes[0].generatorParams.stripeCount = 5.5;
    const store = createMockStore({ read: async () => JSON.stringify(saved) });
    const service = new CanvasPersistenceService(store);

    const loaded = await service.load();

    expect(loaded?.nodes[0]).toMatchObject({
      kind: 'generator',
      generatorParams: { generatorType: 'bands', stripeCount: 6 },
    });
  });
});
