import type { Point } from '../../geometry/transform2d';
import { getRigidTurn, getSelectionFrameForRotation } from './selectionGeometry';
import { getItemSelectionPoints } from '../../geometry/itemBounds';
import type { CanvasItem } from '../../document/documentTypes';
import type { InteractionCommit, SelectionFrame } from './interactionSession';

export function currentSelectionSetSignature(itemIds: string[]): string {
  return [...itemIds].sort().join('\u0000');
}

/**
 * A selection frame together with the set of items it was made for (their
 * `currentSelectionSetSignature`) and how those items lay (`outline`,
 * `itemRotations`). A frame's rotation says how that one set was turned as a
 * whole; it means nothing for any other selection, or once the items have
 * been turned some other way.
 */
export interface OwnedSelectionFrame {
  frame: SelectionFrame;
  selectionSignature: string;
  /** The items' `selectionOutline` as the frame was fitted to them. */
  outline: Point[];
  /** The items' `selectionItemRotations` as the frame was fitted to them. */
  itemRotations: number[];
  /**
   * On the frame a gesture's commit leaves behind, until it has been compared
   * with the document once: the commit's items may reach the document only
   * with the next change.
   */
  awaitsCommit: boolean;
}

/**
 * The corner or vertex points of every item, item by item in an order that
 * depends only on the items' ids: comparable between two states of the same
 * selection.
 */
export function selectionOutline(items: CanvasItem[]): Point[] {
  return inIdOrder(items).flatMap((item) => getItemSelectionPoints(item));
}

/**
 * The rotation of every item that has one of its own, in the same order as
 * `selectionOutline`. Polygons and lines are left out: they turn by their
 * points.
 */
export function selectionItemRotations(items: CanvasItem[]): number[] {
  return inIdOrder(items)
    .filter((item) => item.kind !== 'polygon')
    .map((item) => item.rotation);
}

function inIdOrder(items: CanvasItem[]): CanvasItem[] {
  return [...items].sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
}

// Angles closer than this (degrees) are the same angle.
const FRAME_ANGLE_EPSILON = 1e-6;

/**
 * The frame for the items selected now, given the frame kept so far.
 *
 * The kept frame's rotation carries over only while it still describes the
 * same items. If they have moved or turned together since the frame was
 * fitted to them (a nudge, or an undo or redo of a move or a group rotation),
 * the frame turns with them. If they changed some other way but no item's own
 * rotation did (a resize, or its undo), they are as aligned with the frame as
 * before and it keeps its rotation. Other items, or the same ones with any of
 * them turned on its own, get an upright frame.
 *
 * The frame a gesture has just committed is for items the document may not
 * hold yet. If it does not, that frame stands as it is this once, and is
 * compared with the document again on the next change.
 */
export function nextOwnedSelectionFrame(
  current: OwnedSelectionFrame | null,
  selectedItems: CanvasItem[],
): OwnedSelectionFrame | null {
  const selectionSignature = currentSelectionSetSignature(selectedItems.map((item) => item.id));
  const outline = selectionOutline(selectedItems);
  const itemRotations = selectionItemRotations(selectedItems);
  const kept = selectionFrameFor(current, selectionSignature);
  let rotation = 0;
  if (current && kept) {
    const turn = getRigidTurn(current.outline, outline);
    const unmoved = turn !== null && Math.abs(turn) < FRAME_ANGLE_EPSILON;
    if (current.awaitsCommit && !unmoved) {
      return { ...current, awaitsCommit: false };
    }
    if (unmoved) {
      rotation = kept.rotation;
    } else if (turn !== null) {
      const turned = (((kept.rotation + turn + 180) % 360) + 360) % 360 - 180;
      // Exactly 0 for an upright frame: group resizing tests for it.
      rotation = Math.abs(turned) < FRAME_ANGLE_EPSILON ? 0 : turned;
    } else if (
      current.itemRotations.length === itemRotations.length &&
      current.itemRotations.every((before, index) => Math.abs(before - itemRotations[index]) < FRAME_ANGLE_EPSILON)
    ) {
      rotation = kept.rotation;
    }
  }
  const frame = getSelectionFrameForRotation(selectedItems, rotation, null);
  return frame ? { frame, selectionSignature, outline, itemRotations, awaitsCommit: false } : null;
}

/**
 * The frame a group gesture leaves behind, owned by the items as its commit
 * leaves them. `items` are the document's items before the commit.
 */
export function ownedFrameForGroupCommit(
  commit: Extract<InteractionCommit, { kind: 'group' }>,
  items: CanvasItem[],
): OwnedSelectionFrame | null {
  if (!commit.selectionFrame) {
    return null;
  }
  const itemsById = new Map(items.map((item) => [item.id, item] as const));
  const committedItems = commit.updates.flatMap(({ itemId, changes }) => {
    const item = itemsById.get(itemId);
    return item ? [{ ...item, ...changes } as CanvasItem] : [];
  });
  return {
    frame: commit.selectionFrame,
    selectionSignature: currentSelectionSetSignature(commit.updates.map((update) => update.itemId)),
    outline: selectionOutline(committedItems),
    itemRotations: selectionItemRotations(committedItems),
    awaitsCommit: true,
  };
}

/**
 * The kept frame if it belongs to the selection with this signature, and null
 * if it was made for other items: a different selection starts from an
 * upright frame of its own.
 */
export function selectionFrameFor(
  owned: OwnedSelectionFrame | null,
  selectionSignature: string,
): SelectionFrame | null {
  return owned && owned.selectionSignature === selectionSignature ? owned.frame : null;
}
