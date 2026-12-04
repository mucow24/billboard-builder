import type { KeyboardEvent, MouseEvent, ReactNode } from 'react';

import { getItemDisplayKind } from '../../document/polygonVertices';
import { isCanvasItemNode, type LayerRow } from '../../document/sceneGraph';

import { getLayerPreviewStyle, getLayerPrimaryLabel, getLayerSecondaryLabel } from './inspectorModel';
import { formatImmediateChildCount, type LayerRowConnector, type LayerRowVisualState } from './layersTabModel';
import type { DragHandleProps } from './useListReorder';

const GRIP_ICON = (
  <svg viewBox="0 0 6 13" className="layer-grip-icon">
    <circle cx="1.5" cy="1.5" r="1" />
    <circle cx="4.5" cy="1.5" r="1" />
    <circle cx="1.5" cy="5" r="1" />
    <circle cx="4.5" cy="5" r="1" />
    <circle cx="1.5" cy="8.5" r="1" />
    <circle cx="4.5" cy="8.5" r="1" />
    <circle cx="1.5" cy="12" r="1" />
    <circle cx="4.5" cy="12" r="1" />
  </svg>
);

const STATE_CLASS: Record<LayerRowVisualState, string | null> = {
  active: 'active',
  'contains-selection': 'contains-selection',
  default: null,
  'in-selected-group': 'in-selected-group',
};

export interface LayerRowViewProps {
  row: LayerRow;
  connector: LayerRowConnector;
  dragHandleProps: DragHandleProps;
  isCollapsed: boolean;
  isDragging: boolean;
  /** Whether a pointer press put focus on the element (see input/pointerFocus.ts). */
  isPointerFocused: (target: EventTarget | null) => boolean;
  isRenaming: boolean;
  visualState: LayerRowVisualState;
  onDelete: () => void;
  onOpenProperties: () => void;
  /** Ends a rename: with the new name, or null to keep the old one. */
  onRenameEnd: (name: string | null) => void;
  onRenameStart: () => void;
  onSelect: () => void;
  onToggle: () => void;
  onToggleCollapse: () => void;
  onToggleHidden: () => void;
  onToggleLocked: () => void;
}

/**
 * One row of the Layers list. The row itself is no control: its select
 * button covers the label, and the grip, the group toggle, the rename field
 * and the action buttons sit beside it, so no control is inside another. A
 * click anywhere on the row that no control takes (the thumbnail, the
 * padding) selects it too.
 */
export function LayerRowView({
  row,
  connector,
  dragHandleProps,
  isCollapsed,
  isDragging,
  isPointerFocused,
  isRenaming,
  visualState,
  onDelete,
  onOpenProperties,
  onRenameEnd,
  onRenameStart,
  onSelect,
  onToggle,
  onToggleCollapse,
  onToggleHidden,
  onToggleLocked,
}: LayerRowViewProps) {
  const { node } = row;
  const isGroup = node.kind === 'group';
  const item = isCanvasItemNode(node) ? node : null;
  const label = item ? getLayerPrimaryLabel(item) : node.name;
  const secondary = isGroup
    ? formatImmediateChildCount(row.immediateChildCount)
    : item
      ? getLayerSecondaryLabel(item)
      : null;
  const classNames = ['list-row', 'layer-row', STATE_CLASS[visualState]];
  if (isGroup) {
    classNames.push('layer-row-group', !isCollapsed && row.hasChildren ? 'layer-row-group-expanded' : null);
  }
  if (isDragging) classNames.push('dragging');

  function handleSelectKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    // A row clicked with the mouse keeps the focus. Space then is the
    // canvas's hold-to-pan, as it is on any clicked button, and must not
    // collapse a shift-click selection to this row: its release must not
    // press the button.
    if (event.key === ' ' && isPointerFocused(event.currentTarget)) {
      event.preventDefault();
    }
  }

  function endRename(input: HTMLInputElement) {
    const value = input.value.trim();
    onRenameEnd(value && value !== node.name ? value : null);
  }

  // Keys and clicks from the rename field are its own.
  const stopAtField = (event: { stopPropagation: () => void }) => event.stopPropagation();

  return (
    <div
      className={classNames.filter(Boolean).join(' ')}
      data-depth={row.depth}
      data-testid={`layers-row-${node.id}`}
      onClick={(event: MouseEvent) => (event.shiftKey ? onToggle() : onSelect())}
      onDoubleClick={(event) => {
        // A double-click on one of the row's other buttons or in the rename field belongs to it.
        if ((event.target as Element).closest('button:not(.layer-row-select), input') !== null) {
          return;
        }
        onSelect();
        onOpenProperties();
      }}
    >
      <button type="button" className="layer-grip" aria-label={`Reorder ${node.name}`} {...dragHandleProps}>
        {GRIP_ICON}
      </button>
      {/* One column cell per ancestor depth level (k = 0..depth-2) */}
      {connector.columnHasLine.map((hasLine, k) => (
        <div key={k} className={`layer-tree-col${hasLine ? ' layer-tree-col-line' : ''}`} />
      ))}
      {/* Junction cell for depth > 0 (L-shape = last child, T-shape = more siblings below) */}
      {row.depth > 0 && (
        <div className={`layer-tree-junc ${connector.isLastChild ? 'layer-tree-junc-l' : 'layer-tree-junc-t'}`} />
      )}
      {/* Downward-start line behind the toggle button for expanded groups.
          left = depth*24+11 matches the left edge of junction ::before/::after lines. */}
      {isGroup && !isCollapsed && row.hasChildren && (
        <span className="layer-tree-down" style={{ left: `${22 + row.depth * 24 + 10}px` }} />
      )}
      {isGroup ? (
        <button
          type="button"
          aria-label={`${isCollapsed ? 'Expand' : 'Collapse'} ${label}`}
          title={isCollapsed ? 'Expand group' : 'Close group'}
          className="layer-row-type layer-row-type-group layer-row-type-toggle"
          data-testid={`layers-preview-anchor-${node.id}`}
          onClick={(event) => {
            event.stopPropagation();
            onToggleCollapse();
          }}
        >
          <svg viewBox="0 0 8 8" aria-hidden="true">
            <path d={isCollapsed ? 'M1 4h6M4 1v6' : 'M1 4h6'} />
          </svg>
        </button>
      ) : (
        <span
          className={`layer-row-type layer-row-type-${getItemDisplayKind(node)}`}
          data-testid={`layers-preview-anchor-${node.id}`}
          aria-hidden="true"
          style={item ? getLayerPreviewStyle(item) : undefined}
        >
          {item?.kind === 'image' ? (
            <img
              className="layer-row-thumbnail"
              data-testid={`layers-thumbnail-${node.id}`}
              src={item.src}
              alt=""
              draggable={false}
            />
          ) : node.kind === 'generator' ? (
            <span className="layer-row-generator-icon">G</span>
          ) : null}
        </span>
      )}
      {isGroup && isRenaming ? (
        <span className="layer-row-copy compact richer" data-testid={`layers-row-copy-${node.id}`}>
          <input
            className="layer-rename-input"
            defaultValue={node.name}
            ref={(element) => {
              if (element) {
                element.focus();
                element.select();
              }
            }}
            onClick={stopAtField}
            onKeyDown={(event) => {
              stopAtField(event);
              if (event.key === 'Enter') {
                endRename(event.currentTarget);
              } else if (event.key === 'Escape') {
                onRenameEnd(null);
              }
            }}
            onBlur={(event) => endRename(event.currentTarget)}
          />
        </span>
      ) : (
        <button
          type="button"
          className="layer-row-select"
          aria-label={label}
          aria-pressed={visualState === 'active'}
          data-testid={`layers-row-select-${node.id}`}
          onKeyDown={handleSelectKeyDown}
        >
          <span className="layer-row-copy compact richer" data-testid={`layers-row-copy-${node.id}`}>
            <strong className="layer-row-label" title={label} data-testid={`layers-primary-label-${node.id}`}>
              {label}
            </strong>
            {secondary ? <small data-testid={`layers-secondary-label-${node.id}`}>{secondary}</small> : null}
          </span>
        </button>
      )}
      <LayerRowActions
        isGroup={isGroup}
        hidden={node.hidden === true}
        locked={node.locked === true}
        onDelete={onDelete}
        onRenameStart={onRenameStart}
        onToggleHidden={onToggleHidden}
        onToggleLocked={onToggleLocked}
      />
    </div>
  );
}

