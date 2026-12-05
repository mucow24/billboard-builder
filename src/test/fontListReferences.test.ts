import { readdirSync } from 'node:fs';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { reduceEditorState } from '../editor/core/editorReducer';
import { createDefaultEditorState, type EditorState } from '../editor/core/editorState';
import { createDefaultProjectDocument, createTextItem } from '../editor/document/documentDefaults';
import type { DocumentFontReference, UploadedFont } from '../editor/document/documentTypes';
import { loadBundledFonts } from '../editor/fonts/browserFontLoader';
import { parseFontSourceName } from '../editor/fonts/fontModel';
import { fontList, listAvailableFont, resetFontRegistry } from '../editor/fonts/fontRegistry';

/*
 * Step IOD/F3 moved the editor's font list from the store to the font
 * registry. It changed where the list comes from, and nothing a saved document
 * references: these tests pin that, against the references recorded in the
 * snapshot when the step was made (each the first file of its family, in
 * filename order).
 */

/** A small seeded generator, so that each load order is the same on every run. */
function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
}

/**
 * Loads every bundled file, each face taking a seeded time of its own, and
 * lists each family as startup does when it has loaded. Returns the files in
 * the order startup listed them.
 */
async function loadEveryBundledFont(seed: number): Promise<UploadedFont[]> {
  const random = seededRandom(seed);
  vi.stubGlobal(
    'FontFace',
    class {
      constructor(
        readonly family: string,
        readonly source: string | ArrayBuffer,
      ) {}

      async load() {
        await new Promise((loaded) => setTimeout(loaded, Math.floor(random() * 3)));
        return this;
      }
    },
  );
  const listed: UploadedFont[] = [];
  await loadBundledFonts({
    onFamilyLoaded: (fonts) => {
      for (const font of fonts) {
        listed.push(font);
        listAvailableFont(font);
      }
    },
  }).all;
  return listed;
}

