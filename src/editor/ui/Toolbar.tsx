import type { ReactNode, Ref } from 'react';
import {
  ArrowDownIcon,
  ArrowUpIcon,
  Cross2Icon,
  Link2Icon,
  LinkBreak2Icon,
  MaskOnIcon,
  PinBottomIcon,
  PinTopIcon,
  StarFilledIcon,
} from '@radix-ui/react-icons';

import type { CanvasSize, ReorderMode } from '../document/documentTypes';
import type { InspectorTab } from './inspector/types';
import { ToolbarActionButton } from './ToolbarPrimitives';
import { CanvasNameField } from './CanvasNameField';
import { joinClassNames, modKey } from './toolbarUtils';
import { CanvasMenu, ExportMenu } from './ToolbarMenus';

interface ToolbarProps {
  background: string;
  canvas: CanvasSize;
  canDelete: boolean;
  canUndo: boolean;
  canRedo: boolean;
  canGroup: boolean;
  canReorder: boolean;
  /** The document has unsaved changes and a saved version to go back to. */
  canRevert: boolean;
  canSaveFavorite: boolean;
  canUngroup: boolean;
  /** The document has changes that are not in the library yet. */
  hasUnsavedChanges: boolean;
  canvasName: string;
  onCanvasNameChange: (name: string) => void;
  /** Shown after the canvas name, such as whether the canvas is stored in this browser. */
  canvasStatus?: ReactNode;
  canvasFocusActive: boolean;
  onCanvasFocusToggle: () => void;
  favoriteStatusFading?: boolean;
  favoriteStatusMessage?: string | null;
  clipboardStatusFading?: boolean;
  clipboardStatusMessage?: string | null;
  onBackgroundChange: (background: string) => void;
  onCanvasSizeChange: (canvas: CanvasSize) => void;
  onDelete: () => void;
  onExport: () => void;
  /** Canvas > Save > To JSON: downloads the canvas as a project file. */
  onSaveToJson: () => void;
  onExportSvg: () => void;
  onExportToClipboard: () => void;
  onExportIntentChange?: (active: boolean) => void;
  onGroup: () => void;
  onLoadFromJson: () => void;
  onLoadFromLibrary: () => void;
  onMakeCopy: () => void;
  onNewProject: () => void;
  onRedo: () => void;
  onReorder: (mode: ReorderMode) => void;
  onRevert: () => void;
  onSave: () => void;
  onSaveFavorite: () => void;
  onUndo: () => void;
  onUngroup: () => void;
  activeInspectorTab: InspectorTab;
  panelCollapsed: boolean;
  onInspectorTabChange: (tab: InspectorTab) => void;
  itemCount: number;
  favoriteCount: number;
  inspectorPanel?: ReactNode;
  inspectorPanelRef?: Ref<HTMLDivElement>;
}

