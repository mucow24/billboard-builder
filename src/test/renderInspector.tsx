import { render } from '@testing-library/react';
import { onTestFinished } from 'vitest';

import { createDefaultEditorState } from '../editor/core/editorState';
import { createDefaultProjectDocument } from '../editor/document/documentDefaults';
import type {
  CanvasItem,
  CanvasNode,
  CanvasSize,
  DocumentFontReference,
  GroupNode,
  UploadedFont,
} from '../editor/document/documentTypes';
import { collectLeafItems, flattenLayerRows } from '../editor/document/sceneGraph';
import { useEditorStore, type EditorStoreState } from '../editor/state/store';
import { LayersInspectorTab } from '../editor/ui/inspector/LayersInspectorTab';
import { SelectionInspector } from '../editor/ui/inspector/SelectionInspector';
import { resetShellStore, useShellStore } from '../editor/ui/shellStore';

/** The store as the app starts it, put back after each test that changes it here. */
const initialStore = useEditorStore.getState();

function restoreStoresAfterTest() {
  onTestFinished(() => {
    useEditorStore.setState(initialStore, true);
    resetShellStore();
  });
}

/**
 * Store actions the inspector calls, replaced by the test's stand-ins (a
 * `vi.fn()` each) until the end of the test. Those not given stay the store's own.
 */
export interface InspectorActionStandIns {
  onItemChange?: EditorStoreState['updateSelectionItems'];
  onGroupOpacityChange?: EditorStoreState['updateSelectedGroup'];
  onSelectionLockedChange?: EditorStoreState['setSelectionLocked'];
  onDeleteNode?: EditorStoreState['deleteNode'];
  onMoveNode?: EditorStoreState['moveNode'];
  onSelectNode?: EditorStoreState['selectSingleNode'];
  onToggleNode?: EditorStoreState['toggleSelectedNode'];
}

function installStandIns(standIns: InspectorActionStandIns) {
  const actions: Partial<EditorStoreState> = {
    updateSelectionItems: standIns.onItemChange,
    updateSelectedGroup: standIns.onGroupOpacityChange,
    setSelectionLocked: standIns.onSelectionLockedChange,
    deleteNode: standIns.onDeleteNode,
    moveNode: standIns.onMoveNode,
    selectSingleNode: standIns.onSelectNode,
    toggleSelectedNode: standIns.onToggleNode,
  };
  useEditorStore.setState(
    Object.fromEntries(Object.entries(actions).filter(([, action]) => action !== undefined)),
  );
}

interface EditorContents {
  nodes: CanvasNode[];
  selectedNodeIds?: string[];
  missingFontFamilies?: string[];
  availableFonts?: UploadedFont[];
  fonts?: DocumentFontReference[];
  canvasSize?: CanvasSize;
}

/**
 * Puts a document holding `nodes` in the editor store as it is (not
 * normalized: the nodes stay the objects the test holds), with
 * `selectedNodeIds` selected. The stores are put back as the app starts them
 * when the test ends.
 */
export function putInEditor({
  nodes,
  selectedNodeIds = [],
  missingFontFamilies = [],
  availableFonts = [],
  fonts = [],
  canvasSize,
}: EditorContents) {
  restoreStoresAfterTest();
  const document = createDefaultProjectDocument();
  const editor = createDefaultEditorState({
    ...document,
    canvas: canvasSize ?? document.canvas,
    fonts,
    nodes,
  });
  useEditorStore.setState({
    editor: { ...editor, session: { ...editor.session, availableFonts, missingFontFamilies, selectedNodeIds } },
  });
}

/** What the Properties tab is shown, in the terms of the props it once took. */
export interface InspectorSelection extends InspectorActionStandIns {
  availableFonts?: UploadedFont[];
  fonts?: DocumentFontReference[];
  canvasSize?: CanvasSize;
  /** A selected group, the first node selected; its items are among `selectedItems`. */
  selectedGroup?: GroupNode;
  /** The first item selected, when no group is. */
  selectedItem?: CanvasItem;
  /** Every item selected, inside the group too; those outside it are selected nodes of their own. */
  selectedItems?: CanvasItem[];
}

/**
 * Puts the selection in the store: the group and the items outside it (or the
 * items, the first item first) are the document's top-level nodes, and all of
 * them are selected.
 */
export function setInspectorSelection({
  availableFonts,
  fonts,
  canvasSize,
  selectedGroup,
  selectedItem,
  selectedItems = selectedItem ? [selectedItem] : [],
  ...standIns
}: InspectorSelection) {
  const inGroup = new Set(selectedGroup ? collectLeafItems(selectedGroup).map((item) => item.id) : []);
  const items = [...(selectedItem ? [selectedItem] : []), ...selectedItems].filter(
    (item, index, all) => !inGroup.has(item.id) && all.findIndex((other) => other.id === item.id) === index,
  );
  const nodes: CanvasNode[] = [...(selectedGroup ? [selectedGroup] : []), ...items];
  putInEditor({ nodes, selectedNodeIds: nodes.map((node) => node.id), availableFonts, fonts, canvasSize });
  installStandIns(standIns);
}

/** Renders the Properties tab for a selection put in the store (`setInspectorSelection`). */
export function renderSelectionInspector(selection: InspectorSelection) {
  setInspectorSelection(selection);
  return render(<SelectionInspector />);
}

export interface LayersSetup extends InspectorActionStandIns {
  nodes: CanvasNode[];
  selectedNodeIds?: string[];
  collapsedGroupIds?: Iterable<string>;
  onOpenProperties?: () => void;
}

/** Renders the Layers tab over `nodes`, put in the store with `selectedNodeIds` selected. */
export function renderLayersTab({
  nodes,
  selectedNodeIds = [],
  collapsedGroupIds = [],
  onOpenProperties = () => {},
  ...standIns
}: LayersSetup) {
  putInEditor({ nodes, selectedNodeIds });
  useShellStore.setState({ collapsedGroupIds: new Set(collapsedGroupIds) });
  installStandIns(standIns);
  return render(<LayersInspectorTab rows={flattenLayerRows(nodes)} onOpenProperties={onOpenProperties} />);
}

/** The document's nodes in the store now. */
export function editorNodes() {
  return useEditorStore.getState().editor.document.nodes;
}
