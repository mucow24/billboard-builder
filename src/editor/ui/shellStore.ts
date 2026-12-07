import { create } from 'zustand';

import type { InspectorTab } from './inspector/types';

/**
 * State of the editor's shell that belongs to no document: the inspector's
 * tab, and which groups the Layers list shows collapsed. A store beside the
 * editor store and the library session; it is written through the functions
 * below.
 */
export interface ShellState {
  /** The inspector's tab, and whether its panel is folded away under the tabs. */
  inspector: { tab: InspectorTab; collapsed: boolean };
  /** The groups whose rows the Layers list folds away. */
  collapsedGroupIds: ReadonlySet<string>;
}

function createInitialState(): ShellState {
  return { inspector: { tab: 'properties', collapsed: false }, collapsedGroupIds: new Set() };
}

export const useShellStore = create<ShellState>(createInitialState);

/** @internal Puts the store back as the app starts it, between tests. */
export function resetShellStore() {
  useShellStore.setState(createInitialState(), true);
}

/**
 * A tab of the inspector (its button, or the key 1, 2 or 3): shows that tab,
 * or folds the panel away, or opens it again, when it is the tab shown.
 */
export function toggleInspectorTab(tab: InspectorTab) {
  const current = useShellStore.getState().inspector;
  useShellStore.setState({
    inspector: current.tab === tab ? { tab, collapsed: !current.collapsed } : { tab, collapsed: false },
  });
}

/** Shows the Properties tab, the panel open. */
export function showPropertiesTab() {
  const { inspector } = useShellStore.getState();
  if (inspector.tab !== 'properties' || inspector.collapsed) {
    useShellStore.setState({ inspector: { tab: 'properties', collapsed: false } });
  }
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
