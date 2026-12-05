import { describe, expect, it } from 'vitest';

import { createDefaultProjectDocument, createTextItem } from '../document/documentDefaults';
import type { CanvasNode, ProjectDocument } from '../document/documentTypes';
import { createGroupNode } from '../document/sceneGraph';
import { noteBundledFontLoad } from '../fonts/fontRegistry';
import { documentFontsLoading } from './exportFonts';

/** Notes a load of each of `families` that does not settle in the test. */
function loading(...families: string[]) {
  for (const family of families) noteBundledFontLoad([family], new Promise(() => {}));
}

function documentOf(...nodes: CanvasNode[]): ProjectDocument {
  return { ...createDefaultProjectDocument(), nodes };
}

const text = (id: string, overrides: Parameters<typeof createTextItem>[0] = {}) =>
  createTextItem({ id, text: 'Hello', fontFamily: 'Late Sans', ...overrides });

describe('documentFontsLoading', () => {
  it('names the family regular text is set in, and no other weight of its typeface', () => {
    loading('Late Sans', 'Late Sans Black', 'Other Sans');
    expect(documentFontsLoading(documentOf(text('regular')))).toEqual(['Late Sans']);
  });

  it('names every weight of a bold text\'s typeface: its bold may be drawn in any', () => {
    loading('Late Sans Black', 'Late Sans Light', 'Other Sans');
    expect(documentFontsLoading(documentOf(text('bold', { fontWeight: 'bold' }))).sort()).toEqual([
      'Late Sans Black',
      'Late Sans Light',
    ]);
  });

  it('names the emoji font for text with a character past ASCII, not for ASCII text', () => {
    loading('Noto Emoji');
    expect(documentFontsLoading(documentOf(text('ascii')))).toEqual([]);
    expect(documentFontsLoading(documentOf(text('emoji', { text: `Hi ${String.fromCodePoint(0x1f389)}` })))).toEqual([
      'Noto Emoji',
    ]);
  });

  it('matches family names without regard to case, as the browser and the registry do', () => {
    loading('Late Sans');
    expect(documentFontsLoading(documentOf(text('lower', { fontFamily: 'late sans' })))).toEqual(['Late Sans']);
  });

  it('leaves out hidden layers, and layers in hidden groups: no export draws them', () => {
    loading('Late Sans');
    expect(documentFontsLoading(documentOf(text('hidden', { hidden: true })))).toEqual([]);
    const group = { ...createGroupNode([text('in-hidden-group')]), hidden: true };
    expect(documentFontsLoading(documentOf(group))).toEqual([]);
  });
});
