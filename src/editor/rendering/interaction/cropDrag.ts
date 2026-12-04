import type {
  CanvasItem,
  GuideLine,
  ImageCanvasItem,
  ImageCropRect,
  ImageSourceTransform,
  SnapRect,
} from '../../document/documentTypes';
import { bakeItemScale } from '../../document/itemScale';
import type { ResizeHandle, TransformBoxHandle } from '../../geometry/handles';
import { buildSnapCandidates, SNAP_THRESHOLD, type SnapCandidates } from '../../geometry/snapping';
import type { Point } from '../../geometry/transform2d';
import {
  buildCropPanSnapCandidates,
  buildCropResizeSnapCandidates,
  buildFullImageTransformItem,
  buildImageCropCommitChanges,
  buildImagePreviewItem,
  buildSourceTransformFromFullImageItem,
  panImageUnderCrop,
  resizeImageCrop,
} from './imageCropGeometry';
import { getShapeHandlePoints } from './interactionGeometry';
import {
  createResizeSession,
  createRotateSession,
  resolveInteractionSession,
  type ResizeSession,
  type RotateSession,
} from './interactionSession';
import { snapOff, type Modifiers } from './modifiers';

/**
 * Crop mode on one image. It works on the box as drawn: `previewItem` is the
 * image with its scale folded into width and height, and its `crop` is the
 * crop as it stands.
 */
export interface CropMode {
  itemId: string;
  /** The document's item as crop mode found it: Escape puts its geometry back. */
  originalItem: ImageCanvasItem;
  /** The crop frame, which the canvas draws in place of the item. */
  previewItem: ImageCanvasItem;
  /** The whole picture, of which the frame shows a part. */
  fullImageItem: ImageCanvasItem;
  /** The document's item crop mode last followed: it follows the document again only when that changes. */
  sourceItem: ImageCanvasItem;
}

/** A drag in crop mode. Each starts from `base`, the preview at the press. */
export type CropDrag =
  | {
      kind: 'crop-resize';
      base: ImageCanvasItem;
      handle: ResizeHandle;
      pointerOffset: Point;
      snap: SnapCandidates;
      guides: GuideLine[];
    }
  | { kind: 'crop-pan'; base: ImageCanvasItem; pointerStart: Point; snap: SnapCandidates; guides: GuideLine[] }
  // A resize or a turn of the whole picture under the frame.
  | { kind: 'crop-image'; base: ImageCanvasItem; session: ResizeSession | RotateSession; guides: GuideLine[] };

/** What a press in crop mode lands on: a handle of the frame, a handle of the picture, or the picture. */
export type CropPressTarget =
  | { kind: 'crop-frame-handle'; handle: ResizeHandle }
  | { kind: 'crop-image-handle'; handle: TransformBoxHandle }
  | { kind: 'crop-image' };

/** What a crop drag snaps to: the bounds of every other item, and the stage's. */
interface CropSnapContext {
  siblingBoxes: SnapRect[];
  stageBounds: SnapRect;
}

export function startCropMode(item: ImageCanvasItem): CropMode {
  const previewItem = bakeItemScale(item);
  return {
    itemId: item.id,
    originalItem: item,
    previewItem,
    fullImageItem: buildFullImageTransformItem(previewItem),
    sourceItem: item,
  };
}

