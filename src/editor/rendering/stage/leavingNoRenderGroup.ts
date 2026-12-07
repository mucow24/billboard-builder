import type { Container } from 'pixi.js';

/**
 * Runs `draw`, which has Pixi draw `container` somewhere other than the
 * screen, and leaves `container` a render group only if it was one before.
 *
 * Pixi makes a render group of whatever it is asked to draw
 * (`AbstractRenderer.render`) and leaves it one. The screen draws a render
 * group another way than what lies in its parent's group: its transform is
 * applied by the GPU, where the parent works each object's transform into its
 * vertices, and its objects are batched apart. On a graphics card the two
 * come out the same. An exact rasteriser, as Windows' software renderer is,
 * puts the edges of text a level or two apart, so the screen changed with the
 * first export and stayed changed (B67 in docs/reviews/bug-followups.md).
 *
 * `draw` is synchronous, so nothing sees the container as a render group
 * meanwhile, an export started during another's included.
 */
export function leavingNoRenderGroup<T>(container: Container, draw: () => T): T {
  const wasRenderGroup = container.isRenderGroup;
  try {
    return draw();
  } finally {
    if (!wasRenderGroup) container.disableRenderGroup();
  }
}
