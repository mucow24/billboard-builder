import type { FederatedPointerEvent } from 'pixi.js';

import type { CanvasItem } from '../../../document/documentTypes';
import type { Point } from '../../../geometry/transform2d';
import type { RenderableCanvasItem } from '../../interaction/renderAdapter';
import type { ItemPress } from '../../interaction/itemDoubleClick';
import { PixiItemView } from './PixiItemView';

// ---------------------------------------------------------------------------
// PixiItemLayer component
// ---------------------------------------------------------------------------

/**
 * What a press on an item is for, decided when the press comes: an item that
 * is not locked takes presses under every tool. `item`: select or drag it.
 * `pan`: the pan key is held. `canvas`: another tool is on, and the press is
 * the canvas's, as if the item were not there.
 */
export type ItemPressMode = 'item' | 'pan' | 'canvas';

export interface PixiItemLayerProps {
  canvasWidth: number;
  canvasHeight: number;
  items: RenderableCanvasItem[];
  onItemPointerDown: (
    item: CanvasItem,
    selectionNodeId: string,
    pointer: Point,
    shiftKey: boolean,
    nativeEvent?: MouseEvent,
  ) => void;
  onItemDoubleClick: (item: CanvasItem) => void;
  /** Takes a press on an item whose press mode is `canvas`, as a press on the canvas. */
  onCanvasPress: (event: FederatedPointerEvent) => void;
  /**
   * The press mode of the editor as it is now, not as the scene last
   * rendered it: @pixi/react commits the scene after the DOM tree (see
   * useLatestCallbacks), and a press right after a tool change or a press of
   * the pan key comes in between.
   */
  readItemPressMode: () => ItemPressMode;
  /**
   * The pointer came over an item a click would land on, or left it. Leaving
   * is also reported when the item stops taking clicks or goes away.
   *
   * Coming over carries the element the browser aimed the pointer event at.
   * Pixi hit-tests pointer moves anywhere on the page, so an item is "under"
   * a pointer that is over a panel or the toolbar laid over the canvas.
   */
  onItemHoverChange: (itemId: string, hovering: boolean, pointerTarget?: EventTarget | null) => void;
  startPanDrag: (pointer: Point) => void;
  toCanvasPointer: (pointer: Point) => Point;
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
  /**
   * The last press on an item or the image being cropped that may still be
   * the first half of a double-click, and how many presses the page has seen
   * (see PixiCanvasScene).
   */
  lastClickRef: { current: ItemPress | null };
  pressSerialRef: { readonly current: number };
}

export function PixiItemLayer({
  canvasWidth,
  canvasHeight,
  items,
  onItemPointerDown,
  onItemDoubleClick,
  onCanvasPress,
  readItemPressMode,
  onItemHoverChange,
  startPanDrag,
  toCanvasPointer,
  zoom,
  rasterZoom,
  devicePixelRatio,
  lastClickRef,
  pressSerialRef,
}: PixiItemLayerProps) {
  return (
    <>
      {items.map((item) => {
        if (item.hidden) return null;
        return (
          <PixiItemView
            key={item.id}
            canvasWidth={canvasWidth}
            canvasHeight={canvasHeight}
            devicePixelRatio={devicePixelRatio}
            item={item}
            lastClickRef={lastClickRef}
            pressSerialRef={pressSerialRef}
            onItemPointerDown={onItemPointerDown}
            onItemDoubleClick={onItemDoubleClick}
            onCanvasPress={onCanvasPress}
            readItemPressMode={readItemPressMode}
            onItemHoverChange={onItemHoverChange}
            rasterZoom={rasterZoom}
            startPanDrag={startPanDrag}
            toCanvasPointer={toCanvasPointer}
            zoom={zoom}
          />
        );
      })}
    </>
  );
}
