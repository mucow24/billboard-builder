import { useRef } from 'react';

import type { ProjectDocument } from '../../../document/documentTypes';
import { hasLockedAncestor } from '../../../document/sceneGraph';
import type { Point } from '../../../geometry/transform2d';
import { generatorUnderBarePoint } from '../../interaction/generatorHitMap';
import type { RenderableCanvasItem } from '../../interaction/renderAdapter';
import { useLatestCallbacks } from '../useLatestCallbacks';

interface BareGeneratorHoverParams {
  /** The visible items, bottom first. */
  renderedItems: readonly RenderableCanvasItem[];
  document: ProjectDocument;
  pan: Point;
  zoom: number;
  onItemHoverChange: (itemId: string, hovering: boolean, pointerTarget: EventTarget | null) => void;
}

/**
 * Hover over nothing goes where a press there would (`withBareGenerator`):
 * to the top-most unlocked generator whose box holds the pointer, which a
 * generator's own hit area left out where it shows too little. The scene
 * reports each move that reached no item or control with its viewport point,
 * and every other move with null. Only a change of that generator is reported
 * on; an item the pointer comes onto reports its own hover.
 */
export function useBareGeneratorHover({ renderedItems, document, pan, zoom, onItemHoverChange }: BareGeneratorHoverParams) {
  const hovered = useRef<string | null>(null);
  return useLatestCallbacks({
    onBareCanvasMove(viewportPoint: Point | null, pointerTarget: EventTarget | null) {
      if (!viewportPoint) {
        hovered.current = null;
        return;
      }
      const point = { x: (viewportPoint.x - pan.x) / zoom, y: (viewportPoint.y - pan.y) / zoom };
      const generator = generatorUnderBarePoint(
        renderedItems,
        point,
        (item) => !item.locked && !hasLockedAncestor(document.nodes, item.id),
      );
      const next = generator?.id ?? null;
      const previous = hovered.current;
      hovered.current = next;
      if (previous && previous !== next) onItemHoverChange(previous, false, null);
      if (next) onItemHoverChange(next, true, pointerTarget);
    },
  }).onBareCanvasMove;
}
