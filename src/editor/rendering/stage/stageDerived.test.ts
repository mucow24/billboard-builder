import { describe, expect, it } from 'vitest';

import {
  createLineItem,
  createPolygonItem,
  createRectangleItem,
} from '../../document/documentDefaults';

import { buildSnapCandidates } from '../../geometry/snapping';
import { createGroupDragSession } from '../interaction/interactionSession';
import { hasTransformBox } from './overlays/overlayGeometry';
import { buildStageDerivedState, type DerivedStageView } from './stageDerived';

describe('stageDerived', () => {
  const canvasBounds = { x: 0, y: 0, width: 1024, height: 1024 };
  const viewport = { toViewportPoint: (point: { x: number; y: number }) => point };
  const first = createRectangleItem({ id: 'first', x: 20, y: 30, width: 80, height: 40 });
  const second = createRectangleItem({ id: 'second', x: 140, y: 60, width: 60, height: 50 });
  const groupFrame = { bounds: { x: 20, y: 30, width: 180, height: 80 }, rotation: 0 };

  function multiSelection(overrides: Partial<DerivedStageView> = {}, activeTool = 'select') {
    return buildStageDerivedState({
      activeTool,
      canvasBounds,
      view: {
        renderedGroupBounds: groupFrame.bounds,
        renderedSelectedItems: [first, second],
        renderedSelectionFrame: groupFrame,
        selectedRenderedItem: first,
        cropMode: null,
        session: null,
        ...overrides,
      },
      zoom: 1,
      viewport,
    });
  }

  it('derives the frame and handles of a multi-selection, during a group drag too', () => {
    const session = createGroupDragSession({ x: 110, y: 70 }, {
      selectedItems: [first, second],
      snap: buildSnapCandidates([], canvasBounds),
      activeSelectionFrame: { bounds: groupFrame.bounds, rotation: 15 },
    });
    const grouped = multiSelection({ session });

    expect(grouped.groupOverlayFrame).not.toBeNull();
    expect(Object.keys(grouped.groupHandleViewportPoints ?? {})).toHaveLength(8);
    expect(grouped.groupRotaterViewportPoint).not.toBeNull();
    expect(grouped.showGroupSelection).toBe(true);
  });

  it('shows no group selection when the tool is not select', () => {
    expect(multiSelection({}, 'pan').showGroupSelection).toBe(false);
  });

  it('offers no group handles for a locked selection, though its frame is still drawn', () => {
    const locked = multiSelection({ hideTransformHandles: true });

    expect(locked.groupOverlayFrame).not.toBeNull();
    expect(locked.groupHandleViewportPoints).toBeNull();
    expect(locked.groupRotaterViewportPoint).toBeNull();
  });

  it('gives the transform box to everything but a straight line', () => {
    const twoPoints = [{ x: 0, y: 0 }, { x: 100, y: 0 }];
    const threePoints = [{ x: 0, y: 0 }, { x: 50, y: 60 }, { x: 100, y: 0 }];
    expect(hasTransformBox(createLineItem({ vertices: twoPoints }))).toBe(false);
    expect(hasTransformBox(createLineItem({ vertices: threePoints }))).toBe(true);
    expect(hasTransformBox(createPolygonItem({ vertices: threePoints }))).toBe(true);
    expect(hasTransformBox(createRectangleItem())).toBe(true);
  });
});