/** The references a document gets for one text in `family`, not bold, reconciled against `availableFonts`. */
function referencesFor(family: string, availableFonts: UploadedFont[]): DocumentFontReference[] {
  const initial = createDefaultEditorState();
  const state: EditorState = { ...initial, session: { ...initial.session, availableFonts } };
  return reduceEditorState(state, {
    type: 'insert_nodes',
    nodes: [createTextItem({ id: 'text', fontFamily: family, fontWeight: 'normal' })],
  }).document.fonts;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the font list from the registry', () => {
  it('references the recorded file of every bundled family, whatever order the files load in', async () => {
    const bundledFileCount = readdirSync('src/assets/fonts').filter((name) => /\.(ttf|otf|woff2?)$/.test(name)).length;

    const byLoadOrder: Array<Record<string, DocumentFontReference[]>> = [];
    for (const seed of [1, 7, 42]) {
      expect(await loadEveryBundledFont(seed)).toHaveLength(bundledFileCount);

      const references: Record<string, DocumentFontReference[]> = {};
      for (const family of [...new Set(fontList().map((font) => font.family))].sort()) {
        references[family] = referencesFor(family, fontList());
      }
      expect(Object.keys(references).length).toBeGreaterThan(100);
      byLoadOrder.push(references);
      // The next load starts from an empty registry, as a new page does.
      resetFontRegistry();
    }

    // Text without bold: the order families load in changes no reference.
    expect(byLoadOrder[1]).toEqual(byLoadOrder[0]);
    expect(byLoadOrder[2]).toEqual(byLoadOrder[0]);
    expect(byLoadOrder[0]).toMatchSnapshot();
  }, 30_000);

  describe('bold text', () => {
    const file = (name: string): UploadedFont => ({ ...parseFontSourceName(name), kind: 'bundled' });
    const reference = ({ family, sourceName, kind }: UploadedFont): DocumentFontReference => ({
      family,
      sourceName,
      kind,
    });
    // Each family loads as one group: Barlow is its Regular and its 700 (Bold),
    // the heavier weights are families of their own.
    const barlow = [file('Barlow-Regular.ttf'), file('Barlow-Bold.ttf')];
    const extraBold = [file('Barlow-Extrabold.ttf')];
    const black = [file('Barlow-Black.ttf')];

    /** `state` after `groups` load one after another into an empty registry, as on a new page. */
    function loadInOrder(state: EditorState, groups: UploadedFont[][]): EditorState {
      resetFontRegistry();
      for (const group of groups) {
        group.forEach(listAvailableFont);
        state = reduceEditorState(state, { type: 'set_available_fonts', fonts: fontList() });
      }
      return state;
    }

    function withBoldText(fontFamily: string): EditorState {
      return reduceEditorState(createDefaultEditorState(), {
        type: 'insert_nodes',
        nodes: [createTextItem({ id: 'text', fontFamily, fontWeight: 'bold' })],
      });
    }

    /** A saved document with one bold text in `fontFamily` and the references `fonts`, opened. */
    function opened(fontFamily: string, fonts: DocumentFontReference[]): EditorState {
      return reduceEditorState(createDefaultEditorState(), {
        type: 'load_document',
        document: {
          ...createDefaultProjectDocument(),
          nodes: [createTextItem({ id: 'text', fontFamily, fontWeight: 'bold' })],
          fonts,
        },
      });
    }

    afterEach(() => {
      resetFontRegistry();
    });

    // Bold Barlow is drawn with Barlow's Bold file, the 700 face of the family
    // Barlow, so Barlow is its only reference. A heavier weight that loaded
    // first used to keep the reference it got while it was the heaviest one in.
    it.each([
      ['Barlow, Extrabold, Black', [barlow, extraBold, black]],
      ['Barlow, Black, Extrabold', [barlow, black, extraBold]],
      ['Extrabold, Barlow, Black', [extraBold, barlow, black]],
      ['Extrabold, Black, Barlow', [extraBold, black, barlow]],
      ['Black, Barlow, Extrabold', [black, barlow, extraBold]],
      ['Black, Extrabold, Barlow', [black, extraBold, barlow]],
    ])('references the weight it is drawn in when the weights load in the order %s', (_order, groups) => {
      expect(loadInOrder(withBoldText('Barlow'), groups).document.fonts).toEqual([reference(barlow[0])]);
    });

    it('drops the reference a saved document holds to a weight its bold is not drawn in', () => {
      const state = loadInOrder(opened('Barlow', [reference(barlow[0]), reference(black[0])]), [barlow, black]);

      expect(state.document.fonts).toEqual([reference(barlow[0])]);
    });

    // While the fonts load, a reference to a weight that is not in yet stays,
    // so the document does not change back and forth on the way.
    it('keeps the reference to the weight bold text is drawn in while that weight has not loaded', () => {
      const light = file('Barlow-Light.ttf');
      const semiBold = file('Barlow-Semibold.ttf');
      const saved = [reference(light), reference(semiBold)];

      const partly = loadInOrder(opened('Barlow Light', saved), [[light], black]);
      expect(partly.document.fonts).toEqual([...saved, reference(black[0])]);

      const loaded = loadInOrder(opened('Barlow Light', saved), [[light], black, [semiBold]]);
      expect(loaded.document.fonts).toEqual(saved);

      const savedOrder = opened('Barlow Light', saved);
      expect(loadInOrder(savedOrder, [[light], [semiBold], black]).document.fonts).toBe(savedOrder.document.fonts);
    });

    // An uploaded file is kept in storage by the references to it, and is the
    // user's own: loading fonts never drops one.
    it('keeps a reference to an uploaded weight its bold is not drawn in', () => {
      const uploadedBlack: UploadedFont = { ...black[0], kind: 'uploaded' };
      const saved = [reference(barlow[0]), reference(uploadedBlack)];

      expect(loadInOrder(opened('Barlow', saved), [barlow, [uploadedBlack]]).document.fonts).toEqual(saved);
    });
  });
});
