// The renderer handle's scene picking (pickSceneNode, read by the e2e test
// harness for lastPressTarget) on a real Pixi scene. It lives in the stage
// folder because only the stage may import Pixi.
import type { ApplicationRef } from '@pixi/react';
import { Container, EventBoundary, Rectangle } from 'pixi.js';
// The app's bundle installs the event system's container methods (isInteractive and the like).
import 'pixi.js/events';
import { describe, expect, it } from 'vitest';

import { createPixiRendererHandle } from '../renderer/pixiRendererHandle';

/**
 * An application whose stage holds one pressable square at (10,10)-(30,30).
 * Its event system has handled no pointer event yet, so its root boundary has
 * no root target: Pixi sets that only as it handles the first one, after the
 * harness's capture listener has asked.
 */
function freshApplication() {
  const stage = new Container({ label: 'stage' });
  const square = new Container({ label: 'square', eventMode: 'static', hitArea: new Rectangle(10, 10, 20, 20) });
  stage.addChild(square);
  const rootBoundary = new EventBoundary();
  const application = { stage, renderer: { events: { rootBoundary } } };
  const appRef = { current: { getApplication: () => application } as unknown as ApplicationRef };
  return { appRef, rootBoundary, square };
}

describe('pickSceneNode', () => {
  it('picks the node under a point before Pixi has handled its first pointer event', () => {
    const { appRef, square } = freshApplication();
    const handle = createPixiRendererHandle(appRef, { current: null });

    expect(handle.pickSceneNode({ x: 20, y: 20 })).toBe(square);
    expect(handle.pickSceneNode({ x: 50, y: 50 })).toBeNull();
  });

  it("leaves the event system's own boundary as it was", () => {
    const { appRef, rootBoundary } = freshApplication();
    createPixiRendererHandle(appRef, { current: null }).pickSceneNode({ x: 20, y: 20 });

    expect(rootBoundary.rootTarget).toBeUndefined();
  });
});