export function Toolbar({
  background,
  canvas,
  canDelete,
  canUndo,
  canRedo,
  canGroup,
  canReorder,
  canRevert,
  canSaveFavorite,
  canUngroup,
  hasUnsavedChanges,
  canvasName,
  onCanvasNameChange,
  canvasStatus = null,
  canvasFocusActive,
  onCanvasFocusToggle,
  favoriteStatusFading = false,
  favoriteStatusMessage = null,
  clipboardStatusFading = false,
  clipboardStatusMessage = null,
  onBackgroundChange,
  onCanvasSizeChange,
  onDelete,
  onExport,
  onSaveToJson,
  onExportSvg,
  onExportToClipboard,
  onExportIntentChange,
  onGroup,
  onLoadFromJson,
  onLoadFromLibrary,
  onMakeCopy,
  onNewProject,
  onRedo,
  onReorder,
  onRevert,
  onSave,
  onSaveFavorite,
  onUndo,
  onUngroup,
  activeInspectorTab,
  panelCollapsed,
  onInspectorTabChange,
  itemCount,
  favoriteCount,
  inspectorPanel,
  inspectorPanelRef,
}: ToolbarProps) {
  return (
    <header className="top-toolbar">
      <div className="top-toolbar-row" role="toolbar" aria-label="Project toolbar">
        <div className="top-toolbar-status-anchor">
          <ExportMenu
            onExportPng={onExport}
            onExportSvg={onExportSvg}
            onExportToClipboard={onExportToClipboard}
            onExportIntentChange={onExportIntentChange}
          />
          {clipboardStatusMessage ? (
            <div
              className={
                clipboardStatusFading
                  ? 'top-toolbar-status-bubble fading'
                  : 'top-toolbar-status-bubble'
              }
              role="status"
            >
              {clipboardStatusMessage}
            </div>
          ) : null}
        </div>

        <CanvasMenu
          background={background}
          canvas={canvas}
          canRevert={canRevert}
          hasUnsavedChanges={hasUnsavedChanges}
          onBackgroundChange={onBackgroundChange}
          onCanvasSizeChange={onCanvasSizeChange}
          onLoadFromJson={onLoadFromJson}
          onLoadFromLibrary={onLoadFromLibrary}
          onMakeCopy={onMakeCopy}
          onRevert={onRevert}
          onSave={onSave}
          onSaveToJson={onSaveToJson}
          onNewProject={onNewProject}
        />

        <CanvasNameField name={canvasName} onChange={onCanvasNameChange} />
        {hasUnsavedChanges ? (
          <span
            className="top-toolbar-dirty-dot"
            data-testid="canvas-unsaved-indicator"
            role="img"
            aria-label="Unsaved changes"
            title="Unsaved changes"
          />
        ) : null}
        {canvasStatus}

        <div className="top-toolbar-section-divider" aria-hidden="true" />

        <div className="top-toolbar-action-strip">
          <ToolbarActionButton
            label="Canvas focus"
            shortcut="F"
            onClick={onCanvasFocusToggle}
            pressed={canvasFocusActive}
            icon={<MaskOnIcon width={16} height={16} />}
          />
        </div>

        <div className="top-toolbar-section-divider" aria-hidden="true" />

        <div className="top-toolbar-action-strip">
          <ToolbarActionButton label="Undo" shortcut={`${modKey}+Z`} onClick={onUndo} disabled={!canUndo}>
            <path d="M8 5 3.5 9.5 8 14" />
            <path d="M4 9.5h7a4.5 4.5 0 1 1 0 9" />
          </ToolbarActionButton>
          <ToolbarActionButton label="Redo" shortcut={`${modKey}+Shift+Z`} onClick={onRedo} disabled={!canRedo}>
            <path d="m12 5 4.5 4.5L12 14" />
            <path d="M16 9.5H9a4.5 4.5 0 1 0 0 9" />
          </ToolbarActionButton>
        </div>

        <div className="top-toolbar-section-divider" aria-hidden="true" />

        <div className="top-toolbar-action-strip">
          <ToolbarActionButton
            label="Delete"
            shortcut="Del"
            onClick={onDelete}
            disabled={!canDelete}
            icon={<Cross2Icon width={16} height={16} />}
          />
          <ToolbarActionButton
            label="Group"
            shortcut={`${modKey}+G`}
            onClick={onGroup}
            disabled={!canGroup}
            icon={<Link2Icon width={16} height={16} />}
          />
          <ToolbarActionButton
            label="Ungroup"
            shortcut={`${modKey}+Shift+G`}
            onClick={onUngroup}
            disabled={!canUngroup}
            icon={<LinkBreak2Icon width={16} height={16} />}
          />
          <div className="top-toolbar-status-anchor">
            <ToolbarActionButton
              label="Save as favorite"
              onClick={onSaveFavorite}
              disabled={!canSaveFavorite}
              icon={<StarFilledIcon width={16} height={16} />}
            />
            {favoriteStatusMessage ? (
              <div
                className={
                  favoriteStatusFading
                    ? 'top-toolbar-status-bubble fading'
                    : 'top-toolbar-status-bubble'
                }
                role="status"
              >
                {favoriteStatusMessage}
              </div>
            ) : null}
          </div>
        </div>

        <div className="top-toolbar-section-divider" aria-hidden="true" />

        <div className="top-toolbar-action-strip" role="group" aria-label="Layer order controls">
          <ToolbarActionButton
            label="Move to top"
            shortcut={`${modKey}+Shift+Up`}
            onClick={() => onReorder('front')}
            disabled={!canReorder}
            icon={<PinTopIcon width={16} height={16} />}
          />
          <ToolbarActionButton
            label="Move up"
            shortcut={`${modKey}+Up`}
            onClick={() => onReorder('forward')}
            disabled={!canReorder}
            icon={<ArrowUpIcon width={16} height={16} />}
          />
          <ToolbarActionButton
            label="Move down"
            shortcut={`${modKey}+Down`}
            onClick={() => onReorder('backward')}
            disabled={!canReorder}
            icon={<ArrowDownIcon width={16} height={16} />}
          />
          <ToolbarActionButton
            label="Move to bottom"
            shortcut={`${modKey}+Shift+Down`}
            onClick={() => onReorder('back')}
            disabled={!canReorder}
            icon={<PinBottomIcon width={16} height={16} />}
          />
        </div>

        <div className="top-toolbar-spacer" />

        <div className={joinClassNames('top-toolbar-inspector', !panelCollapsed && 'open')}>
          <div className="top-toolbar-inspector-tabs" role="tablist" aria-label="Inspector panels">
            {(['properties', 'layers', 'favorites'] as const).map((tab) => {
              const isActive = activeInspectorTab === tab;
              const isConnected = isActive && !panelCollapsed;
              return (
                <button
                  key={tab}
                  type="button"
                  role="tab"
                  aria-selected={isConnected}
                  className={joinClassNames(
                    'top-toolbar-inspector-tab',
                    isConnected && 'active',
                    isConnected && 'connected',
                  )}
                  onClick={() => onInspectorTabChange(tab)}
                >
                  <span>{tab === 'properties' ? 'Properties' : tab === 'layers' ? 'Layers' : 'Favorites'}</span>
                  {tab === 'layers' && <span className="top-toolbar-inspector-badge">{itemCount}</span>}
                  {tab === 'favorites' && <span className="top-toolbar-inspector-badge">{favoriteCount}</span>}
                </button>
              );
            })}
          </div>
          <div
            ref={inspectorPanelRef}
            className="top-toolbar-inspector-panel"
            style={{ display: panelCollapsed ? 'none' : undefined }}
          >
            {inspectorPanel}
          </div>
        </div>
      </div>
    </header>
  );
}
