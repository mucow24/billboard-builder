import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import type { SetAsideSummary } from '../persistence/setAsideStore';
import { SetAsideBanner } from './SetAsideBanner';

function record(source: SetAsideSummary['source'], id: string): SetAsideSummary {
  return { id, source, at: '2026-12-03T10:00:00.000Z', reason: 'Unexpected token', documentId: null };
}

describe('SetAsideBanner', () => {
  it('shows nothing when nothing is set aside', () => {
    const { container } = render(
      <SetAsideBanner records={[]} onDownload={vi.fn()} onDiscard={vi.fn()} />,
    );

    expect(container).toBeEmptyDOMElement();
  });

  it('says what could not be read, and that autosave is off while a canvas is set aside', () => {
    render(
      <SetAsideBanner
        records={[record('working-copy', 'canvas'), record('favorite-fonts', 'fonts')]}
        onDownload={vi.fn()}
        onDiscard={vi.fn()}
      />,
    );

    const banner = screen.getByRole('region', { name: 'Data that could not be read' });
    expect(banner).toHaveTextContent(
      /The canvas stored in this browser could not be read, so it was set aside on .+\. Until you discard it, changes are not autosaved\./,
    );
    expect(banner).toHaveTextContent(/Your favorite fonts could not be read, so they were set aside on .+\./);
    expect(banner).toHaveTextContent('imported fonts are kept even if nothing uses them');
  });

  it('says when a single favorite, or a single favorite font, could not be read', async () => {
    const onDownload = vi.fn();
    const onDiscard = vi.fn();
    render(
      <SetAsideBanner
        records={[record('favorite-record', 'favorite'), record('favorite-font-record', 'font')]}
        onDownload={onDownload}
        onDiscard={onDiscard}
      />,
    );

    const banner = screen.getByRole('region', { name: 'Data that could not be read' });
    expect(banner).toHaveTextContent(/A favorite could not be read, so it was set aside on .+\./);
    expect(banner).toHaveTextContent(/A favorite font could not be read, so it was set aside on .+\./);
    expect(banner).not.toHaveTextContent('autosaved');

    await userEvent.click(screen.getByRole('button', { name: 'Download the favorite' }));
    await userEvent.click(screen.getByRole('button', { name: 'Discard the favorite font' }));

    expect(onDownload).toHaveBeenCalledExactlyOnceWith('favorite');
    expect(onDiscard).toHaveBeenCalledExactlyOnceWith('font');
  });

  it('downloads and discards each record by its id', async () => {
    const onDownload = vi.fn();
    const onDiscard = vi.fn();
    render(
      <SetAsideBanner
        records={[record('working-copy', 'canvas'), record('favorites', 'favorites')]}
        onDownload={onDownload}
        onDiscard={onDiscard}
      />,
    );

    await userEvent.click(screen.getByRole('button', { name: 'Download the canvas' }));
    await userEvent.click(screen.getByRole('button', { name: 'Discard the favorites' }));

    expect(onDownload).toHaveBeenCalledExactlyOnceWith('canvas');
    expect(onDiscard).toHaveBeenCalledExactlyOnceWith('favorites');
  });
});
