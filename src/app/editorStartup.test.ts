import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { RENDERER_WAIT_MS, runEditorStartup, type EditorStartupDeps } from './editorStartup';
import {
  DEFAULT_FONT_FAMILY,
  createDefaultProjectDocument,
  createRectangleItem,
  createTextItem,
} from '../editor/document/documentDefaults';
import type { ProjectDocument, UploadedFont } from '../editor/document/documentTypes';
import type { FontLoadOptions } from '../editor/fonts/browserFontLoader';
import { parseFontSourceName } from '../editor/fonts/fontModel';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Lets every promise continuation that is ready to run do so. */
async function settle() {
  for (let turn = 0; turn < 10; turn += 1) {
    await Promise.resolve();
  }
}

function bundledFont(family: string): UploadedFont {
  return {
    family,
    sourceName: `${family.replace(/ /g, '')}-Regular.ttf`,
    weight: '400',
    style: 'normal',
    kind: 'bundled',
  };
}

function savedCanvasSetIn(...families: string[]): ProjectDocument {
  return {
    ...createDefaultProjectDocument(),
    nodes: [
      createRectangleItem({ id: 'saved-rectangle' }),
      ...families.map((fontFamily, index) => createTextItem({ id: `saved-text-${index}`, fontFamily })),
    ],
    fonts: [{ family: 'Poster Sans', sourceName: 'PosterSans-Regular.ttf', kind: 'uploaded' }],
  };
}

/** A startup run whose every step finishes only when the test says so. */
function startStartup(overrides: Partial<EditorStartupDeps> = {}) {
  const events: string[] = [];
  const savedCanvas = deferred<ProjectDocument | null>();
  const firstFonts = deferred<void>();
  const allFonts = deferred<UploadedFont[]>();
  const uploadedFonts = deferred<void>();
  const renderer = deferred<void>();
  let fontOptions: FontLoadOptions | undefined;
  let cancelled = false;

  const finished = runEditorStartup({
    loadSavedCanvas: () => savedCanvas.promise,
    loadBundledFonts: (options) => {
      fontOptions = options;
      events.push(`load bundled fonts, first: ${[...(options.first ?? [])].join(', ') || 'none'}`);
      return { first: firstFonts.promise, all: allFonts.promise };
    },
    restoreUploadedFonts: (references) => {
      events.push(`restore uploaded fonts: ${references.map((font) => font.family).join(', ')}`);
      return uploadedFonts.promise;
    },
    // The library and the set-aside list are in place at once unless a test says otherwise.
    loadLibrarySession: () => Promise.resolve(),
    loadSetAside: () => Promise.resolve(),
    onSavedCanvasReadFailed: () => events.push('saved canvas read failed'),
    listAvailableFont: (font) => events.push(`register ${font.family}`),
    loadDocument: (document) => events.push(`load document with ${document.nodes.length} nodes`),
    onCanvasReady: () => events.push('canvas ready'),
    onFontsReady: () => events.push('fonts ready'),
    rendererStarted: () => renderer.promise,
    isCancelled: () => cancelled,
    ...overrides,
  });

  return {
    events,
    finished,
    savedCanvas,
    firstFonts,
    allFonts,
    uploadedFonts,
    renderer,
    /** What the other bundled fonts wait for once the first ones are in (`FontLoadOptions.othersAfter`). */
    othersAfter: () => fontOptions?.othersAfter?.(),
    familyLoaded: (...fonts: UploadedFont[]) => fontOptions?.onFamilyLoaded?.(fonts),
    cancel: () => {
      cancelled = true;
    },
  };
}

