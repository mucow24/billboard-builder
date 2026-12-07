import { drawOnChange } from '../editor/rendering/stage/drawOnChange';

/**
 * For a test of code that asks the stage for a frame (`requestFrame`):
 * returns a function that says whether one was asked for since it was last
 * called. It watches an application that never changes and draws nothing, so
 * only a request makes a frame due there.
 */
export function watchFrameRequests(): () => boolean {
  const unchanged = { structureDidChange: false, childrenRenderablesToUpdate: { index: 0 }, childrenToUpdate: {}, renderGroupChildren: [] };
  const app = {
    stage: { renderGroup: unchanged, _didContainerChangeTick: 0 },
    renderer: { tick: 0, on: () => {} },
    canvas: document.createElement('canvas'),
    ticker: { add: () => {}, remove: () => {} },
    render: () => {},
  };
  const frames = drawOnChange(app as unknown as Parameters<typeof drawOnChange>[0]);
  frames.draw();
  return () => {
    const asked = frames.due();
    if (asked) frames.draw();
    return asked;
  };
}
