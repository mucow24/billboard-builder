import type { ApplicationRef } from '@pixi/react';
import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { useWheelKeptFromPage } from './keepWheelFromPage';

function wheel(target: EventTarget, init: WheelEventInit = {}) {
  const event = new WheelEvent('wheel', { cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
}

/** An application ref whose canvas exists once `ready` is passed as true. */
function renderWithCanvas() {
  const canvas = document.createElement('canvas');
  const appRef = { current: null as ApplicationRef | null };
  const hook = renderHook(({ ready }) => useWheelKeptFromPage(appRef, ready), {
    initialProps: { ready: false },
  });
  const initialise = () => {
    appRef.current = { getCanvas: () => canvas } as unknown as ApplicationRef;
    hook.rerender({ ready: true });
  };
  return { canvas, hook, initialise };
}

describe('useWheelKeptFromPage', () => {
  it('listens to the wheel without being passive, so it may cancel', () => {
    const { canvas, initialise } = renderWithCanvas();
    const addEventListener = vi.spyOn(canvas, 'addEventListener');

    initialise();

    expect(addEventListener).toHaveBeenCalledTimes(1);
    const [type, , options] = addEventListener.mock.calls[0];
    expect(type).toBe('wheel');
    expect(options).toMatchObject({ passive: false });
  });

  it.each([
    ['a vertical wheel', { deltaY: 100 }],
    ['Ctrl+wheel, as a trackpad pinch also arrives', { deltaY: -40, ctrlKey: true }],
    ['a sideways wheel', { deltaX: 100 }],
  ])('keeps %s over the canvas from the page', (_name, init) => {
    const { canvas, initialise } = renderWithCanvas();
    initialise();
    expect(wheel(canvas, init).defaultPrevented).toBe(true);
  });

  it('waits for the application to make its canvas', () => {
    const { canvas } = renderWithCanvas();
    expect(wheel(canvas, { deltaY: 100 }).defaultPrevented).toBe(false);
  });

  it('stops when the stage unmounts', () => {
    const { canvas, hook, initialise } = renderWithCanvas();
    initialise();
    hook.unmount();
    expect(wheel(canvas, { deltaY: 100 }).defaultPrevented).toBe(false);
  });
});