/** A row action: its click is its own and never selects the row. */
function ActionButton({
  active = false,
  children,
  label,
  title,
  onClick,
}: {
  active?: boolean;
  children: ReactNode;
  label: string;
  title: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={`list-action-btn${active ? ' active' : ''}`}
      aria-label={label}
      title={title}
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
    >
      {children}
    </button>
  );
}

function LayerRowActions({
  hidden,
  isGroup,
  locked,
  onDelete,
  onRenameStart,
  onToggleHidden,
  onToggleLocked,
}: {
  hidden: boolean;
  isGroup: boolean;
  locked: boolean;
  onDelete: () => void;
  onRenameStart: () => void;
  onToggleHidden: () => void;
  onToggleLocked: () => void;
}) {
  return (
    <span className="list-actions">
      {isGroup && (
        <ActionButton label="Rename group" title="Rename" onClick={onRenameStart}>
          <svg viewBox="0 0 12 12" aria-hidden="true">
            <path d="M8.5 1.5l2 2-7 7H1.5v-2z" />
            <path d="M7 3l2 2" />
          </svg>
        </ActionButton>
      )}
      <ActionButton active={locked} label={locked ? 'Unlock layer' : 'Lock layer'} title="Lock" onClick={onToggleLocked}>
        <svg viewBox="0 0 12 12" aria-hidden="true">
          <rect x="2.5" y="5.5" width="7" height="5" rx="1" />
          <path d={locked ? 'M4 5.5V4a2 2 0 0 1 4 0v1.5' : 'M4 5.5V4a2 2 0 0 1 4 0'} fill="none" />
        </svg>
      </ActionButton>
      <ActionButton
        active={hidden}
        label={hidden ? 'Show layer' : 'Hide layer'}
        title="Toggle visibility"
        onClick={onToggleHidden}
      >
        <svg viewBox="0 0 12 12" aria-hidden="true">
          <path d="M1 6s2-3.5 5-3.5S11 6 11 6s-2 3.5-5 3.5S1 6 1 6z" fill="none" />
          <circle cx="6" cy="6" r="1.5" fill="none" />
          {hidden ? <path d="M2 10L10 2" /> : null}
        </svg>
      </ActionButton>
      <ActionButton label="Delete layer" title="Delete" onClick={onDelete}>
        <svg viewBox="0 0 12 12" aria-hidden="true">
          <path d="M3 3l6 6" />
          <path d="M9 3 3 9" />
        </svg>
      </ActionButton>
    </span>
  );
}
