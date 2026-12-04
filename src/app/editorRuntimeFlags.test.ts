import { describe, expect, it } from 'vitest';

import { resolveEditorRuntimeFlags } from './editorRuntimeFlags';

describe('resolveEditorRuntimeFlags', () => {
  it('disables the test hooks by default', () => {
    expect(resolveEditorRuntimeFlags({ mode: 'development', search: '' })).toEqual({
      enableCanvasTestHooks: false,
      useStrictMode: true,
    });
  });

  it('enables the test hooks in test runtime', () => {
    expect(resolveEditorRuntimeFlags({ mode: 'test', search: '' })).toEqual({
      enableCanvasTestHooks: true,
      useStrictMode: true,
    });
  });

  it('enables the test hooks from the explicit query parameter', () => {
    expect(
      resolveEditorRuntimeFlags({
        mode: 'development',
        search: '?bb-test=1',
      }),
    ).toEqual({
      enableCanvasTestHooks: true,
      useStrictMode: true,
    });
  });

  it('disables strict mode and test hooks in optimized runtime', () => {
    expect(resolveEditorRuntimeFlags({ mode: 'optimized', search: '' })).toEqual({
      enableCanvasTestHooks: false,
      useStrictMode: false,
    });
  });

  it('keeps the test hooks available when explicitly requested in optimized runtime', () => {
    expect(
      resolveEditorRuntimeFlags({
        mode: 'optimized',
        search: '?bb-test=1',
      }),
    ).toEqual({
      enableCanvasTestHooks: true,
      useStrictMode: false,
    });
  });
});
