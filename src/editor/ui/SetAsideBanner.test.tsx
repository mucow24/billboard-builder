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

  it('says what could not be read, and that autosave is off while the canvas set aside this session is kept', () => {
    render(
      <SetAsideBanner
        records={[record('working-copy', 'canvas'), record('favorite-fonts', 'fonts')]}
        autosaveHeldBy="canvas"
        onDownload={vi.fn()}
        onDiscard={vi.fn()}
      />,
    );

    const banner = screen.getByRole('region', { name: 'Data that could not be read' });
    expect(banner).toHaveTextContent(
      /The canvas stored in this browser could not be read, so it was set aside on .+\. Changes are not stored in this browser this session, unless you discard it\./,
    );
    expect(banner).toHaveTextContent(/Your favorite fonts could not be read, so they were set aside on .+\./);
    expect(banner).toHaveTextContent('imported fonts are kept even if nothing uses them');
  });

  it('says nothing of autosave for a canvas set aside in an earlier session', () => {
    render(
      <SetAsideBanner records={[record('working-copy', 'canvas')]} onDownload={vi.fn()} onDiscard={vi.fn()} />,
    );

    expect(screen.getByRole('region')).not.toHaveTextContent('this session');
  });

  it('says that a canvas set aside from the error screen was set aside by Start blank', () => {
    render(
      <SetAsideBanner
        records={[record('crashed-working-copy', 'crashed')]}
        onDownload={vi.fn()}
        onDiscard={vi.fn()}
      />,
    );

    expect(screen.getByRole('region')).toHaveTextContent(
      /^The canvas open when the editor stopped working was set aside on .+, when you chose Start blank\./,
    );
    expect(screen.getByRole('button', { name: 'Download the canvas' })).toBeInTheDocument();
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

  it('names a favorite font by its name, and says when the order of the favorites could not be read', async () => {
    const acme = `${String.fromCharCode(0x201c)}Acme${String.fromCharCode(0x201d)}`;
    const onDiscard = vi.fn();
    render(
      <SetAsideBanner
        records={[
          { ...record('favorite-font-record', 'acme'), name: 'Acme' },
          record('favorite-order-record', 'order'),
        ]}
        onDownload={vi.fn()}
        onDiscard={onDiscard}
      />,
    );

    const banner = screen.getByRole('region', { name: 'Data that could not be read' });
    expect(banner).toHaveTextContent(`The favorite font ${acme} could not be read, so it was set aside on `);
    expect(banner).toHaveTextContent(
      /The order of your favorites could not be read, so it was set aside on .+\./,
    );

    await userEvent.click(screen.getByRole('button', { name: `Discard the favorite font ${acme}` }));
    await userEvent.click(screen.getByRole('button', { name: 'Discard the order of the favorites' }));

    expect(onDiscard.mock.calls).toEqual([['acme'], ['order']]);
  });

  it('names an imported font file by its file name', async () => {
    const file = `${String.fromCharCode(0x201c)}Acme.ttf${String.fromCharCode(0x201d)}`;
    const onDiscard = vi.fn();
    render(
      <SetAsideBanner
        records={[{ ...record('uploaded-font-record', 'acme'), name: 'Acme.ttf' }]}
        onDownload={vi.fn()}
        onDiscard={onDiscard}
      />,
    );

    const banner = screen.getByRole('region', { name: 'Data that could not be read' });
    expect(banner).toHaveTextContent(`The imported font file ${file} could not be read, so it was set aside on `);

    await userEvent.click(screen.getByRole('button', { name: `Discard the imported font file ${file}` }));

    expect(onDiscard.mock.calls).toEqual([['acme']]);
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