/** The drag a press starts, with the lines it snaps to built once, here. */
export function beginCropDrag(
  mode: CropMode,
  target: CropPressTarget,
  pointer: Point,
  context: CropSnapContext,
): CropDrag {
  const base = mode.previewItem;
  switch (target.kind) {
    case 'crop-frame-handle': {
      const handlePoint = getShapeHandlePoints(base)[target.handle];
      return {
        kind: 'crop-resize',
        base,
        handle: target.handle,
        pointerOffset: { x: pointer.x - handlePoint.x, y: pointer.y - handlePoint.y },
        snap: buildCropResizeSnapCandidates(base, context.siblingBoxes, context.stageBounds),
        guides: [],
      };
    }
    case 'crop-image':
      return {
        kind: 'crop-pan',
        base,
        pointerStart: pointer,
        snap: buildCropPanSnapCandidates(base, context.siblingBoxes, context.stageBounds),
        guides: [],
      };
    case 'crop-image-handle':
      return {
        kind: 'crop-image',
        base,
        session:
          target.handle === 'rotater'
            ? createRotateSession(mode.fullImageItem, pointer)
            : createResizeSession(
                mode.fullImageItem,
                target.handle,
                pointer,
                buildSnapCandidates(context.siblingBoxes, context.stageBounds),
              ),
        guides: [],
      };
  }
}

/**
 * Crop mode and its drag with the pointer at `pointer` and these keys held.
 * Crop reads Ctrl (snapping off) and Shift only: Alt would make an Alt+corner
 * drag of the picture proportional and scaling, so it is masked here.
 */
export function resolveCropDrag(
  mode: CropMode,
  drag: CropDrag,
  pointer: Point,
  modifiers: Modifiers,
  context: { zoom: number },
): { mode: CropMode; drag: CropDrag } {
  // The threshold is screen pixels at this move's zoom.
  const snapTo = (candidates: SnapCandidates) =>
    snapOff(modifiers) ? null : { candidates, threshold: SNAP_THRESHOLD / context.zoom };
  switch (drag.kind) {
    case 'crop-resize': {
      const next = resizeImageCrop({
        baseItem: drag.base,
        handle: drag.handle,
        pointer,
        pointerOffset: drag.pointerOffset,
        snap: snapTo(drag.snap),
      });
      return {
        mode: { ...mode, previewItem: next.previewItem, fullImageItem: next.fullImageItem },
        drag: { ...drag, guides: next.guides },
      };
    }
    case 'crop-pan': {
      const next = panImageUnderCrop({
        baseItem: drag.base,
        pointerStart: drag.pointerStart,
        pointer,
        snap: snapTo(drag.snap),
      });
      return {
        mode: { ...mode, previewItem: next.previewItem, fullImageItem: next.fullImageItem },
        drag: { ...drag, guides: next.guides },
      };
    }
    case 'crop-image': {
      // Each move resolves the press's session afresh. A turn never snaps,
      // so its guides are always empty.
      const resolved = resolveInteractionSession(drag.session, pointer, { ...modifiers, alt: false }, context);
      const fullImageItem = resolved.kind === 'resize' || resolved.kind === 'rotate' ? resolved.previewItem : null;
      if (fullImageItem?.kind !== 'image') {
        return { mode, drag };
      }
      const previewItem = buildImagePreviewItem(drag.base, buildSourceTransformFromFullImageItem(drag.base, fullImageItem));
      return {
        mode: { ...mode, previewItem, fullImageItem },
        drag: { ...drag, guides: resolved.guides },
      };
    }
  }
}

/** Crop mode as it was before a drag that is dropped. */
export function cancelCropDrag(mode: CropMode, drag: CropDrag): CropMode {
  return { ...mode, previewItem: drag.base, fullImageItem: buildFullImageTransformItem(drag.base) };
}

/**
 * Crop mode carried on from the document's copy of the image, which changed
 * under it (a finished drag landing, an edit in the properties panel, undo).
 */
export function cropFollowsDocument(mode: CropMode, documentItem: ImageCanvasItem): CropMode {
  const previewItem = bakeItemScale(documentItem);
  return { ...mode, previewItem, fullImageItem: buildFullImageTransformItem(previewItem), sourceItem: documentItem };
}

/**
 * The changes that write crop mode's preview to the document, or null when it
 * changes nothing. They are worked out against the document's copy, which
 * keeps its own scale.
 */
export function cropCommitChanges(mode: CropMode, documentItem: CanvasItem | null): Partial<ImageCanvasItem> | null {
  return buildImageCropCommitChanges(documentItem?.kind === 'image' ? documentItem : mode.originalItem, mode.previewItem);
}

