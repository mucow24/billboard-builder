import type { SelectionItemChange } from '../../document/documentTypes';
import type { StoredFavorite } from '../../persistence/favoriteLibraryService';

export type { SelectionItemChange };

export type InspectorTab = 'properties' | 'layers' | 'favorites';

export interface PropertiesPanelProps {
  activeTab: InspectorTab;
  favorites?: StoredFavorite[];
  onDeleteFavorite?: (favoriteId: string) => void;
  onRenameFavorite?: (favoriteId: string, name: string) => void;
  onRecolorFavorite?: (favoriteId: string, color: string) => void;
  /** Moves a favorite to just before `beforeId`, or to the end when that is null. */
  onReorderFavorite?: (favoriteId: string, beforeId: string | null) => void;
  onInsertFavorite?: (favoriteId: string) => void;
  onOpenProperties?: () => void;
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
