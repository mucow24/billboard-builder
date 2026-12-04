import { readdirSync } from 'node:fs';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { reduceEditorState } from '../editor/core/editorReducer';
import { createDefaultEditorState, type EditorState } from '../editor/core/editorState';
import { createTextItem } from '../editor/document/documentDefaults';
import type { DocumentFontReference, UploadedFont } from '../editor/document/documentTypes';
import { fontEntriesForFile } from '../editor/document/fontEntries';
import { loadBundledFonts } from '../editor/fonts/browserFontLoader';
import { parseFontSourceName } from '../editor/fonts/fontModel';
import { fontList, listAvailableFont, resetFontRegistry } from '../editor/fonts/fontRegistry';

/*
 * Step IOD/F3 moved the editor's font list from the store to the font
 * registry. It changed where the list comes from, and nothing a saved document
 * references: these tests pin that.
 */

/**
 * How main's reducer listed a font before the step (its `register_available_font`):
 * every entry of the file, appended, an entry already listed not again.
 */
function listAsMainDid(list: UploadedFont[], font: UploadedFont): UploadedFont[] {
  const added = fontEntriesForFile(font).filter(
    (entry) => !list.some((known) => known.family === entry.family && known.sourceName === entry.sourceName),
  );
  return added.length === 0 ? list : [...list, ...added];
}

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
  it('references the same file of every bundled family as main did, whatever order the files load in', async () => {
    const bundledFileCount = readdirSync('src/assets/fonts').filter((name) => /\.(ttf|otf|woff2?)$/.test(name)).length;
    let firstOrder: Map<string, DocumentFontReference[]> | null = null;

    for (const seed of [1, 7, 42]) {
      const listedByStartup = await loadEveryBundledFont(seed);
      expect(listedByStartup).toHaveLength(bundledFileCount);
      const mainList = listedByStartup.reduce(listAsMainDid, []);
      expect(fontList()).toEqual(mainList);

      const references = new Map<string, DocumentFontReference[]>();
      for (const family of new Set(mainList.map((font) => font.family))) {
        const fromRegistry = referencesFor(family, fontList());
        expect(fromRegistry, family).toEqual(referencesFor(family, mainList));
        references.set(family, fromRegistry);
      }
      expect(references.size).toBeGreaterThan(100);
      // Text without bold: the order families load in changes no reference.
      if (firstOrder) {
        expect(references).toEqual(firstOrder);
      }
      firstOrder = references;
      // The next load starts from an empty registry, as a new page does.
      resetFontRegistry();
    }
  }, 30_000);

  // Recorded, not fixed (a bug): bold text is referenced to the heavier weight
  // of its typeface registered when it is reconciled, and references are only
  // added, so the order families load in can leave a reference to a weight the
  // text is not drawn in. If Barlow Black loads before Barlow, bold Barlow text
  // keeps a reference to Barlow Black, which the document saves, though once
  // both are in it is drawn with Barlow's Bold file either way. This test
  // turns red once that is fixed: then make it a plain test.
  it.fails('gives bold text the same references whichever weights of its typeface load first', () => {
    const file = (name: string): UploadedFont => ({ ...parseFontSourceName(name), kind: 'bundled' });
    // The family Barlow (Regular and its 700, Bold) loads as one group, Barlow Black as another.
    const barlow = [file('Barlow-Regular.ttf'), file('Barlow-Bold.ttf')];
    const black = [file('Barlow-Black.ttf')];

    function loadInOrder(groups: UploadedFont[][]): DocumentFontReference[] {
      let state = reduceEditorState(createDefaultEditorState(), {
        type: 'insert_nodes',
        nodes: [createTextItem({ id: 'text', fontFamily: 'Barlow', fontWeight: 'bold' })],
      });
      let list: UploadedFont[] = [];
      for (const group of groups) {
        list = group.reduce(listAsMainDid, list);
        state = reduceEditorState(state, { type: 'set_available_fonts', fonts: list });
      }
      return state.document.fonts;
    }

    expect(loadInOrder([black, barlow])).toEqual(loadInOrder([barlow, black]));
  });
});
