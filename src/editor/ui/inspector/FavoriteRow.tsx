import { useRef, useState } from 'react';

import { collectLeafItems } from '../../document/sceneGraph';
import { summarizeFavoriteNodes } from '../../document/favoriteLibrary';
import type { StoredFavorite } from '../../persistence/favoriteLibraryService';
import type { DragHandleProps } from './useListReorder';

const GRIP_ICON = (
  <svg viewBox="0 0 6 13" className="favorite-grip-icon">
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

const PENCIL_ICON = (
  <svg viewBox="0 0 12 12">
    <path d="M7.5 2.5l2 2M2.5 7.5l5-5 2 2-5 5H2.5V7.5z" />
  </svg>
);

const DELETE_ICON = (
  <svg viewBox="0 0 12 12">
    <path d="M3 3l6 6M9 3l-6 6" />
  </svg>
);

export interface FavoriteRowProps {
  favorite: StoredFavorite;
  isEditing: boolean;
  isDragging: boolean;
  dragHandleProps?: DragHandleProps;
  onStartEdit: () => void;
  onCommitRename: (name: string) => void;
  onCancelEdit: () => void;
  onInsert: () => void;
  onDelete: () => void;
  onRecolor: (color: string) => void;
}

export function FavoriteRow({
  favorite,
  isEditing,
  isDragging,
  dragHandleProps,
  onStartEdit,
  onCommitRename,
  onCancelEdit,
  onInsert,
  onDelete,
  onRecolor,
}: FavoriteRowProps) {
  const [editName, setEditName] = useState(favorite.name);
  const colorInputRef = useRef<HTMLInputElement>(null);
  const blurRafRef = useRef<number | null>(null);
  // Pressing the swatch, the row or the pencil blurs the name field, and the
  // blur commit ends editing before the click lands. Remember that the press
  // began during a rename so the click is treated as the one that finished it.
  const pressedWhileEditingRef = useRef(false);

  const leafItems = favorite.nodes.flatMap(collectLeafItems);
  const { previewColors } = summarizeFavoriteNodes(favorite.nodes);
  const itemCount = leafItems.length;
  const swatchColor = favorite.color ?? previewColors[0] ?? '#334155';

  function commitRename() {
    const trimmed = editName.trim();
    if (trimmed && trimmed !== favorite.name) {
      onCommitRename(trimmed);
    }
    onCancelEdit();
  }

  function notePress(e: React.MouseEvent) {
    // A press inside the name field is not one that leaves it, and its click
    // never reaches the row, so nothing would clear the note.
    const insideNameField = e.target instanceof Element && e.target.closest('.favorite-name-input') !== null;
    pressedWhileEditingRef.current = isEditing && !insideNameField;
  }

  function clearPress() {
    pressedWhileEditingRef.current = false;
  }

  // True when this click is the end of a press that started during a rename.
  function consumeEditingPress(): boolean {
    const pressed = pressedWhileEditingRef.current;
    pressedWhileEditingRef.current = false;
    return pressed;
  }

  function handlePencilClick(e: React.MouseEvent) {
    e.stopPropagation();
    const pressedWhileEditing = consumeEditingPress();
    if (isEditing) {
      if (blurRafRef.current !== null) {
        cancelAnimationFrame(blurRafRef.current);
        blurRafRef.current = null;
      }
      commitRename();
    } else if (!pressedWhileEditing) {
      setEditName(favorite.name);
      onStartEdit();
    }
  }

  function handleBlur() {
    blurRafRef.current = requestAnimationFrame(() => {
      blurRafRef.current = null;
      commitRename();
    });
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Enter') {
      e.preventDefault();
      commitRename();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setEditName(favorite.name);
      onCancelEdit();
    }
  }

  const gripInert = isEditing || !dragHandleProps;

  return (
    <div className={`list-row favorite-row${isDragging ? ' dragging' : ''}`}>
      <button
        type="button"
        className={`favorite-grip${gripInert ? ' favorite-grip-inert' : ''}`}
        aria-label={`Reorder ${favorite.name}`}
        aria-disabled={gripInert || undefined}
        {...(gripInert ? { tabIndex: -1 } : dragHandleProps)}
      >
        {GRIP_ICON}
      </button>

      <button
        type="button"
        className={`favorite-swatch${isEditing ? ' favorite-swatch-editing' : ''}`}
        style={{ background: swatchColor }}
        aria-label={`Swatch color for ${favorite.name}`}
        onMouseDown={notePress}
        onMouseLeave={clearPress}
        onClick={(e) => {
          e.stopPropagation();
          if (consumeEditingPress() || isEditing) {
            colorInputRef.current?.click();
          } else {
            onInsert();
          }
        }}
      >
        <input
          ref={colorInputRef}
          type="color"
          className="favorite-color-input-hidden"
          value={swatchColor}
          tabIndex={-1}
          onChange={(e) => onRecolor(e.target.value)}
          onClick={(e) => e.stopPropagation()}
        />
      </button>

      <button
        type="button"
        className="favorite-row-body"
        aria-label={`Insert ${favorite.name}`}
        onMouseDown={notePress}
        onMouseLeave={clearPress}
        onClick={(e) => {
          if (!consumeEditingPress() && !isEditing) {
            onInsert();
          }
          e.stopPropagation();
        }}
      >
        {isEditing ? (
          <input
            className="favorite-name-input"
            value={editName}
            autoFocus
            onChange={(e) => setEditName(e.target.value)}
            onKeyDown={handleKeyDown}
            onBlur={handleBlur}
            onClick={(e) => e.stopPropagation()}
          />
        ) : (
          <>
            <strong className="favorite-row-name" title={favorite.name}>{favorite.name}</strong>
            <small className="favorite-row-count">
              {itemCount} item{itemCount === 1 ? '' : 's'}
            </small>
          </>
        )}
      </button>

      <div className="list-actions">
        <button
          type="button"
          className={`list-action-btn${isEditing ? ' active' : ''}`}
          aria-label={`Rename ${favorite.name}`}
          onMouseDown={notePress}
          onMouseLeave={clearPress}
          onClick={handlePencilClick}
        >
          {PENCIL_ICON}
        </button>
        <button
          type="button"
          className="list-action-btn"
          aria-label={`Delete favorite ${favorite.name}`}
          onClick={(e) => {
            e.stopPropagation();
            onDelete();
          }}
        >
          {DELETE_ICON}
        </button>
      </div>
    </div>
  );
}
