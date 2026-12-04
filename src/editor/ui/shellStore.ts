import { create } from 'zustand';

/**
 * State of the editor's shell that belongs to no document: which groups the
 * Layers list shows collapsed. A third Zustand store, beside the editor store
 * and the library session; it is written through the functions below.
 */
export interface ShellState {
  /** The groups whose rows the Layers list folds away. */
  collapsedGroupIds: ReadonlySet<string>;
}

function createInitialState(): ShellState {
  return { collapsedGroupIds: new Set() };
}

export const useShellStore = create<ShellState>(createInitialState);

/** @internal Puts the store back as the app starts it, between tests. */
export function resetShellStore() {
  useShellStore.setState(createInitialState(), true);
}

function updateCollapsed(update: (next: Set<string>) => void) {
  const current = useShellStore.getState().collapsedGroupIds;
  const next = new Set(current);
  update(next);
  if (next.size !== current.size || [...next].some((id) => !current.has(id))) {
    useShellStore.setState({ collapsedGroupIds: next });
  }
}

/** Shows the groups collapsed in the Layers list, as a duplicate's new groups are. */
export function collapseGroups(groupIds: readonly string[]) {
  updateCollapsed((next) => groupIds.forEach((id) => next.add(id)));
}

/** Shows the groups expanded, so that a selected node inside them is in view. */
export function expandGroups(groupIds: Iterable<string>) {
  updateCollapsed((next) => {
    for (const id of groupIds) {
      next.delete(id);
    }
  });
}

/** A group's disclosure button in the Layers list. */
export function toggleGroupCollapse(groupId: string) {
  updateCollapsed((next) => {
    if (!next.delete(groupId)) {
      next.add(groupId);
    }
  });
}
