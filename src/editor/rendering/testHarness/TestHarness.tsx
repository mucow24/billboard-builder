import { useEffect, useLayoutEffect, useRef } from 'react';

import type { ResizeHandle } from '../../geometry/handles';
import type { Point } from '../../geometry/transform2d';
import { getItemAABB } from '../interaction/selectionGeometry';
import type { CanvasRendererHandle, SceneNode } from '../renderer/canvasRendererTypes';
import { useCanvasTestApi } from '../stage/canvasTestApi';
import { buildHarnessState, type HarnessInputs } from './harnessState';
import { findNode, nearestLabel, readScene } from './sceneReader';
import type { BBTestHarness, BBTestPointUse, BBTestTarget } from './types';

// scripts/check-bundle.mjs looks for this text to prove a build holds the harness or does not.
const NAME = 'BB test harness';

/** The editing overlays' container: it carries the viewport's pan and zoom. */
const OVERLAYS_LABEL = 'editor-overlays';

export interface TestHarnessProps extends HarnessInputs {
  stageRef: React.RefObject<CanvasRendererHandle | null>;
  // For the synthetic dispatcher (canvasTestApi.ts), which lives here until
  // the real-mouse port deletes it (step C5).
  groupOverlayViewportRect: { left: number; top: number; width: number; height: number } | null;
  beginGroupDrag: (pointer: Point) => void;
  beginGroupResize: (handle: ResizeHandle, pointer: Point) => void;
  beginGroupRotate: (pointer: Point) => void;
  startPanDrag: (pointer: Point) => void;
}

function getCanvas(stageRef: TestHarnessProps['stageRef']): HTMLCanvasElement | null {
  const node = stageRef.current?.getContainerElement() ?? null;
  return node instanceof HTMLCanvasElement ? node : null;
}

function requireOverlays(stageRef: TestHarnessProps['stageRef']): SceneNode {
  const root = stageRef.current?.getSceneRoot() ?? null;
  const overlays = root && findNode(root, OVERLAYS_LABEL);
  if (!overlays) throw new Error(`${NAME}: the renderer has not started.`);
  return overlays;
}

/** Where a target is drawn, in the renderer's global coordinates (CSS pixels from the canvas's corner). */
function globalPoint(props: TestHarnessProps, target: BBTestTarget): Point {
  const overlays = requireOverlays(props.stageRef);
  if (typeof target === 'string') {
    const found = readScene(overlays).filter((entry) => entry.label === target);
    if (found.length !== 1) {
      throw new Error(`${NAME}: "${target}" is mounted ${found.length} times, not once.`);
    }
    return found[0].center;
  }
  const canvasPoint = 'item' in target ? itemMiddle(props, target.item) : target;
  const global = overlays.toGlobal(canvasPoint);
  return { x: global.x, y: global.y };
}

/**
 * The middle of an item's turned box, from its geometry: its scene container's
 * origin is its corner, and its label is on more than one node.
 */
function itemMiddle(props: TestHarnessProps, id: string): Point {
  const item = props.renderedItems.find((candidate) => candidate.id === id);
  if (!item) throw new Error(`${NAME}: no item "${id}" is drawn.`);
  const aabb = getItemAABB(item);
  return { x: aabb.x + aabb.width / 2, y: aabb.y + aabb.height / 2 };
}

/**
 * Installs `window.__BB_TEST__.state()` and `.point()` once, reading the
 * newest props on each call, and the synthetic dispatcher. Renders nothing.
 */
export default function TestHarness(props: TestHarnessProps) {
  const propsRef = useRef(props);
  useLayoutEffect(() => {
    propsRef.current = props;
  });

  useCanvasTestApi({
    stageRef: props.stageRef,
    renderedItems: props.renderedItems,
    pan: props.pan,
    zoom: props.zoom,
    rendererReady: props.rendererReady,
    groupHandleViewportPoints: props.groupHandleViewportPoints,
    groupRotaterViewportPoint: props.groupRotaterViewportPoint,
    groupOverlayViewportRect: props.groupOverlayViewportRect,
    beginGroupDrag: props.beginGroupDrag,
    beginGroupResize: props.beginGroupResize,
    beginGroupRotate: props.beginGroupRotate,
    startPanDrag: props.startPanDrag,
  });

  useEffect(() => {
    let lastPressTarget: string | null = null;
    // Before the scene sees the press (a capture listener on the window), so
    // the node is the one the press lands on, not what it opens.
    const notePress = (event: PointerEvent) => {
      const { stageRef } = propsRef.current;
      const canvas = getCanvas(stageRef);
      const handle = stageRef.current;
      if (!canvas || !handle || event.target !== canvas) return;
      const viewportPoint = handle.getPointerPosition(event);
      lastPressTarget = viewportPoint ? nearestLabel(handle.pickSceneNode(viewportPoint)) : null;
    };

    const harness: BBTestHarness = {
      state() {
        const current = propsRef.current;
        const root = current.stageRef.current?.getSceneRoot() ?? null;
        const overlays = root && findNode(root, OVERLAYS_LABEL);
        return buildHarnessState(current, {
          canvasPresent: getCanvas(current.stageRef) !== null,
          mounted: overlays ? readScene(overlays).map((entry) => entry.label) : [],
          lastPressTarget,
        });
      },
      point(target: BBTestTarget, use: BBTestPointUse) {
        const current = propsRef.current;
        const canvas = getCanvas(current.stageRef);
        if (!canvas) throw new Error(`${NAME}: no canvas in the page.`);
        const global = globalPoint(current, target);
        const rect = canvas.getBoundingClientRect();
        const page = { x: rect.left + global.x, y: rect.top + global.y };
        if (use === 'press') {
          const reached = document.elementFromPoint(page.x, page.y);
          if (reached !== canvas) {
            const what = reached ? `${reached.tagName.toLowerCase()}.${reached.className}` : 'nothing';
            throw new Error(`${NAME}: a press on ${JSON.stringify(target)} would reach ${what}, not the canvas.`);
          }
        }
        return page;
      },
    };

    window.addEventListener('pointerdown', notePress, true);
    // Other members (the dispatcher's, a proof kit's) stay on the object.
    window.__BB_TEST__ = { ...window.__BB_TEST__, ...harness };
    return () => {
      window.removeEventListener('pointerdown', notePress, true);
      const api = window.__BB_TEST__;
      if (!api) return;
      delete api.state;
      delete api.point;
      if (Object.keys(api).length === 0) delete window.__BB_TEST__;
    };
  }, []);

  return null;
}
