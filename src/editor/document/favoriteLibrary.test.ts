import { describe, expect, it } from 'vitest';

import {
  createEllipseItem,
  createLineItem,
  createNgonItem,
  createPolygonItem,
  createRectangleItem,
  createTextItem,
} from './documentDefaults';
import { createGroupNode } from './sceneGraph';
import {
  buildFavoriteSelectionPayload,
  getFavoriteSelectionRoots,
  summarizeFavoriteNodes,
} from './favoriteLibrary';

describe('favorite library document helpers', () => {
  it('keeps only the highest selected ancestor while preserving traversal order', () => {
    const nestedChild = createRectangleItem({ id: 'nested-child' });
    const nestedGroup = createGroupNode([nestedChild], 'Nested Group');
    nestedGroup.id = 'nested-group';
    const topLevelText = createTextItem({ id: 'top-level-text' });
    const outerGroup = createGroupNode([nestedGroup, topLevelText], 'Outer Group');
    outerGroup.id = 'outer-group';
    const sibling = createRectangleItem({ id: 'sibling' });

    expect(
      getFavoriteSelectionRoots([outerGroup, sibling], [
        nestedChild.id,
        outerGroup.id,
        sibling.id,
      ]),
    ).toEqual([outerGroup, sibling]);
  });

  it('collects referenced document fonts for text nodes inside the saved payload', () => {
    const brandedText = createTextItem({
      id: 'headline',
      fontFamily: 'Poster Sans',
    });
    const systemText = createTextItem({
      id: 'body',
      fontFamily: 'Arial',
    });
    const group = createGroupNode([brandedText, systemText], 'Headline Group');
    group.id = 'headline-group';

    const payload = buildFavoriteSelectionPayload(
      {
        nodes: [group],
        fonts: [
          {
            family: 'Poster Sans',
            sourceName: 'PosterSans-Regular.ttf',
            kind: 'uploaded',
          },
          {
            family: 'Accent Sans',
            sourceName: 'AccentSans-Regular.ttf',
            kind: 'uploaded',
          },
        ],
      },
      [group.id],
    );

    expect(payload.nodes).toEqual([group]);
    expect(payload.fonts).toEqual([
      {
        family: 'Poster Sans',
        sourceName: 'PosterSans-Regular.ttf',
        kind: 'uploaded',
      },
    ]);
  });

  it('collects every file of a font family the saved text is set in', () => {
    const headline = createTextItem({ id: 'headline', fontFamily: 'Poster Sans' });
    const posterFiles = [
      { family: 'Poster Sans', sourceName: 'PosterSans-Bold.ttf', kind: 'uploaded' as const },
      { family: 'Poster Sans', sourceName: 'PosterSans-Regular.ttf', kind: 'uploaded' as const },
    ];

    const payload = buildFavoriteSelectionPayload(
      {
        nodes: [headline],
        fonts: [
          posterFiles[0],
          { family: 'Accent Sans', sourceName: 'AccentSans-Regular.ttf', kind: 'uploaded' },
          posterFiles[1],
        ],
      },
      [headline.id],
    );

    expect(payload.fonts).toEqual(posterFiles);
  });

  it('summarizes saved favorite colors and kinds for lightweight cards', () => {
    const first = createRectangleItem({
      id: 'first',
      fill: '#123456',
      stroke: '#abcdef',
      strokeWidth: 2,
    });
    const second = createTextItem({
      id: 'second',
      fill: '#fedcba',
    });
    const third = createRectangleItem({
      id: 'third',
      fill: '#654321',
      stroke: '#123456',
    });
    const group = createGroupNode([first, second, third], 'Favorite Group');

    expect(summarizeFavoriteNodes([group])).toEqual({
      itemCount: 3,
      kindCounts: new Map([
        ['rectangle', 2],
        ['text', 1],
      ]),
      previewColors: ['#123456', '#abcdef', '#fedcba', '#654321'],
    });
  });

  it('counts a line as a line and previews only its stroke color', () => {
    const line = createLineItem({ id: 'line', stroke: '#112233ff', fill: '#999999' });
    const polygon = createPolygonItem({ id: 'polygon', fill: '#445566', strokeWidth: 0 });

    expect(summarizeFavoriteNodes([line, polygon])).toEqual({
      itemCount: 2,
      kindCounts: new Map([
        ['line', 1],
        ['polygon', 1],
      ]),
      previewColors: ['#112233ff', '#445566'],
    });
  });

  it('previews only the stroke of an open ellipse, and the fill and outline of a wedge', () => {
    const arc = createEllipseItem({ id: 'arc', fill: '#999999', stroke: '#112233ff', strokeWidth: 6, arcLength: 90, arcClosed: false });
    const wedge = createEllipseItem({ id: 'wedge', fill: '#445566', stroke: '#778899ff', strokeWidth: 2, arcLength: 90 });

    expect(summarizeFavoriteNodes([arc]).previewColors).toEqual(['#112233ff']);
    expect(summarizeFavoriteNodes([wedge]).previewColors).toEqual(['#445566', '#778899ff']);
  });

  it('previews the fill and the outline of an n-gon', () => {
    const ngon = createNgonItem({ id: 'ngon', fill: '#a855f7', stroke: '#6d28d9', strokeWidth: 2 });

    expect(summarizeFavoriteNodes([ngon]).previewColors).toEqual(['#a855f7', '#6d28d9']);
  });

  it('ignores invisible zero-width shape strokes when building preview colors', () => {
    const orangeRect = createRectangleItem({
      id: 'orange-rect',
      fill: '#f97316',
      stroke: '#c2410c',
      strokeWidth: 0,
    });
    const secondOrangeRect = createRectangleItem({
      id: 'second-orange-rect',
      fill: '#f97316',
      stroke: '#7c2d12',
      strokeWidth: 0,
      x: 320,
    });

    expect(summarizeFavoriteNodes([orangeRect, secondOrangeRect]).previewColors).toEqual([
      '#f97316',
    ]);
  });
});
