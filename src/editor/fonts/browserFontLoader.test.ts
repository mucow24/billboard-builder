import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { PersistedUploadedFont } from './fontModel';
import {
  failedFonts,
  getFontRegistrationCount,
  loadingBundledFamilies,
  registeredFonts,
  subscribeToFonts,
} from './fontRegistry';
import {
  loadBundledFonts,
  loadFontEntriesInStages,
  registerFontFile,
  registerUploadedFontBytes,
} from './browserFontLoader';

/** Loads the entries in one go: the fonts that loaded, in entry order. */
function loadFontEntries(fontEntries: Array<[string, string]>) {
  return loadFontEntriesInStages(fontEntries).all;
}

/** Font loads a test wants to finish or fail by hand, keyed by source URL. */
const pendingLoads = new Map<string, { finish: () => void; fail: (reason: Error) => void }>();

/** Source URLs whose next load fails as a dropped request does, and whose loads after that succeed. */
const failingOnce = new Set<string>();

/** Source URLs whose every load fails as a dropped request does, with how many loads were tried. */
const failingAlways = new Map<string, number>();

class MockFontFace {
  family: string;
  source: string | ArrayBuffer;
  descriptors?: FontFaceDescriptors;

  constructor(family: string, source: string | ArrayBuffer, descriptors?: FontFaceDescriptors) {
    this.family = family;
    this.source = source;
    this.descriptors = descriptors;
  }

  async load() {
    if (this.family.includes('Broken')) {
      throw new Error('Failed to load font');
    }
    const always = [...failingAlways.keys()].find((url) => typeof this.source === 'string' && this.source.includes(url));
    if (always) {
      failingAlways.set(always, (failingAlways.get(always) ?? 0) + 1);
      throw new DOMException('A network error occurred.', 'NetworkError');
    }
    const failing = [...failingOnce].find((url) => typeof this.source === 'string' && this.source.includes(url));
    if (failing) {
      failingOnce.delete(failing);
      throw new DOMException('A network error occurred.', 'NetworkError');
    }
    if (typeof this.source === 'string' && this.source.includes('/deferred/')) {
      const source = this.source;
      await new Promise<void>((finish, fail) => pendingLoads.set(source, { finish, fail }));
    }
    return this;
  }
}

/** The `source` each registered FontFace was constructed with, in registration order. */
function registeredFontSources(): Array<string | ArrayBuffer> {
  return vi
    .mocked(document.fonts.add)
    .mock.calls.map(([fontFace]) => (fontFace as unknown as MockFontFace).source);
}

