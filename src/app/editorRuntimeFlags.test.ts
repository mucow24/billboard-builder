import { describe, expect, it } from 'vitest';

import { resolveEditorRuntimeFlags } from './editorRuntimeFlags';

describe('resolveEditorRuntimeFlags', () => {
  it('uses strict mode by default and in test runtime', () => {
    expect(resolveEditorRuntimeFlags({ mode: 'development', search: '' })).toEqual({
      exposeExportCapture: false,
      useStrictMode: true,
    });
    expect(resolveEditorRuntimeFlags({ mode: 'test', search: '' })).toEqual({
      exposeExportCapture: true,
      useStrictMode: true,
    });
  });

  it('offers the proof kit capture when the page asks with ?bb-test=1, in any mode', () => {
    expect(resolveEditorRuntimeFlags({ mode: 'development', search: '?bb-test=1' }).exposeExportCapture).toBe(true);
    expect(resolveEditorRuntimeFlags({ mode: 'optimized', search: '?bb-test=1' })).toEqual({
      exposeExportCapture: true,
      useStrictMode: false,
    });
  });

  it('disables strict mode in optimized runtime', () => {
    expect(resolveEditorRuntimeFlags({ mode: 'optimized', search: '' })).toEqual({
      exposeExportCapture: false,
      useStrictMode: false,
    });
  });
});
