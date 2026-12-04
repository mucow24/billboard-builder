import { useEffect, useRef } from 'react';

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
export function PropertiesPanel({
  activeTab,
  onDeleteFavorite = () => {},
  onRenameFavorite = () => {},
  onRecolorFavorite = () => {},
  onReorderFavorite = () => {},
  onOpenProperties = () => {},
  onInsertFavorite = () => {},
  favorites = [],
}: PropertiesPanelProps) {
  const missingFontFamilies = useEditorStore((state) => state.editor.session.missingFontFamilies);
  const layerRows = useLayerRows();
  const selectedNodeIds = useSelectedNodeIds();
  const layersScrollRef = useRef<HTMLDivElement | null>(null);
  const propertiesScrollRef = useRef<HTMLDivElement | null>(null);
  const favoritesScrollRef = useRef<HTMLDivElement | null>(null);
  const scrollPositionsRef = useRef({ layers: 0, properties: 0, favorites: 0 });
  const prevTabRef = useRef<InspectorTab>(activeTab);

  useEffect(() => {
    if (selectedNodeIds.length === 0) {
      return;
    }
    expandGroups(
      layerRows
        .filter((row) => selectedNodeIds.includes(row.node.id))
        .flatMap((row) => row.ancestorGroupIds),
    );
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
            <FavoritesInspectorTab
              favorites={favorites}
              onDeleteFavorite={onDeleteFavorite}
              onInsertFavorite={onInsertFavorite}
              onRenameFavorite={onRenameFavorite}
              onRecolorFavorite={onRecolorFavorite}
              onReorderFavorite={onReorderFavorite}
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
