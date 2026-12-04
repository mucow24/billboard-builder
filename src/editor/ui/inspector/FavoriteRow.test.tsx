import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { createRectangleItem } from '../../document/documentDefaults';
import type { StoredFavorite } from '../../persistence/favoriteLibraryService';
import { findNestedInteractive } from '../../../test/nestedInteractive';

import { FavoriteRow } from './FavoriteRow';

const favorite: StoredFavorite = {
  id: 'fav-1',
  name: 'Alpha',
  color: '#ff0000',
  nodes: [createRectangleItem({ id: 'fav-1-rect' })],
  fonts: [],
  createdAt: '2026-03-19T12:00:00.000Z',
  updatedAt: '2026-03-19T12:00:00.000Z',
};

function Host({ onInsert, onCommitRename }: { onInsert: () => void; onCommitRename: (name: string) => void }) {
  const [editing, setEditing] = useState(false);
  return (
    <FavoriteRow
      favorite={favorite}
      isEditing={editing}
      isDragging={false}
      onStartEdit={() => setEditing(true)}
      onCommitRename={onCommitRename}
      onCancelEdit={() => setEditing(false)}
      onInsert={onInsert}
      onDelete={() => {}}
      onRecolor={() => {}}
    />
  );
}

const wait = (ms: number) =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });

function startRename() {
  fireEvent.click(screen.getByLabelText('Rename Alpha'));
  const input = document.querySelector('.favorite-name-input') as HTMLInputElement;
  input.focus();
  fireEvent.change(input, { target: { value: 'Renamed' } });
  return input;
}

// A mouse press: the name field blurs on mouse down, the click follows later.
async function press(target: HTMLElement, input: HTMLInputElement) {
  fireEvent.mouseDown(target);
  target.focus();
  fireEvent.blur(input);
  await wait(100);
  fireEvent.mouseUp(target);
  fireEvent.click(target);
}

describe('FavoriteRow rename', () => {
  it('commits the name and inserts nothing when the swatch ends the rename', async () => {
    const onInsert = vi.fn();
    const onCommitRename = vi.fn();
    render(<Host onInsert={onInsert} onCommitRename={onCommitRename} />);
    const input = startRename();

    await press(screen.getByLabelText('Swatch color for Alpha'), input);

    expect(onInsert).not.toHaveBeenCalled();
    expect(onCommitRename).toHaveBeenCalledWith('Renamed');
    expect(document.querySelector('.favorite-name-input')).toBeNull();
  });

  it('recolours from the keyboard: Shift+Tab to the swatch keeps the rename, Enter there opens the colour field', async () => {
    const onInsert = vi.fn();
    const onCommitRename = vi.fn();
    render(<Host onInsert={onInsert} onCommitRename={onCommitRename} />);
    const input = startRename();
    const swatch = screen.getByLabelText('Swatch color for Alpha');
    const colorField = screen.getByLabelText('Color of Alpha') as HTMLInputElement;
    const openColorField = vi.spyOn(colorField, 'click').mockImplementation(() => {});

    // Shift+Tab: the focus moves from the name field to the swatch, with no press.
    fireEvent.blur(input, { relatedTarget: swatch });
    swatch.focus();
    await wait(50);
    expect(document.querySelector('.favorite-name-input')).not.toBeNull();

    // Enter on the button is a click of detail 0.
    fireEvent.click(swatch, { detail: 0 });
    expect(openColorField).toHaveBeenCalledTimes(1);
    expect(onInsert).not.toHaveBeenCalled();

    // Tab on from the swatch back to the name field keeps the rename; elsewhere ends it.
    fireEvent.blur(swatch, { relatedTarget: input });
    await wait(50);
    expect(document.querySelector('.favorite-name-input')).not.toBeNull();
    fireEvent.blur(swatch, { relatedTarget: screen.getByLabelText('Rename Alpha') });
    await wait(50);
    expect(onCommitRename).toHaveBeenCalledWith('Renamed');
    expect(document.querySelector('.favorite-name-input')).toBeNull();
  });

  it('puts the name field in the place of the insert button while renaming, and holds no control inside another', () => {
    render(<Host onInsert={() => {}} onCommitRename={() => {}} />);
    const row = document.querySelector('.favorite-row') as HTMLElement;
    expect(findNestedInteractive(row)).toEqual([]);

    const input = startRename();

    expect(screen.queryByLabelText('Insert Alpha')).toBeNull();
    expect(input).toHaveAccessibleName('Name of Alpha');
    expect(findNestedInteractive(row)).toEqual([]);
  });

  it('commits the name and does not re-open editing when the pencil ends the rename', async () => {
    const onCommitRename = vi.fn();
    render(<Host onInsert={() => {}} onCommitRename={onCommitRename} />);
    const input = startRename();

    await press(screen.getByLabelText('Rename Alpha'), input);

    expect(onCommitRename).toHaveBeenCalledWith('Renamed');
    expect(document.querySelector('.favorite-name-input')).toBeNull();
  });

  it('does not treat a later keyboard activation as the end of a rename after a press inside the name field', () => {
    const onInsert = vi.fn();
    render(<Host onInsert={onInsert} onCommitRename={() => {}} />);
    const input = startRename();

    // Place the caret with the mouse, then commit with Enter.
    fireEvent.mouseDown(input);
    fireEvent.click(input);
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(document.querySelector('.favorite-name-input')).toBeNull();

    // Keyboard activations have no mouse press before them.
    fireEvent.click(screen.getByLabelText('Insert Alpha'));
    expect(onInsert).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByLabelText('Rename Alpha'));
    expect(document.querySelector('.favorite-name-input')).not.toBeNull();
  });

  it('still inserts on a plain click, and opens editing from a plain pencil click', () => {
    const onInsert = vi.fn();
    render(<Host onInsert={onInsert} onCommitRename={() => {}} />);

    fireEvent.mouseDown(screen.getByLabelText('Insert Alpha'));
    fireEvent.click(screen.getByLabelText('Insert Alpha'));
    expect(onInsert).toHaveBeenCalledTimes(1);

    fireEvent.mouseDown(screen.getByLabelText('Rename Alpha'));
    fireEvent.click(screen.getByLabelText('Rename Alpha'));
    expect(document.querySelector('.favorite-name-input')).not.toBeNull();
  });

  it('gives the favorite name a tooltip with its full text', () => {
    render(<Host onInsert={() => {}} onCommitRename={() => {}} />);

    expect(screen.getByText('Alpha')).toHaveAttribute('title', 'Alpha');
  });
});
