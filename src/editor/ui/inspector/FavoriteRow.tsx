import { useRef, useState } from 'react';

import { collectLeafItems } from '../../document/sceneGraph';
import type { StoredFavorite } from '../../persistence/favoriteLibraryService';
import { favoriteSwatchColor } from './favoritesSort';
import { DeleteIcon, GripIcon } from './icons';
import type { DragHandleProps } from './useListReorder';

const PENCIL_ICON = (
  <svg viewBox="0 0 12 12">
    <path d="M7.5 2.5l2 2M2.5 7.5l5-5 2 2-5 5H2.5V7.5z" />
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
  const swatchRef = useRef<HTMLButtonElement>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const blurRafRef = useRef<number | null>(null);
  // Pressing the swatch or the pencil blurs the name field, and the
  // blur commit ends editing before the click lands. Remember that the press
  // began during a rename so the click is treated as the one that finished it.
  const pressedWhileEditingRef = useRef(false);

  const leafItems = favorite.nodes.flatMap(collectLeafItems);
  const itemCount = leafItems.length;
  const swatchColor = favoriteSwatchColor(favorite);

  function commitRename() {
    const trimmed = editName.trim();
    if (trimmed && trimmed !== favorite.name) {
      onCommitRename(trimmed);
    }
    onCancelEdit();
  }

  function notePress() {
    pressedWhileEditingRef.current = isEditing;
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

  /**
   * The rename ends when the focus leaves the name field, except for the
   * swatch reached by the keyboard (Shift+Tab), so that Enter there opens the
   * colour field; it ends when the focus leaves the swatch for anything but
   * the name field. A press on the swatch still ends it (`notePress`).
   */
  function handleBlur(e: React.FocusEvent) {
    const next = e.relatedTarget;
    const byKeyboardToSwatch = next === swatchRef.current && !pressedWhileEditingRef.current;
    if (byKeyboardToSwatch || (e.target === swatchRef.current && next === nameInputRef.current)) {
      return;
    }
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
        <GripIcon />
      </button>

      <button
        ref={swatchRef}
        type="button"
        className={`favorite-swatch${isEditing ? ' favorite-swatch-editing' : ''}`}
        style={{ background: swatchColor }}
        aria-label={`Swatch color for ${favorite.name}`}
        onMouseDown={notePress}
        onMouseLeave={clearPress}
        onBlur={isEditing ? handleBlur : undefined}
        onClick={(e) => {
          e.stopPropagation();
          if (consumeEditingPress() || isEditing) {
            colorInputRef.current?.click();
          } else {
            onInsert();
          }
        }}
      />
      {/* The swatch's colour field, beside it, not in it: hidden, opened by the swatch while renaming. */}
      <input
        ref={colorInputRef}
        type="color"
        className="favorite-color-input-hidden"
        value={swatchColor}
        tabIndex={-1}
        aria-label={`Color of ${favorite.name}`}
        onChange={(e) => onRecolor(e.target.value)}
      />

      {/* While renaming, the name field takes the place of the button that inserts the favorite. */}
      {isEditing ? (
        <input
          ref={nameInputRef}
          className="favorite-name-input"
          aria-label={`Name of ${favorite.name}`}
          value={editName}
          autoFocus
          onChange={(e) => setEditName(e.target.value)}
          onKeyDown={handleKeyDown}
          onBlur={handleBlur}
        />
      ) : (
        <button type="button" className="favorite-row-body" aria-label={`Insert ${favorite.name}`} onClick={onInsert}>
          <strong className="favorite-row-name" title={favorite.name}>{favorite.name}</strong>
          <small className="favorite-row-count">
            {itemCount} item{itemCount === 1 ? '' : 's'}
          </small>
        </button>
      )}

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
          <DeleteIcon />
        </button>
      </div>
    </div>
  );
}
