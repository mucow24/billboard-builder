import type {
  CanvasItem,
  DocumentFontReference,
  GroupNode,
  ReorderMode,
  SelectionItemChange,
  UploadedFont,
} from '../../document/documentTypes';
import type { LayerRow } from '../../document/sceneGraph';
import type { SelectionLockState } from '../../core/selectionLock';
import type { StoredFavorite } from '../../persistence/favoriteLibraryService';

export type { SelectionItemChange };

export type InspectorTab = 'properties' | 'layers' | 'favorites';

export interface PropertiesPanelProps {
  activeTab: InspectorTab;
  availableFonts: UploadedFont[];
  /** Size of the document canvas; sets the slider range of generator properties that depend on it. */
  canvasSize?: { height: number; width: number };
  fonts: DocumentFontReference[];
  layerRows: LayerRow[];
  missingFontFamilies: string[];
  favorites?: StoredFavorite[];
  onDeleteFavorite?: (favoriteId: string) => void;
  onRenameFavorite?: (favoriteId: string, name: string) => void;
  onRecolorFavorite?: (favoriteId: string, color: string) => void;
  /** Moves a favorite to just before `beforeId`, or to the end when that is null. */
  onReorderFavorite?: (favoriteId: string, beforeId: string | null) => void;
  selectedGroup?: GroupNode;
  selectedItem?: CanvasItem;
  selectedItems?: CanvasItem[];
  selectedNodeIds: string[];
  onGroupOpacityChange: (opacity: number) => void;
  onItemChange: (changes: SelectionItemChange) => void;
  onInsertFavorite?: (favoriteId: string) => void;
  onDeleteNode: (nodeId: string) => void;
  onMoveNode?: (nodeId: string, targetParentId: string | null, targetIndex: number) => void;
  onOpenProperties?: () => void;
  onRenameGroup?: (groupId: string, name: string) => void;
  onSelectNode: (nodeId: string) => void;
  onSelectGroupChildren?: () => void;
  /** Locks or unlocks everything selected; without it the Properties lock button is not shown. */
  onSelectionLockedChange?: (locked: boolean) => void;
  onToggleNode: (nodeId: string) => void;
  onToggleNodeLocked: (nodeId: string) => void;
  onToggleNodeHidden: (nodeId: string) => void;
  /** Moves the node one step in the stacking order (Alt+Arrow on its Layers grip). */
  onReorder: (mode: ReorderMode, nodeId: string) => void;
  pendingCollapsedGroupIds?: string[];
  onClearPendingCollapsedGroupIds?: () => void;
}

export interface LayersInspectorTabProps {
  collapsedGroupIds: ReadonlySet<string>;
  rows: LayerRow[];
  onDeleteNode: (nodeId: string) => void;
  onMoveNode?: (nodeId: string, targetParentId: string | null, targetIndex: number) => void;
  onOpenProperties: () => void;
  onRenameGroup?: (groupId: string, name: string) => void;
  /** Moves the node one step in the stacking order (Alt+Arrow on its Layers grip). */
  onReorder: (mode: ReorderMode, nodeId: string) => void;
  onSelectNode: (nodeId: string) => void;
  onToggleNode: (nodeId: string) => void;
  onToggleNodeLocked: (nodeId: string) => void;
  onToggleNodeHidden: (nodeId: string) => void;
  onToggleGroupCollapse: (groupId: string) => void;
  selectedNodeIds: string[];
}

export interface SelectionInspectorProps {
  availableFonts: UploadedFont[];
  canvasSize?: { height: number; width: number };
  fonts: DocumentFontReference[];
  onGroupOpacityChange: (opacity: number) => void;
  onItemChange: (changes: SelectionItemChange) => void;
  onSelectGroupChildren?: () => void;
  onSelectionLockedChange?: (locked: boolean) => void;
  selectedGroup?: GroupNode;
  selectedItem?: CanvasItem;
  /** Lock state of the selected nodes; null or omitted hides the lock button. */
  selectionLockState?: SelectionLockState | null;
  selectedNodeCount: number;
  selectedItems: CanvasItem[];
}

export interface FavoritesInspectorTabProps {
  favorites: StoredFavorite[];
  onDeleteFavorite: (favoriteId: string) => void;
  onInsertFavorite: (favoriteId: string) => void;
  onRenameFavorite: (favoriteId: string, name: string) => void;
  onRecolorFavorite: (favoriteId: string, color: string) => void;
  /** Moves a favorite to just before `beforeId`, or to the end when that is null. */
  onReorderFavorite: (favoriteId: string, beforeId: string | null) => void;
}
