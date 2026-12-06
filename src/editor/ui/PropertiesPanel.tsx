import { useEffect, useRef } from 'react';

import { reportFailure } from '../actions/appStatus';
import {
  deleteFavorite,
  insertFavorite,
  recolorFavorite,
  renameFavorite,
  reorderFavorite,
  useFavorites,
} from '../actions/favorites';
import { useEditorStore } from '../state/store';
import { useLayerRows, useSelectedNodeIds } from './editorHooks';
import { LayersInspectorTab } from './inspector/LayersInspectorTab';
import { SelectionInspector } from './inspector/SelectionInspector';
import { FavoritesInspectorTab } from './inspector/FavoritesInspectorTab';
import type { InspectorTab, PropertiesPanelProps } from './inspector/types';
import { expandGroups } from './shellStore';

/**
 * The inspector: the tab shown, its scroll position kept per tab, and the
 * groups around a new selection expanded in Layers. The tabs read the stores.
 */
export function PropertiesPanel({ activeTab, onOpenProperties = () => {} }: PropertiesPanelProps) {
  const favorites = useFavorites((state) => state.favorites);
  const missingFontFamilies = useEditorStore((state) => state.editor.session.missingFontFamilies);
  const layerRows = useLayerRows();
  const selectedNodeIds = useSelectedNodeIds();
  const layersScrollRef = useRef<HTMLDivElement | null>(null);
  const propertiesScrollRef = useRef<HTMLDivElement | null>(null);
  const favoritesScrollRef = useRef<HTMLDivElement | null>(null);
  const scrollPositionsRef = useRef({ layers: 0, properties: 0, favorites: 0 });
  const prevTabRef = useRef<InspectorTab>(activeTab);

  // Only when the selection or the groups around it change: an edit of the
  // document that leaves both as they were (it rebuilds the rows) must not open
  // a group the user collapsed around the selection (B61).
  const expandedFor = useRef('');
  useEffect(() => {
    const ancestors = layerRows
      .filter((row) => selectedNodeIds.includes(row.node.id))
      .flatMap((row) => row.ancestorGroupIds);
    const key = JSON.stringify([selectedNodeIds, ancestors]);
    if (key === expandedFor.current) return;
    expandedFor.current = key;
    if (selectedNodeIds.length > 0) expandGroups(ancestors);
  }, [layerRows, selectedNodeIds]);

  // Save scroll position of the outgoing tab before it unmounts.
  // We track this via prevTabRef so we know which tab was active before the prop changed.
  if (prevTabRef.current !== activeTab) {
    const prevTarget =
      prevTabRef.current === 'layers'
        ? layersScrollRef.current
        : prevTabRef.current === 'favorites'
          ? favoritesScrollRef.current
          : propertiesScrollRef.current;
    if (prevTarget) {
      scrollPositionsRef.current[prevTabRef.current] = prevTarget.scrollTop;
    }
    prevTabRef.current = activeTab;
  }

  // Restore scroll position of the incoming tab after it mounts
  useEffect(() => {
    const target =
      activeTab === 'layers'
        ? layersScrollRef.current
        : activeTab === 'favorites'
          ? favoritesScrollRef.current
          : propertiesScrollRef.current;
    if (target) {
      target.scrollTop = scrollPositionsRef.current[activeTab];
    }
  }, [activeTab]);

  return (
    <aside className="properties-panel tabbed-properties-panel">
      {missingFontFamilies.length > 0 ? (
        <section className="panel-section panel-section-banner warning">
          <h2>Missing fonts</h2>
          <p>{missingFontFamilies.join(', ')}</p>
        </section>
      ) : null}

      <section
        className="panel-section panel-section-tabbed-rail"
        data-testid="layers-panel-rail"
      >
        {activeTab === 'layers' ? (
          <div
            ref={layersScrollRef}
            className="rail-tab-body rail-tab-body-layers"
            data-testid="layers-tab-body"
          >
            <LayersInspectorTab rows={layerRows} onOpenProperties={onOpenProperties} />
          </div>
        ) : activeTab === 'favorites' ? (
          <div
            ref={favoritesScrollRef}
            className="rail-tab-body rail-tab-body-favorites"
            data-testid="favorites-tab-body"
          >
            {/* Each shows its own failures; a rejection would be a bug, shown all the same. */}
            <FavoritesInspectorTab
              favorites={favorites}
              onDeleteFavorite={(favoriteId) => {
                deleteFavorite(favoriteId).catch(reportFailure('Failed to delete favorite'));
              }}
              onInsertFavorite={(favoriteId) => {
                insertFavorite(favoriteId).catch(reportFailure('Failed to insert the favorite'));
              }}
              onRenameFavorite={(favoriteId, name) => {
                renameFavorite(favoriteId, name).catch(reportFailure('Failed to rename favorite'));
              }}
              onRecolorFavorite={(favoriteId, color) => {
                recolorFavorite(favoriteId, color).catch(reportFailure('Failed to update favorite color'));
              }}
              onReorderFavorite={(favoriteId, beforeId) => {
                reorderFavorite(favoriteId, beforeId).catch(reportFailure('Failed to reorder favorites'));
              }}
            />
          </div>
        ) : (
          <div
            ref={propertiesScrollRef}
            className="rail-tab-body rail-tab-body-properties"
            data-testid="properties-tab-body"
          >
            <SelectionInspector />
          </div>
        )}
      </section>
    </aside>
  );
}
