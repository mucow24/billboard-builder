export interface EditorRuntimeFlags {
  useStrictMode: boolean;
}

interface ResolveEditorRuntimeFlagsArgs {
  mode?: string;
}

export function resolveEditorRuntimeFlags({ mode }: ResolveEditorRuntimeFlagsArgs): EditorRuntimeFlags {
  return {
    useStrictMode: mode !== 'optimized',
  };
}

export function readEditorRuntimeFlags(): EditorRuntimeFlags {
  return resolveEditorRuntimeFlags({ mode: import.meta.env.MODE });
}
