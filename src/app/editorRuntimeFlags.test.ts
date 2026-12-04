import { describe, expect, it } from 'vitest';

import { resolveEditorRuntimeFlags } from './editorRuntimeFlags';

describe('resolveEditorRuntimeFlags', () => {
  it('uses strict mode by default and in test runtime', () => {
    expect(resolveEditorRuntimeFlags({ mode: 'development' })).toEqual({ useStrictMode: true });
    expect(resolveEditorRuntimeFlags({ mode: 'test' })).toEqual({ useStrictMode: true });
  });

  it('disables strict mode in optimized runtime', () => {
    expect(resolveEditorRuntimeFlags({ mode: 'optimized' })).toEqual({ useStrictMode: false });
  });
});
