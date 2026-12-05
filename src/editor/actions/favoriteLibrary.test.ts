import { describe, expect, it } from 'vitest';

import {
  createEllipseItem,
  createGeneratorItem,
  createImageItem,
  createLineItem,
  createNgonItem,
  createPolygonItem,
  createRectangleItem,
  createTextItem,
} from '../document/documentDefaults';
import { createGroupNode } from '../document/sceneGraph';

import {
  buildDefaultFavoriteName,
  instantiateFavoriteNodes,
  uniquifyFavoriteName,
} from './favoriteLibrary';

describe('favorite library helpers', () => {
  it('builds default names for single-node and multi-node favorites', () => {
    const rectangle = createRectangleItem();
    const first = createRectangleItem({ id: 'first' });
    const second = createTextItem({ id: 'second' });
    const text = createTextItem({
      id: 'text-single',
      text: 'Headline   with\nspacing',
    });

    expect(buildDefaultFavoriteName([rectangle])).toBe('Rectangle favorite');
    // An open polygon is a line, whatever its layer is named.
    expect(buildDefaultFavoriteName([createLineItem()])).toBe('Line favorite');
    expect(buildDefaultFavoriteName([createPolygonItem({ closed: false })])).toBe('Line favorite');
    expect(buildDefaultFavoriteName([createPolygonItem()])).toBe('Polygon favorite');
    expect(buildDefaultFavoriteName([text])).toBe('Text:Headline with spacing');
    expect(buildDefaultFavoriteName([first, second])).toBe('2 items favorite');
  });

  it('names a single node by its kind, a group and a generator by their own names, and an empty text as such', () => {
    const image = createImageItem({ src: 'data:image/png;base64,AAA', mimeType: 'image/png', originalWidth: 4, originalHeight: 2 });
    const generator = createGeneratorItem('scanlines', 100, 100);

    expect(buildDefaultFavoriteName([createEllipseItem()])).toBe('Ellipse favorite');
    expect(buildDefaultFavoriteName([createNgonItem()])).toBe('N-gon favorite');
    expect(buildDefaultFavoriteName([image])).toBe('Image favorite');
    expect(buildDefaultFavoriteName([generator])).toBe(`${generator.name} favorite`);
    expect(buildDefaultFavoriteName([{ ...generator, name: '' }])).toBe('Generator favorite');
    expect(buildDefaultFavoriteName([createGroupNode([createRectangleItem()], 'Hero')])).toBe('Hero favorite');
    expect(buildDefaultFavoriteName([{ ...createGroupNode([createRectangleItem()]), name: '' }])).toBe('Group favorite');
    expect(buildDefaultFavoriteName([createTextItem({ text: '   ' })])).toBe('Text:Empty text');
    expect(buildDefaultFavoriteName([createTextItem({ text: 'x'.repeat(45) })])).toBe(`Text:${'x'.repeat(40)}...`);
  });

  it('names a text by the words it shows, without its markup tags', () => {
    expect(
      buildDefaultFavoriteName([createTextItem({ text: 'BEASTERN <color=white>BUNNY</color> <b>sale</b>' })]),
    ).toBe('Text:BEASTERN BUNNY sale');
    expect(buildDefaultFavoriteName([createTextItem({ text: '<b> </b>' })])).toBe('Text:Empty text');
    // A "<" that opens no tag is text, and stays in the name.
    expect(buildDefaultFavoriteName([createTextItem({ text: 'a <bogus> b' })])).toBe('Text:a <bogus> b');
    // The 40-character cut counts shown characters, not the tags around them.
    expect(
      buildDefaultFavoriteName([createTextItem({ text: `<color=#ff0000>${'y'.repeat(40)}</color>` })]),
    ).toBe(`Text:${'y'.repeat(40)}`);
  });

  it('adds numeric suffixes for duplicate favorite names', () => {
    expect(
      uniquifyFavoriteName('Rectangle favorite', [
        { name: 'Rectangle favorite' },
        { name: 'Rectangle favorite (2)' },
      ]),
    ).toBe('Rectangle favorite (3)');
  });

  it('clones inserted favorite nodes with fresh ids while preserving order and structure', () => {
    const child = createRectangleItem({ id: 'child-node' });
    const group = createGroupNode([child], 'Favorite Group');
    group.id = 'group-node';
    const sibling = createTextItem({ id: 'sibling-node' });

    const clones = instantiateFavoriteNodes([group, sibling], 2);

    expect(clones).toHaveLength(2);
    expect(clones[0]?.id).not.toBe(group.id);
    expect(clones[1]?.id).not.toBe(sibling.id);
    if (clones[0]?.kind !== 'group') {
      throw new Error('Expected cloned group node.');
    }
    expect(clones[0].children[0]?.id).not.toBe(child.id);
    expect(clones[1]?.kind === 'group' ? null : clones[1]?.x).toBe(sibling.x + 48);
  });

  it('places a favorite saved from locked items unlocked, down to the items inside a group', () => {
    const lockedChild = createTextItem({ id: 'locked-child', locked: true });
    const child = createRectangleItem({ id: 'unlocked-child' });
    const group = { ...createGroupNode([lockedChild, child], 'Locked Group'), locked: true };
    const rectangle = createRectangleItem({ id: 'locked-rectangle', locked: true });

    const [groupCopy, rectangleCopy] = instantiateFavoriteNodes([group, rectangle], 1);

    expect(rectangleCopy).toMatchObject({ kind: 'rectangle', locked: false });
    expect(groupCopy).toMatchObject({
      kind: 'group',
      locked: false,
      children: [{ locked: false }, { locked: false }],
    });
    // The favorite's own nodes keep their locks.
    expect(group.locked).toBe(true);
    expect(lockedChild.locked).toBe(true);
    expect(rectangle.locked).toBe(true);
  });
});
