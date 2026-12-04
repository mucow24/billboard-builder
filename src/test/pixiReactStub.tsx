import { forwardRef, useImperativeHandle, useRef, type PropsWithChildren, type ReactNode } from 'react';

/**
 * `@pixi/react`'s `Application` as every unit test gets it (`setup.ts` swaps it
 * in; the rest of `@pixi/react` and all of `pixi.js` are real). jsdom has no
 * WebGL, so the real one cannot start a renderer. This one renders a `<div>`
 * with a `<canvas>` and its children, and hands its ref the canvas as
 * `getCanvas()` and as `getApplication().canvas`.
 *
 * Its children are not given to Pixi: react-dom renders the `pixi*` tags as
 * unknown elements (setup.ts quiets the warnings about them). What the
 * components construct themselves (filters, gradients, text styles) is real.
 */
export const Application = forwardRef<unknown, PropsWithChildren<Record<string, unknown>>>(
  function Application({ children }, ref) {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    useImperativeHandle(ref, () => ({
      getCanvas: () => canvasRef.current,
      getApplication: () => ({ canvas: canvasRef.current }),
    }));
    return (
      <div data-pixi="application">
        <canvas ref={canvasRef} />
        {children as ReactNode}
      </div>
    );
  },
);
