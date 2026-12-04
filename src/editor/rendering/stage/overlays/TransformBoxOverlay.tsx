import { useCallback, useMemo } from 'react';
import type { FederatedPointerEvent, Graphics } from 'pixi.js';

import {
  handlePointsForBox,
  RESIZE_HANDLE_NAMES,
  transformBoxCenter,
  type ResizeHandle,
  type TransformBox,
  type TransformBoxHandle,
} from '../../../geometry/handles';
import type { Point } from '../../../geometry/transform2d';
import { getCanvasOverlayMetrics, getHandleFreeCore } from '../overlayGeometry';
import { InteractiveHandle } from './InteractiveHandle';
import { HANDLE_FILL, HANDLE_REACH_IN_RADII, SELECTION_STROKE } from './overlayStyle';

export interface TransformBoxOverlayProps {
  // The Pixi label of the overlay's container.
  label: string;
  // Its handles are labelled `<handleLabel>:<name>` (metadata for the e2e test harness).
  handleLabel: 'handle' | 'group-handle';
  box: TransformBox;
  zoom: number;
  // The outline alone: no rotation line, no handles.
  outlineOnly: boolean;
  handlesInteractive: boolean;
  passHandlePress: ((e: FederatedPointerEvent) => boolean) | null;
  onResize: (handle: ResizeHandle, pointer: Point) => void;
  onRotate: (pointer: Point) => void;
  toCanvasPointer: (pointer: Point) => Point;
}

const HANDLE_NAMES: TransformBoxHandle[] = [...RESIZE_HANDLE_NAMES, 'rotater'];

/**
 * The box drawn around a selection, with its eight resize handles and the
 * rotater: around one item (turned about its corner) and around a group
 * selection (turned about its centre) alike.
 */
export function TransformBoxOverlay({
  label,
  handleLabel,
  box,
  zoom,
  outlineOnly,
  handlesInteractive,
  passHandlePress,
  onResize,
  onRotate,
  toCanvasPointer,
}: TransformBoxOverlayProps) {
  const { fullHandleRadius, handleStrokeWidth, rotateHandleOffset, selectionStrokeWidth } =
    getCanvasOverlayMetrics(zoom);
  // Memos key on the numbers: the box is built anew on every render.
  const { x: localX, y: localY, width, height } = box.local;
  const { x: pivotX, y: pivotY } = box.pivot;
  const { rotation } = box;

  const handlePoints = useMemo(
    () =>
      handlePointsForBox(
        { local: { x: localX, y: localY, width, height }, pivot: { x: pivotX, y: pivotY }, rotation },
        rotateHandleOffset,
      ),
    [localX, localY, width, height, pivotX, pivotY, rotation, rotateHandleOffset],
  );

  const freeCore = useMemo(
    () =>
      getHandleFreeCore(
        transformBoxCenter({
          local: { x: localX, y: localY, width, height },
          pivot: { x: pivotX, y: pivotY },
          rotation,
        }),
        width,
        height,
        rotation,
        fullHandleRadius * HANDLE_REACH_IN_RADII,
      ),
    [localX, localY, width, height, pivotX, pivotY, rotation, fullHandleRadius],
  );

  // The outline, in the box's own axes inside a container turned about the pivot.
  const drawOutline = useCallback(
    (g: Graphics) => {
      g.clear();
      g.rect(localX, localY, width, height);
      g.stroke({ color: SELECTION_STROKE, width: selectionStrokeWidth });
    },
    [localX, localY, width, height, selectionStrokeWidth],
  );

  // The line from the top edge to the rotater, on the stage.
  const drawRotationLine = useCallback(
    (g: Graphics) => {
      g.clear();
      const topCenter = handlePoints['top-center'];
      const rotater = handlePoints.rotater;
      g.moveTo(topCenter.x, topCenter.y);
      g.lineTo(rotater.x, rotater.y);
      g.stroke({ color: SELECTION_STROKE, width: selectionStrokeWidth });
    },
    [handlePoints, selectionStrokeWidth],
  );

  const handleMouseDownMap = useMemo(
    () =>
      Object.fromEntries(
        HANDLE_NAMES.map((name) => [
          name,
          (e: FederatedPointerEvent) => {
            // Only a left press is the handle's: the middle button pans, and that is
            // decided on the stage, which a stopped press never reaches.
            if ((e.nativeEvent as MouseEvent).button !== 0) return;
            e.stopPropagation();
            const canvasPointer = toCanvasPointer({ x: e.global.x, y: e.global.y });
            if (name === 'rotater') {
              onRotate(canvasPointer);
            } else {
              onResize(name, canvasPointer);
            }
          },
        ]),
      ) as Record<TransformBoxHandle, (e: FederatedPointerEvent) => void>,
    [onResize, onRotate, toCanvasPointer],
  );

  return (
    <pixiContainer label={label}>
      <pixiContainer x={pivotX} y={pivotY} rotation={(rotation * Math.PI) / 180}>
        <pixiGraphics draw={drawOutline} eventMode="none" />
      </pixiContainer>

      {outlineOnly ? null : <pixiGraphics draw={drawRotationLine} eventMode="none" />}

      {outlineOnly
        ? null
        : HANDLE_NAMES.map((name) => (
            <InteractiveHandle
              key={name}
              label={`${handleLabel}:${name}`}
              name={name}
              x={handlePoints[name].x}
              y={handlePoints[name].y}
              radius={fullHandleRadius}
              strokeWidth={handleStrokeWidth}
              fillColor={HANDLE_FILL}
              plusGlyph={false}
              freeCore={freeCore}
              interactive={handlesInteractive}
              passPress={passHandlePress}
              rotation={rotation}
              onMouseDown={handleMouseDownMap[name]}
            />
          ))}
    </pixiContainer>
  );
}
