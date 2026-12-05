import type { CanvasItem } from '../../../document/documentTypes';
import { getItemDisplayKind, isLineItem } from '../../../document/polygonVertices';
import { getRenderBox } from '../../../geometry/renderBox';
import { localToStage, type Point } from '../../../geometry/transform2d';
import type { InteractionSession } from '../../interaction/interactionSession';
import type { CropMode } from '../../interaction/cropDrag';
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
  /** The gesture machine's view (stageView.ts's StageView), as the stage draws it. */
  view: HarnessView;
  selectedNodeIds: string[];
  groupOverlayFrame: { bounds: Rect; rotation: number } | null;
  groupHandleViewportPoints: Record<string, Point> | null;
  groupRotaterViewportPoint: Point | null;
  cropHandleViewportPoints: Record<string, Point> | null;
  cropFullImageHandleViewportPoints: Record<string, Point> | null;
  cropFullImageRotaterViewportPoint: Point | null;
}

/** What the harness reads of the stage's view. */
export interface HarnessView {
  session: InteractionSession | null;
  cropMode: CropMode | null;
  renderedItems: CanvasItem[];
  renderedSelectedItems: CanvasItem[];
  selectedDocumentItem: CanvasItem | null;
  subgroupOutlineFrames: Array<{ bounds: Rect }>;
  drilldownSource: 'item-hit' | 'stage-surface' | null;
  guides: readonly unknown[];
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

/** The handle a resize or rotation is dragging; null for every other gesture. */
function sessionHandle(session: InteractionSession | null): string | null {
  switch (session?.kind) {
    case 'resize':
    case 'rotate':
    case 'group-resize':
    case 'group-rotate':
      return session.handle;
    default:
      return null;
  }
}

export function buildHarnessState(inputs: HarnessInputs, scene: SceneFacts): BBTestState {
  const { groupOverlayFrame, view } = inputs;
  const { cropMode, session } = view;
  const previewItem = session && 'previewItem' in session ? session.previewItem : null;
  return {
    ready: inputs.rendererReady && scene.canvasPresent,
    viewport: { zoom: inputs.zoom, rasterZoom: inputs.rasterZoom, panX: inputs.pan.x, panY: inputs.pan.y },
    stageSize: { width: inputs.viewportSize.width, height: inputs.viewportSize.height },
    sessionKind: cropMode ? 'image-crop' : (session?.kind ?? null),
    sessionHandle: sessionHandle(session),
    selectedNodeIds: [...inputs.selectedNodeIds],
    renderedItemCount: view.renderedItems.length,
    documentItem: view.selectedDocumentItem ? box(view.selectedDocumentItem) : null,
    previewItem: previewItem ? box(previewItem) : null,
    selectedItems: view.renderedSelectedItems.map(selectedItem),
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
    subgroupOutlineFrames: view.subgroupOutlineFrames.map((frame) => ({ ...frame.bounds })),
    cropSession: cropMode
      ? {
          crop: cropMode.previewItem.crop,
          previewItem: turnedBox(cropMode.previewItem),
          fullImageItem: turnedBox(cropMode.fullImageItem),
          cropHandlePoints: getShapeOverlayHandlePoints(cropMode.previewItem, inputs.zoom),
          fullImageHandlePoints: getShapeOverlayHandlePoints(cropMode.fullImageItem, inputs.zoom),
          cropHandleViewportPoints: inputs.cropHandleViewportPoints,
          fullImageHandleViewportPoints: inputs.cropFullImageHandleViewportPoints,
          fullImageRotaterViewportPoint: inputs.cropFullImageRotaterViewportPoint,
        }
      : null,
    lastDrilldownSource: view.drilldownSource,
    guideCount: view.guides.length,
    mounted: scene.mounted,
    lastPressTarget: scene.lastPressTarget,
  };
}