describe('browser font loader', () => {
  beforeEach(() => {
    vi.stubGlobal('FontFace', MockFontFace);
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: {
        add: vi.fn(),
      },
    });
  });

  it('loads bundled startup fonts from src/assets/fonts with bundled provenance', async () => {
    const fonts = await loadBundledFonts().all;

    expect(fonts.length).toBeGreaterThan(0);
    expect(fonts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          family: 'Arizonia',
          sourceName: 'Arizonia-Regular.ttf',
          weight: '400',
          style: 'normal',
          kind: 'bundled',
        }),
      ])
    );
  });

  // StrictMode runs startup twice in development: the second load of each file is not a second face.
  it('registers a bundled file loaded twice, at once or later, as one entry and one face', async () => {
    const entries: Array<[string, string]> = [['/fonts/Twice-Regular.ttf', '/fonts/Twice-Regular.ttf']];

    const [first, second] = await Promise.all([loadFontEntries(entries), loadFontEntries(entries)]);
    const again = await loadFontEntries(entries);

    expect(registeredFonts().map((font) => font.sourceName)).toEqual(['Twice-Regular.ttf']);
    expect(document.fonts.add).toHaveBeenCalledTimes(1);
    expect(second).toEqual(first);
    expect(again[0]).toBe(first[0]);
  });

  it('registers the same imported bytes once, and a changed file of the same name anew', async () => {
    const record = (bytes: number[]): PersistedUploadedFont => ({
      family: 'Once Sans',
      sourceName: 'OnceSans-Regular.ttf',
      weight: '400',
      style: 'normal',
      kind: 'uploaded',
      bytes: new Uint8Array(bytes).buffer,
    });

    const font = await registerUploadedFontBytes(record([1, 2, 3]));
    expect(await registerUploadedFontBytes(record([1, 2, 3]))).toBe(font);
    expect(registeredFonts()).toHaveLength(1);
    expect(document.fonts.add).toHaveBeenCalledTimes(1);

    // Imported again after a change: the browser draws with the newer face, as it always has.
    await registerUploadedFontBytes(record([1, 2, 4]));
    expect(registeredFonts()).toHaveLength(2);
    expect(document.fonts.add).toHaveBeenCalledTimes(2);
  });

  it('loads the bundled fonts in filename order', async () => {
    const sourceNames = (await loadBundledFonts().all).map((font) => font.sourceName);

    // Of two files with the same family, weight and style, the later entry is the
    // one text renders with, so the order must not change between builds.
    expect(sourceNames).toEqual([...sourceNames].sort());
  });

  it('keeps loading valid bundled fonts when one source fails', async () => {
    // The production code intentionally console.warn's when a font fails to
    // load; silence it here so this success-path test doesn't pollute stderr.
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const fonts = await loadFontEntries([
        ['src/assets/fonts/Good-One.ttf', '/fonts/good-one.ttf'],
        ['src/assets/fonts/Broken-One.ttf', '/fonts/broken-one.ttf'],
      ]);

      expect(fonts).toEqual([
        {
          family: 'Good One',
          sourceName: 'Good-One.ttf',
          weight: '400',
          style: 'normal',
          kind: 'bundled',
        },
      ]);
      expect(warnSpy).toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('loads a bundled font whose file name contains parentheses', async () => {
    const fonts = await loadFontEntries([
      [
        '../../assets/fonts/Elite Hacker (Corroded).ttf',
        '/src/assets/fonts/Elite%20Hacker%20(Corroded).ttf',
      ],
    ]);

    expect(fonts).toEqual([
      {
        family: 'Elite Hacker Corroded',
        sourceName: 'Elite Hacker (Corroded).ttf',
        weight: '400',
        style: 'normal',
        kind: 'bundled',
      },
    ]);
    // The URL must be quoted: in an unquoted CSS url() the parentheses are a
    // syntax error, and a real browser rejects the whole FontFace source.
    expect(registeredFontSources()).toEqual([
      'url("/src/assets/fonts/Elite%20Hacker%20(Corroded).ttf")',
    ]);
  });

  it('escapes quotes, backslashes and line breaks inside the quoted font URL', async () => {
    await loadFontEntries([['src/assets/fonts/Odd-Name.ttf', '/fonts/a"b\\c\nd.ttf']]);

    // String.raw keeps the expectation readable as the literal CSS text.
    expect(registeredFontSources()).toEqual([String.raw`url("/fonts/a\"b\\c\a d.ttf")`]);
  });

  it('uses faces of the emoji fallback family, bundled or uploaded, for no ASCII character', async () => {
    await loadFontEntries([
      ['../../assets/fonts/NotoEmoji-Regular.ttf', '/fonts/NotoEmoji-Regular.ttf'],
      ['../../assets/fonts/Barlow-Regular.ttf', '/fonts/Barlow-Regular.ttf'],
    ]);
    await registerUploadedFontBytes({
      family: 'noto emoji',
      sourceName: 'noto emoji.ttf',
      weight: '400',
      style: 'normal',
      kind: 'uploaded',
      bytes: new Uint8Array([1]).buffer,
    });

    const rangeByFamily = vi
      .mocked(document.fonts.add)
      .mock.calls.map(([fontFace]) => fontFace as unknown as MockFontFace)
      .map((fontFace) => [fontFace.family, fontFace.descriptors?.unicodeRange]);
    expect(rangeByFamily).toEqual(
      expect.arrayContaining([
        ['Noto Emoji', 'U+80-10FFFF'],
        ['Barlow', undefined],
        ['noto emoji', 'U+80-10FFFF'],
      ]),
    );
  });

  it('registers uploaded font files with uploaded provenance', async () => {
    const bytes = new Uint8Array([1, 2, 3]);
    const file = new File([bytes], 'SessionSans-BoldItalic.ttf');
    Object.defineProperty(file, 'arrayBuffer', {
      configurable: true,
      value: async () => bytes.buffer,
    });
    const font = await registerFontFile(file);

    expect(font).toEqual({
      family: 'Session Sans',
      sourceName: 'SessionSans-BoldItalic.ttf',
      weight: '700',
      style: 'italic',
      kind: 'uploaded',
    });
  });

  it('registers a Bold file as its family\'s bold face and as an entry of its own', async () => {
    const bytes = new Uint8Array([1, 2, 3]);
    const file = new File([bytes], 'SessionSans-BoldItalic.ttf');
    Object.defineProperty(file, 'arrayBuffer', { configurable: true, value: async () => bytes.buffer });
    // What is returned, and stored, is the file's own entry.
    expect((await registerFontFile(file)).family).toBe('Session Sans');
    await registerUploadedFontBytes({
      family: 'Stored Sans',
      sourceName: 'StoredSans-Bold.ttf',
      weight: '700',
      style: 'normal',
      kind: 'uploaded',
      bytes: bytes.buffer,
    });

    const faces = vi
      .mocked(document.fonts.add)
      .mock.calls.map(([fontFace]) => fontFace as unknown as MockFontFace)
      .map(({ family, descriptors }) => [family, descriptors?.weight, descriptors?.style]);
    expect(faces).toEqual([
      ['Session Sans', '700', 'italic'],
      ['Session Sans Bold', '400', 'italic'],
      ['Stored Sans', '700', 'normal'],
      ['Stored Sans Bold', '400', 'normal'],
    ]);
  });

  it('registers persisted uploaded font bytes with preserved metadata', async () => {
    const persistedFont: PersistedUploadedFont = {
      family: 'Stored Sans',
      sourceName: 'StoredSans-Regular.ttf',
      weight: '400',
      style: 'normal',
      kind: 'uploaded',
      bytes: new Uint8Array([9, 8, 7]).buffer,
    };

    const font = await registerUploadedFontBytes(persistedFont);

    expect(font).toEqual({
      family: 'Stored Sans',
      sourceName: 'StoredSans-Regular.ttf',
      weight: '400',
      style: 'normal',
      kind: 'uploaded',
    });
  });

  // Text drawn before its font was registered has to be drawn again, and the
  // browser sends no event for a face that joins the font set already loaded.
  it('announces a font once the browser can render with it, and not before', async () => {
    const registeredWhenAnnounced: number[] = [];
    const unsubscribe = subscribeToFonts(() => {
      registeredWhenAnnounced.push(vi.mocked(document.fonts.add).mock.calls.length);
    });
    try {
      const before = getFontRegistrationCount('Announced Sans');
      const bytes = new Uint8Array([1, 2, 3]);
      const file = new File([bytes], 'AnnouncedSans-Regular.ttf');
      Object.defineProperty(file, 'arrayBuffer', { configurable: true, value: async () => bytes.buffer });

      await registerFontFile(file);
      await registerUploadedFontBytes({
        family: 'Announced Sans',
        sourceName: 'AnnouncedSans-Bold.ttf',
        weight: '700',
        style: 'normal',
        kind: 'uploaded',
        bytes: bytes.buffer,
      });
      await loadFontEntries([['src/assets/fonts/AnnouncedSans-Italic.ttf', '/fonts/announced-italic.ttf']]);

      expect(getFontRegistrationCount('Announced Sans')).toBe(before + 3);
      // Each announcement came after its face had been added to document.fonts.
      // The Bold file has two faces, the second for "Announced Sans Bold".
      expect(registeredWhenAnnounced).toEqual([1, 2, 3, 4]);
    } finally {
      unsubscribe();
    }
  });

  it('does not announce a font that failed to load', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await loadFontEntries([['src/assets/fonts/Broken-Announce.ttf', '/fonts/broken-announce.ttf']]);
      expect(getFontRegistrationCount('Broken Announce')).toBe(0);
    } finally {
      warnSpy.mockRestore();
    }
  });

  /** Settle a deferred font load and let the loader carry on from it. */
  async function settleLoad(url: string, outcome: 'finish' | 'fail') {
    // Matched by URL alone, however the loader wrote it into the face's source.
    const pending = [...pendingLoads].find(([source]) => source.includes(url));
    if (!pending) throw new Error(`No pending font load for ${url}`);
    if (outcome === 'finish') {
      pending[1].finish();
    } else {
      pending[1].fail(new Error('Failed to load font'));
    }
    await new Promise((settle) => setTimeout(settle, 0));
  }
  const finishLoad = (url: string) => settleLoad(url, 'finish');
  const failLoad = (url: string) => settleLoad(url, 'fail');

  /** A real Set stands in for the FontFaceSet: same `add`, same insertion-order iteration. */
  function stubFontSet() {
    pendingLoads.clear();
    Object.defineProperty(document, 'fonts', { configurable: true, value: new Set() });
  }

  // "Poster Book.otf" and "Poster Regular.ttf" are two files for one family, weight
  // and style. The browser renders with whichever of their faces was added last.
  const posterEntries: Array<[string, string]> = [
    ['src/assets/fonts/Poster Book.otf', '/deferred/poster-book.otf'],
    ['src/assets/fonts/Poster Regular.ttf', '/deferred/poster-regular.ttf'],
    ['src/assets/fonts/Poster Bold.otf', '/fonts/poster-bold.otf'],
  ];

  describe('loading in stages', () => {
    const sourcesInDocumentFonts = () =>
      [...document.fonts].map((fontFace) => String((fontFace as unknown as MockFontFace).source));

    beforeEach(stubFontSet);

    it('loads the first families alone, and the others once those have loaded or failed', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        let firstSettled = false;
        const loading = loadFontEntriesInStages(
          [
            ['src/assets/fonts/Another-One.ttf', '/fonts/another-one.ttf'],
            ['src/assets/fonts/Broken-Canvas.ttf', '/fonts/broken-canvas.ttf'],
            ['src/assets/fonts/Canvas-One.ttf', '/deferred/canvas-one.ttf'],
          ],
          { first: ['Canvas One', 'Broken Canvas', 'Not Bundled'] },
        );
        const firstObserved = loading.first.then(() => {
          firstSettled = true;
        });
        await new Promise((settle) => setTimeout(settle, 0));

        // "Another One" would be ready at once, but has not been asked for.
        expect(sourcesInDocumentFonts()).toEqual([]);
        expect(firstSettled).toBe(false);

        await finishLoad('/deferred/canvas-one.ttf');
        expect(firstSettled).toBe(true);
        await firstObserved;

        const fonts = await loading.all;
        expect(sourcesInDocumentFonts()).toEqual([
          'url("/deferred/canvas-one.ttf")',
          'url("/fonts/another-one.ttf")',
        ]);
        // In entry order, whichever stage a font loaded in.
        expect(fonts.map((font) => font.sourceName)).toEqual(['Another-One.ttf', 'Canvas-One.ttf']);
      } finally {
        warnSpy.mockRestore();
      }
    });

    it('reports each family once, when all of its files have loaded or failed, in entry order', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        const families: string[][] = [];
        const loading = loadFontEntriesInStages(
          [
            ...posterEntries,
            ['src/assets/fonts/Broken-One.ttf', '/fonts/broken-one.ttf'],
            ['src/assets/fonts/Quick-One.ttf', '/fonts/quick-one.ttf'],
          ],
          { onFamilyLoaded: (fonts) => families.push(fonts.map((font) => font.sourceName)) },
        );
        await new Promise((settle) => setTimeout(settle, 0));
        // A family whose only file failed is reported with nothing in it.
        expect(families).toEqual([[], ['Quick-One.ttf']]);

        await finishLoad('/deferred/poster-regular.ttf');
        // "Poster Bold.otf" is registered, but its family is not complete yet.
        expect(families).toHaveLength(2);

        await finishLoad('/deferred/poster-book.otf');
        await loading.all;
        expect(families).toEqual([
          [],
          ['Quick-One.ttf'],
          ['Poster Book.otf', 'Poster Regular.ttf', 'Poster Bold.otf'],
        ]);
      } finally {
        warnSpy.mockRestore();
      }
    });

    it('has reported the first families by the time the first stage settles', async () => {
      const reported: string[] = [];
      const loading = loadFontEntriesInStages(
        [
          ['src/assets/fonts/Another-One.ttf', '/fonts/another-one.ttf'],
          ['src/assets/fonts/Canvas-One.ttf', '/fonts/canvas-one.ttf'],
        ],
        {
          first: ['Canvas One'],
          onFamilyLoaded: (fonts) => reported.push(...fonts.map((font) => font.family)),
        },
      );

      await loading.first;
      expect(reported).toEqual(['Canvas One']);

      await loading.all;
      expect(reported).toEqual(['Canvas One', 'Another One']);
    });

    // B5: startup holds the background fonts back until the renderer has
    // started, so its code does not share the network with them.
    it('asks for the others only once the first families are in and `othersAfter` has settled', async () => {
      let startOthers!: () => void;
      const othersAfter = vi.fn(() => new Promise<void>((resolve) => (startOthers = resolve)));
      const loading = loadFontEntriesInStages(
        [
          ['src/assets/fonts/Another-One.ttf', '/fonts/another-one.ttf'],
          ['src/assets/fonts/Canvas-One.ttf', '/deferred/canvas-one.ttf'],
        ],
        { first: ['Canvas One'], othersAfter },
      );
      await new Promise((settle) => setTimeout(settle, 0));
      expect(othersAfter).not.toHaveBeenCalled();

      await finishLoad('/deferred/canvas-one.ttf');
      await loading.first;
      await new Promise((settle) => setTimeout(settle, 0));
      expect(othersAfter).toHaveBeenCalledTimes(1);
      expect(sourcesInDocumentFonts()).toEqual(['url("/deferred/canvas-one.ttf")']);

      startOthers();
      await loading.all;
      expect(sourcesInDocumentFonts()).toEqual(['url("/deferred/canvas-one.ttf")', 'url("/fonts/another-one.ttf")']);
    });

    // B43: an export waits for the bundled files still loading, the ones held
    // back until the renderer has started too, and not for one that failed.
    it('counts every file as loading until it settles, held back or not, and a failed one as settled', async () => {
      let startOthers!: () => void;
      const loading = loadFontEntriesInStages(
        [
          ['src/assets/fonts/Another-One.ttf', '/deferred/another-one.ttf'],
          ['src/assets/fonts/Canvas-One.ttf', '/deferred/canvas-one.ttf'],
        ],
        { first: ['Canvas One'], othersAfter: () => new Promise<void>((resolve) => (startOthers = resolve)) },
      );
      expect(loadingBundledFamilies().sort()).toEqual(['Another One', 'Canvas One']);

      await finishLoad('/deferred/canvas-one.ttf');
      await loading.first;
      // Held back, not asked for yet: still loading as an export sees it.
      expect(loadingBundledFamilies()).toEqual(['Another One']);

      startOthers();
      await new Promise((settle) => setTimeout(settle, 0));
      await failLoad('/deferred/another-one.ttf');
      await loading.all;
      expect(loadingBundledFamilies()).toEqual([]);
    });

    it('loads a Bold file first when its "<Family> Bold" entry is needed first', async () => {
      const familiesInDocumentFonts = () =>
        [...document.fonts].map((fontFace) => fontFace.family);
      const loading = loadFontEntriesInStages(
        [
          ['src/assets/fonts/Canvas-One.ttf', '/fonts/canvas-one.ttf'],
          ['src/assets/fonts/Canvas-One-Bold.ttf', '/fonts/canvas-one-bold.ttf'],
        ],
        { first: ['Canvas One Bold'] },
      );

      await loading.first;
      expect(familiesInDocumentFonts()).toEqual(['Canvas One', 'Canvas One Bold']);
      await loading.all;
      expect(familiesInDocumentFonts()).toEqual(['Canvas One', 'Canvas One Bold', 'Canvas One']);
    });

    it('keeps loading when a listener for a loaded family throws', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        const loading = loadFontEntriesInStages(
          [['src/assets/fonts/Quick-One.ttf', '/fonts/quick-one.ttf']],
          {
            onFamilyLoaded: () => {
              throw new Error('listener failed');
            },
          },
        );

        expect((await loading.all).map((font) => font.sourceName)).toEqual(['Quick-One.ttf']);
        expect(warnSpy).toHaveBeenCalledWith('A listener for loaded fonts failed.', expect.any(Error));
      } finally {
        warnSpy.mockRestore();
      }
    });

    // Seen in a proof capture: one request for Barlow-Regular.ttf failed, the
    // file was skipped for the rest of the page, and the browser drew regular
    // Barlow text with the Bold file's 700 face, the nearest weight it had.
    it('retries a bundled file whose request failed once, so that its face is not left out for the page', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        failingOnce.add('/fonts/barlow-regular.ttf');
        await loadFontEntriesInStages(
          [
            ['src/assets/fonts/Barlow-Bold.ttf', '/fonts/barlow-bold.ttf'],
            ['src/assets/fonts/Barlow-Regular.ttf', '/fonts/barlow-regular.ttf'],
          ],
          { first: ['Barlow'] },
        ).first;

        expect(registeredFonts()).toContainEqual(
          expect.objectContaining({ family: 'Barlow', sourceName: 'Barlow-Regular.ttf', weight: '400', style: 'normal' }),
        );
      } finally {
        failingOnce.clear();
        warnSpy.mockRestore();
      }
    });

    it('gives a bundled file whose requests keep failing up after two more tries', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      vi.useFakeTimers();
      try {
        failingAlways.set('/fonts/gone.ttf', 0);
        const loading = loadFontEntriesInStages([['src/assets/fonts/Gone.ttf', '/fonts/gone.ttf']]).all;
        await vi.advanceTimersByTimeAsync(2000);

        expect(await loading).toEqual([]);
        expect(failingAlways.get('/fonts/gone.ttf')).toBe(3);
        // Text in its weight and style is now drawn with another face: the file is missing.
        expect(failedFonts()).toEqual([
          { family: 'Gone', sourceName: 'Gone.ttf', weight: '400', style: 'normal', kind: 'bundled' },
        ]);
        expect(warnSpy).toHaveBeenCalledTimes(1);
      } finally {
        vi.useRealTimers();
        failingAlways.clear();
        warnSpy.mockRestore();
      }
    });
  });

  describe('bundled font registration order', () => {
    /** The entry URL behind each face in `document.fonts`, in the order the faces were added. */
    function urlsInDocumentFonts(entries: Array<[string, string]>): string[] {
      return [...document.fonts].map((fontFace) => {
        const { source } = fontFace as unknown as MockFontFace;
        // Matched by URL alone, however the loader wrote it into the face's source.
        const entry = entries.find(([, url]) => typeof source === 'string' && source.includes(url));
        return entry ? entry[1] : `no entry for ${String(source)}`;
      });
    }

    beforeEach(stubFontSet);

    it('registers a face as soon as it has loaded, without waiting for unrelated fonts', async () => {
      const entries: Array<[string, string]> = [
        ['src/assets/fonts/Slow-One.ttf', '/deferred/slow-one.ttf'],
        ['src/assets/fonts/Quick-One.ttf', '/fonts/quick-one.ttf'],
      ];
      const loading = loadFontEntries(entries);
      await new Promise((settle) => setTimeout(settle, 0));

      // Text can already render with the quick font while the slow one is on its way.
      expect(urlsInDocumentFonts(entries)).toEqual(['/fonts/quick-one.ttf']);

      await finishLoad('/deferred/slow-one.ttf');
      await loading;
      expect(urlsInDocumentFonts(entries)).toEqual(['/fonts/quick-one.ttf', '/deferred/slow-one.ttf']);
    });

    it.each([
      ['the earlier file', ['/deferred/poster-book.otf', '/deferred/poster-regular.ttf']],
      ['the later file', ['/deferred/poster-regular.ttf', '/deferred/poster-book.otf']],
    ])(
      'registers two files for one family, weight and style in entry order when %s finishes loading first',
      async (_finishesFirst, loadOrder) => {
        const loading = loadFontEntries(posterEntries);
        for (const url of loadOrder) {
          await finishLoad(url);
        }
        await loading;

        // "Poster Bold.otf" is a different variant and was ready at once (twice:
        // as Poster's bold face and as "Poster Bold"). The two regular files
        // follow in entry order, so the later entry wins either way.
        expect(urlsInDocumentFonts(posterEntries)).toEqual([
          '/fonts/poster-bold.otf',
          '/fonts/poster-bold.otf',
          '/deferred/poster-book.otf',
          '/deferred/poster-regular.ttf',
        ]);
      },
    );

    it('registers the later file once the earlier file for the same variant has failed to load', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        const loading = loadFontEntries(posterEntries);
        await finishLoad('/deferred/poster-regular.ttf');
        // Loaded, but held back while the earlier file for its variant is still loading.
        expect(urlsInDocumentFonts(posterEntries)).toEqual([
          '/fonts/poster-bold.otf',
          '/fonts/poster-bold.otf',
        ]);

        await failLoad('/deferred/poster-book.otf');
        const fonts = await loading;

        expect(urlsInDocumentFonts(posterEntries)).toEqual([
          '/fonts/poster-bold.otf',
          '/fonts/poster-bold.otf',
          '/deferred/poster-regular.ttf',
        ]);
        expect(fonts.map((font) => font.sourceName)).toEqual(['Poster Regular.ttf', 'Poster Bold.otf']);
        expect(warnSpy).toHaveBeenCalledTimes(1);
        expect(warnSpy).toHaveBeenCalledWith(
          'Skipping bundled font that failed to load.',
          expect.any(Error),
        );
      } finally {
        warnSpy.mockRestore();
      }
    });
  });

  describe('the registry', () => {
    beforeEach(stubFontSet);

    it('lists registered files in the order their faces joined document.fonts, not filename order', async () => {
      const loading = loadFontEntries(posterEntries);
      await new Promise((settle) => setTimeout(settle, 0));
      // Nothing is listed until its face has loaded and been added. The Bold
      // file is listed twice: as Poster's bold face and as "Poster Bold".
      const boldOnly = ['Poster Bold.otf', 'Poster Bold.otf'];
      expect(registeredFonts().map((font) => font.sourceName)).toEqual(boldOnly);

      // The later of the two regular files finishes loading first. It is not
      // listed yet: its face waits for the earlier file's.
      await finishLoad('/deferred/poster-regular.ttf');
      expect(registeredFonts().map((font) => font.sourceName)).toEqual(boldOnly);
      await finishLoad('/deferred/poster-book.otf');
      const fonts = await loading;

      // The loader reports its results in entry (filename) order...
      expect(fonts.map((font) => font.sourceName)).toEqual([
        'Poster Book.otf',
        'Poster Regular.ttf',
        'Poster Bold.otf',
      ]);
      // ...while the registry reports the order the browser matches faces in.
      expect(registeredFonts()).toEqual([
        { family: 'Poster', sourceName: 'Poster Bold.otf', weight: '700', style: 'normal', kind: 'bundled' },
        { family: 'Poster Bold', sourceName: 'Poster Bold.otf', weight: '400', style: 'normal', kind: 'bundled' },
        { family: 'Poster', sourceName: 'Poster Book.otf', weight: '400', style: 'normal', kind: 'bundled' },
        { family: 'Poster', sourceName: 'Poster Regular.ttf', weight: '400', style: 'normal', kind: 'bundled' },
      ]);
    });

    it('lists uploaded fonts after the bundled ones they were registered after', async () => {
      await loadFontEntries([['src/assets/fonts/Good-One.ttf', '/fonts/good-one.ttf']]);
      await registerUploadedFontBytes({
        family: 'Good One',
        sourceName: 'GoodOne-Bold.ttf',
        weight: '700',
        style: 'normal',
        kind: 'uploaded',
        bytes: new Uint8Array([1]).buffer,
      });

      expect(registeredFonts()).toEqual([
        { family: 'Good One', sourceName: 'Good-One.ttf', weight: '400', style: 'normal', kind: 'bundled' },
        { family: 'Good One', sourceName: 'GoodOne-Bold.ttf', weight: '700', style: 'normal', kind: 'uploaded' },
        { family: 'Good One Bold', sourceName: 'GoodOne-Bold.ttf', weight: '400', style: 'normal', kind: 'uploaded' },
      ]);
    });

    it('leaves out fonts that failed to load and faces it did not register', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        document.fonts.add(new MockFontFace('Page Font', '/fonts/page.ttf') as unknown as FontFace);
        await loadFontEntries([
          ['src/assets/fonts/Broken-One.ttf', '/fonts/broken-one.ttf'],
          ['src/assets/fonts/Good-One.ttf', '/fonts/good-one.ttf'],
        ]);

        expect(registeredFonts().map((font) => font.sourceName)).toEqual(['Good-One.ttf']);
      } finally {
        warnSpy.mockRestore();
      }
    });
  });
});