/** Everything about an image that crop mode can change. */
function cropGeometryOf(item: ImageCanvasItem) {
  return {
    x: item.x,
    y: item.y,
    width: item.width,
    height: item.height,
    rotation: item.rotation,
    crop: item.crop,
    sourceTransform: item.sourceTransform,
    scaleX: item.scaleX,
    scaleY: item.scaleY,
  };
}

const sameCrop = (left: ImageCropRect, right: ImageCropRect) =>
  left.x === right.x && left.y === right.y && left.width === right.width && left.height === right.height;

const sameSourceTransform = (left: ImageSourceTransform, right: ImageSourceTransform) =>
  left.x === right.x &&
  left.y === right.y &&
  left.width === right.width &&
  left.height === right.height &&
  left.rotation === right.rotation;

/**
 * What leaving crop mode with Escape writes: the image's geometry as crop
 * mode found it, or null when the document's copy has it already.
 */
export function cropEscapeChanges(mode: CropMode, documentItem: CanvasItem | null): Partial<ImageCanvasItem> | null {
  if (documentItem?.kind !== 'image' || documentItem === mode.originalItem) {
    return null;
  }
  const original = cropGeometryOf(mode.originalItem);
  const now = cropGeometryOf(documentItem);
  const same =
    now.x === original.x &&
    now.y === original.y &&
    now.width === original.width &&
    now.height === original.height &&
    now.rotation === original.rotation &&
    now.scaleX === original.scaleX &&
    now.scaleY === original.scaleY &&
    sameCrop(now.crop, original.crop) &&
    sameSourceTransform(now.sourceTransform, original.sourceTransform);
  return same ? null : original;
}

/**
 * TEMPORARY, until E9 ports the hook tests that read it: crop mode in the
 * shape the interaction hook returned before E7.
 */
interface LegacyCropSession {
  itemId: string;
  originalItem: ImageCanvasItem;
  previewItem: ImageCanvasItem;
  fullImageItem: ImageCanvasItem;
  crop: ImageCropRect;
  activeInteraction:
    | { kind: 'crop-resize'; handle: ResizeHandle; pointerOffset: Point; initialPreviewItem: ImageCanvasItem; snap: SnapCandidates }
    | { kind: 'image-pan'; pointerStart: Point; initialPreviewItem: ImageCanvasItem; snap: SnapCandidates }
    | { kind: 'full-resize'; resizeSession: ResizeSession; initialPreviewItem: ImageCanvasItem }
    | { kind: 'full-rotate'; rotateSession: RotateSession; initialPreviewItem: ImageCanvasItem }
    | null;
}

function legacyInteraction(drag: CropDrag | null): LegacyCropSession['activeInteraction'] {
  if (!drag) return null;
  switch (drag.kind) {
    case 'crop-resize':
      return {
        kind: 'crop-resize',
        handle: drag.handle,
        pointerOffset: drag.pointerOffset,
        initialPreviewItem: drag.base,
        snap: drag.snap,
      };
    case 'crop-pan':
      return { kind: 'image-pan', pointerStart: drag.pointerStart, initialPreviewItem: drag.base, snap: drag.snap };
    case 'crop-image':
      return drag.session.kind === 'rotate'
        ? { kind: 'full-rotate', rotateSession: drag.session, initialPreviewItem: drag.base }
        : { kind: 'full-resize', resizeSession: drag.session, initialPreviewItem: drag.base };
  }
}

export function toLegacyCropSession(mode: CropMode, drag: CropDrag | null): LegacyCropSession {
  return {
    itemId: mode.itemId,
    originalItem: mode.originalItem,
    previewItem: mode.previewItem,
    fullImageItem: mode.fullImageItem,
    crop: mode.previewItem.crop,
    activeInteraction: legacyInteraction(drag),
  };
}
