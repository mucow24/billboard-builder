import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { BrokenImagesDialog } from './BrokenImagesDialog';

function renderDialog(names: string[], hiddenCount = 0) {
  const onAnswer = vi.fn<(answer: 'remove' | 'cancel') => void>();
  const images = names.map((name) => ({ id: name, name }));
  render(<BrokenImagesDialog request={{ images, hiddenCount }} onAnswer={onAnswer} />);
  return onAnswer;
}

describe('BrokenImagesDialog', () => {
  it('names the image, says how the canvas shows it, and that it blocks the export', () => {
    renderDialog(['Logo']);

    const dialog = screen.getByRole('alertdialog', { name: 'A broken image blocks the export' });
    expect(dialog).toHaveAccessibleDescription(
      'An image could not be loaded: “Logo”. On the canvas it is shown as a red box with a cross. ' +
        'Nothing can be exported until it is removed. Removing it can be undone. To show the picture, add its file again.',
    );
    expect(screen.getByRole('button', { name: 'Remove 1 broken image and export' })).toBeInTheDocument();
  });

  it('counts several in the title and the button', () => {
    renderDialog(['Logo', 'Photo']);

    expect(screen.getByRole('alertdialog', { name: '2 broken images block the export' })).toHaveAccessibleDescription(
      /^2 images could not be loaded: “Logo”, “Photo”\. On the canvas each is shown as a red box with a cross\. Nothing can be exported until they are removed\. Removing them can be undone\. To show the pictures, add their files again\.$/,
    );
    expect(screen.getByRole('button', { name: 'Remove 2 broken images and export' })).toBeInTheDocument();
  });

  it('mentions hidden broken images only when there are some', () => {
    renderDialog(['Logo'], 1);
    expect(screen.getByRole('alertdialog')).toHaveAccessibleDescription(
      /A hidden image could not be loaded either\. Hidden layers are not exported, so it does not block the export and is not removed\.$/,
    );
  });

  it('gives Cancel the focus, so Enter cancels rather than removes', async () => {
    const onAnswer = renderDialog(['Logo']);

    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    expect(onAnswer).toHaveBeenCalledExactlyOnceWith('cancel');
  });

  it('answers remove from its button', async () => {
    const onAnswer = renderDialog(['Logo']);

    await userEvent.click(screen.getByRole('button', { name: 'Remove 1 broken image and export' }));
    expect(onAnswer).toHaveBeenCalledExactlyOnceWith('remove');
  });

  it('cancels on Escape and on a click beside it', () => {
    const onAnswer = renderDialog(['Logo']);

    fireEvent.keyDown(screen.getByRole('alertdialog'), { key: 'Escape' });
    fireEvent.pointerDown(screen.getByTestId('broken-images-backdrop'));
    expect(onAnswer.mock.calls).toEqual([['cancel'], ['cancel']]);
  });
});
