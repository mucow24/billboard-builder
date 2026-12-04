import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { ResizeHandle } from '../../geometry/handles';
import { type Point } from '../../geometry/transform2d';
import {
  beginCropDrag,
  cancelCropDrag,
  cropCommitChanges,
  cropEscapeChanges,
  cropFollowsDocument,
  resolveCropDrag,
  startCropMode,
  toLegacyCropSession,
  type CropDrag,
  type CropMode,
  type CropPressTarget,
} from './cropDrag';
import type { Modifiers } from './modifiers';
import { getItemAABB } from './selectionGeometry';
import { isEditableTarget } from '../../input/domUtils';
import type {
  CanvasItem,
  GuideLine,
  ImageCanvasItem,
} from '../../document/documentTypes';

/** Crop mode, and the drag in it while the button is held. */
interface CropState {
  mode: CropMode;
  drag: CropDrag | null;
}

interface UseCropSessionParams {
  orderedItems: CanvasItem[];
  stageBounds: { x: number; y: number; width: number; height: number };
  zoom: number;
  onUpdateItem: (itemId: string, changes: Partial<CanvasItem>) => void;
  updateGuides: (guides: GuideLine[]) => void;
}

export function useCropSession({
  orderedItems,
  stageBounds,
  zoom,
  onUpdateItem,
  updateGuides,
}: UseCropSessionParams) {
  const cropRef = useRef<CropState | null>(null);
  const [crop, setCrop] = useState<CropState | null>(null);

  // React state is updated synchronously: its auto-batching coalesces the
  // updates of one event handler, and the effect that adds the window
  // listeners for a crop drag must run in time for the drag's first move.
  const updateCrop = useCallback((next: CropState | null) => {
    cropRef.current = next;
    setCrop(next);
  }, []);

  const startCropSession = useCallback((item: ImageCanvasItem) => {
    updateCrop({ mode: startCropMode(item), drag: null });
  }, [updateCrop]);

  const findDocumentItem = useCallback(
    (itemId: string) => orderedItems.find((entry) => entry.id === itemId) ?? null,
    [orderedItems],
  );

  // The document's copy of the image being cropped. Each crop drag is
  // written to the document as it ends, so between drags this is what crop
  // mode shows, and the properties panel sees the crop as it stands.
  const documentItem = crop ? findDocumentItem(crop.mode.itemId) : null;

  const writePreviewToDocument = useCallback((mode: CropMode) => {
    const changes = cropCommitChanges(mode, findDocumentItem(mode.itemId));
    if (changes) {
      onUpdateItem(mode.itemId, changes);
    }
  }, [findDocumentItem, onUpdateItem]);

  // When the document's copy changes under crop mode (a finished drag
  // landing, an edit in the properties panel, undo), carry on from it.
  useEffect(() => {
    const current = cropRef.current;
    if (
      !current ||
      current.drag ||
      documentItem?.kind !== 'image' ||
      documentItem === current.mode.previewItem
    ) {
      return;
    }
    updateCrop({ ...current, mode: cropFollowsDocument(current.mode, documentItem) });
  }, [documentItem, updateCrop]);

  // The image left the canvas under crop mode (deleted, cut, its insert
  // undone, hidden): crop mode ends with it. There is nothing to write back.
  useEffect(() => {
    if (crop && documentItem?.kind !== 'image') {
      updateGuides([]);
      updateCrop(null);
    }
  }, [crop, documentItem, updateGuides, updateCrop]);

  const commitCropSession = useCallback(() => {
    const current = cropRef.current;
    if (!current) {
      return false;
    }
    updateGuides([]);
    writePreviewToDocument(current.mode);
    updateCrop(null);
    return true;
  }, [updateGuides, writePreviewToDocument, updateCrop]);

  /** Leaves crop mode with the image as it was on the way in. */
  const cancelCropSession = useCallback(() => {
    const current = cropRef.current;
    if (!current) {
      return false;
    }
    updateGuides([]);
    const changes = cropEscapeChanges(current.mode, findDocumentItem(current.mode.itemId));
    if (changes) {
      onUpdateItem(current.mode.itemId, changes);
    }
    updateCrop(null);
    return true;
  }, [findDocumentItem, onUpdateItem, updateGuides, updateCrop]);

  useEffect(() => {
    if (!crop) {
      return;
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape') {
        return;
      }
      // Escape in a text field (an inspector input, the HUD zoom field)
      // belongs to that field, not to crop mode.
      if (isEditableTarget(event.target)) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      cancelCropSession();
    }

    window.document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.document.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [cancelCropSession, crop]);

  // A press starts a drag. The lines it snaps to (the stage's, and those of
  // every item but the image) are built once, here.
  const beginDrag = useCallback((target: CropPressTarget, pointer: Point) => {
    const current = cropRef.current;
    if (!current) {
      return;
    }
    const siblingBoxes = orderedItems.filter((entry) => entry.id !== current.mode.itemId).map(getItemAABB);
    updateCrop({
      ...current,
      drag: beginCropDrag(current.mode, target, pointer, { siblingBoxes, stageBounds }),
    });
  }, [orderedItems, stageBounds, updateCrop]);

  const beginCropResize = useCallback((handle: ResizeHandle, pointer: Point) => {
    beginDrag({ kind: 'crop-frame-handle', handle }, pointer);
  }, [beginDrag]);

  const beginCropPan = useCallback((pointer: Point) => {
    beginDrag({ kind: 'crop-image' }, pointer);
  }, [beginDrag]);

  const beginCropFullResize = useCallback((handle: ResizeHandle, pointer: Point) => {
    beginDrag({ kind: 'crop-image-handle', handle }, pointer);
  }, [beginDrag]);

  const beginCropFullRotate = useCallback((pointer: Point) => {
    beginDrag({ kind: 'crop-image-handle', handle: 'rotater' }, pointer);
  }, [beginDrag]);

  const advanceCropInteractionAtPointer = useCallback((pointer: Point | null, modifiers: Modifiers) => {
    const current = cropRef.current;
    if (!current?.drag || !pointer) {
      return;
    }
    const next = resolveCropDrag(current.mode, current.drag, pointer, modifiers, { zoom });
    if (next.mode === current.mode && next.drag === current.drag) {
      return;
    }
    updateGuides(next.drag.guides);
    updateCrop(next);
  }, [updateGuides, updateCrop, zoom]);

  const endCropInteraction = useCallback(() => {
    const current = cropRef.current;
    if (!current?.drag) {
      return false;
    }
    updateGuides([]);
    updateCrop({ mode: current.mode, drag: null });
    writePreviewToDocument(current.mode);
    return true;
  }, [updateGuides, updateCrop, writePreviewToDocument]);

  /** Drops the drag in progress: crop mode stays, as it was before the press. */
  const cancelCropInteraction = useCallback(() => {
    const current = cropRef.current;
    if (!current?.drag) {
      return false;
    }
    updateGuides([]);
    updateCrop({ mode: cancelCropDrag(current.mode, current.drag), drag: null });
    return true;
  }, [updateGuides, updateCrop]);

  // TEMPORARY, until E9 ports the hook tests that read it: crop mode in the
  // shape the hook returned before E7.
  const cropSession = useMemo(() => (crop ? toLegacyCropSession(crop.mode, crop.drag) : null), [crop]);

  return {
    crop,
    cropRef,
    cropSession,
    startCropSession,
    commitCropSession,
    beginCropResize,
    beginCropPan,
    beginCropFullResize,
    beginCropFullRotate,
    advanceCropInteractionAtPointer,
    endCropInteraction,
    cancelCropInteraction,
  };
}
