import type { CanvasItem } from '../../../document/documentTypes';
import { getItemDisplayKind, isLineItem } from '../../../document/polygonVertices';
import { getRenderBox } from '../../../geometry/renderBox';
import { localToStage, type Point } from '../../../geometry/transform2d';
import { getShapeOverlayHandlePoints } from '../overlays/overlayGeometry';
import type { BBTestBox, BBTestSelectedItem, BBTestState, BBTestTurnedBox } from './types';

type Rect = { x: number; y: number; width: number; height: number };

/** The stage's React state the harness reports, as CanvasStage hands it over. */
export interface HarnessInputs {
  rendererReady: boolean;
  zoom: number;
  rasterZoom: number;
  pan: Point;
  // The stage's size in CSS pixels.
  viewportSize: { width: number; height: number };
  session: { kind: string; handle?: string } | null;
  previewItem: CanvasItem | null;
  cropSession: { crop: Rect; fullImageItem: CanvasItem; previewItem: CanvasItem } | null;
  selectedNodeIds: string[];
  renderedItems: CanvasItem[];
  renderedSelectedItems: CanvasItem[];
  selectedDocumentItem: CanvasItem | null;
  groupOverlayFrame: { bounds: Rect; rotation: number } | null;
  groupHandleViewportPoints: Record<string, Point> | null;
  groupRotaterViewportPoint: Point | null;
  cropHandleViewportPoints: Record<string, Point> | null;
  cropFullImageHandleViewportPoints: Record<string, Point> | null;
  cropFullImageRotaterViewportPoint: Point | null;
  subgroupOutlineFrames: Array<{ bounds: Rect }>;
  lastDrilldownSource: 'item-hit' | 'stage-surface' | null;
  guideCount: number;
}

/** What the Pixi scene shows, read when the state is asked for. */
export interface SceneFacts {
  canvasPresent: boolean;
  mounted: string[];
  lastPressTarget: string | null;
}

function turnedBox(item: CanvasItem): BBTestTurnedBox {
  // A line has no turn of its own: its vertices carry it.
  return { ...getRenderBox(item), rotation: isLineItem(item) ? 0 : item.rotation };
}

function box(item: CanvasItem): BBTestBox {
  return { ...turnedBox(item), id: item.id, kind: getItemDisplayKind(item) };
}

function selectedItem(item: CanvasItem): BBTestSelectedItem {
  if (isLineItem(item)) {
    return { ...box(item), outlinePoints: item.vertices.map(({ x, y }) => ({ x, y })) };
  }
  const { x, y, width, height } = getRenderBox(item);
  const corners = [
    { x: 0, y: 0 },
    { x: width, y: 0 },
    { x: width, y: height },
    { x: 0, y: height },
  ];
  return { ...box(item), outlinePoints: corners.map((corner) => localToStage(corner, { x, y }, item.rotation)) };
}

const HANDLED_SESSIONS = new Set(['resize', 'rotate', 'group-resize', 'group-rotate']);

export function buildHarnessState(inputs: HarnessInputs, scene: SceneFacts): BBTestState {
  const { cropSession, groupOverlayFrame, session } = inputs;
  return {
    ready: inputs.rendererReady && scene.canvasPresent,
    viewport: { zoom: inputs.zoom, rasterZoom: inputs.rasterZoom, panX: inputs.pan.x, panY: inputs.pan.y },
    stageSize: { width: inputs.viewportSize.width, height: inputs.viewportSize.height },
    sessionKind: cropSession ? 'image-crop' : (session?.kind ?? null),
    sessionHandle: session && HANDLED_SESSIONS.has(session.kind) ? (session.handle ?? null) : null,
    selectedNodeIds: [...inputs.selectedNodeIds],
    renderedItemCount: inputs.renderedItems.length,
    documentItem: inputs.selectedDocumentItem ? box(inputs.selectedDocumentItem) : null,
    previewItem: inputs.previewItem ? box(inputs.previewItem) : null,
    selectedItems: inputs.renderedSelectedItems.map(selectedItem),
    groupFrame: groupOverlayFrame
      ? {
          ...groupOverlayFrame.bounds,
          rotation: groupOverlayFrame.rotation,
          center: {
            x: groupOverlayFrame.bounds.x + groupOverlayFrame.bounds.width / 2,
            y: groupOverlayFrame.bounds.y + groupOverlayFrame.bounds.height / 2,
          },
        }
      : null,
    groupHandleViewportPoints: inputs.groupHandleViewportPoints,
    groupRotaterViewportPoint: inputs.groupRotaterViewportPoint,
    subgroupOutlineFrames: inputs.subgroupOutlineFrames.map((frame) => ({ ...frame.bounds })),
    cropSession: cropSession
      ? {
          crop: cropSession.crop,
          previewItem: turnedBox(cropSession.previewItem),
          fullImageItem: turnedBox(cropSession.fullImageItem),
          cropHandlePoints: getShapeOverlayHandlePoints(cropSession.previewItem, inputs.zoom),
          fullImageHandlePoints: getShapeOverlayHandlePoints(cropSession.fullImageItem, inputs.zoom),
          cropHandleViewportPoints: inputs.cropHandleViewportPoints,
          fullImageHandleViewportPoints: inputs.cropFullImageHandleViewportPoints,
          fullImageRotaterViewportPoint: inputs.cropFullImageRotaterViewportPoint,
        }
      : null,
    lastDrilldownSource: inputs.lastDrilldownSource,
    guideCount: inputs.guideCount,
    mounted: scene.mounted,
    lastPressTarget: scene.lastPressTarget,
  };
}