describe('runEditorStartup', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('reads the saved canvas before it asks for any font, and asks for the fonts of its text first', async () => {
    const startup = startStartup();
    await settle();
    expect(startup.events).toEqual([]);

    startup.savedCanvas.resolve(savedCanvasSetIn('Barlow', 'Arial', 'Barlow'));
    await settle();

    expect(startup.events).toEqual([
      'load bundled fonts, first: Barlow, Arial',
      'restore uploaded fonts: Poster Sans',
    ]);
  });

  it('asks for the emoji fallback first too when the text of the saved canvas has emoji', async () => {
    const savedCanvas = savedCanvasSetIn('Barlow', 'Arial');
    savedCanvas.nodes = savedCanvas.nodes.map((node) =>
      node.id === 'saved-text-1' && node.kind === 'text'
        ? { ...node, text: `Grand opening ${String.fromCodePoint(0x1f389)}` }
        : node,
    );
    const startup = startStartup();
    startup.savedCanvas.resolve(savedCanvas);
    await settle();

    expect(startup.events[0]).toBe('load bundled fonts, first: Barlow, Arial, Noto Emoji');
  });

  it('asks first for the bundled fonts the saved canvas references too: the heavier weight its bold text is drawn in', async () => {
    const savedCanvas = savedCanvasSetIn('Barlow Light');
    savedCanvas.fonts.push(
      { family: 'Barlow Light', sourceName: 'BarlowLight-Regular.ttf', kind: 'bundled' },
      { family: 'Barlow SemiBold', sourceName: 'BarlowSemiBold-Regular.ttf', kind: 'bundled' },
    );
    const startup = startStartup();
    startup.savedCanvas.resolve(savedCanvas);
    await settle();

    expect(startup.events[0]).toBe('load bundled fonts, first: Barlow Light, Barlow SemiBold, Barlow');
  });

  it('has a bundled file for the default font of new text, which is its regular face', () => {
    expect(existsSync(resolve('src/assets/fonts/Barlow-Regular.ttf'))).toBe(true);
    expect(parseFontSourceName('Barlow-Regular.ttf')).toEqual({
      family: DEFAULT_FONT_FAMILY,
      sourceName: 'Barlow-Regular.ttf',
      weight: '400',
      style: 'normal',
    });
  });

  it('asks first for the default font of new text too, which the canvas need not use', async () => {
    const startup = startStartup();
    startup.savedCanvas.resolve(savedCanvasSetIn('Cal Sans', 'Arial'));
    await settle();

    expect(startup.events[0]).toBe('load bundled fonts, first: Cal Sans, Arial, Barlow');
  });

  it('puts the saved canvas in the editor only once its bundled and uploaded fonts are registered', async () => {
    const startup = startStartup();
    startup.savedCanvas.resolve(savedCanvasSetIn('Barlow'));
    await settle();
    startup.events.length = 0;

    startup.familyLoaded(bundledFont('Barlow'));
    startup.firstFonts.resolve();
    await settle();
    // Its uploaded font is still on the way.
    expect(startup.events).toEqual(['register Barlow']);

    startup.uploadedFonts.resolve();
    await settle();
    expect(startup.events).toEqual(['register Barlow', 'load document with 2 nodes', 'canvas ready']);
  });

  it('does not wait for the uploaded fonts while the bundled fonts of the canvas are still loading', async () => {
    const startup = startStartup();
    startup.savedCanvas.resolve(savedCanvasSetIn('Barlow'));
    await settle();
    startup.events.length = 0;

    startup.uploadedFonts.resolve();
    await settle();
    expect(startup.events).toEqual([]);

    startup.firstFonts.resolve();
    await settle();
    expect(startup.events).toEqual(['load document with 2 nodes', 'canvas ready']);
  });

  it('reports the canvas ready without waiting for the other bundled fonts, which register as they arrive', async () => {
    const startup = startStartup();
    startup.savedCanvas.resolve(savedCanvasSetIn('Barlow'));
    startup.firstFonts.resolve();
    startup.uploadedFonts.resolve();
    await settle();
    expect(startup.events.at(-1)).toBe('canvas ready');
    startup.events.length = 0;

    startup.familyLoaded(bundledFont('Arizonia'));
    startup.familyLoaded(bundledFont('Cal Sans'), { ...bundledFont('Cal Sans'), weight: '700' });
    expect(startup.events).toEqual(['register Arizonia', 'register Cal Sans', 'register Cal Sans']);

    await settle();
    expect(startup.events).not.toContain('fonts ready');

    startup.allFonts.resolve([]);
    await startup.finished;
    expect(startup.events.at(-1)).toBe('fonts ready');
  });

  // B5: on a slow network the renderer's code arrived 3 to 5 s late when it
  // shared the network with the 17 MB of background fonts (deployed site,
  // 150 ms latency and 9 Mbit/s; 0.4 s once they waited for it).
  describe('the other bundled fonts', () => {
    // The renderer starts only once the canvas is shown, which waits for
    // these: they must not wait for it.
    it('leave the fonts of the open document first, without waiting for the renderer', async () => {
      const startup = startStartup();
      startup.savedCanvas.resolve(savedCanvasSetIn('Arizonia'));
      startup.firstFonts.resolve();
      startup.uploadedFonts.resolve();
      await settle();

      expect(startup.events).toEqual([
        'load bundled fonts, first: Arizonia, Barlow',
        'restore uploaded fonts: Poster Sans',
        'load document with 2 nodes',
        'canvas ready',
      ]);
    });

    it('wait for the renderer to start', async () => {
      const startup = startStartup();
      startup.savedCanvas.resolve(null);
      await settle();
      let started = false;
      const othersStarting = Promise.resolve(startup.othersAfter()).then(() => {
        started = true;
      });
      await settle();
      expect(started).toBe(false);

      startup.renderer.resolve();
      await settle();
      expect(started).toBe(true);
      await othersStarting;
    });

    it('wait at most RENDERER_WAIT_MS for it, so that fonts arrive where no renderer starts', async () => {
      vi.useFakeTimers();
      try {
        const startup = startStartup();
        startup.savedCanvas.resolve(null);
        await settle();
        let started = false;
        const othersStarting = Promise.resolve(startup.othersAfter()).then(() => {
          started = true;
        });
        await vi.advanceTimersByTimeAsync(RENDERER_WAIT_MS - 1);
        expect(started).toBe(false);

        await vi.advanceTimersByTimeAsync(1);
        expect(started).toBe(true);
        await othersStarting;
      } finally {
        vi.useRealTimers();
      }
    });
  });

  it('starts with an empty canvas when nothing is saved: no document is loaded and only the default font goes first', async () => {
    const startup = startStartup();
    startup.savedCanvas.resolve(null);
    startup.firstFonts.resolve();
    await settle();

    expect(startup.events).toEqual(['load bundled fonts, first: Barlow', 'canvas ready']);
  });

  // New text is set in it: drawn before it arrived, the text would be laid out
  // in a fallback font, and again once it did.
  it('holds the editor back until the default font of new text is in, even when nothing is saved', async () => {
    const startup = startStartup();
    startup.savedCanvas.resolve(null);
    await settle();
    expect(startup.events).toEqual(['load bundled fonts, first: Barlow']);

    startup.familyLoaded(bundledFont('Barlow'));
    startup.firstFonts.resolve();
    await settle();
    expect(startup.events).toEqual(['load bundled fonts, first: Barlow', 'register Barlow', 'canvas ready']);
  });

  it('starts with an empty canvas, and says so, when storage fails to read the saved one', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const startup = startStartup();
    startup.savedCanvas.reject(new Error('storage is unavailable'));
    startup.firstFonts.resolve();
    startup.allFonts.resolve([]);
    await startup.finished;

    // Reported before the editor appears: it must not autosave over what may still be stored.
    expect(startup.events).toEqual([
      'saved canvas read failed',
      'load bundled fonts, first: Barlow',
      'canvas ready',
      'fonts ready',
    ]);
    expect(warn).toHaveBeenCalled();
  });

  it('does not report a failed read for a run that was cancelled meanwhile', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const startup = startStartup();
    startup.cancel();
    startup.savedCanvas.reject(new Error('storage is unavailable'));
    await startup.finished;

    expect(startup.events).toEqual([]);
  });

  describe('what is set aside', () => {
    function startStartupWithSetAside() {
      const setAside = deferred<void>();
      const startup = startStartup({
        loadSetAside: () => {
          startup.events.push('list set aside');
          return setAside.promise;
        },
      });
      return { startup, setAside };
    }

    it('is listed once the saved canvas was read, which may set it aside, and holds the editor back till then', async () => {
      const { startup, setAside } = startStartupWithSetAside();
      await settle();
      expect(startup.events).toEqual([]);

      startup.savedCanvas.resolve(null);
      startup.firstFonts.resolve();
      await settle();
      expect(startup.events).toEqual(['load bundled fonts, first: Barlow', 'list set aside']);

      setAside.resolve();
      await settle();
      expect(startup.events.at(-1)).toBe('canvas ready');
    });

    it('does not keep the editor from starting when it cannot be listed', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const { startup, setAside } = startStartupWithSetAside();
      startup.savedCanvas.resolve(null);
      startup.firstFonts.resolve();
      setAside.reject(new Error('database gone'));
      await settle();

      expect(startup.events.at(-1)).toBe('canvas ready');
      expect(warn).toHaveBeenCalled();
    });
  });

  it('still shows the saved canvas when its uploaded fonts cannot be restored', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const startup = startStartup();
    startup.savedCanvas.resolve(savedCanvasSetIn());
    startup.firstFonts.resolve();
    startup.uploadedFonts.reject(new Error('storage is unavailable'));
    await settle();

    expect(startup.events.slice(-2)).toEqual(['load document with 1 nodes', 'canvas ready']);
    expect(warn).toHaveBeenCalled();
  });

  it('leaves the editor alone once it has been cancelled', async () => {
    const startup = startStartup();
    startup.savedCanvas.resolve(savedCanvasSetIn('Barlow'));
    await settle();
    startup.events.length = 0;

    startup.cancel();
    startup.familyLoaded(bundledFont('Barlow'));
    startup.firstFonts.resolve();
    startup.uploadedFonts.resolve();
    startup.allFonts.resolve([]);
    await startup.finished;

    expect(startup.events).toEqual([]);
  });

  it('does not ask for fonts when cancelled while the saved canvas was being read', async () => {
    const startup = startStartup();
    startup.cancel();
    startup.savedCanvas.resolve(savedCanvasSetIn('Barlow'));
    await startup.finished;

    expect(startup.events).toEqual([]);
  });

  describe('the document library', () => {
    /** A startup whose library is read only when the test says so. */
    function startStartupWithLibrary() {
      const library = deferred<void>();
      const startup = startStartup({
        loadLibrarySession: (hasSavedCanvas) => {
          startup.events.push(`read library, saved canvas: ${hasSavedCanvas ? 'yes' : 'no'}`);
          return library.promise;
        },
      });
      return { startup, library };
    }

    it('is read once the saved canvas is, at the same time as its fonts', async () => {
      const { startup } = startStartupWithLibrary();
      await settle();
      expect(startup.events).toEqual([]);

      startup.savedCanvas.resolve(savedCanvasSetIn('Barlow'));
      await settle();

      // Asked for with the fonts still on the way: neither waits for the other.
      expect(startup.events).toEqual([
        'load bundled fonts, first: Barlow',
        'restore uploaded fonts: Poster Sans',
        'read library, saved canvas: yes',
      ]);
    });

    it('is told when there is no saved canvas', async () => {
      const { startup } = startStartupWithLibrary();
      startup.savedCanvas.resolve(null);
      await settle();

      expect(startup.events).toContain('read library, saved canvas: no');
    });

    // The editor autosaves, and prunes stored fonts, from its first render.
    it('holds the editor back until it has been read', async () => {
      const { startup, library } = startStartupWithLibrary();
      startup.savedCanvas.resolve(savedCanvasSetIn('Barlow'));
      startup.firstFonts.resolve();
      startup.uploadedFonts.resolve();
      await settle();
      expect(startup.events).not.toContain('canvas ready');

      library.resolve();
      await settle();
      expect(startup.events.slice(-2)).toEqual(['load document with 2 nodes', 'canvas ready']);
    });

    it('does not keep the editor from starting when it cannot be read', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const { startup, library } = startStartupWithLibrary();
      startup.savedCanvas.resolve(savedCanvasSetIn('Barlow'));
      startup.firstFonts.resolve();
      startup.uploadedFonts.resolve();
      library.reject(new Error('database gone'));
      await settle();

      expect(startup.events.slice(-2)).toEqual(['load document with 2 nodes', 'canvas ready']);
      expect(warn).toHaveBeenCalled();
    });
  });
});
