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

import { reportFailure, selectAutosaveIndicator, useAppStatus } from '../actions/appStatus';
import { saveSelectionAsFavorite, useFavorites } from '../actions/favorites';
import { exportSvg } from '../actions/fileActions';
import { selectCanRedo, selectCanUndo, selectSelectedNode } from '../core/selectors';
import { canGroupNodes, canReorderNodes, canUngroupNode, resolveActionNodeIds } from '../document/sceneGraph';
import { setCanvasName } from '../state/commands';
import { useEditorStore, type EditorStoreState } from '../state/store';
import { ArrangeMenus } from './ArrangeMenus';
import { AutosaveStatus } from './AutosaveStatus';
import { useLayerCount, useUnsavedChanges } from './editorHooks';
import { toggleInspectorTab, useShellStore } from './shellStore';
import { ToolbarActionButton } from './ToolbarPrimitives';
import { CanvasNameField } from './CanvasNameField';
import { joinClassNames, modKey } from './toolbarUtils';
import { CanvasMenu, ExportMenu } from './ToolbarMenus';
import { useStatusToast } from './useStatusToast';

interface ToolbarProps {
  canvasFocusActive: boolean;
  onCanvasFocusToggle: () => void;
  /** Export > PNG: the app draws it from the stage it holds. */
  onExportPng: () => Promise<unknown>;
  /** Export > Copy to clipboard: resolves with whether it was copied. */
  onExportToClipboard: () => Promise<boolean>;
  onExportIntentChange?: (active: boolean) => void;
  onLoadFromJson: () => void;
  onLoadFromLibrary: () => void;
  inspectorPanel?: ReactNode;
  inspectorPanelRef?: Ref<HTMLDivElement>;
}

// Flags of the selection the store's group and reorder actions work on: a
// button and its shortcut agree. Each is a primitive, so a change elsewhere
// in the store does not draw the toolbar again.
function selectActionNodeIds(state: EditorStoreState) {
  const { document, session } = state.editor;
  return resolveActionNodeIds(document.nodes, session.selectedNodeIds);
}
const selectCanGroup = (state: EditorStoreState) =>
  canGroupNodes(state.editor.document.nodes, selectActionNodeIds(state));
const selectCanReorder = (state: EditorStoreState) =>
  canReorderNodes(state.editor.document.nodes, selectActionNodeIds(state));
function selectCanUngroup(state: EditorStoreState) {
  const node = selectSelectedNode(state.editor.document, state.editor);
  return node?.kind === 'group' && canUngroupNode(state.editor.document.nodes, node.id);
}

/** The top bar. It reads the editor, the library and the shell stores, and calls their actions. */
export function Toolbar({
  canvasFocusActive,
  onCanvasFocusToggle,
  onExportPng,
  onExportToClipboard,
  onExportIntentChange,
  onLoadFromJson,
  onLoadFromLibrary,
  inspectorPanel,
  inspectorPanelRef,
}: ToolbarProps) {
  const canvasName = useEditorStore((state) => state.editor.document.name);
  const canUndo = useEditorStore((state) => selectCanUndo(state.editor.history));
  const canRedo = useEditorStore((state) => selectCanRedo(state.editor.history));
  const hasSelection = useEditorStore((state) => state.editor.session.selectedNodeIds.length > 0);
  const canGroup = useEditorStore(selectCanGroup);
  const canReorder = useEditorStore(selectCanReorder);
  const canUngroup = useEditorStore(selectCanUngroup);
  const onUndo = useEditorStore((state) => state.undo);
  const onRedo = useEditorStore((state) => state.redo);
  const onDelete = useEditorStore((state) => state.deleteSelectedNodes);
  const onGroup = useEditorStore((state) => state.groupSelectedNodes);
  const onUngroup = useEditorStore((state) => state.ungroupSelectedNode);
  const onReorder = useEditorStore((state) => state.reorderSelectedNode);
  const itemCount = useLayerCount();
  const favoriteCount = useFavorites((state) => state.favorites.length);
  const { hasUnsavedChanges } = useUnsavedChanges();
  const autosave = useAppStatus(selectAutosaveIndicator);
  const { tab: activeInspectorTab, collapsed: panelCollapsed } = useShellStore((state) => state.inspector);
  const favoriteStatus = useStatusToast();
  const clipboardStatus = useStatusToast();
  const { message: favoriteStatusMessage, fading: favoriteStatusFading } = favoriteStatus;
  // An export waiting for fonts of the document says so where Copy to clipboard reports.
  const waitingForFonts = useAppStatus((state) => state.exportsWaitingForFonts > 0);
  const clipboardStatusMessage = waitingForFonts ? 'Waiting for fonts…' : clipboardStatus.message;
  const clipboardStatusFading = clipboardStatus.fading && !waitingForFonts;

  const saveFavorite = () => {
    saveSelectionAsFavorite()
      .then((saved) => {
        if (saved) {
          favoriteStatus.show('Added to favorites');
        }
      })
      .catch(reportFailure('Failed to save favorite'));
  };
  const copyToClipboard = () => {
    onExportToClipboard()
      .then((copied) => {
        if (copied) {
          clipboardStatus.show('Copied to clipboard');
        }
      })
      .catch(reportFailure('Failed to copy to clipboard'));
  };

  return (
    <header className="top-toolbar">
      <div className="top-toolbar-row" role="toolbar" aria-label="Project toolbar">
        <div className="top-toolbar-status-anchor">
          <ExportMenu
            onExportPng={() => {
              onExportPng().catch(reportFailure('Failed to export PNG'));
            }}
            onExportSvg={() => {
              exportSvg().catch(reportFailure('Failed to export SVG'));
            }}
            onExportToClipboard={copyToClipboard}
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

        <CanvasMenu onLoadFromJson={onLoadFromJson} onLoadFromLibrary={onLoadFromLibrary} />

        <CanvasNameField name={canvasName} onChange={setCanvasName} />
        {hasUnsavedChanges ? (
          <span
            className="top-toolbar-dirty-dot"
            data-testid="canvas-unsaved-indicator"
            role="img"
            aria-label="Unsaved changes"
            title="Unsaved changes"
          />
        ) : null}
        <AutosaveStatus state={autosave} />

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
            disabled={!hasSelection}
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
              onClick={saveFavorite}
              disabled={!hasSelection}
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

        <div className="top-toolbar-section-divider" aria-hidden="true" />

        <ArrangeMenus />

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
                  onClick={() => toggleInspectorTab(tab)}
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
