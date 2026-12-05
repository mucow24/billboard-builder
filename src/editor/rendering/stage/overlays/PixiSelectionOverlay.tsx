import { useCallback, useMemo } from 'react';
import type { FederatedPointerEvent, Graphics } from 'pixi.js';

import type { PolygonCanvasItem } from '../../../document/documentTypes';
import { isLineItem, polygonEdgeCount, polygonEdgeMidpoint } from '../../../document/polygonVertices';
import type { Point } from '../../../geometry/transform2d';
import type { PressTarget, ScenePress } from '../../interaction/gestureTypes';
import type { RenderableCanvasItem } from '../../interaction/renderAdapter';
import { getRenderBox } from '../../../geometry/renderBox';
import type { HoverOutline } from './hoverOutline';
import {
  getCanvasOverlayMetrics,
  getGroupTransformBox,
  getShapeTransformBox,
  hasTransformBox,
  scaleOverlayValue,
  showsEdgeAddHandle,
} from './overlayGeometry';
import { InteractiveHandle } from './InteractiveHandle';
import { HANDLE_FILL, SELECTION_STROKE } from './overlayStyle';
import { TransformBoxOverlay } from './TransformBoxOverlay';

// Amber against the selection's sky blue: the two are told apart at a glance,
// also where a hovered item touches or overlaps the selected one.
const HOVER_STROKE = 0xfbbf24;

// ── On-screen sizes, divided by zoom at draw time ────────────────────────────
// Thinner than the selection's: hovering only points something out.
const BASE_HOVER_STROKE_WIDTH = 1.5;
// Edge "+" insert discs are slightly smaller than vertex handles so the two
// read differently at a glance.
const BASE_EDGE_ADD_RADIUS = 6;

// ── Props ────────────────────────────────────────────────────────────────────
export interface PixiSelectionOverlayProps {
  selectedRenderedItem: RenderableCanvasItem | null;
  renderedSelectedItems: RenderableCanvasItem[];
  showGroupSelection: boolean;
  /**
   * Draw outlines only, no handles: the selection contains a locked item or
   * group, or a marquee is still selecting it.
   */
  hideTransformHandles: boolean;
  /**
   * Whether the handles show their own cursors, as of the scene's last
   * render. False while the Hand or Zoom tool is active or Space is held.
   */
  handlesInteractive: boolean;
  groupOverlayFrame: {
    bounds: { x: number; y: number; width: number; height: number };
    rotation: number;
  } | null;
  zoom: number;
  /**
   * Every press on a handle, a vertex or an edge's "+", whatever the tool or
   * button: the gesture machine decides whether it is the handle's.
   */
  onPress: ScenePress;
  selectedPolygonVertexIndex: number | null;
}

// ── Component ────────────────────────────────────────────────────────────────

export function PixiSelectionOverlay({
  selectedRenderedItem,
  renderedSelectedItems,
  showGroupSelection,
  hideTransformHandles,
  handlesInteractive,
  groupOverlayFrame,
  zoom,
  onPress,
  selectedPolygonVertexIndex,
}: PixiSelectionOverlayProps) {
  const isMultiSelect = renderedSelectedItems.length > 1;
  const selectionStrokeWidth = getCanvasOverlayMetrics(zoom).selectionStrokeWidth;

  if (isMultiSelect && showGroupSelection) {
    return (
      <pixiContainer label="multi-selection-overlay">
        {/* Outline-only for each selected item */}
        {renderedSelectedItems.map((item) => (
          <ItemOutlineOnly key={item.id} item={item} color={SELECTION_STROKE} strokeWidth={selectionStrokeWidth} />
        ))}
        {/* Group bounding box with handles */}
        {groupOverlayFrame ? (
          <TransformBoxOverlay
            label="group-selection-overlay"
            handleLabel="group-handle"
            box={getGroupTransformBox(groupOverlayFrame)}
            zoom={zoom}
            outlineOnly={hideTransformHandles}
            handlesInteractive={handlesInteractive}
            owner="selection"
            onPress={onPress}
          />
        ) : null}
      </pixiContainer>
    );
  }

  if (!selectedRenderedItem) return null;

  // A locked item can be selected (from Layers, or by alt-clicking it) but not
  // transformed, and an item a marquee is still selecting has nothing to grab
  // until release: either way it gets its outline only.
  if (hideTransformHandles) {
    return (
      <pixiContainer label="outline-only-selection-overlay">
        <ItemOutlineOnly item={selectedRenderedItem} color={SELECTION_STROKE} strokeWidth={selectionStrokeWidth} />
      </pixiContainer>
    );
  }

  if (selectedRenderedItem.kind === 'polygon') {
    // Show both: the standard transform box (resize + rotate handles, pushed
    // outward so it clears the vertices) drawn first, then the on-shape
    // vertex/edge handles on top. A straight line skips the box and shows
    // only its two endpoint handles and the "+" between them.
    return (
      <>
        {hasTransformBox(selectedRenderedItem) ? (
          <ShapeSelectionOverlay
            item={selectedRenderedItem}
            zoom={zoom}
            handlesInteractive={handlesInteractive}
            onPress={onPress}
          />
        ) : null}
        <PolygonSelectionHandles
          item={selectedRenderedItem as RenderableCanvasItem & { kind: 'polygon' }}
          zoom={zoom}
          onPress={onPress}
          selectedVertexIndex={selectedPolygonVertexIndex}
          handlesInteractive={handlesInteractive}
        />
      </>
    );
  }

  return (
    <ShapeSelectionOverlay
      item={selectedRenderedItem}
      zoom={zoom}
      handlesInteractive={handlesInteractive}
      onPress={onPress}
    />
  );
}

