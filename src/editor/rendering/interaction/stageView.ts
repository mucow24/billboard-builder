import type { CanvasItem, GuideLine } from '../../document/documentTypes';
import { isCanvasItemNode } from '../../document/sceneGraph';
import { guidesOf } from './gesture';
import { renderedItemsOf, selectionFramesOf } from './gestureDrags';
import {
  isCropDrag,
  isSession,
  type GestureScene,
  type GestureState,
  type ViewportBox,
} from './gestureTypes';
import { boxFromCorners } from './gestureViewport';
import type { RenderBox } from '../../geometry/renderBox';
import type { InteractionSession, SelectionFrame } from './interactionSession';
import type { CropDrag, CropMode } from './cropDrag';
import type { RenderableCanvasItem } from './renderAdapter';
import { getSelectionRenderBounds } from './selectionGeometry';

/** A group outlined around the selection: the parent of a drilled-in item, or each selected group. */
export interface SubgroupOutlineFrame {
  nodeId: string;
  bounds: RenderBox;
}

/**
 * What the stage draws and reads of the gesture machine and the scene: one
 * pure function of the two (deriveStageView), so every reader sees the same
 * render's answer.
 */
export interface StageView {
  /** The session under way (a drag, resize, rotate, create or marquee), or null. */
  session: InteractionSession | null;
  /** Crop mode, which outlives its drags. */
  cropMode: CropMode | null;
  /** The crop drag while its button is held. */
  cropDrag: CropDrag | null;
  /** The snap guides the gesture shows; NO_GUIDES, the one empty list, while it shows none. */
  guides: GuideLine[];
  /**
   * A gesture that commits what it started from when it ends: a session or
   * a crop drag. The undo gate holds while it is under way.
   */
  gestureActive: boolean;
  /** The items as drawn: the gesture's preview and the crop preview over the scene. Untouched items keep their identity. */
  renderedItems: RenderableCanvasItem[];
  renderedSelectedItems: RenderableCanvasItem[];
  renderedGroupBounds: RenderBox | null;
  renderedSelectionFrame: SelectionFrame | null;
  /** The first selected node, when it is an item. */
  selectedDocumentItem: CanvasItem | null;
  /** That item as drawn. */
  selectedRenderedItem: RenderableCanvasItem | null;
  /** How the last drill into a group was made (read by the test harness). */
  drilldownSource: GestureState['drilldownSource'];
  /**
   * From the press on blank canvas until release. Counting the pending press
   * matters: a marquee's first move can select items in a render where the
   * session itself has not landed yet, and the pending flag still holds there.
   */
  marqueeInProgress: boolean;
  panning: boolean;
  /** The zoom box once the press has dragged past its minimum. */
  zoomBox: ViewportBox | null;
  /** A lock sits on, under or around a selected node. */
  selectionLocked: boolean;
  /** The selection holds a generator, which always fills the canvas. */
  selectionHasGenerator: boolean;
  /**
   * The selection is drawn as outlines only: it is locked or holds a
   * generator (neither can be transformed), or a marquee is still selecting
   * it, so handles do not pop in and out under the pointer mid-drag.
   */
  hideTransformHandles: boolean;
  subgroupOutlineFrames: SubgroupOutlineFrame[];
}

function subgroupOutlineFramesOf(outlineGroupIds: readonly string[], renderedItems: RenderableCanvasItem[]) {
  return outlineGroupIds.flatMap((groupId) => {
    const bounds = getSelectionRenderBounds(renderedItems.filter((item) => item.groupPath.includes(groupId)));
    return bounds ? [{ nodeId: groupId, bounds }] : [];
  });
}

/** The stage's view of the scene and the gesture machine's state. */
export function deriveStageView(scene: GestureScene, state: GestureState): StageView {
  const { gesture } = state;
  const session = isSession(gesture) ? gesture : null;
  const cropDrag = isCropDrag(gesture) ? gesture : null;
  const renderedItems = renderedItemsOf(state, scene);
  const { renderedSelectedItems, renderedGroupBounds, renderedSelectionFrame } = selectionFramesOf(scene, state.frame, renderedItems);
  const firstSelected = scene.selectedNodes[0];
  const selectedDocumentItem = firstSelected && isCanvasItemNode(firstSelected) ? firstSelected : null;
  const marqueeInProgress = gesture.kind === 'pending-marquee' || session?.kind === 'marquee';
  return {
    session,
    cropMode: state.crop,
    cropDrag,
    guides: guidesOf(state),
    gestureActive: session !== null || cropDrag !== null,
    renderedItems,
    renderedSelectedItems,
    renderedGroupBounds,
    renderedSelectionFrame,
    selectedDocumentItem,
    selectedRenderedItem: renderedItems.find((item) => item.id === selectedDocumentItem?.id) ?? null,
    drilldownSource: state.drilldownSource,
    marqueeInProgress,
    panning: gesture.kind === 'pan',
    zoomBox: gesture.kind === 'zoom-box' && gesture.boxing ? boxFromCorners(gesture.start, gesture.current) : null,
    selectionLocked: scene.selectionLocked,
    selectionHasGenerator: scene.selectionHasGenerator,
    hideTransformHandles: scene.selectionLocked || scene.selectionHasGenerator || marqueeInProgress,
    subgroupOutlineFrames: subgroupOutlineFramesOf(scene.outlineGroupIds, renderedItems),
  };
}
