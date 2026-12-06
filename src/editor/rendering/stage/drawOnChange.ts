/**
 * The stage draws a frame only when what it shows has changed
 * (docs/rendering.md, "Frames"). Pixi's application draws one on every tick of
 * its ticker, once for every animation frame, changed or not; `drawOnChange`
 * takes that render off the ticker and draws on a tick only when one of these
 * holds:
 *
 * - Pixi has recorded a change to the scene since its last render
 *   (`changedSinceDrawn`): a transform, a colour, visibility, a texture or a
 *   text given to an object, a drawing drawn again, an object added or removed.
 *   (A change to the stage itself Pixi records nowhere: it is counted here.)
 * - Any render but the frame before ran since (the renderer counts its
 *   renders): one off the screen, as an export's or the one that draws a text's
 *   picture, takes changes in without the screen having shown them.
 * - A frame was asked for (`requestFrame`). That is for every change Pixi does
 *   not record: one list of filters in place of another, a filter's settings
 *   or its area, the pixels of a texture drawn again in place. Code that makes
 *   such a change asks for its frame. The renderer resized, and its WebGL
 *   context restored, ask here.
 *
 * Nothing draws a frame "to be safe": on the NVIDIA card drawing an unchanged
 * scene again moves pixels (B6 in docs/reviews/bug-followups.md), and a
 * periodic frame would hide a request that is missing.
 */
import { useLayoutEffect } from 'react';
import { UPDATE_PRIORITY, type Application, type Container, type RenderGroup } from 'pixi.js';

/** How many frames have been asked for. Each stage draws one when the count has moved since its last. */
let requests = 0;

/**
 * Asks every stage for a frame at its next tick: for a change to what the
 * screen shows that Pixi does not record (see the top of this file).
 */
export function requestFrame(): void {
  requests += 1;
}

/**
 * Asks for a frame when `value` is another than at the last render: for what
 * a component hands Pixi without Pixi recording it, as one list of filters in
 * place of another.
 */
export function useFrameFor(value: unknown): void {
  useLayoutEffect(requestFrame, [value]);
}

/**
 * Whether Pixi has recorded a change in `group` or a render group inside it
 * since it took them in, which is when it last drew them. The fields are
 * Pixi's own record of what its next render has to do.
 */
function groupChanged(group: RenderGroup): boolean {
  if (group.structureDidChange || group.childrenRenderablesToUpdate.index > 0) return true;
  for (const depth of Object.values(group.childrenToUpdate)) {
    if (depth.index > 0) return true;
  }
  return group.renderGroupChildren.some(groupChanged);
}

/**
 * Whether anything in `container` changed, as far as Pixi records changes,
 * since it was last drawn (it is a render group of its own once drawn).
 */
export function changedSinceDrawn({ renderGroup: group }: Container): boolean {
  return !group || groupChanged(group);
}

/** The frames a stage draws, for the test harness (`rendererStats`). */
export interface StageFrames {
  /** How many frames the stage has drawn to the screen. */
  readonly drawn: number;
  /** Whether the stage draws a frame at its next tick. */
  due(): boolean;
  /** Draws a frame now, due or not. */
  draw(): void;
}

const framesByApp = new WeakMap<Application, StageFrames>();

/** The frames of an application that `drawOnChange` draws. */
export const stageFramesOf = (app: Application): StageFrames | undefined => framesByApp.get(app);

/**
 * Has `app` draw its stage only when a frame is due (see the top of this
 * file), in the place in each tick where it drew every time.
 */
export function drawOnChange(app: Application): StageFrames {
  const { renderer, stage, ticker } = app;
  // What the last frame had seen: the requests made by then, the changes made
  // to the stage itself, and the renders the renderer had done, the frame's
  // own included. Pixi records a change to a container with the render group
  // it lies in, so one to the stage, which lies in none, is in no group's
  // record: it shows only in the stage's own count of its changes.
  let seenRequests = -1;
  let seenStageChanges = -1;
  let seenRenders = -1;
  let drawn = 0;
  const frames: StageFrames = {
    get drawn() {
      return drawn;
    },
    due: () =>
      requests !== seenRequests ||
      stage._didContainerChangeTick !== seenStageChanges ||
      renderer.tick !== seenRenders ||
      changedSinceDrawn(stage),
    draw() {
      // Before the render: a frame asked for while it runs is the next one.
      seenRequests = requests;
      seenStageChanges = stage._didContainerChangeTick;
      app.render();
      seenRenders = renderer.tick;
      drawn += 1;
    },
  };
  framesByApp.set(app, frames);
  // A canvas given another size is empty, and one whose context was lost.
  renderer.on('resize', requestFrame);
  app.canvas.addEventListener('webglcontextrestored', requestFrame);
  // The ticker goes on as the stage's clock: an export stops and starts it
  // (`exportTextRedraw`), and a tick that draws nothing costs next to nothing.
  ticker.remove(app.render, app);
  ticker.add(
    () => {
      if (frames.due()) frames.draw();
    },
    undefined,
    UPDATE_PRIORITY.LOW,
  );
  return frames;
}