// ── Outline-only (used for each item in multi-select) ────────────────────────

function ItemOutlineOnly({
  item,
  color,
  strokeWidth,
}: {
  item: RenderableCanvasItem;
  color: number;
  // In canvas units: the width on screen divided by the zoom.
  strokeWidth: number;
}) {
  const renderBox = useMemo(() => getRenderBox(item), [item]);

  const drawOutline = useCallback(
    (g: Graphics) => {
      g.clear();
      if (item.kind === 'polygon') {
        const polygon = item as RenderableCanvasItem & { kind: 'polygon' };
        drawPolygonChain(g, polygon);
      } else {
        g.rect(0, 0, renderBox.width, renderBox.height);
      }
      g.stroke({ color, width: strokeWidth });
    },
    [item, renderBox.width, renderBox.height, color, strokeWidth],
  );

  if (item.kind === 'polygon') {
    return <pixiGraphics draw={drawOutline} eventMode="none" />;
  }

  return (
    <pixiContainer
      x={renderBox.x}
      y={renderBox.y}
      rotation={(item.rotation * Math.PI) / 180}
    >
      <pixiGraphics draw={drawOutline} eventMode="none" />
    </pixiContainer>
  );
}

// ── Hover outline (what a click at the pointer would select) ─────────────────

export function PixiHoverOutline({ outline, zoom }: { outline: HoverOutline; zoom: number }) {
  const strokeWidth = scaleOverlayValue(BASE_HOVER_STROKE_WIDTH, zoom);
  // Keyed on the numbers: the outline is resolved anew on every stage render.
  const { x, y, width, height } =
    outline.kind === 'bounds' ? outline.bounds : { x: 0, y: 0, width: 0, height: 0 };

  const drawBounds = useCallback(
    (g: Graphics) => {
      g.clear();
      g.rect(x, y, width, height);
      g.stroke({ color: HOVER_STROKE, width: strokeWidth });
    },
    [x, y, width, height, strokeWidth],
  );

  return (
    <pixiContainer label="hover-outline" eventMode="none">
      {outline.kind === 'item' ? (
        <ItemOutlineOnly item={outline.item} color={HOVER_STROKE} strokeWidth={strokeWidth} />
      ) : (
        <pixiGraphics draw={drawBounds} eventMode="none" />
      )}
    </pixiContainer>
  );
}

// ── Shape selection: the transform box of one item ───────────────────────────

function ShapeSelectionOverlay({
  item,
  zoom,
  handlesInteractive,
  onPress,
}: {
  item: RenderableCanvasItem;
  zoom: number;
  handlesInteractive: boolean;
  onPress: ScenePress;
}) {
  return (
    <TransformBoxOverlay
      label="selection-overlay"
      handleLabel="handle"
      box={getShapeTransformBox(item, zoom)}
      zoom={zoom}
      outlineOnly={false}
      handlesInteractive={handlesInteractive}
      owner={{ itemId: item.id }}
      onPress={onPress}
    />
  );
}

