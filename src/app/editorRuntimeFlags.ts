export interface EditorRuntimeFlags {
  /**
   * Offer the proof kit's capture on `window.__BB_TEST__` (docs/proof-kit.md):
   * in Vitest, or when the page is opened with `?bb-test=1`. Only a build that
   * holds the test harness has the capture (`SceneProbes`), so elsewhere,
   * the deployed site among them, the flag does nothing.
   */
  exposeExportCapture: boolean;
  useStrictMode: boolean;
}

interface ResolveEditorRuntimeFlagsArgs {
  mode?: string;
  search?: string;
}

function normalizeSearch(search = '') {
  return search.startsWith('?') ? search.slice(1) : search;
}

export function resolveEditorRuntimeFlags({ mode, search }: ResolveEditorRuntimeFlagsArgs): EditorRuntimeFlags {
  const params = new URLSearchParams(normalizeSearch(search));
  return {
    exposeExportCapture: mode === 'test' || params.get('bb-test') === '1',
    useStrictMode: mode !== 'optimized',
  };
}

export function readEditorRuntimeFlags(): EditorRuntimeFlags {
  return resolveEditorRuntimeFlags({
    mode: import.meta.env.MODE,
    search: typeof window === 'undefined' ? '' : window.location.search,
  });
}
