import type { ReactNode } from 'react';

import type { ScenePress } from '../../interaction/gestureTypes';
import type { RenderableCanvasItem } from '../../interaction/renderAdapter';
import { PixiGroupFade } from './PixiGroupFade';
import { PixiItemView } from './PixiItemView';

// ---------------------------------------------------------------------------
// PixiItemLayer component
// ---------------------------------------------------------------------------

export interface PixiItemLayerProps {
  canvasWidth: number;
  canvasHeight: number;
  items: RenderableCanvasItem[];
  /**
   * Every press on an item that is not locked, under every tool and with any
   * button: the gesture machine decides what it is for, as the editor is
   * now, not as the scene last rendered it (@pixi/react commits the scene
   * after the DOM tree, see useLatestCallbacks).
   */
  onPress: ScenePress;
  /**
   * The pointer came over an item a click would land on, or left it. Leaving
   * is also reported when the item stops taking clicks or goes away.
   *
   * Coming over carries the element the browser aimed the pointer event at.
   * Pixi hit-tests pointer moves anywhere on the page, so an item is "under"
   * a pointer that is over a panel or the toolbar laid over the canvas.
   */
  onItemHoverChange: (itemId: string, hovering: boolean, pointerTarget?: EventTarget | null) => void;
  zoom: number;
  /**
   * The zoom that text, SVG images and generators are rasterised for: `zoom`
   * once it has held still (`useSettledZoom`), so that a run of zoom steps
   * scales the textures that are there instead of drawing each anew.
   */
  rasterZoom: number;
  /**
   * The window's current device pixel ratio (see `useDevicePixelRatio`): the
   * text, SVG images and filters are rasterised for it, and anew when it
   * changes (a browser zoom, a move to a monitor with another pixel density).
   */
  devicePixelRatio: number;
}

export function PixiItemLayer({
  canvasWidth,
  canvasHeight,
  items,
  onPress,
  onItemHoverChange,
  zoom,
  rasterZoom,
  devicePixelRatio,
}: PixiItemLayerProps) {
  const itemView = (item: RenderableCanvasItem) => (
    <PixiItemView
      key={item.id}
      canvasWidth={canvasWidth}
      canvasHeight={canvasHeight}
      devicePixelRatio={devicePixelRatio}
      item={item}
      onPress={onPress}
      onItemHoverChange={onItemHoverChange}
      rasterZoom={rasterZoom}
      zoom={zoom}
    />
  );
  return <>{nestInFadedGroups(items.filter((item) => !item.hidden), 0, itemView)}</>;
}

/**
 * The items, back to front, with each run of the children of a group that
 * fades as one (`fadedGroups`, outermost first) drawn inside that group's
 * fade, nested as the groups are. A group's leaves are next to each other in
 * the list, as they are in the document.
 */
function nestInFadedGroups(
  items: RenderableCanvasItem[],
  depth: number,
  itemView: (item: RenderableCanvasItem) => ReactNode,
): ReactNode[] {
  const nodes: ReactNode[] = [];
  let index = 0;
  while (index < items.length) {
    const group = items[index].fadedGroups.at(depth);
    if (!group) {
      nodes.push(itemView(items[index]));
      index += 1;
      continue;
    }
    let end = index + 1;
    while (end < items.length && items[end].fadedGroups.at(depth)?.id === group.id) end += 1;
    nodes.push(
      <PixiGroupFade key={group.id} groupId={group.id} opacity={group.opacity}>
        {nestInFadedGroups(items.slice(index, end), depth + 1, itemView)}
      </PixiGroupFade>,
    );
    index = end;
  }
  return nodes;
}