// ── Polygon Selection (vertex handles + edge "+" insert discs) ───────────────

// Trace the polygon's vertex chain in absolute canvas coordinates (no fill or
// stroke applied — callers style it).
function drawPolygonChain(
  g: Graphics,
  polygon: Pick<PolygonCanvasItem, 'vertices' | 'closed'>,
) {
  const vertices = polygon.vertices;
  if (vertices.length < 2) return;
  g.moveTo(vertices[0].x, vertices[0].y);
  for (let i = 1; i < vertices.length; i++) {
    g.lineTo(vertices[i].x, vertices[i].y);
  }
  if (polygon.closed) {
    g.closePath();
  }
}

function PolygonSelectionHandles({
  item,
  zoom,
  onPress,
  selectedVertexIndex,
  handlesInteractive,
}: {
  item: RenderableCanvasItem & { kind: 'polygon' };
  zoom: number;
  onPress: ScenePress;
  selectedVertexIndex: number | null;
  handlesInteractive: boolean;
}) {
  const pressOn = (target: PressTarget) => (e: FederatedPointerEvent) => {
    e.stopPropagation();
    onPress(target, e.nativeEvent as MouseEvent, { x: e.global.x, y: e.global.y });
  };
  const {
    fullHandleRadius: handleRadius,
    handleStrokeWidth: handleStroke,
    selectionStrokeWidth: selectionStroke,
  } = getCanvasOverlayMetrics(zoom);
  const edgeAddRadius = scaleOverlayValue(BASE_EDGE_ADD_RADIUS, zoom);

  const drawOutline = useCallback(
    (g: Graphics) => {
      g.clear();
      drawPolygonChain(g, item);
      g.stroke({ color: SELECTION_STROKE, width: selectionStroke });
    },
    [item, selectionStroke],
  );

  const vertices = item.vertices;
  const edgeCount = polygonEdgeCount(vertices.length, item.closed);
  // Density gate: hide the "+" disc on edges too short on screen to host it
  // (see showsEdgeAddHandle; a line's segments need to be longer).
  const edgeHandles = useMemo(() => {
    const handles: Array<{ edgeIndex: number; point: Point }> = [];
    for (let edgeIndex = 0; edgeIndex < edgeCount; edgeIndex++) {
      const a = vertices[edgeIndex];
      const b = vertices[(edgeIndex + 1) % vertices.length];
      if (!showsEdgeAddHandle(Math.hypot(b.x - a.x, b.y - a.y), zoom, item.closed)) continue;
      handles.push({ edgeIndex, point: polygonEdgeMidpoint(vertices, edgeIndex) });
    }
    return handles;
  }, [vertices, edgeCount, zoom, item.closed]);

  return (
    // A line (an open polygon) is labelled apart, for the e2e test harness.
    <pixiContainer label={isLineItem(item) ? 'line-selection-overlay' : 'polygon-selection-overlay'}>
      <pixiGraphics draw={drawOutline} eventMode="none" />
      {/* Edge "+" first so vertex handles paint (and hit) above them. */}
      {edgeHandles.map(({ edgeIndex, point }) => (
        <InteractiveHandle
          key={`edge-${edgeIndex}`}
          label={`edge:${edgeIndex}`}
          name="polygon-edge-add"
          x={point.x}
          y={point.y}
          radius={edgeAddRadius}
          strokeWidth={handleStroke}
          fillColor={SELECTION_STROKE}
          plusGlyph
          freeCore={null}
          interactive={handlesInteractive}
          rotation={0}
          onMouseDown={pressOn({ kind: 'edge', itemId: item.id, index: edgeIndex })}
        />
      ))}
      {vertices.map((vertex, vertexIndex) => (
        <InteractiveHandle
          key={`vertex-${vertexIndex}`}
          label={`vertex:${vertexIndex}`}
          name="polygon-vertex"
          x={vertex.x}
          y={vertex.y}
          radius={handleRadius}
          strokeWidth={handleStroke}
          fillColor={vertexIndex === selectedVertexIndex ? SELECTION_STROKE : HANDLE_FILL}
          plusGlyph={false}
          freeCore={null}
          interactive={handlesInteractive}
          rotation={0}
          onMouseDown={pressOn({ kind: 'vertex', itemId: item.id, index: vertexIndex })}
        />
      ))}
    </pixiContainer>
  );
}
